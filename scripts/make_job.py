"""Makes a job file from the sample sheets, so every engine can be run by hand.

usage: python3 scripts/make_job.py [normal|strict|lenient]
then:  ./engine/bin/rp_openmp --manifest data/cli/job.txt --threads 4
"""
import json
import sys
from pathlib import Path

root_dir = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root_dir / "backend"))
from app.services import documents, layout, manifest  # noqa: E402


def main() -> None:
    strictness = sys.argv[1] if len(sys.argv) > 1 else "normal"
    if strictness not in ("strict", "normal", "lenient"):
        sys.exit("strictness must be strict, normal or lenient")
    quiz = json.loads((root_dir / "sample_data" / "quiz.json").read_text())
    sheet_layout = layout.build_layout(quiz["questions"])
    out_dir = root_dir / "data" / "cli"
    sheets = []
    for number, pdf in enumerate(sorted((root_dir / "sample_data" / "sheets").glob("*.pdf")), 1):
        pages = documents.decode_pages(pdf.read_bytes(), pdf.name)
        sheets.append({"id": number, "pages": documents.save_pages(pages, out_dir / f"sheet{number}")})
    path = manifest.write_manifest(out_dir / "job.txt", strictness, sheet_layout, quiz["questions"], sheets)
    print(f"wrote {path.relative_to(root_dir)} with {len(sheets)} sheets")


if __name__ == "__main__":
    main()
