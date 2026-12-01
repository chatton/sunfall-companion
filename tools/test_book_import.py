"""Compare offline import output with the desktop extraction for the local PDFs."""
import json
import tempfile
from pathlib import Path

from import_books import ROOT, build


def fixture(name):
    text = (ROOT / "app/src/main/assets" / f"{name}.js").read_text(encoding="utf-8").strip()
    return json.loads(text.split(" = ", 1)[1].removesuffix(";"))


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
    main()
