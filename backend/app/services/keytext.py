"""Reads a typed answer key straight from the text of a PDF, with no model.

It only answers when the paper is clear: numbered questions and an answer
for every one of them, either under each question ("Answer: B") or in an
answer key at the end ("1. B  2. C"). Anything less returns None and the
pre trained model reads the paper instead."""
import re

_question = re.compile(r"^(?:q(?:uestion)?\s*(?:no\.?\s*)?)?(\d{1,2})\s*[.):\-]\s*(.*)$", re.I)
_answer = re.compile(r"^(?:correct\s+answer|answer|ans|key)\s*[:.\-=]\s*(.+)$", re.I)
_key_heading = re.compile(r"^(?:answer\s*key|answers|solutions?|key)\b\s*[:.\-]?\s*(.*)$", re.I)
_key_pair = re.compile(r"(?<![\w.])(\d{1,2})\s*[.):\-=]\s*\(?([A-Ha-h]|-?\d+(?:\.\d+)?)\)?(?=[\s,;]|$)")
_option = re.compile(r"(?:^|\s)\(?([A-Ha-h])[.)]\s+")
_marks = re.compile(r"[(\[]\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)\s*[)\]]", re.I)
_number = re.compile(r"^-?\d+(?:\.\d+)?$")


def starts_question(line: str) -> bool:
    return bool(_question.match(line))


def _options_in(line: str) -> list[str]:
    """Choice letters on a line such as "A) cat  B) dog" or "(c) fish"."""
    if not _option.match(line):
        return []
    return [m.group(1).upper() for m in _option.finditer(line)]


def parse(text: str) -> list[dict] | None:
    questions: list[dict] = []
    key: dict[int, str] = {}
    in_key = False
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        heading = _key_heading.match(line)
        if heading and not _question.match(line) and not _answer.match(line):
            in_key = True
            line = heading.group(1)
        if in_key:
            for number, value in _key_pair.findall(line):
                key[int(number)] = value
            continue
        answer = _answer.match(line)
        if answer and questions:
            questions[-1]["answer"] = answer.group(1).strip()
            continue
        start = _question.match(line)
        if start and (not questions or int(start.group(1)) > questions[-1]["number"]):
            text_part = start.group(2)
            marks = _marks.search(text_part)
            questions.append({"number": int(start.group(1)), "text": _marks.sub("", text_part).strip(),
                              "letters": [], "marks": float(marks.group(1)) if marks else 1, "answer": ""})
            continue
        if not questions:
            continue
        letters = _options_in(line)
        if letters:
            questions[-1]["letters"] += letters
        elif not questions[-1]["letters"]:
            questions[-1]["text"] = f"{questions[-1]['text']} {line}".strip()
            marks = _marks.search(line)
            if marks:
                questions[-1]["marks"] = float(marks.group(1))
                questions[-1]["text"] = _marks.sub("", questions[-1]["text"]).strip()

    if not questions:
        return None
    out = []
    for q in questions:
        answer = q["answer"] or key.get(q["number"], "")
        if not any(ch.isalnum() for ch in answer):     # missing, or a blank line for students
            return None
        letters = sorted(set(q["letters"]))
        if letters:
            letter = answer.upper().strip("().: ")[:1]
            if letter not in letters:
                return None
            out.append(dict(number=q["number"], type="mcq", text=q["text"], options=max(2, len(letters)),
                            marks=q["marks"], answer=letter, keywords=""))
        elif _number.match(answer.replace(",", "")):
            out.append(dict(number=q["number"], type="numeric", text=q["text"], options=4,
                            marks=q["marks"], answer=answer.replace(",", ""), keywords=""))
        else:
            out.append(dict(number=q["number"], type="short", text=q["text"], options=4,
                            marks=q["marks"], answer=answer, keywords=""))
    return out
