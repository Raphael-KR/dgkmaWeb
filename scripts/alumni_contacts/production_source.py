"""Fetch the production roster over Replit SSH without persisting personal data."""
import json
from pathlib import Path
import re
import shlex
import subprocess


_WORKER = Path(__file__).with_name("read-production-roster.mjs")
_DESTINATION = "dc5e5541-525b-4ad6-b914-2d2db70cb4a9@ssh.sisko.replit.dev"
_GENERATION = re.compile(r"(?:졸업\s*)?0*([1-9][0-9]*)\s*기?")
GRADUATE_FAMILY_NAME = "동국한의대학원"


def read_production_roster():
    """Return uid, department, cohort, first, last and phone for each roster row."""
    # The command contains only fixed worker code. Member data returns through stdout.
    remote = "cd /home/runner/workspace && node --input-type=module --eval " + shlex.quote(
        _WORKER.read_text(encoding="utf-8")
    )
    try:
        read = subprocess.run(
            ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=12", "-i",
             str(Path.home() / ".ssh/replit"), "-p", "22", _DESTINATION, remote],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=90,
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError("Replit 운영 명부 조회 시간이 초과되었습니다.") from None
    if read.returncode:
        reason = {
            2: "Replit 운영 DB 연결 설정을 확인하세요.",
            3: "운영 DB 이름 또는 읽기 전용 모드가 다릅니다.",
            4: "운영 명부 쿼리를 실행하지 못했습니다.",
            255: "Replit SSH 연결을 확인하세요.",
        }.get(read.returncode, f"Replit 실행 상태 {read.returncode}을 확인하세요.")
        raise RuntimeError(reason)
    try:
        rows = json.loads(read.stdout)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ValueError("Replit 운영 명부 응답 형식을 확인하세요.") from None
    if not isinstance(rows, list) or not rows:
        raise ValueError("운영 기본명부 행을 확인할 수 없습니다.")
    result = []
    for row in rows:
        cohort = row["cohort"]
        if row["department"] == "대학원":
            last = GRADUATE_FAMILY_NAME
        else:
            number = _GENERATION.fullmatch((cohort or "").strip())
            last = f"동국한의{number[1]}기" if number else ""
        result.append(dict(uid=row["uid"], department=row["department"] or "",
                           cohort=cohort, first=row["first"], last=last, phone=row["phone"] or ""))
    return result
