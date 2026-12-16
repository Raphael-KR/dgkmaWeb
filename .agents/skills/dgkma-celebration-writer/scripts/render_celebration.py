#!/usr/bin/env python3
"""Convert approved facts only. No HTTP, credentials, storage, or sending."""

import argparse
import datetime as dt
import json
import re
import sys
from urllib.parse import urlsplit


def line(value):
    if value is None:
        return ""
    if not isinstance(value, str) or re.search(r"[\r\n]|https?://|~~~|\x60{3}", value, re.I):
        raise ValueError("항목은 주소가 없는 한 줄로 확인하세요.")
    return value.strip()


def link(data):
    post, source = data.get("postUrl"), data.get("sourceUrl")
    if data.get("isHidden") is True or data.get("isPublished") is False:
        raise ValueError("게시 상태와 공개 범위를 확인하세요.")
    if post:
        if not re.fullmatch(r"https://dgkma\.org/p/[1-9]\d*", post):
            raise ValueError("게시를 확인한 홈페이지 글 주소가 필요합니다.")
        return post
    if not source:
        return ""
    parsed = urlsplit(source)
    host = (parsed.hostname or "").rstrip(".").lower()
    if (parsed.scheme not in ("http", "https") or not host or parsed.username
            or re.search(r"[\s\\<>]", source)
            or any(host == domain or host.endswith("." + domain)
                   for domain in ("band.us", "band.com", "band.naver.com", "bandurl.com", "dgkma.org"))):
        raise ValueError("공개 원문 주소를 확인하세요.")
    return source


def member_label(value):
    return re.sub(r"(?<![가-힣])(?:정회원|일반회원)(?![가-힣])", "회원", value)


def render(data, channel):
    kind = data.get("eventType")
    if kind not in ("wedding", "opening"):
        raise ValueError("결혼 또는 개원을 지정하세요.")
    wedding = kind == "wedding"
    member = line(data.get("member"))
    if not member:
        raise ValueError("학적·성명·회원 호칭을 확인하세요.")
    person = member_label(member)
    subject = "본회 " + person + "의 "
    if wedding:
        relation = line(data.get("weddingRelation"))
        if relation not in ("본인", "아들", "딸"):
            raise ValueError("본인 또는 자녀와의 관계를 확인하세요.")
        event = "결혼"
        if relation != "본인":
            child = member_label(line(data.get("childMember")))
            name = line(data.get("childName"))
            if child:
                subject += relation + "\n본회 " + child + "의 "
            elif name:
                event = f"{relation} {name} 님의 결혼"
            else:
                raise ValueError("혼인 당사자를 확인하세요.")
    else:
        clinic = line(data.get("clinicName"))
        if not clinic:
            raise ValueError("한의원명을 확인하세요.")
        event = clinic + " 개원"

    url = link(data)
    if channel == "sms-short":
        short = re.split(r" (?:권리회원|회원|동문)(?:\(|$)", person, maxsplit=1)[0]
        short += " " + (relation + " 결혼" if wedding and relation != "본인" else event)
        if data.get("flowerPolicy") or data.get("attendanceRestriction"):
            raise ValueError("제한 안내가 있는 건은 누락되지 않도록 장문을 확인하세요.")
        if not url:
            raise ValueError("회원용 요약의 학적·성명·경사와 안내 주소를 확인하세요.")
        return short + "\n" + url

    date = dt.date.fromisoformat(data["date"])
    clock = line(data.get("time"))
    place = line(data.get("place"))
    if not place or (wedding and not clock):
        raise ValueError("장소와 예식 시각을 확인하세요.")
    when = f"{date.year}년 {date.month}월 {date.day}일({'월화수목금토일'[date.weekday()]}요일)"
    if clock:
        when += " " + dt.datetime.strptime(clock, "%H:%M").strftime("%H:%M")
    details = [f"- {'일시' if clock else '개원일'}: {when}", "- 장소: " + place]
    for key, label in (("address", "주소"), ("meal", "식사"), ("parking", "주차"),
                       ("flowerPolicy", "화환"), ("attendanceRestriction", "참석"), ("note", "안내"), ("contact", "문의")):
        value = line(data.get(key))
        if value:
            details.append(f"- {label}: {value}")
    if channel == "sms-long" and not line(data.get("contact")):
        raise ValueError("장문에 공개 가능한 문의 방법을 확인하세요.")

    blocks = ["#알림 #경사", subject + event + "을 알려드립니다.", "\n".join(details)]
    accounts = data.get("approvedAccounts", [])
    child_is_member = wedding and relation != "본인" and bool(data.get("childMember"))
    if not isinstance(accounts, list) or len(accounts) > (2 if child_is_member else 1):
        raise ValueError("허용된 대상별 계좌만 한 개씩 지정하세요.")
    if accounts:
        rows = [line(a) for a in accounts]
        if not all(rows) or len(set(rows)) != len(rows):
            raise ValueError("계좌 중복·누락을 확인하세요.")
        if wedding:
            labels = [row.split()[0] for row in rows]
            allowed = {"신랑", "신부"} if relation == "본인" else {"혼주"}
            if child_is_member:
                allowed.update(("신랑", "신부"))
            if (not set(labels) <= allowed or
                    (len(labels) == 2 and (labels[0] != "혼주" or labels[1] == "혼주"))):
                raise ValueError("혼주·신랑·신부의 게시 대상과 계좌 순서를 확인하세요.")
        blocks.append("■ 마음 전하실 곳\n" + "\n".join(rows))
    if url:
        if channel == "kakao" and data.get("postUrl") and data.get("commentsConfirmed") is True:
            blocks += ["축하 인사는 동문회 홈페이지 게시글 댓글로 남겨 주세요.\n👉 " + url,
                       "축하는 톡에 쓰지 말아주세요 🙏"]
        else:
            label = "동문회 홈페이지" if data.get("postUrl") else ("모바일 청첩장" if wedding else "개원 안내")
            blocks.append("■ " + label + "\n" + url)
    blocks.append("많은 축하와 참석 부탁드립니다." if wedding else "개원을 축하하며 많은 관심과 응원 부탁드립니다.")
    blocks.append("-동국대학교한의과대학동문회-")
    return "\n\n".join(blocks)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--format", required=True, choices=("kakao", "sms-short", "sms-long"))
    args = parser.parse_args()
    try:
        body = render(json.load(sys.stdin), args.format)
    except (TypeError, KeyError, AttributeError, ValueError) as error:
        message = str(error) if type(error) is ValueError and str(error).endswith("세요.") else "입력 항목·날짜·시각을 확인하세요."
        parser.error(message)
    print("```text\n" + body + "\n```")
