# 부고 작성기 원본

Python 생성기와 검증기의 출처는 [동문회 부고 작성 스킬](/Users/raphael/Playground/codex-agent-governance/codex-personal-assets/skills/dgkma-obituary-writer/SKILL.md)이다. 명예회장 직함이 명시된 경우 웹 어댑터는 검증된 본문 머리말을 게시글 제목에도 사용한다. Replit에서는 이 디렉터리의 코드를 실행한다.

`bridge.py`는 stdin의 JSON만 받아 홈페이지 본문을 작성·검증한다. upstream CLI의 URL 조회 기능은 웹에서 실행하지 않는다. 공개 링크는 기존 서버의 SSRF 방어 fetcher로 읽는다. Python 3.10+ 표준 라이브러리만 필요하며 서버 실행 cwd에 이 디렉터리가 포함되어야 한다.

| 프로젝트 파일 | 웹에서 사용하는 기능 |
|---|---|
| [render_obituary.py](render_obituary.py) | 부고 본문과 회원 호칭 생성 |
| [validate_obituary.py](validate_obituary.py) | 생성된 문안의 형식과 확인된 사실 검증 |
| [extract_gipoom.py](extract_gipoom.py) | 서버가 수집한 응답에서 부고 항목 선택과 날짜 해석 |
