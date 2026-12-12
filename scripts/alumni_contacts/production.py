"""Compare the production roster with Google Contacts, or apply selected UUIDs."""
import argparse
import csv
import json
import os
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from .__main__ import safe_cell
from .formats import people_card
from .google_api import _private_json
from .production_compare import classify
from .production_source import read_production_roster
from .reconcile import fingerprint
from .roster_source import account
from .writes import _contact_source


STATUS = {"same": "일치", "create": "신규", "update": "수정", "duplicate": "중복 후보",
          "review": "수동 검토", "contact_only": "주소록에만 있음"}
FIELDS = {"names": "기수·성명", "phoneNumbers": "휴대전화", "userDefined": "동문 UUID"}


def compare_live(api):
    rows = read_production_roster()
    people, group, press = api.inventory()
    records = classify(rows, people, group, press)
    return rows, people, group, press, records


def make_plan(rows, people, group, press, records):
    sources = {row["uid"]: row for row in rows}
    cards = {person["resourceName"]: person for person in people}
    eligible = {}
    for item in records:
        if item["status"] not in {"create", "update"}:
            continue
        uid = item["uid"]
        rid = item["resource"]
        eligible[uid] = {"status": item["status"], "resource": rid, "fields": item["fields"],
                         "source_hash": fingerprint(sources[uid]),
                         "etag": _contact_source(cards[rid])["etag"] if rid else ""}
    return {"kind": "production-uuid", "version": 1, "group": group, "press": press,
            "eligible": eligible}


def masked_phone(value):
    digits = "".join(c for c in value if c.isdigit())
    return "…" + digits[-4:] if digits else ""


def write_review(folder, rows, people, group, press, records):
    if sum(r["source"] for r in records) != len(rows):
        raise ValueError("운영 명부 행 수와 비교 결과 수가 다릅니다.")
    plan = make_plan(rows, people, group, press, records)
    sources = {row["uid"]: row for row in rows}
    cards = {person["resourceName"]: people_card(person, group, press) for person in people}
    summary = {
        "checked_at": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "database": "neondb", "source_rows": len(rows), "all_contacts": len(cards),
        "label_cards": sum(card["target"] for card in cards.values()),
        "protected_overlap": sum(card["target"] and card["press"] for card in cards.values()),
        "source_counts": dict(Counter(r["status"] for r in records if r["source"])),
        "unmatched_card_counts": dict(Counter(r["status"] for r in records if not r["source"])),
    }
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    with (folder / "candidates.csv").open("x", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["판정", "기준", "동문 UUID", "명부 학과", "명부 기수", "명부 성명", "주소록 기수·성명",
                         "변경 필드", "명부 번호 끝4자리", "카드 번호 끝4자리", "판정 근거"])
        for item in records:
            if item["status"] == "same":
                continue
            row = sources.get(item["uid"], {}) if item["source"] else {}
            card = cards.get(item["resource"], {})
            visible = card.get("target") and not card.get("press")
            phones = "phoneNumbers" in item["fields"]
            fields = []
            for field in item["fields"]:
                if field == "names" and visible:
                    if row.get("last") != card["last"]:
                        fields.append("기수 표기")
                    if row.get("first") != card["first"]:
                        fields.append("성명")
                else:
                    fields.append(FIELDS[field])
            cells = [STATUS[item["status"]], "명부" if item["source"] else "주소록", item["uid"],
                     row.get("department", ""), row.get("cohort") or "", row.get("first", ""),
                     (card["last"] + " " + card["first"]).strip() if visible else "",
                     ", ".join(fields),
                     masked_phone(row.get("phone", "")) if phones else "",
                     ", ".join(masked_phone(p) for p in card["phones"]) if visible and phones else "",
                     item["reason"]]
            writer.writerow(map(safe_cell, cells))
    for filename, data in [("summary.json", summary), ("plan.json", plan)]:
        with (folder / filename).open("x", encoding="utf-8") as stream:
            json.dump(data, stream, indent=2, ensure_ascii=False)
            stream.write("\n")
    print(json.dumps(summary, ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description="운영 DB 명부 → 동문회 Google 주소록")
    commands = parser.add_subparsers(dest="command", required=True)
    preview = commands.add_parser("preview", help="운영 DB 및 Google 읽기 전용 비교")
    preview.add_argument("--output", required=True, type=Path, help="새 비공개 검토 폴더")
    apply = commands.add_parser("apply", help="검토한 계획에서 지정한 UUID만 반영")
    apply.add_argument("--plan", required=True, type=Path)
    apply.add_argument("--uids", required=True, nargs="+", metavar="UUID")
    args = parser.parse_args()
    os.umask(0o077)
    # Use the established association grant. Preview disables mutation methods locally.
    api = account(write=True)
    if args.command == "preview":
        api.write = False
        write_review(args.output, *compare_live(api))
        return 0

    from .production_apply import apply_selected
    plan = _private_json(args.plan)

    def load_current():
        rows, people, group, press, records = compare_live(api)
        return make_plan(rows, people, group, press, records), rows, people, group, press

    results = apply_selected(api, plan, args.uids, load_current, api.token_path.parent)
    print(json.dumps(results, ensure_ascii=False))
    return int(any(item["status"] != "verified" for item in results))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, RuntimeError, ValueError) as exc:
        sys.exit(str(exc))
