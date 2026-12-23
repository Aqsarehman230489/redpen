"""Excel and CSV export."""
import csv
import io

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter


def _safe(value):
    """A student answer that starts with = + - @ must not run as a formula."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def summary_rows(data: dict) -> list[list]:
    questions = data["questions"]
    header = ["Roll no", "Name", *[f"Q{q['number']} ({q['max_marks']:g})" for q in questions],
              "Total", "Out of", "Percent", "Flagged, not looked at", "Sheet file"]
    rows = [header]
    for s in data["students"]:
        marks = {a["number"]: a["marks"] for a in s["answers"]}
        rows.append([
            s["roll"], s["name"], *[marks.get(q["number"], "") for q in questions],
            s["total"] if s["ok"] else "", data["max_total"],
            round(100 * s["total"] / data["max_total"], 1) if s["ok"] and data["max_total"] else "",
            s["pending_review"] if s["ok"] else f"not processed: {s['error']}", s["filename"],
        ])
    return rows


def to_csv(data: dict) -> bytes:
    out = io.StringIO()
    writer = csv.writer(out)
    for row in summary_rows(data):
        writer.writerow([_safe(v) for v in row])
    return out.getvalue().encode("utf-8-sig")


def _sheet(ws, rows: list[list], widths: dict[int, int] | None = None) -> None:
    for row in rows:
        ws.append([_safe(v) for v in row])
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="2E3A8C")
        cell.alignment = Alignment(wrap_text=True, vertical="center")
    ws.freeze_panes = "A2"
    for i in range(1, len(rows[0]) + 1):
        ws.column_dimensions[get_column_letter(i)].width = (widths or {}).get(i, 14)


def to_xlsx(data: dict) -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Results"
    _sheet(ws, summary_rows(data), {2: 24})
    photo = data["kind"] == "photo"     # a model reports sure or unsure, not a percentage
    detail = [["Roll no", "Name", "Question", "Student answer", "Model answer",
               "AI score %" if photo else "Similarity %", "AI reading" if photo else "Reading confidence %",
               "Suggested", "Final", "Max", "Needs review", "Explanation"]]
    for s in data["students"]:
        for a in s["answers"]:
            detail.append([s["roll"], s["name"], a["number"], a["text"], a["model_answer"],
                           round(a["similarity"] * 100),
                           ("sure" if a["confidence"] >= 65 else "unsure") if photo else round(a["confidence"]),
                           a["suggested_marks"],
                           a["marks"], a["max_marks"], "yes" if a["pending"] else "", a["explanation"]])
    _sheet(wb.create_sheet("Answers"), detail, {4: 60, 5: 60, 12: 50})
    groups = [["Question", "Students", "Mostly wrong", "Sample answer", "Names"]]
    for g in data["groups"]:
        groups.append([g["number"], g["size"], "yes" if g["incorrect"] else "", g["label"],
                       ", ".join(m["name"] or m["roll"] for m in g["members"])])
    _sheet(wb.create_sheet("Answer groups"), groups, {4: 70, 5: 60})
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()
