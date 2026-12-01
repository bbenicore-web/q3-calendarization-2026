#!/usr/bin/env python3
"""Build the Origa roadmap timeline from the painted AS IS workbook.

Occupancy comes from week-cell fills (one painted cell = 5 person-days).
Column «чд» is kept as a reference and flagged when it disagrees.
The red column without a date is the 19.02.2027 deadline, not a week.
The grey 04.01.2027 column is a holiday, not occupancy.
"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_XLSX = ROOT / "incoming" / "РМ_01.12_Орига.xlsx"
OUT = ROOT / "data-origa-2026.json"
CATALOG = ROOT / "timelines.json"

TIMELINE_ID = "origa-2026"
DEADLINE = "2027-02-19"
HOLIDAY_WEEK = "2027-01-04"
CELL_DAYS = "5"
SWAP_TASK = "новые автопроды"

TEAMS = {
    "Тарифы": {"full": "Тарифы", "color": "#2E75B6", "bg": "#DDEBF7"},
    "Контент": {"full": "Контент", "color": "#548235", "bg": "#E2EFDA"},
    "ДомашнийИнет": {"full": "Домашний интернет", "color": "#C65911", "bg": "#FCE4D6"},
    "Exstra Products": {"full": "Exstra Products", "color": "#7030A0", "bg": "#E4DFEC"},
    "Ева": {"full": "Ева", "color": "#BF9000", "bg": "#FFF2CC"},
    "МегаИнтернет": {"full": "МегаИнтернет", "color": "#1F4E79", "bg": "#BDD7EE"},
    "Монетизация": {"full": "Монетизация", "color": "#C00000", "bg": "#F8CBAD"},
}

# Compact keys (lowercase, spaces and punctuation removed, latin "a" folded).
# Bare "миша" is resolved with the row role: QA stays a tester, PD is Миша Б.
PERSON_ALIASES = {
    "пашау": "Паша У",
    "антонм": "Антон Мерзликин",
    "антонмерзликин": "Антон Мерзликин",
    "никита": "Никита К",
    "никитак": "Никита К",
    "никиты": "Никита К",
    "даня": "Даня",
    "богаднс": "Богдан С",
    "богдан": "Богдан С",
    "богданс": "Богдан С",
    "таня": "Татьяна Роган",
    "таняр": "Татьяна Роган",
    "татьянароган": "Татьяна Роган",
    "воваа": "Владимир Аксенов",
    "владимираксенов": "Владимир Аксенов",
    "вова": "Вова",
    "калинкин": "Антон Калинкин",
    "антонк": "Антон Калинкин",
    "антон": "Антон Калинкин",
    "антонфомин": "Антон Фомин",
    "мишаб": "Миша Б",
    "duxмиша": "Миша Б",
    "лешас": "Леша С",
    "сережа": "Сережа Ж",
    "сережаж": "Сережа Ж",
    "люда": "Люда Н",
    "людан": "Люда Н",
    "егор": "Егор",
    "викторвалеев": "Виктор Валеев",
    "илья": "Илья",
    "крымов": "Крымов",
    "катяж": "Катя Ж",
    "катя": "Катя Ж",
    "ваня": "Ваня",
}

NOTE_PREFIXES = (
    "ничего не меняем",
    "схема не согласована",
    "делаем без доработок",
    "доработки нексайн",
    "вылито на прод",
    "готово",
    "пауза",
    "груминг",
    "контракт не готов",
    "дина и арх",
    "в мнп нужна инфо",
    "монетизация",
)

WORK_LABELS = {
    "верстка",
    "логика",
    "доработки",
    "цена",
    "бт",
    "правки",
    "на моках",
    "услуги",
    "объемы тарифов",
    "заполнение фи",
    "заполнение монги и пок",
    "заполнение тестового контента и витрин",
}

NON_PERSON = {"", "?", "-", "—", "лк", "нет"}


def fold(text: str) -> str:
    return str(text or "").strip().lower().replace("ё", "е")


def compact_name(text: str) -> str:
    text = fold(text).replace("a", "а")
    return re.sub(r"[\s?.\-–—_/]+", "", text)


def normalize_role(value) -> str:
    if value is None:
        return ""
    raw = str(value).strip()
    folded = (
        raw.upper()
        .replace("С", "C")
        .replace("О", "O")
        .replace("Т", "T")
        .replace("Н", "N")
        .replace("А", "A")
        .replace("Е", "E")
        .replace("Р", "P")
    )
    return {
        "PD": "PD",
        "SA": "SA",
        "BE": "BE",
        "FE": "FE",
        "QA": "QA",
        "CONT": "CONT",
        "DISCOVERY": "Discovery",
    }.get(folded, raw)


def fill_kind(cell) -> str | None:
    fill = cell.fill
    if not fill or not fill.patternType:
        return None
    color = fill.fgColor
    if color is None or color.type is None:
        return None
    if color.type == "rgb":
        rgb = str(color.rgb or "")
        if rgb in ("00000000", "None", ""):
            return None
        if rgb.upper().endswith("FF0000"):
            return "red"
        return "work"
    if color.type == "theme":
        tint = color.tint or 0
        if color.theme == 1:
            return "gray"
        if color.theme == 4 and tint < -0.2:
            return "navy"
        return "work"
    return None


def service_fill(kind: str | None) -> bool:
    return kind in {"gray", "red", "navy"}


def ticket_key(url: str) -> str:
    match = re.search(r"([A-Z][A-Z0-9]+-\d+)", url or "")
    return match.group(1) if match else ""


def resolve_person(text: str, role: str, merges: list[dict]) -> str | None:
    original = re.sub(r"\s+", " ", str(text or "").strip())
    cleaned = re.split(r"\s+[—-]\s+", original, maxsplit=1)[0].strip()
    cleaned = re.sub(r"\s+[A-Za-zА-Яа-яЁё]{1,6}-?\d+\s*$", "", cleaned).strip()
    key = compact_name(cleaned)
    if key in NON_PERSON:
        return None
    if key == "миша":
        canonical = "Миша Б" if role == "PD" else "Миша"
        remember_alias(original, canonical, role, merges)
        return canonical
    canonical = PERSON_ALIASES.get(key)
    if not canonical:
        return None
    remember_alias(original, canonical, role, merges)
    return canonical


def remember_alias(seen: str, canonical: str, role: str, merges: list[dict]) -> None:
    label = re.sub(r"\s+", " ", seen.strip())
    if not label or fold(label) == fold(canonical):
        for item in merges:
            if item["canonical"] == canonical and label and label not in item["seen"]:
                item["seen"].append(label)
        if not any(item["canonical"] == canonical for item in merges):
            merges.append({"canonical": canonical, "seen": [label] if label else [canonical], "roleHint": role})
        return
    for item in merges:
        if item["canonical"] == canonical:
            if label not in item["seen"]:
                item["seen"].append(label)
            return
    merges.append({"canonical": canonical, "seen": [label], "roleHint": role})


def classify_text(text: str, role: str, merges: list[dict]):
    raw = str(text or "").strip()
    if not raw:
        return ("empty", None)
    folded = fold(raw)
    if "отпуск" in folded:
        name = re.sub(r"(?i)отпуск", " ", raw)
        name = re.sub(r"\d+", " ", name)
        name = re.sub(r"[,.:;()]+", " ", name)
        name = re.sub(r"\s+", " ", name).strip()
        return ("vacation", resolve_person(name, role, merges))
    if "потребн" in folded or "потрбеност" in folded:
        label = "Потребность FE" if re.search(r"\bfe\b", raw, re.I) else "Потребность"
        return ("need", label)
    if any(folded.startswith(prefix) for prefix in NOTE_PREFIXES):
        return ("note", raw)
    if folded in WORK_LABELS:
        return ("label", raw)
    if re.match(r"^(SA|BE|FE|QA|PD|CONT|DIS)\b", raw, re.I):
        return ("track", re.sub(r"\s+", " ", raw))
    person = resolve_person(raw, role, merges)
    if person:
        return ("person", person)
    return ("unknown", raw)


def column_person(value, role: str, merges: list[dict]) -> str | None:
    if value is None:
        return None
    return resolve_person(str(value), role, merges)


def build(path: Path = DEFAULT_XLSX) -> dict:
    workbook = load_workbook(path, data_only=True)
    sheet = workbook.active
    merges_by_cell = {}
    for merged in sheet.merged_cells.ranges:
        for row in range(merged.min_row, merged.max_row + 1):
            for col in range(merged.min_col, merged.max_col + 1):
                merges_by_cell[(row, col)] = merged

    weeks = []
    week_columns = []
    for col in range(6, sheet.max_column + 1):
        value = sheet.cell(1, col).value
        if isinstance(value, datetime):
            monday = value.date()
        elif isinstance(value, date):
            monday = value
        else:
            continue
        week_columns.append(col)
        weeks.append({"iso": monday.isoformat(), "label": f"{monday.day:02d}.{monday.month:02d}"})
    week_by_col = {col: weeks[index]["iso"] for index, col in enumerate(week_columns)}

    name_merges: list[dict] = []
    entries = []
    vacations = []
    unparsed = []
    parse_notes = []
    blank_rows = []
    source_tasks = []
    seen_tasks = set()
    last_task = None
    last_ticket = ""

    def effective(row: int, col: int):
        cell = sheet.cell(row, col)
        merged = merges_by_cell.get((row, col))
        if merged:
            origin = sheet.cell(merged.min_row, merged.min_col)
            text = origin.value
            kind = fill_kind(cell) or fill_kind(origin)
            return text, kind
        return cell.value, fill_kind(cell)

    for row in range(2, sheet.max_row + 1):
        team_value = sheet.cell(row, 1).value
        task_cell = sheet.cell(row, 2)
        role_value = sheet.cell(row, 3).value
        person_value = sheet.cell(row, 4).value
        days_value = sheet.cell(row, 5).value
        team = str(team_value).strip() if team_value else ""
        role = normalize_role(role_value)
        if not team and not role and task_cell.value:
            last_task = None
            last_ticket = ""
            continue
        if task_cell.value:
            last_task = str(task_cell.value).strip()
            if last_task not in seen_tasks:
                source_tasks.append(last_task)
                seen_tasks.add(last_task)
            last_ticket = ticket_key(task_cell.hyperlink.target if task_cell.hyperlink else "")
        task = last_task or ""
        ticket = ticket_key(task_cell.hyperlink.target if task_cell.value and task_cell.hyperlink else "")
        if not task_cell.value:
            ticket = last_ticket
        if not task:
            continue

        declared = days_value if isinstance(days_value, (int, float)) else None
        if isinstance(declared, float) and declared.is_integer():
            declared = int(declared)
        swapped = fold(task) == SWAP_TASK and role in {"BE", "FE"}
        if swapped:
            role = "FE" if role == "BE" else "BE"

        discuss = fold(task) == "лендинг мегасил"
        column = column_person(person_value, role, name_merges)
        current_kind = "person" if column else None
        current_value = column
        buckets: dict[tuple, dict] = {}
        row_notes = []
        painted = 0
        named_in_grid = None

        def add_bucket(resource: str, iso: str, *, is_need: bool, is_person: bool) -> None:
            nonlocal painted
            key = (resource, is_need, is_person)
            bucket = buckets.get(key)
            if not bucket:
                bucket = {"resource": resource, "isNeed": is_need, "isPerson": is_person, "weeks": {}}
                buckets[key] = bucket
            if iso not in bucket["weeks"]:
                painted += 1
            bucket["weeks"][iso] = CELL_DAYS

        def add_vacation(person: str, iso: str, raw: str, source: str) -> None:
            if not person:
                unparsed.append({
                    "row": row,
                    "cell": "",
                    "text": raw,
                    "reason": "отпуск без имени",
                })
                return
            vacations.append({
                "person": person,
                "week": iso,
                "row": row,
                "task": task,
                "raw": raw,
                "source": source,
            })

        for col in week_columns:
            iso = week_by_col[col]
            text, kind = effective(row, col)
            if service_fill(kind) or kind is None:
                if text and str(text).strip() and kind is None:
                    sort, payload = classify_text(text, role, name_merges)
                    if sort == "vacation":
                        if payload:
                            add_vacation(payload, iso, str(text).strip(), "cell")
                        else:
                            unparsed.append({
                                "row": row,
                                "cell": f"{get_column_letter(col)}{row}",
                                "text": str(text).strip(),
                                "reason": "отпуск без известного имени",
                            })
                    elif sort == "note":
                        row_notes.append(str(text).strip())
                    elif sort == "person":
                        named_in_grid = payload
                        parse_notes.append(
                            f"стр.{row} {get_column_letter(col)}: «{str(text).strip()}» без заливки — не занятость"
                        )
                    elif sort != "empty":
                        unparsed.append({
                            "row": row,
                            "cell": f"{get_column_letter(col)}{row}",
                            "text": str(text).strip(),
                            "reason": "текст без заливки",
                        })
                continue

            sort, payload = classify_text(text, role, name_merges)
            if sort == "vacation":
                if payload:
                    source = "merge" if merges_by_cell.get((row, col)) else "cell"
                    add_vacation(payload, iso, str(text).strip() if text else "отпуск", source)
                else:
                    unparsed.append({
                        "row": row,
                        "cell": f"{get_column_letter(col)}{row}",
                        "text": str(text).strip() if text else "",
                        "reason": "отпуск без известного имени",
                    })
                continue
            if sort == "note":
                row_notes.append(str(payload))
                continue
            if sort == "unknown":
                unparsed.append({
                    "row": row,
                    "cell": f"{get_column_letter(col)}{row}",
                    "text": str(payload),
                    "reason": "не разобран текст заливки",
                })
                continue
            if sort == "need":
                current_kind, current_value = "need", payload
                add_bucket(payload, iso, is_need=True, is_person=False)
                continue
            if sort == "track":
                current_kind, current_value = "track", payload
                add_bucket(payload, iso, is_need=False, is_person=False)
                continue
            if sort == "person":
                current_kind, current_value = "person", payload
                named_in_grid = payload
                add_bucket(payload, iso, is_need=False, is_person=True)
                continue
            # Empty paint or a work label («БТ», «верстка», «правки») stays with the current person.
            if current_kind == "need":
                add_bucket(current_value, iso, is_need=True, is_person=False)
            elif current_kind == "track":
                add_bucket(current_value, iso, is_need=False, is_person=False)
            elif current_kind == "person" and current_value:
                add_bucket(current_value, iso, is_need=False, is_person=True)
            else:
                add_bucket("—", iso, is_need=False, is_person=False)

        for comment_col in week_columns:
            cell = sheet.cell(row, comment_col)
            if not cell.comment or not cell.comment.text:
                continue
            comment = str(cell.comment.text).strip()
            body_lines = []
            for line in comment.splitlines():
                line = line.strip()
                if not line:
                    continue
                if not body_lines and line.endswith(":"):
                    continue
                body_lines.append(line)
            body = " ".join(body_lines)
            if "отпуск" in fold(body):
                sort, payload = classify_text(body, role, name_merges)
                if sort == "vacation" and payload:
                    add_vacation(payload, week_by_col[comment_col], body, "comment")
                else:
                    unparsed.append({
                        "row": row,
                        "cell": f"{get_column_letter(comment_col)}{row}",
                        "text": body,
                        "reason": "комментарий про отпуск без известного имени",
                    })
            else:
                row_notes.append(re.sub(r"\s+", " ", comment))

        if column and named_in_grid and named_in_grid != column:
            parse_notes.append(
                f"стр.{row} колонка D «{str(person_value).strip()}» → {column}, "
                f"в сетке имя {named_in_grid}; пустые клетки полосы идут за последним именем"
            )

        flags = []
        notes = []
        seen_notes = []
        for note in row_notes:
            cleaned = re.sub(r"\s+", " ", note).strip()
            if cleaned and cleaned not in seen_notes:
                seen_notes.append(cleaned)
        if swapped:
            flags.append("swapped-be-fe")
            notes.append("В файле строки BE и FE перепутаны: роль поставлена по имени и заливке клетки")
        notes.extend(seen_notes)
        mismatch = declared is not None and declared != painted * 5
        task_type = "техдолг" if "техдолг" in fold(task) else ("обсуждается" if discuss else "")

        if discuss and not buckets:
            entries.append({
                "team": team,
                "task": task,
                "resource": "?",
                "role": role,
                "ticket": ticket,
                "type": task_type,
                "row": row,
                "declaredDays": declared,
                "paintedDays": 0,
                "daysMismatch": False,
                "weeks": {},
                "flags": flags + ["discuss"],
                "notes": notes + ["Без дат, в файле «?» — задача обсуждается"],
                "noCalendar": True,
                "isNeed": False,
                "isPerson": False,
            })
            continue

        if not buckets:
            if declared is not None or column or seen_notes:
                blank_rows.append({
                    "row": row,
                    "team": team,
                    "task": task,
                    "role": role,
                    "resource": column or (str(person_value).strip() if person_value else ""),
                    "declaredDays": declared,
                    "notes": seen_notes,
                })
            continue

        for bucket in buckets.values():
            entries.append({
                "team": team,
                "task": task,
                "resource": bucket["resource"],
                "role": role,
                "ticket": ticket,
                "type": task_type,
                "row": row,
                "declaredDays": declared,
                "paintedDays": painted * 5,
                "daysMismatch": mismatch,
                "weeks": bucket["weeks"],
                "flags": list(flags),
                "notes": list(notes),
                "noCalendar": False,
                "isNeed": bucket["isNeed"],
                "isPerson": bucket["isPerson"],
            })

    mark_suspicious_copy(entries)
    allowed = set(source_tasks)
    dropped_tasks = sorted({entry["task"] for entry in entries if entry["task"] not in allowed})
    entries = [entry for entry in entries if entry["task"] in allowed]
    vacations = [item for item in vacations if item.get("task") in allowed]
    blank_rows = [item for item in blank_rows if item.get("task") in allowed]
    deduped_notes = []
    for note in parse_notes:
        if note not in deduped_notes:
            deduped_notes.append(note)

    for item in name_merges:
        item.pop("roleHint", None)
        item["seen"] = sorted(set(item["seen"]), key=lambda value: value.casefold())

    not_merged = [
        "Вова и Вова? не склеены с Владимир Аксенов / Вова А: в файле на этих строках нет фамилии",
        "Антон Фомин не склеен с Антон Калинкин и Антон Мерзликин",
        "Миша на строках QA не склеен с Миша Б (PD, DUX Миша)",
        "Катя и Катя Ж склеены между собой; фамилия в ячейках не написана (комментарии листа оставляет Жогина Екатерина)",
    ]

    return {
        "generated": "2026-12-01T00:00:00+03:00",
        "title": "РМ Орига",
        "source": path.name,
        "personMode": True,
        "deadline": DEADLINE,
        "holidayWeeks": [HOLIDAY_WEEK],
        "cellDays": 5,
        "teams": TEAMS,
        "weeks": weeks,
        "entries": entries,
        "vacations": vacations,
        "nameMerges": sorted(name_merges, key=lambda item: item["canonical"]),
        "notMerged": not_merged,
        "unparsed": unparsed,
        "parseNotes": deduped_notes,
        "blankRows": blank_rows,
        "sourceTasks": source_tasks,
        "droppedTasks": dropped_tasks,
    }


def mark_suspicious_copy(entries: list[dict]) -> None:
    groups = defaultdict(list)
    for entry in entries:
        if entry.get("resource") != "Миша Б" or entry.get("role") != "PD":
            continue
        if not re.match(r"3\.[1-5]\b", entry.get("task") or ""):
            continue
        signature = tuple(sorted(entry.get("weeks") or []))
        groups[signature].append(entry)
    for group in groups.values():
        tasks = {entry["task"] for entry in group}
        if len(tasks) < 2:
            continue
        for entry in group:
            if "suspicious-copy" not in entry["flags"]:
                entry["flags"].append("suspicious-copy")
            note = "Одинаковые полоски Миши Б на комбо 3.1–3.5 до 30.11 оставлены как в файле: похоже на копипаст"
            if note not in entry["notes"]:
                entry["notes"].append(note)


def upsert_catalog(payload: dict) -> None:
    catalog = {
        "default": TIMELINE_ID,
        "timelines": [
            {
                "id": TIMELINE_ID,
                "title": "РМ Орига",
                "period": "12 октября 2026 — 10 мая 2027",
                "file": OUT.name,
            }
        ],
    }
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    import sys

    source = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_XLSX
    payload = build(source)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    upsert_catalog(payload)
    tasks = {entry["task"] for entry in payload["entries"]}
    print(f"wrote {OUT.name}: {len(payload['entries'])} entries, {len(tasks)} tasks, {len(payload['weeks'])} weeks")
    print(f"source tasks {len(payload['sourceTasks'])}, dropped {payload['droppedTasks']}")
    print(f"vacations {len(payload['vacations'])}, unparsed {len(payload['unparsed'])}, blank {len(payload['blankRows'])}")
    if payload["unparsed"]:
        for item in payload["unparsed"]:
            print(" UNPARSED", item)


if __name__ == "__main__":
    main()
