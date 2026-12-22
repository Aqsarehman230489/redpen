import shutil
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from fastapi.responses import Response
from io import BytesIO
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..models import AnswerSheet, ExtractedAnswer, Result, Student, now
from ..services import documents
from ..services.marked import marked_photo, marked_sheet
from ..services.runner import question_dicts, runner
from .quizzes import get_quiz, quiz_dict

router = APIRouter(prefix="/api", tags=["sheets"])


def add_sheets(db: Session, quiz_id: int, files: list[tuple[str, bytes]], together: bool = False) -> dict:
    quiz = get_quiz(db, quiz_id)
    pages_per_sheet = quiz_dict(db, quiz)["pages_per_sheet"]
    if not quiz.questions:
        raise HTTPException(409, "Add the questions before uploading answer sheets")
    known = set(db.scalars(select(AnswerSheet.digest).where(AnswerSheet.quiz_id == quiz_id)))
    added, skipped, errors = 0, [], []
    if quiz.kind == "photo":
        batches, errors = documents.photo_sheets(files, together)
    else:
        batches = []
        for filename, data in files:
            try:
                batches += documents.split_into_sheets(data, filename, pages_per_sheet)
            except ValueError as exc:
                errors.append(str(exc))
    for name, digest, pages in batches:
        if digest in known:
            skipped.append(name)
            continue
        folder = config.uploads_dir / f"quiz{quiz_id}" / uuid4().hex
        db.add(AnswerSheet(quiz_id=quiz_id, filename=name, digest=digest,
                           pages=documents.save_pages(pages, folder), uploaded_at=now()))
        known.add(digest)
        added += 1
    quiz.finalized = False
    db.commit()
    return {"added": added, "skipped_duplicates": skipped, "errors": errors}


@router.post("/quizzes/{quiz_id}/sheets")
def upload_sheets(quiz_id: int, files: list[UploadFile], together: bool = False, db: Session = Depends(get_db)):
    return add_sheets(db, quiz_id, [(f.filename or "sheet", f.file.read()) for f in files], together)


@router.post("/quizzes/{quiz_id}/sample-sheets")
def load_sample_sheets(quiz_id: int, db: Session = Depends(get_db)):
    if get_quiz(db, quiz_id).kind == "photo":
        raise HTTPException(409, "The sample sheets only fit the sample answer sheet quiz")
    files = sorted((config.samples_dir / "sheets").iterdir())
    return add_sheets(db, quiz_id, [(f.name, f.read_bytes()) for f in files])


@router.get("/quizzes/{quiz_id}/sheets")
def list_sheets(quiz_id: int, db: Session = Depends(get_db)):
    get_quiz(db, quiz_id)
    results = {r.sheet_id: r for r in db.scalars(select(Result).where(Result.quiz_id == quiz_id))}
    students = {s.sheet_id: s for s in db.scalars(select(Student).where(Student.quiz_id == quiz_id))}
    scores: dict[int, float] = {}
    for a in db.scalars(select(ExtractedAnswer).where(ExtractedAnswer.sheet_id.in_(list(results)))):
        scores[a.sheet_id] = scores.get(a.sheet_id, 0) + a.marks
    out = []
    for s in db.scalars(select(AnswerSheet).where(AnswerSheet.quiz_id == quiz_id).order_by(AnswerSheet.id)):
        r, st = results.get(s.id), students.get(s.id)
        out.append(dict(id=s.id, filename=s.filename, pages=len(s.pages),
                        status="waiting" if r is None else "checked" if r.ok else "failed",
                        error=r.error if r else "", roll=st.roll if st else "", name=st.name if st else "",
                        score=round(scores.get(s.id, 0), 2) if r and r.ok else None))
    return out


@router.get("/sheets/{sheet_id}/page/{page}.png")
def page_image(sheet_id: int, page: int, w: int = 900, turn: int = 0, db: Session = Depends(get_db)):
    sheet = db.get(AnswerSheet, sheet_id)
    if sheet is None or not 1 <= page <= len(sheet.pages):
        raise HTTPException(404, "Page not found")
    buffer = BytesIO()
    image = Image.open(sheet.pages[page - 1])
    if turn in (90, 180, 270):
        image = image.rotate(turn, expand=True)
    w = min(max(w, 80), 1400)
    image.thumbnail((w, w * 3 // 2))
    image.save(buffer, "PNG")
    return Response(buffer.getvalue(), media_type="image/png")


@router.get("/sheets/{sheet_id}/marks")
def red_pen_marks(sheet_id: int, db: Session = Depends(get_db)):
    """Positions of the ticks, crosses and score on each scanned page."""
    sheet = db.get(AnswerSheet, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Sheet not found")
    questions = question_dicts(get_quiz(db, sheet.quiz_id))
    by_number = {q["number"]: q for q in questions}
    numbers = {q.id: q.number for q in get_quiz(db, sheet.quiz_id).questions}
    answers = [dict(number=numbers[a.question_id], text=a.text, marks=a.marks,
                    max_marks=by_number[numbers[a.question_id]]["max_marks"], pending=a.review and not a.reviewed)
               for a in db.scalars(select(ExtractedAnswer).where(ExtractedAnswer.sheet_id == sheet_id))
               if a.question_id in numbers]
    answers.sort(key=lambda a: a["number"])
    if not answers:
        return {"pages": []}
    draw = marked_photo if get_quiz(db, sheet.quiz_id).kind == "photo" else marked_sheet
    return {"pages": draw(sheet.pages, questions, answers)}


@router.delete("/quizzes/{quiz_id}/sheets", status_code=204)
def delete_all_sheets(quiz_id: int, db: Session = Depends(get_db)):
    get_quiz(db, quiz_id)
    if runner.busy:
        raise HTTPException(409, "Wait for the running job to finish")
    for sheet in db.scalars(select(AnswerSheet).where(AnswerSheet.quiz_id == quiz_id)):
        shutil.rmtree(config.uploads_dir / f"quiz{quiz_id}" / sheet.pages[0].split("/")[-2], ignore_errors=True)
        db.delete(sheet)
    db.commit()


@router.delete("/sheets/{sheet_id}", status_code=204)
def delete_sheet(sheet_id: int, db: Session = Depends(get_db)):
    sheet = db.get(AnswerSheet, sheet_id)
    if sheet is None:
        raise HTTPException(404, "Sheet not found")
    if runner.busy:
        raise HTTPException(409, "Wait for the running job to finish")
    shutil.rmtree(config.uploads_dir / f"quiz{sheet.quiz_id}" / sheet.pages[0].split("/")[-2], ignore_errors=True)
    db.delete(sheet)
    db.commit()
