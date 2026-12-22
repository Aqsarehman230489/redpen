import csv
import io
import json
import shutil

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..models import AnswerKey, AnswerSheet, Question, Quiz, Result, User, now
from ..schemas import QuestionIn, QuizIn
from ..services import documents
from ..services.layout import build_layout, save_template_pdf
from ..services.runner import question_dicts, runner

router = APIRouter(prefix="/api/quizzes", tags=["quizzes"])


def get_quiz(db: Session, quiz_id: int) -> Quiz:
    quiz = db.get(Quiz, quiz_id)
    if quiz is None:
        raise HTTPException(404, "Quiz not found")
    return quiz


def quiz_dict(db: Session, quiz: Quiz) -> dict:
    sheets = db.scalar(select(func.count(AnswerSheet.id)).where(AnswerSheet.quiz_id == quiz.id))
    processed = db.scalar(select(func.count(Result.id)).where(Result.quiz_id == quiz.id, Result.ok))
    try:
        pages = build_layout(question_dicts(quiz))["npages"] if quiz.questions and quiz.kind == "sheet" else 0
    except ValueError:
        pages = 0
    return dict(id=quiz.id, title=quiz.title, course=quiz.course, kind=quiz.kind, strictness=quiz.strictness,
                finalized=quiz.finalized, created_at=quiz.created_at.isoformat() + "Z",
                has_paper=bool(quiz.paper_path), sheets=sheets, processed=processed, pages_per_sheet=pages,
                questions=question_dicts(quiz))


def _layout_signature(questions: list[dict]) -> list:
    if not questions:
        return []
    return [(q["number"], q["qtype"], q["page"], q["x"], q["y"], q["options"])
            for q in build_layout(questions)["questions"]]


def set_questions(db: Session, quiz: Quiz, items: list[QuestionIn]) -> None:
    numbers = [q.number for q in items]
    if len(set(numbers)) != len(numbers):
        raise HTTPException(422, "Question numbers must be different")
    for q in items:
        if q.qtype == "mcq" and q.answer_key.upper() not in "ABCDEFGH"[:q.options].split() + list("ABCDEFGH"[:q.options]):
            raise HTTPException(422, f"Q{q.number}: the key must be one letter from A to {'ABCDEFGH'[q.options - 1]}")
    new = [q.model_dump() for q in sorted(items, key=lambda q: q.number)]
    has_sheets = db.scalar(select(func.count(AnswerSheet.id)).where(AnswerSheet.quiz_id == quiz.id))
    try:
        new_signature = _layout_signature(new) if quiz.kind == "sheet" else []
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if has_sheets and quiz.kind == "sheet" and new_signature != _layout_signature(question_dicts(quiz)):
        raise HTTPException(409, "This change moves boxes on the answer sheet and sheets are already "
                                 "uploaded. Delete the uploaded sheets first.")
    # update in place so extracted answers stay linked to their question
    existing = {q.number: q for q in quiz.questions}
    keep = []
    for data in new:
        question = existing.get(data["number"]) or Question(number=data["number"])
        question.qtype, question.text = data["qtype"], data["text"]
        question.max_marks, question.options = data["max_marks"], data["options"]
        key = question.key or AnswerKey()
        key.answer = data["answer_key"].upper() if data["qtype"] == "mcq" else data["answer_key"]
        key.keywords, key.tolerance = data["keywords"], data["tolerance"]
        question.key = key
        keep.append(question)
    quiz.questions = keep
    quiz.finalized = False


@router.get("")
def list_quizzes(db: Session = Depends(get_db)):
    return [quiz_dict(db, q) for q in db.scalars(select(Quiz).order_by(Quiz.created_at.desc()))]


@router.post("", status_code=201)
def create_quiz(data: QuizIn, db: Session = Depends(get_db)):
    owner = db.scalar(select(User))
    quiz = Quiz(owner_id=owner.id, title=data.title, course=data.course, strictness=data.strictness,
                kind=data.kind, created_at=now())
    db.add(quiz)
    db.flush()
    set_questions(db, quiz, data.questions)
    db.commit()
    return quiz_dict(db, quiz)


@router.get("/{quiz_id}")
def read_quiz(quiz_id: int, db: Session = Depends(get_db)):
    return quiz_dict(db, get_quiz(db, quiz_id))


@router.put("/{quiz_id}")
def update_quiz(quiz_id: int, data: QuizIn, db: Session = Depends(get_db)):
    quiz = get_quiz(db, quiz_id)
    if runner.busy:
        raise HTTPException(409, "Wait for the running job to finish")
    if data.kind != quiz.kind:
        if db.scalar(select(func.count(AnswerSheet.id)).where(AnswerSheet.quiz_id == quiz.id)):
            raise HTTPException(409, "Delete the uploaded papers before changing how students answer")
        quiz.kind = data.kind
    set_questions(db, quiz, data.questions)
    quiz.title, quiz.course, quiz.strictness = data.title, data.course, data.strictness
    db.commit()
    db.expire_all()
    return quiz_dict(db, get_quiz(db, quiz_id))


@router.delete("/{quiz_id}", status_code=204)
def delete_quiz(quiz_id: int, db: Session = Depends(get_db)):
    quiz = get_quiz(db, quiz_id)
    if runner.busy:
        raise HTTPException(409, "Wait for the running job to finish")
    db.delete(quiz)
    db.commit()
    shutil.rmtree(config.uploads_dir / f"quiz{quiz_id}", ignore_errors=True)


@router.get("/{quiz_id}/template.pdf")
def template(quiz_id: int, db: Session = Depends(get_db)):
    quiz = get_quiz(db, quiz_id)
    if not quiz.questions:
        raise HTTPException(409, "Add questions first")
    if quiz.kind == "photo":
        raise HTTPException(409, "A photo quiz has no answer sheet, students use their own paper")
    path = config.uploads_dir / f"quiz{quiz.id}" / "template.pdf"
    save_template_pdf(quiz.title, build_layout(question_dicts(quiz)), path)
    return FileResponse(path, filename=f"answer_sheet_quiz{quiz.id}.pdf", media_type="application/pdf")


@router.post("/{quiz_id}/paper")
def upload_paper(quiz_id: int, file: UploadFile, db: Session = Depends(get_db)):
    quiz = get_quiz(db, quiz_id)
    data = file.file.read()
    try:
        pages = documents.decode_pages(data, file.filename or "paper")
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    path = config.uploads_dir / f"quiz{quiz.id}" / "question_paper.pdf"
    path.parent.mkdir(parents=True, exist_ok=True)
    pages[0].save(path, "PDF", resolution=150.0, save_all=True, append_images=pages[1:])
    quiz.paper_path = str(path)
    db.commit()
    return quiz_dict(db, quiz)


@router.get("/{quiz_id}/paper.pdf")
def read_paper(quiz_id: int, db: Session = Depends(get_db)):
    quiz = get_quiz(db, quiz_id)
    if not quiz.paper_path:
        raise HTTPException(404, "No question paper uploaded")
    return FileResponse(quiz.paper_path, media_type="application/pdf")


@router.post("/parse-key")
def parse_key(file: UploadFile):
    """Reads an answer key CSV (columns: number,type,max_marks,question,answer,
    keywords,tolerance,options) and returns questions for the form. The teacher
    checks them and saves."""
    data = file.file.read(200_000)
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(422, "The key must be a CSV or TXT file saved as UTF-8") from exc
    rows = list(csv.DictReader(io.StringIO(text)))
    if not rows or not {"number", "answer"} <= {k.strip().lower() for k in rows[0] if k}:
        raise HTTPException(422, "The file needs a header line with at least: number,answer")
    out = []
    for line, row in enumerate(rows, 2):
        r = {k.strip().lower(): (v or "").strip() for k, v in row.items() if k}
        answer = r.get("answer", "")
        guess = "mcq" if len(answer) == 1 and answer.upper() in "ABCDEFGH" else (
            "numeric" if answer.replace(".", "").replace("-", "").replace("/", "").replace("%", "").isdigit() else "short")
        try:
            out.append(QuestionIn(
                number=int(r["number"]), qtype=(r.get("type") or guess).lower(),
                text=r.get("question") or f"Question {r['number']}",
                max_marks=float(r.get("max_marks") or 1), options=int(float(r.get("options") or 4)),
                answer_key=answer, keywords=r.get("keywords", ""),
                tolerance=float(r.get("tolerance") or 0)).model_dump())
        except (ValueError, KeyError, ValidationError) as exc:
            raise HTTPException(422, f"Line {line} of the key is not valid") from exc
    return out


@router.post("/demo", status_code=201)
def create_demo(db: Session = Depends(get_db)):
    """Loads the sample quiz from sample_data (without the sheets)."""
    spec = json.loads((config.samples_dir / "quiz.json").read_text(encoding="utf-8"))
    questions = [QuestionIn(**{k: v for k, v in q.items() if k in QuestionIn.model_fields})
                 for q in spec["questions"]]
    return create_quiz(QuizIn(title=spec["title"], course="CS-426", questions=questions), db)
