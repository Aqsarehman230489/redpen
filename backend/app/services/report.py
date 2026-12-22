"""Builds the full result view of one quiz (used by the page and the exports)."""
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import AnswerSheet, ExtractedAnswer, Quiz, Result, SimilarityGroup, Student


def quiz_report(db: Session, quiz: Quiz) -> dict:
    questions = {q.id: q for q in quiz.questions}
    sheets = {s.id: s for s in db.scalars(select(AnswerSheet).where(AnswerSheet.quiz_id == quiz.id))}
    results = {r.sheet_id: r for r in db.scalars(select(Result).where(Result.quiz_id == quiz.id))}
    students = {s.sheet_id: s for s in db.scalars(select(Student).where(Student.quiz_id == quiz.id))}
    answers: dict[int, list] = {}
    by_id = {}
    for a in db.scalars(select(ExtractedAnswer).where(ExtractedAnswer.sheet_id.in_(list(results)))):
        q = questions.get(a.question_id)
        if q is None:
            continue
        item = dict(id=a.id, sheet_id=a.sheet_id, number=q.number, qtype=q.qtype, question=q.text,
                    model_answer=q.key.answer, text=a.text, confidence=a.confidence,
                    similarity=a.similarity, suggested_marks=a.suggested_marks, marks=a.marks,
                    max_marks=q.max_marks, adjusted=a.final_marks is not None,
                    pending=a.review and not a.reviewed, explanation=a.explanation)
        answers.setdefault(a.sheet_id, []).append(item)
        by_id[a.id] = item

    rows = []
    for sheet_id, r in results.items():
        st = students.get(sheet_id)
        mine = sorted(answers.get(sheet_id, []), key=lambda x: x["number"])
        rows.append(dict(
            sheet_id=sheet_id, roll=st.roll if st else "", name=st.name if st else "",
            filename=sheets[sheet_id].filename, pages=len(sheets[sheet_id].pages), ok=r.ok, error=r.error,
            total=round(sum(a["marks"] for a in mine), 2), pending_review=sum(a["pending"] for a in mine),
            answers=mine))
    rows.sort(key=lambda s: (not s["ok"], s["roll"] or "~", s["name"]))

    groups = []
    for g in db.scalars(select(SimilarityGroup).where(SimilarityGroup.quiz_id == quiz.id)
                        .order_by(SimilarityGroup.question_id, SimilarityGroup.size.desc())):
        members = []
        for aid in g.answer_ids:
            a = by_id.get(aid)
            if a:
                st = students.get(a["sheet_id"])
                members.append(dict(answer_id=aid, sheet_id=a["sheet_id"], roll=st.roll if st else "",
                                    name=st.name if st else "", text=a["text"], marks=a["marks"],
                                    pending=a["pending"]))
        if members and g.question_id in questions:
            q = questions[g.question_id]
            groups.append(dict(id=g.id, number=q.number, qtype=q.qtype, max_marks=q.max_marks,
                               label=g.label, size=len(members), incorrect=g.incorrect, members=members))

    return dict(
        quiz_id=quiz.id, title=quiz.title, kind=quiz.kind, strictness=quiz.strictness, finalized=quiz.finalized,
        max_total=sum(q.max_marks for q in quiz.questions),
        questions=[dict(number=q.number, qtype=q.qtype, text=q.text, max_marks=q.max_marks)
                   for q in quiz.questions],
        students=rows, groups=groups)
