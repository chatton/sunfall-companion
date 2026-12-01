"""Generate the private offline reader from the four local v1.0 gamebooks."""
import json
import re
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "app/src/main/assets"
TITLES = ["Champion of the Ash Lands", "Blades of the Festering Coast",
          "Treasures of the Weeping Jungle", "Pyramids of the Blood God"]
EDITION_ENTRIES = [set(range(1, 517)) - {515}, set(range(1, 503)), set(range(1, 531)), set(range(1, 461))]
BOOK_NUMBER = {name: index for index, name in enumerate(("one", "two", "three", "four"), 1)}
BOOK_NUMBER.update({str(number): number for number in range(1, 5)})
BOOK = r"book\s+(?P<book>one|two|three|four|[1-4])"
FOOTER = re.compile(r"(?:BOOK [1-4]\s*-\s*[A-Z ]+|RULES SECTION)")
HEADING = re.compile(r"\s*(\d{1,3})\s*")
RULES = re.compile(r"–––\s*RULES\s*–––")
BRANCH = re.compile(
    r"(?:(?:turn(?:ing)?|go|return|jump|proceed|continue)\s+to\s+(?:entry(?:\s+number)?\s+)?"
    r"|(?:update|replace)\b[^.!?]{0,100}?\bwith\s+(?:entry\s+number\s+)?"
    r"|\b(?:see|at)\s+entry\s+)(?P<number>\d{1,3})\b(?:\s+(?:of|in)\s+" + BOOK + r")?", re.I)
BOOK_ENTRY = re.compile(BOOK + r"\s*,\s*(?:entry\s+)?(?P<number>\d{1,3})\b", re.I)
GO_ENTRY = re.compile(r"\bentry(?:\s+number)?\s*\((?P<number>\d{1,3})\)", re.I)
ALTERNATIVE = re.compile(r"\bor\s+(?:entry\s+)?(?P<number>\d{1,3})\b(?=\s+if\b|\s*\))", re.I)
RETURN_PLACE = re.compile(r"\breturn to\s+[^.,()]{1,60}\((?P<number>\d{1,3})\)", re.I)
TRAILING_CHOICE = re.compile(r"\s+(?P<number>\d{1,3})(?:[.)])?\s*$")
POI_INTRO = re.compile(r"(?:discovered|record|following|new)\b[^.!?]{0,100}\bplaces? of interest\b[^.!?]*:", re.I)
POI = re.compile(r"[A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ’' -]+ +(?P<number>\d{1,3})(?=\s{2,}|\s*$)")
PDF_LINK = re.compile(r"(?:Sunfall_-_Book_([1-4])_[^#]+\.html)?#(\d+)$")


def split_book(pages, book):
    """Split on printed headings and keep the original physical page for each entry."""
    rules = next(index for index, page in enumerate(pages) if RULES.search(page))
    entries = {}
    opening = []
    destination = opening
    for page_number, page in enumerate(pages[:rules], 1):
        for line in page.splitlines():
            if match := HEADING.fullmatch(line):
                number = int(match[1])
                if number in entries:
                    raise ValueError(f"Book {book}: duplicate entry {number}")
                destination = []
                entries[number] = (page_number, destination)
            elif not FOOTER.fullmatch(line.strip()):
                destination.append(line.rstrip())
        if not page.strip() and destination is opening:
            destination.append((page_number, "image"))
        destination.append("")
    if entries.keys() != EDITION_ENTRIES[book - 1]:
        raise ValueError(f"Book {book}: unexpected entry numbers {sorted(entries.keys() ^ EDITION_ENTRIES[book - 1])}")
    reference = []
    for page in pages[rules:]:
        reference.extend(line.rstrip() for line in page.splitlines() if not FOOTER.fullmatch(line.strip()))
        reference.append("")
    return entries, opening, reference


def native_choices(pdf, book, entries):
    """Read the printed labels on the PDF's link annotations, associating them with each entry."""
    xml = subprocess.check_output(["pdftohtml", "-q", "-xml", "-i", "-stdout", str(pdf)])
    pages = ET.fromstring(xml).findall("page")
    starts = {}
    for number, (page, _) in entries.items():
        starts.setdefault(page, []).append(number)
    current = None
    labels = {}
    for page in pages:
        page_number = int(page.attrib["number"])
        if page_number > max(starts):
            break
        headings = iter(starts.get(page_number, []))
        expected = next(headings, None)
        for line in sorted(page.findall("text"), key=lambda item: int(item.attrib["top"])):
            text = "".join(line.itertext()).strip()
            if expected is not None and text == str(expected) and not line.findall(".//a"):
                current = expected
                expected = next(headings, None)
                continue
            if current is None:
                continue
            for link in line.findall(".//a"):
                match = PDF_LINK.fullmatch(link.attrib.get("href", ""))
                if not match:
                    continue
                target_book = int(match[1]) if match[1] else book
                target_page = int(match[2])
                label = "".join(link.itertext()).strip()
                for target in re.findall(r"(?<![\w/])\d{1,3}(?![\w/])", label):
                    labels.setdefault(current, []).append((int(target), target_book, target_page))
        if expected is not None:
            raise ValueError(f"Book {book} PDF page {page_number}: XML missing heading {expected}")
    return labels


def source_blocks(lines):
    """Reflow narrative paragraphs while preserving the original spacing of tables and cards."""
    current = []
    layout = False
    indent = 0

    def flush():
        if not current:
            return
        if layout:
            margin = min(len(line) - len(line.lstrip()) for line in current)
            return "layout", "\n".join(line[margin:] for line in current)
        return "text", " ".join(line.strip() for line in current)

    for original in lines:
        if isinstance(original, tuple):
            if block := flush():
                yield block
            current = []
            yield original[1], original[0]
            continue
        line = original.expandtabs(8)
        text = line.strip()
        if not text:
            if block := flush():
                yield block
            current = []
            continue
        leading = len(line) - len(line.lstrip())
        columns = bool(re.search(r"\S {3,}\S", text))
        option = re.search(r"\?[^.!?]*\s+\d{1,3}[.)]?$", text)
        formatted = columns or leading >= 18 or text.isupper() or bool(option)
        if current and (layout != formatted or (not formatted and leading > indent + 2)):
            yield flush()
            current = []
        current.append(line)
        layout = formatted
        indent = leading
    if block := flush():
        yield block


def link_blocks(lines, book, all_entries, annotations=()):
    blocks = []
    native = {(number, target_book) for number, target_book, page in annotations
              if all_entries[target_book - 1].get(number, (None,))[0] == page}
    poi_rows = False
    for kind, text in source_blocks(lines):
        if kind == "image":
            blocks.append([kind, text])
            continue
        if kind == "text":
            poi_rows = bool(POI_INTRO.search(text))
        if kind == "layout":
            rows = text.splitlines()

            def choice(line):
                match = TRAILING_CHOICE.search(line)
                if not match or line.isupper() or BRANCH.search(line):
                    return None
                number = int(match["number"])
                caption = line[:match.start()].strip()
                if number in all_entries[book - 1] and ("?" in caption or (number, book) in native):
                    return ["choice", [[" ".join(line.split()), book, number]]]
                return None

            choices = [choice(line) for line in rows]
            if all(choices):
                blocks.extend(choices)
                continue
        refs = {}

        def add(match, target_book=book):
            number = int(match["number"])
            if number in all_entries[target_book - 1]:
                start, end = match.span("number")
                refs.setdefault(start, (end, target_book, number))

        patterns = [BOOK_ENTRY, BRANCH, GO_ENTRY, RETURN_PLACE]
        if BRANCH.search(text):
            patterns.append(ALTERNATIVE)
        for pattern in patterns:
            for match in pattern.finditer(text):
                value = match.groupdict().get("book")
                add(match, BOOK_NUMBER[value.lower()] if value else book)

        if kind == "layout":
            offset = 0
            for line in text.splitlines(keepends=True):
                value = line.rstrip()
                if match := TRAILING_CHOICE.search(value):
                    number = int(match["number"])
                    if (number, book) in native or value[:match.start()].rstrip().endswith("?"):
                        if number in all_entries[book - 1]:
                            start, end = match.span("number")
                            refs.setdefault(offset + start, (offset + end, book, number))
                if value.isupper() and (poi_rows or any((int(match["number"]), book) in native for match in POI.finditer(value))) and not re.search(
                        r"TYPE:|DEFENCE|DAMAGE|HEALTH|\b(?:MIGHT|AGILITY|WILL|D\d+|USES?)\b", value):
                    for match in POI.finditer(value):
                        number = int(match["number"])
                        if number >= 10 and number in all_entries[book - 1]:
                            start, end = match.span("number")
                            refs.setdefault(offset + start, (offset + end, book, number))
                offset += len(line)

        parts = []
        cursor = 0
        for start, (end, target_book, number) in sorted(refs.items()):
            if start < cursor:
                continue
            if start > cursor:
                parts.append(text[cursor:start])
            parts.append([text[start:end], target_book, number])
            cursor = end
        if cursor < len(text):
            parts.append(text[cursor:])
        blocks.append([kind, parts])
    return blocks


def compile_books(books, annotations_for):
    """Compile the supplied editions into the offline reader's data."""
    split = [split_book(pages, number) for number, (_, pages) in enumerate(books, 1)]
    all_entries = [entries for entries, _, _ in split]
    result = []
    for number, ((pdf, _), (entries, opening, rules)) in enumerate(zip(books, split), 1):
        annotations = annotations_for(pdf, number, entries)
        result.append(dict(
            title=TITLES[number - 1],
            opening=link_blocks(opening, number, all_entries),
            rules=link_blocks(rules, number, all_entries),
            entries={entry: link_blocks(lines, number, all_entries, annotations.get(entry, ()))
                     for entry, (_, lines) in entries.items()}
        ))
    return result


def build(books, assets=ASSETS):
    result = compile_books(books, native_choices)
    pictures = assets / "game-pages"
    pictures.mkdir(exist_ok=True)
    for book, ((pdf, _), data) in enumerate(zip(books, result), 1):
        for kind, page in data["opening"]:
            if kind == "image":
                subprocess.run(["pdftoppm", "-f", str(page), "-l", str(page), "-r", "144", "-jpeg", "-singlefile",
                                str(pdf), str(pictures / f"{book}-{page}")], check=True)
    (assets / "game.js").write_text("globalThis.sunfallGame = " + json.dumps(result, ensure_ascii=False) + ";\n",
                                    encoding="utf-8")
    print("Bundled gamebook entries: " + ", ".join(str(len(book["entries"])) for book in result))


if __name__ == "__main__":
    books = []
    for number in range(1, 5):
        pdf, = (ROOT / "books").glob(f"Sunfall_-_Book_{number}_*.pdf")
        pages = subprocess.check_output(["pdftotext", "-layout", str(pdf), "-"], text=True).split("\f")
        books.append((pdf, pages))
    build(books)
