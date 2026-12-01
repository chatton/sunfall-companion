"""Compare offline import output with the desktop extraction for the local PDFs."""
import json
import sys
import tempfile
from pathlib import Path

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from import_books import ROOT, build, extract_pages, project_layout, restore_pages


def fixture(name):
    text = (ROOT / "app/src/main/assets" / f"{name}.js").read_text(encoding="utf-8").strip()
    return json.loads(text.split(" = ", 1)[1].removesuffix(";"))


def test_synthetic():
    with tempfile.TemporaryDirectory() as temporary:
        path = Path(temporary) / "fixture.pdf"
        writer = PdfWriter()
        page = writer.add_blank_page(612, 792)
        font = DictionaryObject({
            NameObject("/Type"): NameObject("/Font"),
            NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/Helvetica"),
        })
        page[NameObject("/Resources")][NameObject("/Font")] = DictionaryObject({
            NameObject("/F1"): font,
        })
        stream = DecodedStreamObject()
        stream.set_data(b"BT /F1 14 Tf 50 700 Td (First row) Tj 0 -25 Td (Second row) Tj ET")
        page.replace_contents(stream)
        writer.write(path)
        extracted = extract_pages(path)
        assert extracted == ["FirstrowSecondrow"]
        expected = ["          Second row\n\n  First row\n"]
        layout = project_layout(expected, extracted)
        assert restore_pages(layout, extracted) == expected
        assert all(not isinstance(value, str) or value.isspace() for value in layout[0])
    print("Synthetic PDF extraction and text-free layout projection passed.")


def main():
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary)
        for book in range(1, 5):
            source, = (ROOT / "books").glob(f"Sunfall_-_Book_{book}_-_Final_1.0.pdf")
            (root / f"{book}.pdf").symlink_to(source)
        build(root, ROOT / "app/src/main/assets/book-layout", root)
        expected = fixture("catalog")
        expected.pop("statusIcons")
        assert json.loads((root / "catalog.json").read_text(encoding="utf-8")) == expected
        assert json.loads((root / "game.json").read_text(encoding="utf-8")) == fixture("game")
    print("On-device import reproduces the desktop catalog and all 2,007 gamebook entries.")


if __name__ == "__main__":
    if sys.argv[1:] == ["--synthetic"]:
        test_synthetic()
    else:
        main()
