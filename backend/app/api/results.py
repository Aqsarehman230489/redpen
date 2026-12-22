from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import ExtractedAnswer, MarkAdjustment, Question, SimilarityGroup, Student
from ..schemas import AdjustIn, StudentIn
from ..services import export, similarity
from ..services.report import quiz_report
from .quizzes import get_quiz

router = APIRouter(prefix="/api", tags=["results"])


def _editable(db: Session, quiz_id: int) -> None:
    if get_quiz(db, quiz_id).finalized:
        raise HTTPException(409, "Results are finalized. Reopen them to make changes.")


def _adjust(db: Session, answer: ExtractedAnswer, marks: float, reason: str) -> None:
    question = db.get(Question, answer.question_id)
    if marks > question.max_marks:
        raise HTTPException(422, f"Marks cannot be more than {question.max_marks:g}")
    if marks != answer.marks:
        db.add(MarkAdjustment(answer_id=answer.id, old_marks=answer.marks, new_marks=marks, reason=reason))
    answer.final_marks, answer.reviewed = marks, True


@router.get("/quizzes/{quiz_id}/results")
def results(quiz_id: int, db: Session = Depends(get_db)):
    return quiz_report(db, get_quiz(db, quiz_id))


@router.put("/answers/{answer_id}")
def adjust(answer_id: int, data: AdjustIn, db: Session = Depends(get_db)):
    answer = db.get(ExtractedAnswer, answer_id)
    if answer is None:
        raise HTTPException(404, "Answer not found")
    _editable(db, db.get(Question, answer.question_id).quiz_id)
    _adjust(db, answer, data.marks, data.reason)
    db.commit()
    return {"ok": True}


@router.put("/groups/{group_id}")
def adjust_group(group_id: int, data: AdjustIn, db: Session = Depends(get_db)):
    """Gives the same marks to every answer in a similarity group."""
    group = db.get(SimilarityGroup, group_id)
    if group is None:
        raise HTTPException(404, "Group not found")
    _editable(db, group.quiz_id)
    answers = list(db.scalars(select(ExtractedAnswer).where(ExtractedAnswer.id.in_(group.answer_ids))))
    for answer in answers:
        _adjust(db, answer, data.marks, data.reason or "group marking")
    group.incorrect = data.marks < db.get(Question, group.question_id).max_marks / 2
    db.commit()
    return {"changed": len(answers)}


@router.put("/quizzes/{quiz_id}/students/{sheet_id}")
def edit_student(quiz_id: int, sheet_id: int, data: StudentIn, db: Session = Depends(get_db)):
    _editable(db, quiz_id)
    student = db.scalar(select(Student).where(Student.quiz_id == quiz_id, Student.sheet_id == sheet_id))
    if student is None:
        raise HTTPException(404, "Student not found")
    student.roll, student.name, student.edited = data.roll.strip(), data.name.strip(), True
    db.commit()
    return {"ok": True}


@router.post("/quizzes/{quiz_id}/regroup")
def regroup(quiz_id: int, db: Session = Depends(get_db)):
    get_quiz(db, quiz_id)
    similarity.rebuild_groups(db, quiz_id)
    db.commit()
    return {"ok": True}


@router.post("/quizzes/{quiz_id}/finalize")
def finalize(quiz_id: int, final: bool = True, db: Session = Depends(get_db)):
    quiz = get_quiz(db, quiz_id)
    report = quiz_report(db, quiz)
    if final:
        pending = sum(s["pending_review"] for s in report["students"])
        if not report["students"]:
            raise HTTPException(409, "There are no results to finalize")
        if pending:
            raise HTTPException(409, f"{pending} answer(s) still need your review")
    quiz.finalized = final
    db.commit()
    return {"finalized": final}


@router.get("/quizzes/{quiz_id}/export.{kind}")
def download(quiz_id: int, kind: str, db: Session = Depends(get_db)):
    if kind not in ("csv", "xlsx"):
        raise HTTPException(404, "Use export.csv or export.xlsx")
    data = quiz_report(db, get_quiz(db, quiz_id))
    body = export.to_csv(data) if kind == "csv" else export.to_xlsx(data)
    media = "text/csv" if kind == "csv" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return Response(body, media_type=media, headers={
        "Content-Disposition": f'attachment; filename="redpen_quiz{quiz_id}_results.{kind}"'})
