"""Where the red pen goes on a scanned sheet or a photo.

The C engine reports where it found each page (a homography from the template
to the scan). Here the known template positions are mapped through it, so the
dashboard can draw ticks, crosses and the score on top of the real scan."""
import json
from pathlib import Path

from .layout import build_layout

score_spot = (1085, 160)   # top right of page 1, where a teacher writes the score


def geometry_path(sheet_pages: list[str]) -> Path:
    return Path(sheet_pages[0]).parent / "geometry.json"


def save_geometry(sheet_pages: list[str], pages: list[dict], answers: list[dict] | None = None) -> None:
    """answers is only given for photo quizzes: it holds where each answer is."""
    if answers and "x" in answers[0]:
        pages = {"sizes": [[p["w"], p["h"]] for p in pages],
                 "spots": {str(a["q"]): {"page": a["page"], "x": a["x"], "y": a["y"]} for a in answers}}
    try:
        geometry_path(sheet_pages).write_text(json.dumps(pages))
    except OSError:
        pass   # only the red pen drawing is lost, never the marks


def _to_scan(geometry: dict, u: float, v: float) -> list[float]:
    h = geometry["hm"]
    d = h[6] * u + h[7] * v + 1
    return [round((h[0] * u + h[1] * v + h[2]) / d, 1), round((h[3] * u + h[4] * v + h[5]) / d, 1)]


def _turn_needed(geometry: dict) -> int:
    """Degrees, anticlockwise, that bring a scanned page upright."""
    if not geometry["w"]:
        return 0
    (x0, y0), (x1, y1) = _to_scan(geometry, *score_spot), _to_scan(geometry, score_spot[0], score_spot[1] + 100)
    dx, dy = x1 - x0, y1 - y0   # where "down on the paper" points in the scan
    if abs(dy) >= abs(dx):
        return 0 if dy > 0 else 180
    return 90 if dx < 0 else 270


def _turned(at: list[float], w: int, h: int, turn: int) -> list[float]:
    x, y = at
    x, y = {0: (x, y), 90: (y, w - x), 180: (w - x, h - y), 270: (h - y, x)}[turn]
    return [round(x, 1), round(y, 1)]


def marked_photo(sheet_pages: list[str], questions: list[dict], answers: list[dict]) -> list[dict]:
    """A photo has no known boxes. The model says roughly where each answer is
    (0..1000); if it did not, only the score is written on the paper."""
    try:
        saved = json.loads(geometry_path(sheet_pages).read_text())
        sizes, spots = saved["sizes"], saved["spots"]
    except (OSError, ValueError, KeyError, TypeError):
        return []
    pages = [dict(w=w, h=h, turn=0, marks=[]) for w, h in sizes]
    for a in answers:
        spot = spots.get(str(a["number"]))
        if not spot or spot["x"] < 0 or not 0 <= spot["page"] < len(pages):
            continue
        page = pages[spot["page"]]
        verdict = ("review" if a["pending"] else "tick" if a["marks"] >= a["max_marks"]
                   else "cross" if a["marks"] <= 0 else "half")
        # just to the right of the answer, but always inside the picture
        x = min(spot["x"] / 1000 + 0.09, 0.95) * page["w"]
        page["marks"].append(dict(kind=verdict, at=[round(x, 1), round(spot["y"] / 1000 * page["h"], 1)],
                                  marks=a["marks"], max=a["max_marks"]))
    if pages:
        pages[0]["marks"].append(dict(
            kind="score", at=[round(pages[0]["w"] * 0.87, 1), round(pages[0]["w"] * 0.11, 1)],
            marks=round(sum(a["marks"] for a in answers), 2), max=sum(a["max_marks"] for a in answers)))
    return pages


def marked_sheet(sheet_pages: list[str], questions: list[dict], answers: list[dict]) -> list[dict]:
    """answers: number, text, marks, max_marks, pending.

    Positions are given for the page after it is turned upright by "turn"."""
    try:
        geometry = json.loads(geometry_path(sheet_pages).read_text())
    except (OSError, ValueError):
        return []
    boxes = {q["number"]: q for q in build_layout(questions)["questions"]}
    keys = {q["number"]: q.get("answer_key", "") for q in questions}
    pages = [dict(w=g["w"], h=g["h"], marks=[]) for g in geometry]

    for a in answers:
        box = boxes.get(a["number"])
        if box is None or box["page"] >= len(geometry) or not geometry[box["page"]]["w"]:
            continue
        g, out = geometry[box["page"]], pages[box["page"]]["marks"]
        verdict = ("review" if a["pending"] else "tick" if a["marks"] >= a["max_marks"]
                   else "cross" if a["marks"] <= 0 else "half")
        if box["qtype"] == "mcq":
            at = (box["x"] + (box["options"] - 1) * box["dx"] + 70, box["y"])
            for letter in str(a["text"]).split(","):
                i = "ABCDEFGH".find(letter)
                if 0 <= i < box["options"] and letter:
                    out.append(dict(kind="ring", at=_to_scan(g, box["x"] + i * box["dx"], box["y"])))
            right = "ABCDEFGH".find(str(keys[a["number"]]).strip().upper() or "?")
            if verdict == "cross" and 0 <= right < box["options"]:
                out.append(dict(kind="answer", at=_to_scan(g, box["x"] + right * box["dx"], box["y"])))
        elif box["qtype"] == "numeric":
            at = (box["x"] + box["w"] + 60, box["y"] + box["h"] / 2)
        else:
            at = (box["x"] + box["w"] + 46, box["y"] + 46)
        out.append(dict(kind=verdict, at=_to_scan(g, *at), marks=a["marks"], max=a["max_marks"]))

    if pages and geometry[0]["w"]:
        pages[0]["marks"].append(dict(
            kind="score", at=_to_scan(geometry[0], *score_spot),
            marks=round(sum(a["marks"] for a in answers), 2), max=sum(a["max_marks"] for a in answers)))

    for g, page in zip(geometry, pages):
        turn = page["turn"] = _turn_needed(g)
        for mark in page["marks"]:
            mark["at"] = _turned(mark["at"], g["w"], g["h"], turn)
        if turn in (90, 270):
            page["w"], page["h"] = g["h"], g["w"]
    return pages
