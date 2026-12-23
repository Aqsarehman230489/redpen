"""Turns uploaded PDFs and images into PPM pages for the C engines.
Only decoding happens here. All image processing is done in C / CUDA."""
import hashlib
from io import BytesIO
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image, ImageOps

from .. import config

try:                              # photos from iphones
    from pillow_heif import register_heif_opener
    register_heif_opener()
    _HEIF = {".heic", ".heif"}
except ImportError:
    _HEIF = set()

_IMAGE_TYPES = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"}


def decode_pages(data: bytes, filename: str) -> list[Image.Image]:
    suffix = Path(filename).suffix.lower()
    if len(data) > config.max_file_mb * 1024 * 1024:
        raise ValueError(f"{filename}: larger than {config.max_file_mb} MB")
    try:
        if suffix == ".pdf":
            doc = pdfium.PdfDocument(data)
            if len(doc) > config.max_pages_per_upload:
                raise ValueError(f"{filename}: more than {config.max_pages_per_upload} pages")
            pages = []
            for i in range(len(doc)):
                page = doc[i]
                scale = min(150 / 72, 2400 / max(page.get_size()))
                pages.append(page.render(scale=scale).to_pil().convert("RGB"))
            return pages
        if suffix in _IMAGE_TYPES | _HEIF:
            image = ImageOps.exif_transpose(Image.open(BytesIO(data))).convert("RGB")
            image.thumbnail((2400, 2400))
            return [image]
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"{filename}: could not read this file ({type(exc).__name__})") from exc
    raise ValueError(f"{filename}: only PDF, PNG, JPG, HEIC, TIFF, BMP or WEBP files are accepted")


def pdf_text(data: bytes) -> str | None:
    """The printed text of a typed PDF, page by page. None for a scan or a
    photo saved as PDF, which has no text layer and has to be looked at."""
    try:
        doc = pdfium.PdfDocument(data)
        if not 1 <= len(doc) <= 4:
            return None
        pages = [doc[i].get_textpage().get_text_range() for i in range(len(doc))]
    except Exception:
        return None
    if any(sum(ch.isalpha() for ch in page) < 40 for page in pages):
        return None
    tidy = ["\n".join(" ".join(line.split()) for line in page.splitlines() if line.strip()) for page in pages]
    return "\n\n".join(tidy)


def split_into_sheets(data: bytes, filename: str, pages_per_sheet: int) -> list[tuple[str, str, list]]:
    """One file is one student. A class PDF with many students is cut every
    `pages_per_sheet` pages. Returns (name, digest, pages) tuples."""
    pages = decode_pages(data, filename)
    if len(pages) % pages_per_sheet:
        raise ValueError(f"{filename}: has {len(pages)} page(s) but each answer sheet has {pages_per_sheet}")
    digest = hashlib.sha256(data).hexdigest()
    count = len(pages) // pages_per_sheet
    out = []
    for i in range(count):
        name = filename if count == 1 else f"{Path(filename).stem} #{i + 1}{Path(filename).suffix}"
        out.append((name, f"{digest}:{i}", pages[i * pages_per_sheet:(i + 1) * pages_per_sheet]))
    return out


def photo_sheets(files: list[tuple[str, bytes]], together: bool) -> tuple[list, list[str]]:
    """Photos of ordinary papers. Normally every file is one student. With
    together=True all the files are the pages of one student, in name order."""
    decoded, errors = [], []
    for filename, data in files:
        try:
            decoded.append((filename, data, decode_pages(data, filename)))
        except ValueError as exc:
            errors.append(str(exc))
    if together and decoded:
        if errors:
            return [], errors + ["Nothing was added, so that no student gets half a paper"]
        decoded.sort(key=lambda item: item[0])
        digest = hashlib.sha256()
        for _, data, _ in decoded:
            digest.update(hashlib.sha256(data).digest())
        pages = [p for _, _, found in decoded for p in found]
        decoded = [(decoded[0][0], None, pages)]
    out = []
    for filename, data, pages in decoded:
        if len(pages) > 4:
            errors.append(f"{filename}: one student can have at most 4 pages, this has {len(pages)}")
            continue
        key = hashlib.sha256(data).hexdigest() if data is not None else digest.hexdigest()
        out.append((filename, f"{key}:0", pages))
    return out, errors


def save_pages(pages: list[Image.Image], folder: Path) -> list[str]:
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for i, image in enumerate(pages):
        path = folder / f"page{i + 1}.ppm"
        image.save(path, "PPM")
        paths.append(str(path))
    return paths
