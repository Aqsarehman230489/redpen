"""The answer sheet template.

One function decides where every box and bubble goes. The same numbers are used
to draw the printable sheet and to tell the C engines where to look, so the two
can never drift apart. The page is A4 at 150 DPI (1240 x 1754).
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PAGE_W, PAGE_H = 1240, 1754
corner_marks = [(60, 60), (1180, 60), (1180, 1694), (60, 1694)]  # must match align.c
orient_mark = (140, 60)
roll_grid = dict(page=0, x=860, y=226, dx=48, dy=36, digits=6, radius=13)
name_box = dict(page=0, x=100, y=214, w=640, h=84)
MCQ_X, MCQ_DX, MCQ_R = 160, 100, 14
page_bottom = 1640

_FONT_DIRS = [
    "/usr/share/fonts/truetype/dejavu",
    "/usr/share/fonts/dejavu",
    "C:/Windows/Fonts",
    "/Library/Fonts",
]


def font(size: int, bold: bool = False) -> ImageFont.ImageFont:
    names = ["DejaVuSans-Bold.ttf", "arialbd.ttf"] if bold else ["DejaVuSans.ttf", "arial.ttf"]
    for folder in _FONT_DIRS:
        for name in names:
            path = Path(folder) / name
            if path.exists():
                return ImageFont.truetype(str(path), size)
    return ImageFont.load_default(size)


def wrap(text: str, fnt, width: int) -> list[str]:
    lines: list[str] = []
    for para in str(text).split("\n"):
        line = ""
        for word in para.split():
            trial = f"{line} {word}".strip()
            if fnt.getlength(trial) <= width or not line:
                line = trial
            else:
                lines.append(line)
                line = word
        lines.append(line)
    return lines


def build_layout(questions: list[dict]) -> dict:
    """questions: dicts with number, qtype, text, max_marks, options."""
    label_font = font(22)
    page, y = 0, 610
    placed = []
    for q in questions:
        lines = wrap(f"Q{q['number']}. ({q['max_marks']:g} marks)  {q['text']}", label_font, 1040)[:8]
        label_h = 30 * len(lines) + 8
        qtype = q["qtype"]
        body_h = {"mcq": 46, "numeric": 84, "short": 230}[qtype]
        if y + label_h + body_h > page_bottom:
            page, y = page + 1, 150
        item = dict(number=q["number"], qtype=qtype, page=page, label_y=y, lines=lines,
                    x=0, y=0, w=0, h=0, dx=0, radius=0, options=0)
        top = y + label_h
        if qtype == "mcq":
            item.update(x=MCQ_X, y=top + 22, dx=MCQ_DX, radius=MCQ_R, options=int(q.get("options") or 4))
        elif qtype == "numeric":
            item.update(x=100, y=top, w=420, h=84)
        else:
            item.update(x=100, y=top, w=1040, h=230)
        placed.append(item)
        y = top + body_h + 30
    npages = page + 1
    if npages > 4:
        raise ValueError("The quiz needs more than 4 answer pages. Remove or shorten some questions.")
    return dict(page_w=PAGE_W, page_h=PAGE_H, npages=npages, roll=dict(roll_grid), name=dict(name_box),
                questions=placed)


def _square(d: ImageDraw.ImageDraw, centre, size):
    cx, cy = centre
    d.rectangle([cx - size // 2, cy - size // 2, cx + size // 2 - 1, cy + size // 2 - 1], fill=0)


def _circle(d: ImageDraw.ImageDraw, cx, cy, r, fill=None):
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=0, width=2, fill=fill)


def render_template(title: str, layout: dict) -> list[Image.Image]:
    pages = []
    for p in range(layout["npages"]):
        img = Image.new("L", (PAGE_W, PAGE_H), 255)
        d = ImageDraw.Draw(img)
        for m in corner_marks:
            _square(d, m, 40)
        _square(d, orient_mark, 22)
        d.text((620, 60), "RedPen answer sheet", font=font(24, True), fill=0, anchor="mm")
        d.text((620, 120), title[:60], font=font(30, True), fill=0, anchor="mm")
        d.text((620, 1694), f"page {p + 1} of {layout['npages']}", font=font(18), fill=0, anchor="mm")

        if p == 0:
            n = layout["name"]
            d.text((n["x"], n["y"] - 34), "Name (block letters)", font=font(22, True), fill=0)
            d.rectangle([n["x"], n["y"], n["x"] + n["w"], n["y"] + n["h"]], outline=0, width=3)
            tips = [
                "Fill bubbles fully with a dark pen.",
                "Write one answer inside each box. Do not cross the border.",
                "Do not draw on the black squares.",
                "Shade one digit of your roll number in every column.",
            ]
            for i, tip in enumerate(tips):
                d.text((100, 350 + i * 40), f"-  {tip}", font=font(21), fill=0)
            r = layout["roll"]
            d.text((r["x"] - 20, r["y"] - 50), "Roll number", font=font(22, True), fill=0)
            for v in range(10):
                d.text((r["x"] - 36, r["y"] + v * r["dy"]), str(v), font=font(18), fill=0, anchor="mm")
                for c in range(r["digits"]):
                    _circle(d, r["x"] + c * r["dx"], r["y"] + v * r["dy"], r["radius"])

        for q in layout["questions"]:
            if q["page"] != p:
                continue
            for i, line in enumerate(q["lines"]):
                d.text((100, q["label_y"] + i * 30), line, font=font(22), fill=0)
            if q["qtype"] == "mcq":
                for i in range(q["options"]):
                    cx = q["x"] + i * q["dx"]
                    d.text((cx - 36, q["y"]), "ABCDEFGH"[i], font=font(22, True), fill=0, anchor="mm")
                    _circle(d, cx, q["y"], q["radius"])
            else:
                d.rectangle([q["x"], q["y"], q["x"] + q["w"], q["y"] + q["h"]], outline=0, width=3)
        pages.append(img)
    return pages


def save_template_pdf(title: str, layout: dict, path: Path) -> None:
    pages = render_template(title, layout)
    path.parent.mkdir(parents=True, exist_ok=True)
    pages[0].save(path, "PDF", resolution=150.0, save_all=True, append_images=pages[1:])
