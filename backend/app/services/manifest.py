"""Writes the tab separated job file that every C engine reads."""
from pathlib import Path

_TYPES = {"mcq": "mcq", "numeric": "num", "short": "short"}


def _clean(value, limit: int = 1000) -> str:
    text = " ".join(str(value if value is not None else "").split())
    return text.encode("utf-8")[:limit].decode("utf-8", "ignore")


def _question_row(q: dict, box: dict | None) -> list:
    box = box or dict(page=0, x=0, y=0, w=0, h=0, dx=0, radius=0, options=q.get("options", 4))
    return ["q", q["number"], _TYPES[q["qtype"]], q["max_marks"], box["page"], box["x"], box["y"],
            box["w"], box["h"], box["dx"], box["radius"], box["options"], q.get("tolerance") or 0,
            _clean(q["answer_key"]), _clean(q.get("keywords", ""))]


def _save(path: Path, rows: list, sheets: list[dict]) -> Path:
    for s in sheets:
        rows.append(["sheet", s["id"], len(s["pages"]), *s["pages"]])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join("\t".join(str(c) for c in row) + "\n" for row in rows), encoding="utf-8")
    return path


def write_manifest(path: Path, strictness: str, layout: dict, questions: list[dict],
                   sheets: list[dict]) -> Path:
    """questions: number, qtype, max_marks, answer_key, keywords, tolerance.
    sheets: id and pages (list of PPM/PGM paths)."""
    keys = {q["number"]: q for q in questions}
    r, n = layout["roll"], layout["name"]
    rows = [
        ["strictness", strictness],
        ["page", layout["page_w"], layout["page_h"], layout["npages"]],
        ["roll", r["page"], r["x"], r["y"], r["dx"], r["dy"], r["digits"], r["radius"]],
        ["name", n["page"], n["x"], n["y"], n["w"], n["h"]],
    ]
    rows += [_question_row(keys[box["number"]], dict(box)) for box in layout["questions"]]
    return _save(path, rows, sheets)


def write_photo_manifest(path: Path, strictness: str, model: dict, questions: list[dict],
                         sheets: list[dict]) -> Path:
    """Photos of ordinary papers: no box positions, but which model reads them
    and the text of each question. The API key is never written here."""
    rows = [["kind", "photo"], ["strictness", strictness],
            ["ai", _clean(model["provider"]), _clean(model["url"], 250), _clean(model["model"], 120)]]
    rows += [_question_row(q, None) + [_clean(q.get("text", ""))] for q in questions]
    return _save(path, rows, sheets)
