"""Creates the sample quiz: template PDF, answer key CSV and "scanned" sheets.

The sheets are computer generated (typed fonts, small rotation, noise). They are
for testing and demonstration only, they are not real handwriting.

usage: python scripts/make_samples.py
"""
import csv
import json
import random
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

root_dir = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root_dir / "backend"))
from app.services import layout as tpl  # noqa: E402

out_dir = root_dir / "sample_data"
quiz_title = "Sample quiz: Parallel Computing basics"

sample_questions = [
    dict(number=1, qtype="mcq", max_marks=1, options=4, answer_key="B", keywords="", tolerance=0,
         text="Which MPI call gives the rank of a process?  A) MPI_Comm_size  B) MPI_Comm_rank  C) MPI_Init  D) MPI_Bcast"),
    dict(number=2, qtype="mcq", max_marks=1, options=4, answer_key="B", keywords="", tolerance=0,
         text="Which OpenMP schedule gives a chunk to whichever thread is free?  A) static  B) dynamic  C) auto  D) none"),
    dict(number=3, qtype="mcq", max_marks=1, options=4, answer_key="C", keywords="", tolerance=0,
         text="Which CUDA call copies data between host and device?  A) cudaMalloc  B) cudaFree  C) cudaMemcpy  D) cudaSetDevice"),
    dict(number=4, qtype="numeric", max_marks=2, answer_key="3", keywords="", tolerance=0.01,
         text="A program takes 120 s on 1 core and 40 s on 4 cores. What is the speedup?"),
    dict(number=5, qtype="numeric", max_marks=2, answer_key="4", keywords="", tolerance=0.01,
         text="25% of a program is serial. What is the maximum speedup by Amdahl's law?"),
    dict(number=6, qtype="numeric", max_marks=2, answer_key="0.75", keywords="", tolerance=0.005,
         text="The speedup on 8 processors is 6. What is the efficiency?"),
    dict(number=7, qtype="short", max_marks=4, tolerance=0, text="What is a race condition?",
         answer_key="A race condition happens when two or more threads access shared data at the same time and at least one writes, so the result depends on the order of execution.",
         keywords="two or more threads|multiple threads|several threads, shared data|shared variable|shared memory, write|modify|update, order|timing|interleaving"),
    dict(number=8, qtype="short", max_marks=4, tolerance=0, text="What is the difference between a thread and a process?",
         answer_key="Threads of one process share the same address space, while each process has its own separate memory.",
         keywords="thread+share, process+separate, address space|memory"),
]

race_good = "A race condition is when two or more threads access shared data at the same time and one of them writes, so the result depends on the order of execution."
race_ok = "Multiple threads update a shared variable together and the final value changes with timing."
race_weak = "It is when threads run at the same time."
race_wrong = "A race condition is when threads compete to see which one finishes first."
proc_good = "Threads share the same address space of a process but each process has its own separate memory."
proc_ok = "Threads use common memory, processes have their own memory."
proc_weak = "A thread is smaller and faster than a process."
proc_wrong = "Threads have separate memory and processes share memory."

# name, roll, answers for q1..q8, font number, rotation in degrees
sample_students = [
    ("ALI RAZA", "230101", ["B", "B", "C", "3", "4", "0.75", race_good, proc_good], 0, 0.6),
    ("SARA KHAN", "230102", ["B", "B", "C", "3.0", "4", "75%", race_ok, proc_ok], 1, -0.9),
    ("USMAN TARIQ", "230103", ["A", "B", "C", "3", "25", "0.75", race_wrong, proc_weak], 0, 1.2),
    ("HINA MALIK", "230104", ["B", "A", "C", "80", "4", "6/8", race_good, proc_ok], 2, -0.4),
    ("BILAL AHMED", "230105", ["B", "B", "B", "3", "0.25", "0.75", race_wrong, proc_wrong], 0, 180.5),
    ("MARIAM NOOR", "230106", ["B", "B", "C", "3", "4", "1.33", race_ok, proc_good], 1, 0.9),
    ("HAMZA SHEIKH", "230107", ["C", "A", "A", "80", "25", "", "", proc_wrong], 0, -1.1),
    ("ZAINAB ALI", "230108", ["B", "B", "C", "3", "4", "0.75", race_good, proc_good], 2, 0.2),
    ("AHMED FAROOQ", "230109", ["B", "B,C", "C", "3", "4", "0.75", race_wrong, proc_weak], 0, -0.7),
    ("FATIMA IQBAL", "230110", ["B", "B", "C", "", "4", "0.75", race_weak, proc_ok], 1, 1.4),
    ("OMAR SIDDIQUI", "230111", ["D", "B", "C", "3", "4", "0.57", race_ok, proc_weak], 0, -1.3),
    ("AYESHA JAVED", "230112", ["B", "B", "C", "3", "4", "0.75", race_ok, proc_good], 0, 0.5),
]

_FONTS = [
    ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "C:/Windows/Fonts/verdana.ttf"],
    ["/usr/share/fonts/truetype/google-fonts/ofl/opensans/OpenSans[wdth,wght].ttf",
     "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf", "C:/Windows/Fonts/arial.ttf"],
    ["/usr/share/fonts/truetype/google-fonts/ofl/comicrelief/ComicRelief-Regular.ttf",
     "C:/Windows/Fonts/comic.ttf"],
]


def hand_font(kind: int, size: int):
    for path in _FONTS[kind]:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return tpl.font(size)


def fill_sheet(blank, layout, name, roll, answers, kind):
    pages = [p.copy() for p in blank]
    draws = [ImageDraw.Draw(p) for p in pages]
    n, r = layout["name"], layout["roll"]
    ink = 25
    draws[0].text((n["x"] + 24, n["y"] + n["h"] // 2), name, font=hand_font(kind, 36), fill=ink, anchor="lm")
    for c, digit in enumerate(roll):
        cx, cy = r["x"] + c * r["dx"], r["y"] + int(digit) * r["dy"]
        draws[0].ellipse([cx - 11, cy - 11, cx + 11, cy + 11], fill=ink)
    for box, value in zip(layout["questions"], answers):
        d = draws[box["page"]]
        if box["qtype"] == "mcq":
            for letter in filter(None, value.split(",")):
                cx, cy = box["x"] + "ABCDEFGH".index(letter) * box["dx"], box["y"]
                d.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], fill=ink)
        elif box["qtype"] == "numeric" and value:
            d.text((box["x"] + 30, box["y"] + box["h"] // 2), value, font=hand_font(kind, 40), fill=ink, anchor="lm")
        elif value:
            fnt = hand_font(kind, 32)
            for i, line in enumerate(tpl.wrap(value, fnt, box["w"] - 60)):
                d.text((box["x"] + 28, box["y"] + 26 + i * 48), line, font=fnt, fill=ink)
    return pages


def scan(page: Image.Image, angle: float, seed: int) -> Image.Image:
    """Imitates a scanner: tilt, a little perspective, blur and noise."""
    rng = np.random.default_rng(seed)
    a = np.array(page)
    h, w = a.shape
    if angle > 90:
        a = cv2.rotate(a, cv2.ROTATE_180)
        angle -= 180
    a = cv2.warpAffine(a, cv2.getRotationMatrix2D((w / 2, h / 2), angle, 0.985), (w, h), borderValue=255)
    jitter = rng.uniform(-7, 7, size=(4, 2)).astype(np.float32)
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    a = cv2.warpPerspective(a, cv2.getPerspectiveTransform(src, src + jitter), (w, h), borderValue=255)
    a = cv2.GaussianBlur(a, (3, 3), 0.6)
    noisy = a.astype(np.int16) + rng.normal(0, 5, a.shape).astype(np.int16)
    noisy = np.where(noisy > 245, 250, noisy - 4)  # paper is not pure white
    return Image.fromarray(np.clip(noisy, 0, 255).astype(np.uint8))


def main():
    random.seed(7)
    out_dir.mkdir(exist_ok=True)
    sheets_dir = out_dir / "sheets"
    sheets_dir.mkdir(exist_ok=True)
    layout = tpl.build_layout(sample_questions)
    tpl.save_template_pdf(quiz_title, layout, out_dir / "answer_sheet_template.pdf")
    blank = tpl.render_template(quiz_title, layout)

    with open(out_dir / "answer_key.csv", "w", newline="", encoding="utf-8") as f:
        fields = ["number", "type", "max_marks", "question", "answer", "keywords", "tolerance", "options"]
        w = csv.writer(f)
        w.writerow(fields)
        for q in sample_questions:
            w.writerow([q["number"], q["qtype"], q["max_marks"], q["text"], q["answer_key"],
                        q["keywords"], q["tolerance"], q.get("options", "")])
    (out_dir / "quiz.json").write_text(json.dumps(dict(title=quiz_title, questions=sample_questions), indent=2), encoding="utf-8")

    paper = Image.new("L", (1240, 1754), 255)
    d = ImageDraw.Draw(paper)
    d.text((620, 100), quiz_title, font=tpl.font(32, True), fill=0, anchor="mm")
    y = 180
    for q in sample_questions:
        for line in tpl.wrap(f"Q{q['number']}. [{q['max_marks']}] {q['text']}", tpl.font(24), 1040):
            d.text((100, y), line, font=tpl.font(24), fill=0)
            y += 36
        y += 24
    paper.save(out_dir / "question_paper.pdf", "PDF", resolution=150.0)

    for i, (name, roll, answers, kind, angle) in enumerate(sample_students):
        filled = fill_sheet(blank, layout, name, roll, answers, kind)
        scans = [scan(p, angle, 100 + i * 10 + k) for k, p in enumerate(filled)]
        stem = f"{roll}_{name.title().replace(' ', '_')}"
        if len(scans) == 1:
            scans[0].save(sheets_dir / f"{stem}.png")
        else:
            scans[0].save(sheets_dir / f"{stem}.pdf", "PDF", resolution=150.0, save_all=True,
                          append_images=scans[1:])
    print(f"wrote {len(sample_students)} sheets with {layout['npages']} page(s) each to {sheets_dir}")


if __name__ == "__main__":
    main()
