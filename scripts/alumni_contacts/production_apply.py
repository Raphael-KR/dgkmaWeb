"""Apply reviewed production-roster UUIDs and verify each saved contact."""
import fcntl
import json
import os
import stat
import time
from contextlib import contextmanager
from pathlib import Path

from .compare import mobile_key
from .google_api import GoogleApiError
from .production_compare import managed_changes
from .reconcile import fingerprint
from .roster_batch import _custom
from .writes import READ_ONLY, _contact_source, _memberships, _snapshot


@contextmanager
def _operations(state_dir):
    # Use the same lock and phone key as the earlier sheet-based writer.
    directory = Path(state_dir)
    directory.mkdir(parents=True, mode=0o700, exist_ok=True)
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise ValueError("작업 기록 폴더의 소유자와 쓰기 권한을 확인하세요.")
    flags = os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(directory / "operations.jsonl", flags, 0o600), "a+",
                   encoding="utf-8") as log:
        info = os.fstat(log.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError(f"작업 기록은 사용자 전용 파일이어야 합니다. 현재 모드 {stat.S_IMODE(info.st_mode):04o}")
        try:
            fcntl.flock(log, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("다른 주소록 적용 작업이 같은 작업 기록을 사용 중입니다.") from None
        yield log


def _created_keys(log):
    log.seek(0)
    keys = set()
    for number, line in enumerate(log, 1):
        try:
            event = json.loads(line)
            if event["status"] == "create_pending":
                keys.add(event["key"])
                if "uid_key" in event:
                    keys.add(event["uid_key"])
        except (ValueError, TypeError, KeyError):
            raise ValueError(f"작업 기록 {number}행의 이전 생성 요청을 확인할 수 없습니다.") from None
    return keys


def _record(log, key, uid_key, status, resource=""):
    event = dict(key=key, uid_key=uid_key, status=status, time=int(time.time()))
    if resource:
        event["resource"] = resource
    log.write(json.dumps(event) + "\n")
    log.flush()
    os.fsync(log.fileno())


def _prepare(api, row, entry, persons, group, press):
    before = {}
    resource = entry["resource"]
    creating = entry["status"] == "create"
    if creating:
        if resource:
            raise ValueError("신규 후보에 기존 카드 ID가 있습니다.")
    else:
        previous = persons[resource]
        before = api.get_contact(resource)
        version = _contact_source(before)
        if (before.get("resourceName") != resource or version != _contact_source(previous)
                or version["etag"] != entry["etag"]):
            raise ValueError("수정 직전 재조회에서 카드 ID 또는 CONTACT etag가 검토 시점과 달라졌습니다.")
        groups = _memberships(before)
        uids = [item.get("value") for item in before.get("userDefined", [])
                if item.get("key") == "alumni_uid"]
        if group not in groups or press in groups or uids != [row["uid"]]:
            raise ValueError(f"수정 직전 재조회에서 대상 라벨 또는 UUID가 다릅니다. UUID 항목 {len(uids)}개.")

    patch = managed_changes(row, before)
    allowed = {"names", "phoneNumbers", "userDefined"} if creating else {"names", "phoneNumbers"}
    if not patch or set(patch) - allowed or sorted(patch) != sorted(entry["fields"]):
        raise ValueError(f"검토 필드 {entry['fields']}와 재계산한 필드 {sorted(patch)}를 확인하세요.")
    if creating:
        patch["memberships"] = [{"contactGroupMembership": {"contactGroupResourceName": group}}]
        return patch, patch
    body = {**patch, "resourceName": resource, "metadata": {"sources": [_contact_source(before)]}}
    return body, {**before, **patch}


def _verify(api, resource, expected, group, press, creating):
    actual = api.get_contact(resource)
    groups = _memberships(actual)
    if actual.get("resourceName") != resource or group not in groups or press in groups:
        raise ValueError("재조회한 카드 ID 또는 대상·보호 라벨이 쓰기 요청과 다릅니다.")
    source = _contact_source(actual)
    if not creating and (source["id"] != _contact_source(expected)["id"] or groups != _memberships(expected)):
        raise ValueError("재조회한 카드의 CONTACT 원본 또는 기존 라벨이 변경됐습니다.")
    if creating and len(expected.get("names", [])) == len(actual.get("names", [])) == 1:
        # People may derive unstructuredName from the two submitted name components.
        name = expected["names"][0]
        full_name = actual["names"][0].get("unstructuredName")
        if full_name and "unstructuredName" not in name:
            family, given = name.get("familyName", ""), name.get("givenName", "")
            if full_name in (family + given, given + family, f"{family} {given}", f"{given} {family}"):
                expected = {**expected, "names": [{**name, "unstructuredName": full_name}]}
    different = [f for f in READ_ONLY if _snapshot(actual, f) != _snapshot(expected, f)]
    if _custom(actual) != _custom(expected):
        different.append("userDefined")
    if different:
        raise ValueError(f"재조회한 필드 {', '.join(different)}가 예상한 값과 다릅니다.")


def apply_selected(api, plan, selected_uids, load_current, state_dir):
    """load_current returns (fresh_plan, rows, people, group, press) while locked."""
    if not api.write or plan.get("kind") != "production-uuid" or plan.get("version") != 1:
        raise ValueError("운영 명부 UUID 비교 계획(버전 1)과 쓰기 모드가 필요합니다.")
    results = []
    with _operations(state_dir) as log:
        created = _created_keys(log)
        fresh, rows, people, group, press = load_current()
        if (not group or not press or group == press or
                any(fresh.get(k) != plan.get(k) for k in ("kind", "version", "group", "press")) or
                (group, press) != (plan.get("group"), plan.get("press"))):
            raise ValueError("운영 명부의 계획 버전 또는 현재 대상·보호 라벨이 검토 시점과 다릅니다.")
        roster = {row["uid"]: row for row in rows}
        persons = {person["resourceName"]: person for person in people}
        for uid in dict.fromkeys(selected_uids):
            approved = plan["eligible"].get(uid)
            current = fresh["eligible"].get(uid)
            result = {"uid": uid, "status": "skipped"}
            results.append(result)
            if not approved or approved != current or current["status"] not in {"create", "update"}:
                result["reason"] = "검토한 적용 후보와 현재 후보가 일치하지 않습니다. 새 미리보기를 확인하세요."
                continue
            row = roster[uid]
            creating = current["status"] == "create"
            uid_key = fingerprint(["production-alumni-uuid", uid])
            phone_key = fingerprint(["alumni-contact", mobile_key(row["phone"])])
            if creating and (uid_key in created or phone_key in created):
                result["reason"] = "이 UUID 또는 번호의 이전 생성 요청이 있습니다. 작업 기록과 주소록을 대조하세요."
                continue
            try:
                body, expected = _prepare(api, row, current, persons, group, press)
            except (ValueError, GoogleApiError) as exc:
                result["reason"] = str(exc)
                continue
            key = phone_key if creating else uid_key
            resource = current["resource"]
            _record(log, key, uid_key, current["status"] + "_pending", resource)
            if creating:
                created.update((uid_key, phone_key))
            try:
                saved = api.create_contact(body) if creating else api.update_contact(body, current["fields"])
                saved_id = saved.get("resourceName") if isinstance(saved, dict) else None
                if not saved_id or (not creating and saved_id != resource):
                    raise ValueError("쓰기 응답에서 요청한 카드 ID를 확인할 수 없습니다.")
                resource = saved_id
                _verify(api, resource, expected, group, press, creating)
            except (ValueError, GoogleApiError) as exc:
                result.update(status="unverified", reason=str(exc))
                if resource:
                    result["resource"] = resource
                _record(log, key, uid_key, "unverified", resource)
                continue
            _record(log, key, uid_key, "verified", resource)
            result.update(status="verified", resource=resource)
    return results
