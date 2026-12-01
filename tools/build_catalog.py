"""Extract candidate item cards and encounter tables from local Sunfall PDFs."""
import base64
import json
import re
import subprocess
from pathlib import Path
from build_reader import build as build_reader


ROOT = Path(__file__).resolve().parents[1]
CARD = re.compile(r"([A-Z][A-ZÀ-ÖØ-Þ’' .,-]+?)\s+\(([12])H\)$")
GEAR = re.compile(r"TYPE:\s*(ARMOUR|TALISMAN|INVENTORY?|CODEX|AUGMENT)(?:\s+\(([^)]+)\))?")
GEAR_CLASSES = {"ARMOUR": "armour", "TALISMAN": "talismans", "CODEX": "codices", "AUGMENT": "augments"}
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
ABILITY = re.compile(r"\s*(?:@\s*)?([A-ZÀ-ÖØ-Þ][\w’' &–-]*(?:[ :][\w’'&–-]+){0,8})\s+"
                     r"\(([-–—]|\*+|weapon|armour|\d+\s+(?:stamina|spirit|health|evades?)"
                     r"(?:,\s*(?:ms|cs)|(?:,\s*|\s+\+\s+)\d+\s+(?:stamina|spirit|health|evades?))*)\):\s*(\S.*)")
PLACE_HEADING = re.compile(r"(?:following|discovered).*places? of interest.*:", re.IGNORECASE)
ENTRY = re.compile(r" {35,}\d{1,3}\s*")
PLACE_CARD = re.compile(r"([A-ZÀ-ÖØ-Þ][A-ZÀ-ÖØ-Þ’' -]*?)\s+(\d{1,3})(?=\s{2,}|\s*$)")
TABLE = re.compile(r"(ORDER|D6 ROLL)\s+ATTACK\s+PARRY\s+EVADE\s+DAMAGE")
TOTALS = re.compile(r"DEFEN[CS]E\s*:?\s*(\d+).*?ARMOU?R\s*:?\s*(\d+|[–-]|\(\*+\)).*?"
                    r"HEALTH\s*:?\s*(\d+(?:\s*/\s*\d+)*|\(\*+\))")
NOTE = re.compile(r"\s*@\s*(.+?)(?:\s+\((\*+)\))?\s*:\s*(.*)")
ROW = re.compile(r"(\S.*?)\s{2,}([\d–—-]+)\s{2,}([\d/–—-]+)\s{2,}(\S.*)")
DICE = re.compile(r"\b\d+D\d+(?:\s*[+-]\s*\d+)?\b")
SHEETS = (196, 191, 203, 199)

# Book 1 v1.0, PDF page 191, Status Effects. Coordinates are in PDF points.
STATUS_ICON_CENTRES = dict(bleed=126, curse=198, drenched=270, frost=342, lightning=414, venom=486)
STATUS_ICON_Y = 170
STATUS_ICON_RADIUS = 29


def status_icons(pdf):
    icons = {}
    scale = 2
    for name, x in STATUS_ICON_CENTRES.items():
        image = subprocess.check_output([
            "pdftoppm", "-f", "191", "-l", "191", "-r", str(72 * scale), "-png", "-singlefile",
            "-x", str((x - STATUS_ICON_RADIUS) * scale), "-y", str((STATUS_ICON_Y - STATUS_ICON_RADIUS) * scale),
            "-W", str(2 * STATUS_ICON_RADIUS * scale), "-H", str(2 * STATUS_ICON_RADIUS * scale), str(pdf)
        ])
        icons[name] = "data:image/png;base64," + base64.b64encode(image).decode("ascii")
    return icons


def cells(line):
    return [(m.start(), m.group()) for m in re.finditer(r"\S(?:.*?\S)?(?=\s{2,}|$)", line.rstrip())]


def nearest(line, center):
    entries = cells(line)
    if not entries:
        return ""
    start, value = min(entries, key=lambda cell: abs(cell[0] + len(cell[1]) / 2 - center))
    return value if abs(start + len(value) / 2 - center) <= 20 else ""


def gear_card(lines, index, start, label, book, page, entry, match):
    center = start + len(label) / 2
    name = nearest(lines[index - 1], center)
    if not name or not name.isupper():
        return None
    item = dict(name=name, book=book, page=page, entry=entry, elements=match[2] or "",
                uses=0, barter=0, armour=0, health=0, details=[])
    if match[1] == "TALISMAN":
        item["gearType"] = "talisman"
    for line in lines[index + 1:index + 8]:
        value = nearest(line, center)
        if not value or "TYPE:" in value or not (value.isupper() or value.startswith("x")):
            break
        if amount := re.fullmatch(r"[xX]\s*(\d+)\s+USES?", value):
            item["uses"] = int(amount[1])
        elif value == "(PERSISTENT)":
            item["persistent"] = True
        elif re.fullmatch(r"(?:\+?\d+\s+(?:BARTER|ARMOUR|HEALTH)\s*)+", value):
            for amount, stat in re.findall(r"\+?(\d+)\s+(BARTER|ARMOUR|HEALTH)", value):
                item[stat.lower()] = int(amount)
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


def ability_match(line):
    return ABILITY.fullmatch(re.sub(r"^(\s*Spirit Talk):", r"\1 (-):", line))


def ability_rule(lines, index, match, book, page, entry, next_lines):
    name, cost, text = match.groups()
    parts = [text.strip()]
    end = index + 1
    for line in lines[end:index + 10]:
        value = line.strip()
        if (not value or ability_match(line) or value.isupper() or
                re.match(r"@|\d+$|If you are victorious|Otherwise, you may repeat", value)):
            break
        parts.append(value)
        end += 1
    if not parts[-1].endswith((".", "!", "?", ")")) and all(
            not line.strip() or re.match(r"\s*(?:BOOK \d|RULES SECTION)", line) for line in lines[end:]):
        following = iter(line.strip() for line in next_lines)
        first = next((line for line in following if line), "")
        if first and first[0].islower():
            parts.append(first)
            for value in following:
                if not value or value.isupper() or ability_match(value):
                    break
                parts.append(value)
    return dict(name=name, cost=cost, text=" ".join(parts), book=book, page=page, entry=entry)


def weapon(lines, index, start, label, book, page, entry):
    card = CARD.fullmatch(label)
    name, hands = card.groups() if card else (label, 1)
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


def enemy_notes(lines):
    notes = []
    separated = False
    for line in lines:
        text = line.strip()
        if ENTRY.fullmatch(line) or TABLE.search(line) or re.match(r"If you are (?:victorious|defeated)|If you win", text):
            break
        if re.match(r"BOOK \d", text):
            continue
        if match := NOTE.fullmatch(line):
            notes.append(dict(name=match[1], marker=match[2], text=match[3]))
            separated = False
        elif not text:
            separated = True
        elif notes and text and not text.startswith("@"):
            if separated and (not text[0].islower() or notes[-1]["text"].endswith((".", "?", "!", ")"))):
                break
            notes[-1]["text"] += " " + text
            separated = False
    return notes


def enemy_resolution(lines):
    outcome = []
    for line in lines:
        text = line.strip()
        if ENTRY.fullmatch(line) or TABLE.search(line):
            break
        if re.match(r"If you are (?:victorious|defeated)|If you win|Once .*reduced to \d+ (?:health )?or less, turn to", text):
            outcome.append(text)
        elif outcome and (not text or re.match(r"BOOK \d", text)):
            break
        elif outcome:
            outcome.append(text)
    text = " ".join(outcome)
    match = re.search(r"\b(If you are defeated|Otherwise)\b", text)
    victory = text[:match.start()].strip() if match else text
    defeat = text[match.start():].strip() if match else ""
    retries = None
    if re.match(r"If you are defeated, (?:turn to|you must turn to) \d+\.?$", defeat):
        retries = 0
    if count := re.search(r"may repeat the combat (one|two|three) more times?", defeat, re.I):
        retries = {"one": 1, "two": 2, "three": 3}[count[1].lower()]
    threshold = re.match(r"Once .*reduced to (\d+) (?:health )?or less, turn to", victory)
    return {"victory": victory, "defeat": defeat, "retries": retries,
            **({"stopHealth": int(threshold[1])} if threshold else {})}


def encounter(lines, index, book, page, entry, continuation):
    header = TABLE.search(lines[index])
    preceding = next((line.strip() for line in reversed(lines[:index]) if line.strip()), "")
    if not preceding or not preceding.isupper():
        return None
    actions = []
    phases = [0]
    random = header[1] == "D6 ROLL"
    for offset, line in enumerate(lines[index + 1:index + 23], index + 1):
        if total := TOTALS.search(line):
            break
        if TABLE.search(line):
            phases.append(len(actions))
            continue
        if ENTRY.fullmatch(line):
            return None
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
        marker = re.search(r"\((\*+)\)", label)
        label = re.sub(r"^(?:[-–—]|\(\*+\))\s{2,}", "", label)
        evade_checks = [int(value) for value in evade.split("/") if value.isdigit()]
        actions.append(dict(name=label, parry=int(parry) if parry.isdigit() else None,
                            evade=evade_checks[0] if evade_checks else None,
                            damage=damage, faces=faces, marker=marker[1] if marker else None,
                            **({"evadeChecks": evade_checks} if len(evade_checks) > 1 else {})))
    else:
        return None
    if not actions:
        return None
    tail = lines[offset + 1:] + continuation
    notes = enemy_notes(tail)
    resolution = enemy_resolution(tail)
    pools = [int(value) for value in re.findall(r"\d+", total[3])]
    return dict(name=preceding, book=book, page=page, entry=entry,
                defence=int(total[1]), armour=int(total[2]) if total[2].isdigit() else 0,
                health=pools[0] if pools else 0, healthPools=pools, needsHealth=not pools,
                dynamicArmour=total[2].startswith("("), actions=actions, phases=phases,
                random=random, review=bool(notes), rules=notes, resolution=resolution)


def extract(pages, book, sheet, result):
    entry = None
    for page, text in enumerate(pages[:sheet - 1], 1):
        lines = text.splitlines()
        for index, line in enumerate(lines):
            if ENTRY.fullmatch(line):
                entry = int(line.strip())
            for start, label in cells(line):
                if CARD.fullmatch(label) or (book == 3 and entry == 426 and label in {"MONKEY SAY", "MONKEY DO"}):
                    item = weapon(lines, index, start, label, book, page, entry)
                    if item:
                        result["weapons"].append(item)
                if index and (match := GEAR.fullmatch(label)):
                    item = gear_card(lines, index, start, label, book, page, entry, match)
                    if item:
                        key = GEAR_CLASSES.get(match[1], "inventory")
                        if item["name"] == "CRIMSON SCALE" and item["uses"]:
                            key = "inventory"
                        result[key].append(item)
                if index and book == 3 and entry == 490 and label == "TALISMAN":
                    item = gear_card(lines, index, start, label, book, page, entry, GEAR.fullmatch("TYPE: TALISMAN"))
                    if item:
                        result["bareTalismans"].append(item)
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
            if match := ability_match(line):
                result["abilities"].append(ability_rule(lines, index, match, book, page, entry, pages[page].splitlines()))
            if TABLE.search(line):
                fight = encounter(lines, index, book, page, entry, pages[page].splitlines())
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


def compile_catalog(books):
    catalogs = ("weapons", "encounters", "armour", "talismans", "inventory", "codices", "augments", "invocations",
                "journal", "abilities")
    result = {key: [] for key in catalogs}
    result["bareTalismans"] = []
    result["checklists"] = {key: set() for key in ("keywords", "special", "achievements", "passives")}
    for book, ((_, pages), sheet) in enumerate(zip(books, SHEETS), 1):
        extract(pages, book, sheet, result)
    result["talismans"].extend(result.pop("bareTalismans"))
    # These forge offerings apply directly to a gear slot and have no item card.
    for rule in result["abilities"]:
        if rule["book"] == 4 and rule["entry"] == 290 and rule["cost"] in {"weapon", "armour"}:
            result["augments"].append(dict(name=rule["name"].upper(), book=rule["book"], page=rule["page"],
                entry=rule["entry"], details=[f"ADD {rule['name'].upper()} TO A {rule['cost'].upper()}"]))
    invocations = {}
    for item in result["invocations"]:
        invocations.setdefault(item["name"], item)
    result["invocations"] = list(invocations.values())
    journal = {}
    for place in result["journal"]:
        journal.setdefault((place["name"], place["book"], place["entry"]), place)
    for name, book, page, entry in (
        ("TOMBS OF THE FALLEN", 1, 76, 147), ("NAGUAL OF WISDOM", 1, 80, 94),
        ("COATYL SANCTUM", 1, 179, 179), ("HERMIT’S RESPITE", 2, 131, 26),
        ("SERPENT’S CAUSEWAY", 3, 137, 120),
    ):
        journal.setdefault((name, book, entry), dict(name=name, book=book, page=page, entry=entry))
    result["journal"] = list(journal.values())
    for key in catalogs:
        for index, item in enumerate(result[key]):
            item["id"] = f"{key}-{item['book']}-{item['page']}-{index}"
    result["weapons"] = [item for item in result["weapons"] if item["name"] != "MALICE SQUALL"]
    result["checklists"] = {key: sorted(values, key=str.casefold)
                             for key, values in result["checklists"].items()}
    return result


def main():
    books = []
    for book in range(1, 5):
        pdf, = (ROOT / "books").glob(f"Sunfall_-_Book_{book}_*.pdf")
        pages = subprocess.check_output(["pdftotext", "-layout", str(pdf), "-"], text=True).split("\f")
        books.append((pdf, pages))
    result = compile_catalog(books)
    result["statusIcons"] = status_icons(books[0][0])
    path = ROOT / "app/src/main/assets/catalog.js"
    path.write_text("globalThis.sunfallCatalog = " + json.dumps(result, ensure_ascii=False) + ";\n")
    print("Extracted " + ", ".join(f"{len(items)} {key}" for key, items in result.items() if isinstance(items, list)) + ".")
    build_reader(books)


if __name__ == "__main__":
    main()
