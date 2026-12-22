"""Stores what the engines report. Writing the same sheet twice updates the
existing rows, so a retry or a restart can never create duplicate results."""
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models import AnswerSheet, ExtractedAnswer, Question, Result, Student
from .marked import save_geometry


def save_result(db: Session, quiz_id: int, job_id: int, message: dict) -> None:
    sheet_id = message["sheet"]
    result = db.scalar(select(Result).where(Result.sheet_id == sheet_id))
    if result is None:
        result = Result(sheet_id=sheet_id, quiz_id=quiz_id)
        db.add(result)
    result.job_id = job_id
    result.ok = message["ok"]
    result.error = message.get("error", "")
    result.total_ms = message.get("total_ms", 0)

    student = db.scalar(select(Student).where(Student.sheet_id == sheet_id))
    if student is None:
        student = Student(quiz_id=quiz_id, sheet_id=sheet_id)
        db.add(student)
    if not student.edited:
        student.roll = message.get("roll", "")
        student.name = message.get("name", "")
    if not message["ok"]:
        return

    sheet = db.get(AnswerSheet, sheet_id)
    if sheet is not None:
        save_geometry(sheet.pages, message.get("pages", []), message.get("answers"))

    ids = {q.number: q.id for q in db.scalars(select(Question).where(Question.quiz_id == quiz_id))}
    existing = {a.question_id: a for a in db.scalars(
        select(ExtractedAnswer).where(ExtractedAnswer.sheet_id == sheet_id))}
    for item in message["answers"]:
        qid = ids.get(item["q"])
        if qid is None:
            continue
        answer = existing.get(qid)
        if answer is None:
            answer = ExtractedAnswer(sheet_id=sheet_id, question_id=qid)
            db.add(answer)
        elif answer.text != item["text"]:
            answer.reviewed = False
        answer.text = item["text"]
        answer.confidence = item["confidence"]
        answer.similarity = item["similarity"]
        answer.suggested_marks = item["marks"]   # final_marks (teacher) is never touched
        answer.review = item["review"]
        answer.explanation = item["why"]


def processed_sheet_ids(db: Session, quiz_id: int) -> set[int]:
    return set(db.scalars(select(Result.sheet_id).where(Result.quiz_id == quiz_id, Result.ok)))


def count_processed(db: Session) -> int:
    return db.scalar(select(func.count(Result.id)).where(Result.ok)) or 0
