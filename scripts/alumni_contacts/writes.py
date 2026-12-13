"""Shared contact field and version checks for comparison and production readback."""

from collections import Counter
from copy import deepcopy
import json

from .compare import mobile_key


READ_ONLY = {
    "names": {"metadata", "displayName", "displayNameLastFirst"},
    "phoneNumbers": {"metadata", "formattedType", "canonicalForm"},
    "organizations": {"metadata", "formattedType"},
}


def _memberships(person):
    return {
        entry["contactGroupMembership"]["contactGroupResourceName"]
        for entry in person.get("memberships", [])
        if "contactGroupMembership" in entry
    }


def _contact_source(person):
    sources = [item for item in person.get("metadata", {}).get("sources", [])
               if item.get("type") == "CONTACT"]
    if len(sources) != 1 or not sources[0].get("id") or not sources[0].get("etag"):
        raise ValueError("연락처의 고유 CONTACT 소스와 버전을 확인할 수 없습니다.")
    return {key: sources[0][key] for key in ("type", "id", "etag")}


def _items(person, field):
    return [{key: deepcopy(value) for key, value in item.items() if key not in READ_ONLY[field]}
            for item in person.get(field, [])]


def _snapshot(person, field):
    # Ignore output formatting, ordering and absent empty strings in API readback.
    result = Counter()
    for item in _items(person, field):
        if field == "phoneNumbers" and item.get("value"):
            item["value"] = mobile_key(item["value"]) or item["value"]
        result[json.dumps({k: v for k, v in item.items() if v != ""}, sort_keys=True)] += 1
    return result


def _custom(person):
    return Counter((entry.get("key", ""), entry.get("value", ""))
                   for entry in person.get("userDefined", []))
