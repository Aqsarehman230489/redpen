"""Groups similar written answers so the teacher can review them together.

TF-IDF over words, word pairs and letter groups, then average-link clustering
on cosine distance. This is lexical similarity, so every group lists all of its
answers for the teacher to read before giving marks to the whole group."""
import re
from collections import defaultdict

import numpy as np
from sklearn.cluster import AgglomerativeClustering
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.pipeline import make_union
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..models import ExtractedAnswer, Question, Result, SimilarityGroup

group_distance = 0.3


def _normalise(text: str) -> str:
    return re.sub(r"\s+", " ", text.lower()).strip(" .")


def cluster_texts(texts: list[str]) -> list[list[int]]:
    """Returns groups of indexes."""
    cleaned = [_normalise(t) for t in texts]
    if len(cleaned) < 2:
        return [[i] for i in range(len(cleaned))]
    vectoriser = make_union(
        TfidfVectorizer(ngram_range=(1, 2), token_pattern=r"(?u)\b\w+\b"),
        TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 4)),
    )
    matrix = vectoriser.fit_transform(cleaned).toarray()
    matrix /= np.maximum(np.linalg.norm(matrix, axis=1, keepdims=True), 1e-9)
    model = AgglomerativeClustering(n_clusters=None, metric="cosine", linkage="average",
                                    distance_threshold=group_distance)
    groups = defaultdict(list)
    for index, label in enumerate(model.fit_predict(matrix)):
        groups[label].append(index)
    return sorted(groups.values(), key=len, reverse=True)


def rebuild_groups(db: Session, quiz_id: int) -> None:
    db.execute(delete(SimilarityGroup).where(SimilarityGroup.quiz_id == quiz_id))
    for question in db.scalars(select(Question).where(Question.quiz_id == quiz_id, Question.qtype != "mcq")):
        answers = list(db.scalars(
            select(ExtractedAnswer)
            .join(Result, Result.sheet_id == ExtractedAnswer.sheet_id)
            .where(ExtractedAnswer.question_id == question.id, ExtractedAnswer.text != "", Result.ok)
            .order_by(ExtractedAnswer.id)))
        if not answers:
            continue
        if question.qtype == "numeric":       # numbers group by exact written value
            buckets = defaultdict(list)
            for i, a in enumerate(answers):
                buckets[_normalise(a.text).replace(" ", "")].append(i)
            groups = sorted(buckets.values(), key=len, reverse=True)
        else:
            groups = cluster_texts([a.text for a in answers])
        for members in groups:
            chosen = [answers[i] for i in members]
            average = sum(a.marks for a in chosen) / len(chosen)
            db.add(SimilarityGroup(
                quiz_id=quiz_id, question_id=question.id, label=chosen[0].text[:300], size=len(chosen),
                incorrect=average < question.max_marks / 2, answer_ids=[a.id for a in chosen]))
