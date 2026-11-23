"""Extract candidate item cards and encounter tables from local Sunfall PDFs."""
import json
import re
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CARD = re.compile(r"([A-Z][A-ZÀ-ÖØ-Þ’' .,-]+?)\s+\(([12])H\)$")
GEAR = re.compile(r"TYPE:\s*(ARMOUR|TALISMAN|INVENTORY?|CODEX)(?:\s+\(([^)]+)\))?")
INVOCATION = re.compile(r"INVOCATION OF [A-Z ]+")
INVOCATION_ELEMENTS = {
    "THE FIRE STORM": "wind, fire", "FIRE": "fire", "WIND": "wind",
    "THE NEW DAWN": "wind, water, fire, earth", "SCORCHED EARTH": "fire, earth",
    "THE KRAKEN": "water, earth", "THE LANDSLIDE": "wind, earth",
    "THE NIGHT TIDE": "water, dark", "THE GRAVE": "wind, dark",
    "BLIGHTED EARTH": "earth, dark", "THE FALSE FLAME": "fire, dark",
    "THE MAELSTROM": "wind, water", "THE GRAVE TIDE": "wind, water, dark",
    "THE DAMNED": "wind, earth, dark", "THE BLOOD TIDE": "wind, water, dark",
}
ABILITY = re.compile(r"\s*(?:@\s*)?([A-ZÀ-ÖØ-Þ][\w’' &–-]*(?:[ :][\w’'&–-]+){0,8})\s+\(([-–—]|\*+|\d+\s+(?:stamina|spirit)(?:,\s*(?:ms|cs))?)\):\s*(\S.*)")
PLACE_HEADING = re.compile(r"(?:following|discovered).*places? of interest.*:", re.IGNORECASE)
PLACE_CARD = re.compile(r"([A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ’' -]*?)\s+(\d{1,3})(?=\s{2,}|\s*$)")
TABLE = re.compile(r"(ORDER|D6 ROLL)\s+ATTACK\s+PARRY\s+EVADE\s+DAMAGE")
TOTALS = re.compile(r"DEFEN[CS]E\s*:?\s*(\d+).*?ARMOU?R\s*:?\s*([\d–-]+).*?HEALTH\s*:?\s*(\d+)")
ROW = re.compile(r"(\S.*?)\s{2,}([\d–—-]+)\s{2,}([\d–—-]+)\s{2,}(\S.*)")
DICE = re.compile(r"\b\d+D\d+(?:\s*[+-]\s*\d+)?\b")
SHEETS = (196, 191, 203, 199)


def cells(line):
    return [(m.start(), m.group()) for m in re.finditer(r"\S(?:.*?\S)?(?=\s{2,}|$)", line.rstrip())]


def nearest(line, center):
    entries = cells(line)
    if not entries:
        return ""
    start, value = min(entries, key=lambda cell: abs(cell[0] + len(cell[1]) / 2 - center))
    return value if abs(start + len(value) / 2 - center) <= 20 else ""


def gear_card(lines, index, start, label, book, page, entry):
    match = GEAR.fullmatch(label)
    center = start + len(label) / 2
    name = nearest(lines[index - 1], center)
    if not name or not name.isupper():
        return None
    item = dict(name=name, book=book, page=page, entry=entry, elements=match[2] or "",
                uses=0, barter=0, armour=0, health=0, details=[])
    for line in lines[index + 1:index + 8]:
        value = nearest(line, center)
        if not value or "TYPE:" in value or not (value.isupper() or value.startswith("x")):
            break
        if amount := re.fullmatch(r"[xX]\s*(\d+)\s+USES?", value):
            item["uses"] = int(amount[1])
        elif amount := re.fullmatch(r"\+?(\d+)\s+(BARTER|ARMOUR|HEALTH)", value):
            item[amount[2].lower()] = int(amount[1])
        else:
            item["details"].append(value)
    return item


def places(lines, index, book, page):
    card_index = next((n for n in range(index + 1, min(index + 7, len(lines)))
                       if lines[n].strip() and not re.match(r"^\s*BOOK \d", lines[n])), None)
    if card_index is None:
        return
    line = lines[card_index].rstrip()
    heads = list(PLACE_CARD.finditer(line))
    if not heads or not line.isupper():
        return
    additional = cells(lines[card_index + 1]) if card_index + 1 < len(lines) else []
    names = [match[1].strip() for match in heads]
    for start, value in additional:
        if not value.isupper() or not re.fullmatch(r"[A-ZÀ-ÖØ-Þ’' -]+", value):
            continue
        midpoint = start + len(value) / 2
        nearest_name = min(range(len(heads)), key=lambda n: abs(midpoint - (heads[n].start() + len(heads[n][1]) / 2)))
        if abs(midpoint - (heads[nearest_name].start() + len(heads[nearest_name][1]) / 2)) <= 15:
            names[nearest_name] += " " + value
    for name, match in zip(names, heads):
        yield dict(name=name, book=book, entry=int(match[2]), page=page)


def ability_rule(lines, index, match, book, page, entry):
    name, cost, text = match.groups()
    parts = [text.strip()]
    for line in lines[index + 1:index + 10]:
        value = line.strip()
        if (not value or ABILITY.fullmatch(line) or value.isupper() or
                re.match(r"@|\d+$|If you are victorious|Otherwise, you may repeat", value)):
            break
        parts.append(value)
    return dict(name=name, cost=cost, text=" ".join(parts), book=book, page=page, entry=entry)


def weapon(lines, index, start, label, book, page, entry):
    name, hands = CARD.fullmatch(label).groups()
    center = start + len(label) / 2
    columns = [nearest(line, center) for line in lines[index + 1:index + 9]]
    if not columns or not columns[0].startswith("TYPE:"):
        return None
    kind = columns[0].removeprefix("TYPE:").strip()
    actions = []
    ammo = None
    armour = 0
    barter = 0
    for value in columns[1:]:
        if not value or "TYPE:" in value or not (value.isupper() or value.startswith("x")):
            break
        if match := re.fullmatch(r"[xX]\s*(\d+)\s+(?:AMMO|USES)", value):
            ammo = int(match[1])
            continue
        if match := re.fullmatch(r"\+(\d+) ARMOU?R", value):
            armour = int(match[1])
            continue
        if match := re.fullmatch(r"(\d+) BARTER", value):
            barter = int(match[1])
            continue
        if value.startswith("+"):
            continue
        dice = DICE.search(value)
        qualifiers = value.partition(" (")[2].removesuffix(")").split(",")
        elements = [word.strip().lower() for word in qualifiers
                    if word.strip() in {"WIND", "FIRE", "WATER", "EARTH", "DARK"}]
        actions.append({"name": value.split(" (")[0], "dice": dice[0].lower().replace(" ", "") if dice else None,
                        "elements": elements})
    return dict(name=name, hands=int(hands), kind=kind, ammo=ammo, armour=armour, barter=barter, actions=actions,
                book=book, page=page, entry=entry)


def encounter(lines, index, book, page, entry):
    header = TABLE.search(lines[index])
    preceding = next((line.strip() for line in reversed(lines[:index]) if line.strip()), "")
    if not preceding or not preceding.isupper():
        return None
    actions = []
    random = header[1] == "D6 ROLL"
    for line in lines[index + 1:index + 18]:
        if total := TOTALS.search(line):
            break
        row = ROW.fullmatch(line.strip())
        if not row:
            continue
        label, parry, evade, damage = row.groups()
        faces = []
        if random:
            selection = re.match(r"([1-6])(?:\s*[-–,]\s*([1-6]))?\+?\s{2,}(.+)", label)
            if not selection:
                continue
            first, last, label = selection.groups()
            faces = list(range(int(first), int(last or first) + 1))
        actions.append(dict(name=label, parry=int(parry) if parry.isdigit() else None,
                            evade=int(evade) if evade.isdigit() else None,
                            damage=damage, faces=faces))
    else:
        return None
    if not actions:
        return None
    notes = any(re.search(r"^\s*@|\(\*+\)", line) for line in lines[index + 1:index + 24])
    return dict(name=preceding, book=book, page=page, entry=entry,
                defence=int(total[1]), armour=int(total[2]) if total[2].isdigit() else 0,
                health=int(total[3]), actions=actions, random=random, review=notes)


def extract(pages, book, sheet, result):
    entry = None
    for page, text in enumerate(pages[:sheet - 1], 1):
        lines = text.splitlines()
        for index, line in enumerate(lines):
            if re.fullmatch(r" {35,}\d{1,3}\s*", line):
                entry = int(line.strip())
            for start, label in cells(line):
                if CARD.fullmatch(label):
                    item = weapon(lines, index, start, label, book, page, entry)
                    if item:
                        result["weapons"].append(item)
                if index and (match := GEAR.fullmatch(label)):
                    item = gear_card(lines, index, start, label, book, page, entry)
                    if item:
                        key = {"ARMOUR": "armour", "TALISMAN": "talismans", "CODEX": "codices"}.get(match[1], "inventory")
                        result[key].append(item)
            if INVOCATION.fullmatch(line.strip()):
                name = line.strip()
                result["invocations"].append(dict(name=name, book=book, entry=entry, page=page,
                    elements=INVOCATION_ELEMENTS.get(name.removeprefix("INVOCATION OF "), "")))
            if PLACE_HEADING.search(line):
                found = list(places(lines, index, book, page))
                if not found and not any(value.strip() and not re.match(r"^\s*BOOK \d", value)
                                         for value in lines[index + 1:]):
                    found = list(places([""] + pages[page].splitlines(), 0, book, page + 1))
                result["journal"].extend(found)
            if match := ABILITY.fullmatch(line):
                result["abilities"].append(ability_rule(lines, index, match, book, page, entry))
            if TABLE.search(line):
                fight = encounter(lines, index, book, page, entry)
                if fight:
                    result["encounters"].append(fight)
    for line in pages[sheet + 1].splitlines():
        if re.fullmatch(r"[\w ]+", line.strip()) and len(cells(line)) >= 2:
            result["checklists"]["keywords"].update(value for _, value in cells(line))
    checklists = re.split(r"\n(?:[ \t]*\n)+", pages[sheet + 2].strip())
    if len(checklists) != 3:
        raise ValueError(f"Unexpected Book {book} checklist layout.")
    for key, section in zip(("special", "achievements", "passives"), checklists):
        result["checklists"][key].update(
            value for line in section.splitlines() for _, value in cells(line)
        )


def main():
    catalogs = ("weapons", "encounters", "armour", "talismans", "inventory", "codices", "invocations",
                "journal", "abilities")
    result = {key: [] for key in catalogs}
    result["checklists"] = {key: set() for key in ("keywords", "special", "achievements", "passives")}
    for book, sheet in enumerate(SHEETS, 1):
        pdf, = (ROOT / "books").glob(f"Sunfall_-_Book_{book}_*.pdf")
        pages = subprocess.check_output(["pdftotext", "-layout", str(pdf), "-"], text=True).split("\f")
        extract(pages, book, sheet, result)
    invocations = {}
    for item in result["invocations"]:
        invocations.setdefault(item["name"], item)
    result["invocations"] = list(invocations.values())
    journal = {}
    for place in result["journal"]:
        journal.setdefault((place["name"], place["book"], place["entry"]), place)
    result["journal"] = list(journal.values())
    for key in catalogs:
        for index, item in enumerate(result[key]):
            item["id"] = f"{key}-{item['book']}-{item['page']}-{index}"
    result["checklists"] = {key: sorted(values, key=str.casefold)
                             for key, values in result["checklists"].items()}
    path = ROOT / "app/src/main/assets/catalog.js"
    path.write_text("globalThis.sunfallCatalog = " + json.dumps(result, ensure_ascii=False) + ";\n")
    print("Extracted " + ", ".join(f"{len(result[key])} {key}" for key in catalogs) + ".")


if __name__ == "__main__":
    main()
