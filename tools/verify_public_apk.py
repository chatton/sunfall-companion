"""Fail before upload if an APK contains book content or invalid layout maps."""
import gzip
import json
import re
import sys
from pathlib import PurePosixPath
from zipfile import ZipFile


def valid_maps(package):
    base = "assets/book-layout/"
    digests = json.loads(package.read(base + "sha256.json"))
    assert len(digests) == 4
    for book, digest in enumerate(digests, 1):
        edition = json.loads(gzip.decompress(package.read(base + f"{book}.map")))
        assert edition.keys() == {"pdf", "text", "layout", "links"}
        assert edition["pdf"] == digest
        assert all(re.fullmatch(r"[a-f0-9]{64}", edition[key]) for key in ("pdf", "text"))
        for page in edition["layout"]:
            for part in page:
                if isinstance(part, str):
                    assert part.isspace(), "Layout maps must contain only offsets and whitespace."
                else:
                    assert len(part) == 2 and all(type(value) is int and value >= 0 for value in part)
        for entry, choices in edition["links"].items():
            assert re.fullmatch(r"\d{1,3}", entry)
            assert all(len(choice) == 3 and all(type(value) is int for value in choice) for choice in choices)


def verify(path):
    with ZipFile(path) as package:
        for name in package.namelist():
            file = PurePosixPath(name)
            assert (file.suffix.lower() != ".pdf"
                    and file.name not in {"catalog.js", "game.js", "catalog.json", "game.json"}
                    and "game-pages" not in file.parts), f"Book content in APK: {name}"
        valid_maps(package)
    print(f"Verified that {path} ships only book layout metadata.")


if __name__ == "__main__":
    for path in sys.argv[1:]:
        verify(path)
