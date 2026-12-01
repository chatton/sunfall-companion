"""Reproduce the v1.0 PDF layout from each player's original file.

The edition maps carry only offsets into the PDF's extracted text, whitespace,
internal link numbers and file digests. The PDFs provide every visible character.
"""
import gzip
import hashlib
import json
import re
import subprocess
from pathlib import Path

from pypdf import PdfReader

from build_catalog import compile_catalog
from build_reader import compile_books, native_choices, split_book


ROOT = Path(__file__).resolve().parents[1]
TOKEN = re.compile(r"\s+|\S+")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def extract_pages(path):
    with path.open("rb") as stream:
        reader = PdfReader(stream)
        return ["".join((page.extract_text() or "").split()) for page in reader.pages]


def project_layout(reference, extracted):
    """Record where to copy each non-whitespace run from the user-supplied PDF."""
    source = "".join(extracted)
    characters = {}
    for index, character in enumerate(source):
        characters.setdefault(character, index)
    global_offsets = {}
    offset = 0
    layouts = []
    for index, page in enumerate(reference):
        page_source = extracted[index] if index < len(extracted) else ""
        position = 0
        layout = []
        for match in TOKEN.finditer(page):
            token = match[0]
            if token.isspace():
                layout.append(token)
                continue
            start = page_source.find(token, position)
            if start < 0:
                start = page_source.find(token)
            if start >= 0:
                layout.append([offset + start, len(token)])
                position = start + len(token)
                continue
            if token not in global_offsets:
                global_offsets[token] = source.find(token)
            start = global_offsets[token]
            if start >= 0:
                layout.append([start, len(token)])
                continue
            for character in token:
                layout.append([characters[character], 1])
        layouts.append(layout)
        offset += len(page_source)
    return layouts


def restore_pages(layouts, extracted):
    source = "".join(extracted)
    return ["".join(part if isinstance(part, str) else source[part[0]:part[0] + part[1]]
                    for part in page) for page in layouts]


def read_map(directory, book):
    with gzip.open(directory / f"{book}.map", "rt", encoding="utf-8") as stream:
        return json.load(stream)


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def build(pdf_dir, maps_dir, output_dir):
    """Android entry point. The caller publishes this output only after success."""
    pdf_dir, maps_dir, output_dir = map(Path, (pdf_dir, maps_dir, output_dir))
    books = []
    annotations = {}
    for book in range(1, 5):
        pdf = pdf_dir / f"{book}.pdf"
        edition = read_map(maps_dir, book)
        if digest(pdf) != edition["pdf"]:
            raise ValueError(f"Book {book}: choose the original English v1.0 PDF.")
        pages = restore_pages(edition["layout"], extract_pages(pdf))
        if hashlib.sha256("\f".join(pages).encode()).hexdigest() != edition["text"]:
            raise ValueError(f"Book {book}: extracted text did not match the edition.")
        books.append((pdf, pages))
        annotations[book] = {int(entry): choices for entry, choices in edition["links"].items()}
    write_json(output_dir / "catalog.json", compile_catalog(books))
    write_json(output_dir / "game.json", compile_books(books, lambda _pdf, number, _entries: annotations[number]))


def generate_maps():
    destination = ROOT / "app/src/main/assets/book-layout"
    destination.mkdir(exist_ok=True)
    checksums = []
    for book in range(1, 5):
        pdf, = (ROOT / "books").glob(f"Sunfall_-_Book_{book}_-_Final_1.0.pdf")
        text = subprocess.check_output(["pdftotext", "-layout", str(pdf), "-"], text=True)
        pages = text.split("\f")
        extracted = extract_pages(pdf)
        layout = project_layout(pages, extracted)
        if restore_pages(layout, extracted) != pages:
            raise ValueError(f"Book {book}: layout projection changed the text.")
        entries, _, _ = split_book(pages, book)
        checksum = digest(pdf)
        checksums.append(checksum)
        edition = dict(pdf=checksum, text=hashlib.sha256(text.encode()).hexdigest(),
                       layout=layout, links=native_choices(pdf, book, entries))
        encoded = json.dumps(edition, ensure_ascii=False, separators=(",", ":")).encode()
        (destination / f"{book}.map").write_bytes(gzip.compress(encoded, mtime=0))
        print(f"Book {book}: {len(entries)} entries verified", flush=True)
    write_json(destination / "sha256.json", checksums)


if __name__ == "__main__":
    generate_maps()
