"""Compare the production roster against all saved People contacts without I/O."""

from collections import defaultdict
import re
from uuid import UUID

from .compare import MOBILE_TYPES, _text, mobile_key
from .production_source import GRADUATE_FAMILY_NAME
from .roster_fields import changes
from .writes import _contact_source, _memberships

_MOBILE_LABELS = MOBILE_TYPES | {"모바일", "이동전화"}


def _uuid(value):
    try:
        uid = UUID(str(value).strip())
    except ValueError:
        return ""
    return str(uid) if uid.version == 4 else ""


def _uids(person):
    return [item.get("value") for item in person.get("userDefined", [])
            if item.get("key") == "alumni_uid"]


def _row_issues(row):
    issues = []
    if not _text(row.get("uid")):
        issues.append("동문 UUID 누락")
    elif _uuid(row["uid"]) != row["uid"]:
        issues.append("동문 UUID 형식 오류")
    if not _text(row.get("first")):
        issues.append("명부 성명 누락")
    if _text(row.get("department")) == "대학원":
        if row.get("cohort", "") is not None:
            issues.append("대학원 동문의 졸업기수는 SQL NULL이어야 합니다")
        elif row.get("last") != GRADUATE_FAMILY_NAME:
            issues.append(f"대학원 동문의 주소록 성 표기는 {GRADUATE_FAMILY_NAME}이어야 합니다")
    elif not _text(row.get("cohort")):
        issues.append("명부 기수 누락")
    elif not _text(row.get("last")):
        issues.append("해당 기수의 주소록 성 표기 미확정")
    if not _text(row.get("phone")):
        issues.append("명부 휴대전화 누락")
    elif not mobile_key(row["phone"]):
        issues.append("명부 휴대전화 형식 오류")
    return issues


def managed_changes(row, person):
    """Build changed People arrays for a known UUID, or all managed arrays for {}."""
    issues = _row_issues(row)
    if issues:
        raise ValueError(", ".join(issues))
    if person and _uids(person) != [row["uid"]]:
        raise ValueError("카드에 명부와 일치하는 UUID가 정확히 하나 있어야 합니다.")

    # Never promote an auxiliary number over a distinct roster mobile, or pick
    # one of several mobile slots. A missing DB number does not clear the card.
    desired = mobile_key(row["phone"])
    phones = person.get("phoneNumbers", [])
    mobile_indices = [i for i, p in enumerate(phones)
                      if _text(p.get("type")).lstrip("*").strip().casefold() in _MOBILE_LABELS]
    mobiles = [phones[i] for i in mobile_indices]
    matches = [p for p in phones if mobile_key(p.get("value")) == desired]
    if len(mobiles) > 1 or len(matches) > 1 or (mobiles and matches and mobiles != matches):
        raise ValueError("명부용 휴대전화 항목을 하나로 특정할 수 없습니다.")
    if not mobiles and not matches and any(
        not p.get("type") and mobile_key(p.get("value")) for p in phones
    ):
        raise ValueError("유형 없는 기존 휴대전화의 용도를 확인하세요.")

    # Reuse the sheet writer's merge and source-ownership checks with only
    # the production projection. No organization data enters the comparison.
    projection = {k: person[k] for k in ("metadata", "names", "phoneNumbers", "userDefined")
                  if k in person}
    if mobiles:
        # Compare equivalent labels without overwriting a localized label.
        slot = mobile_indices[0]
        projection["phoneNumbers"] = list(phones)
        projection["phoneNumbers"][slot] = {**phones[slot], "type": "mobile"}
    patch = changes({**row, "org": "", "title": ""}, projection)
    if mobiles and "phoneNumbers" in patch:
        patch["phoneNumbers"][slot]["type"] = phones[slot]["type"]
    return patch


def _compact(value):
    return "".join(_text(value).split())


def _cohort_name(value):
    value = _compact(value)
    if value.startswith(GRADUATE_FAMILY_NAME):
        return value if len(value) > len(GRADUATE_FAMILY_NAME) else ""
    match = re.fullmatch(r"(?:동국한의대?|졸업)?0*([1-9][0-9]*)기(.+)", value)
    if match:
        return f"{match[1]}기{match[2]}"
    return "" if re.fullmatch(r"[가-힣]+[A-Z]?", value) else value


def _keys(uid_values, names, phones):
    keys = {("uuid", key) for value in uid_values if (key := _uuid(value))}
    keys.update(("name", key) for value in names if (key := _cohort_name(value)))
    keys.update(("phone", key) for value in phones if (key := mobile_key(value)))
    return keys


def _person_names(person):
    # Accept legacy exports which put both the cohort and the name in one field.
    names, plain = set(), set()
    for item in person.get("names", []):
        components = _compact(item.get("familyName")) + _compact(item.get("givenName"))
        # A display alias may still contain a namesake's old, unsuffixed name.
        # Use presentation fields only for cards without structured components.
        values = {components} if components else {
            _compact(item.get(key)) for key in ("unstructuredName", "displayName", "displayNameLastFirst")
        }
        names.update(values - {""})
        plain.update(n for n in values if not n.startswith(GRADUATE_FAMILY_NAME)
                     and re.fullmatch(r"[가-힣]{2,8}[A-Z]?", n))
    return names, plain


def _index(keys_by_item):
    result = defaultdict(set)
    for i, keys in enumerate(keys_by_item):
        for key in keys:
            result[key].add(i)
    return result


def _hits(keys, index):
    return {i for key in keys for i in index.get(key, ())}


def classify(rows, people, group, press):
    """Return a decision for every DB row followed by unclaimed target cards.

    source distinguishes DB rows from standalone cards. fields lists the
    changed People arrays. reason is safe to display without masking numbers.
    """
    if not group or not press or group == press:
        raise ValueError("대상 라벨과 신문사 라벨을 각각 식별해야 합니다.")
    rows = list(rows)
    cards = sorted(people, key=lambda p: p["resourceName"])
    resources = [p["resourceName"] for p in cards]
    if not all(resources) or len(set(resources)) != len(cards):
        raise ValueError("카드 식별자가 누락되거나 중복되었습니다.")

    row_keys = [_keys([r.get("uid")], [_compact(r.get("last")) + _compact(r.get("first"))],
                      [r.get("phone")]) for r in rows]
    roster = _index(row_keys)
    card_keys = []
    plain_names = defaultdict(set)
    memberships = [_memberships(p) for p in cards]
    for i, person in enumerate(cards):
        names, plain = _person_names(person)
        uids = _uids(person)
        card_keys.append(_keys(uids, names, (p.get("value") for p in person.get("phoneNumbers", []))))
        owners = roster.get(("uuid", _uuid(uids[0])), ()) if len(uids) == 1 else ()
        known_name = ""
        if len(owners) == 1:
            owner = rows[next(iter(owners))]
            if uids == [owner.get("uid")]:
                known_name = _compact(owner.get("first"))
        for name in plain:
            # A correctly identified namesake from a different cohort is no
            # evidence against a new member with the same Korean name.
            if name != known_name:
                plain_names[name].add(i)
    contacts = _index(card_keys)
    decisions = []
    claimed = set()

    for i, row in enumerate(rows):
        keys = row_keys[i]
        same_uuid = contacts.get(("uuid", _uuid(row.get("uid"))), set())
        candidates = _hits(keys, contacts)
        if len(same_uuid) == 1:
            c = next(iter(same_uuid))
            candidates |= _hits(card_keys[c], contacts)
        if not candidates:
            name = _compact(row.get("first"))
            candidates = plain_names[name] | plain_names[re.sub(r"(?<=[가-힣])[AB]$", "", name)]
        claimed.update(candidates)
        fields = {}
        resource = ""
        if len(candidates) == 1:
            c = next(iter(candidates))
            if group in memberships[c] and press not in memberships[c]:
                resource = resources[c]
        issues = _row_issues(row)
        if issues:
            phone = mobile_key(row.get("phone"))
            uid = _uuid(row.get("uid"))
            uid_evidence = f"같은 UUID 카드 {len(same_uuid)}개" if uid else "UUID 대조 불가"
            phone_evidence = (f"같은 휴대전화 카드 {len(contacts.get(('phone', phone), ()))}개"
                              if phone else "휴대전화 대조 불가")
            status = "review"
            reason = f"{', '.join(issues)}. 주소록에서 {uid_evidence}, {phone_evidence}."
        elif len(_hits(keys, roster)) > 1:
            status, reason = "duplicate", "명부의 UUID·기수와 성명·휴대전화 중 중복된 값이 있습니다."
        elif len(candidates) > 1:
            status, reason = "duplicate", "UUID·성명·번호의 대조 결과가 여러 카드에 걸쳐 있습니다."
        elif any(press in memberships[c] or group not in memberships[c] for c in candidates):
            status, reason = "review", "신문사 또는 대상 라벨 밖의 카드와 겹칩니다."
        elif not same_uuid and candidates:
            status, reason = "review", "성명 또는 번호 후보 카드의 UUID가 명부와 일치하지 않습니다."
        elif not candidates:
            status, reason = "create", "전체 주소록에 대응 카드가 없습니다."
            fields = managed_changes(row, {})
        else:
            c = next(iter(same_uuid))
            if len(_hits(card_keys[c], roster)) > 1:
                status, reason = "duplicate", "카드의 UUID·기수와 성명·번호가 다른 명부 행과 겹칩니다."
            elif len(_uids(cards[c])) > 1:
                status, reason = "duplicate", "같은 카드에 동문 UUID 항목이 여러 개 있습니다."
            else:
                try:
                    fields = managed_changes(row, cards[c])
                    if fields:
                        _contact_source(cards[c])
                except ValueError as exc:
                    fields = {}
                    status, reason = "review", str(exc)
                else:
                    status = "update" if fields else "same"
                    reason = "같은 UUID 카드의 관리 필드가 다릅니다." if fields else ""
        decisions.append(dict(source=True, uid=row.get("uid") or "", cohort=row.get("cohort"),
                              first=row.get("first") or "", status=status, reason=reason,
                              resource=resource, fields=sorted(fields)))

    for i, person in enumerate(cards):
        if i in claimed or group not in memberships[i]:
            continue
        uids = _uids(person)
        uid = _uuid(uids[0]) if len(uids) == 1 else ""
        names = person.get("names") or [{}]
        first, cohort, resource = names[0].get("givenName", ""), names[0].get("familyName", ""), resources[i]
        if press in memberships[i]:
            status, reason = "review", "신문사 보호 카드입니다."
            uid, first, cohort, resource = "", "", "", ""
        elif len(_hits(card_keys[i], contacts)) > 1:
            status, reason = "duplicate", "명부에 대응하지 않은 카드끼리 식별값이 겹칩니다."
        elif not uid or uids != [uid]:
            status, reason = "review", "명부에 대응하지 않은 카드의 UUID가 없거나 유일한 정규값이 아닙니다."
        else:
            status, reason = "contact_only", "주소록에만 있습니다. 카드를 보존합니다."
        decisions.append(dict(source=False, uid=uid, cohort=cohort, first=first, status=status,
                              reason=reason, resource=resource, fields=[]))
    return decisions
