# 6.16.1 게시판 구분선 수정 및 배포

2026년 12월 17일(한국 시간) [게시글 본문 편집기 기준](../reference/post-editor.md)에 맞춰 배포했다. [PR #87](https://github.com/Raphael-KR/dgkmaWeb/pull/87)의 마지막 커밋 `1a8b196db9b89bac28bab545c57604a27b31870d`과 병합 후보 `69ecd293f5bf341d4c7c6044503274718b6f2522`의 트리는 `86c458e6f3f90b4851b2272dc8069fb1a9f6971a`로 같다.

## 범위와 호환성

- 한 줄에 물결표만 세 개 이상 있으면 직접 입력하거나 일반 텍스트로 붙여넣을 때 일반 문단으로 남긴다. 구분선 사이의 본문 서식도 유지한다. 백틱과 언어를 붙인 물결표로 시작한 코드 블록을 지원한다.
- 닫히지 않은 마지막 구분선 한 줄만 처리하던 개발 중 붙여넣기 함수를 제거했다. 공용 Markdown 해석과 기존 편집기의 입력 규칙을 수정했다. StarterKit에 포함된 공식 CodeBlock 3.33.0을 같은 버전의 직접 의존성으로 명시하고 한 번만 등록한다. 기존 HTML, JSON 노드, 키맵, 공지 작성·정정 및 이관 도구의 공용 변환 경로는 유지한다.
- 기존 코드의 긴 줄은 CSS로 본문 폭에 맞춰 표시한다. 저장 문서와 API가 호환되는 표시 오류 수정으로 PATCH를 올렸다. 기존 게시글 재변환, DB·Secret 변경, 운영 데이터 수정은 없었다.
- 직전 배포 이후 [PR #86](https://github.com/Raphael-KR/dgkmaWeb/pull/86)의 문서와 운영 도구는 앱 빌드 입력을 바꾸지 않았다. 해당 업무를 실행하지 않았다. 이번 배포의 앱 차이는 편집기·본문 CSS·관련 검사와 패키지 선언이다. 별도 제거할 운영 코드나 검사 파일은 없었다.

## 검사와 적용

[검사 카탈로그](../runbooks/feature-checks.md)에 따라 Replit 개발 환경의 Node 20.20.0, npm 10.8.2, ESLint 10.14.0, Prettier 3.9.10, TypeScript 5.6.3과 잠금 파일의 도구를 사용했다. 기존 수정 6개 파일을 Mac과 대조하고 변경분만 반영했다. `npm version 6.16.1 --no-git-tag-version --ignore-scripts`로 버전을 맞췄다. Mac과 개발 파일의 SHA-256을 비교하고, Replit에서 스테이징한 트리가 GitHub 병합 트리와 일치해 검사 결과를 재사용했다.

- 변경 문서 4개의 상대 링크 188개, 변경 사항과 스테이징한 파일의 Git 공백 검사를 확인했다. GitHub의 PR 상태 검사와 워크플로 실행은 별도로 잡히지 않았다.
- `./node_modules/.bin/eslint`로 공통 본문 변환기, 서식 검사, 붙여넣기 훅을 확인했다. `./node_modules/.bin/prettier --check`로 변경한 두 TS 파일과 CSS를 확인했다. `npm run check`로 앱 타입과 362개 파일의 의존 경계, `npm run check:tests`로 검사 타입을 확인했다.
- `node --import tsx --test shared/editor/post-inline-marks.test.ts`에서 글 끝 구분선이 이전 문단에 붙는 첫 실패를 확인했다. 줄바꿈 없이 끝나는 구분선도 별도 문단으로 처리한 뒤 단독·반복 구분선, 서식과 재변환 6건을 통과했다.
- 공지 정정도 같은 변환기를 사용해 `node --import tsx --test server/modules/events/notice-edit.test.ts`를 실행했다. 외부 호출을 차단한 19건이 통과했다. 두 검사에서 실패와 건너뜀은 최종 0건이다.
- 외부 연결을 차단한 Chromium 125에서 편집기의 직접 입력 후 공백·Enter, 붙여넣기 이벤트와 서식·변경 문서, 백틱 및 언어 지정 코드의 원문을 확인했다. 320·360·390·430·768·1024·1440px에서 편집기와 코드 영역의 가로 넘침은 모두 0px였다. 실제 휴대전화·운영 계정으로 글을 등록하거나 수정하는 검사는 하지 않았다.
- `npm run build`로 Vite와 서버 번들을 생성했다. 셸에서 C.UTF-8 로캘 경고가 있었고 명령은 성공했다. 인증·권한·DB 구조는 바꾸지 않아 DB나 실계정 회귀 검사는 실행하지 않았다.

## 운영 게시와 사후 확인

- 게시 때만 [직전 배포](release-6.16.0-2026-12-13.md)와 동일한 `.replit`을 사용했다. Replit의 자동 스키마 반영을 끄고 게시 후 개발 설정을 원래대로 돌렸다. 개발 전용 구조는 운영 이관 대상에서 제외했다.
- 19시 11분 03초 Replit에서 게시 진행을 확인했다. 19시 23분 42초에 게시 커밋 `88aa6b664370c608d5d15539ad187d40d13ab901`이 생성됐다. 부모는 위 병합 후보로, 게시 전후의 트리가 일치한다. 19시 24분 07초에 `in_progress`에서 `success`로 전환된 것을 확인했다. 배포 ID `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`는 직전 게시와 동일하며 실제 파일을 추가 대조했다.
- 19시 24분 30초 [운영 홈페이지](https://dgkma.org/)에 Python 표준 라이브러리로 비로그인 GET을 보냈다. `shared/public-pages.ts`의 공개 경로 17곳과 회원·로그인 화면 8곳에서 HTTP 200, canonical, Open Graph 주소, 검색 지시와 진입 JS·CSS가 일치했다. 회원 전용 게시글, 카테고리, 본인 계정, 명부, 회비 내역과 회원 등급 API는 모두 401을 반환했다.
- Replit 빌드의 `dist/public/assets` 안 JS·CSS 77개와 운영 응답의 SHA-256이 모두 일치했다. 진입 JS는 `/assets/index-Besbshwg.js` (`e182c60e0fff7851c54fa70fe9e2ea6b5ca6029218f825fee2ecb92764b31358`), CSS는 `/assets/index-BZCBHzFK.css` (`e9d319b925d3f746d8535724a9181b302835c0e1e5acbad59b4866b65a61b096`)다.
- 운영 확인 뒤 [주석 태그 v6.16.1](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.16.1)을 위 병합 후보에 붙였다. Mac, GitHub, Replit에서 태그 대상이 일치했다. Replit의 별도 자동 게시 커밋 `89b570160d6e4b8d75a4af29014d8c0371dbd989`은 개발 저장소의 `archive/replit-agent-v6.16.1-20261217` 태그와 `refs/replit/agent-ledger`에서 보존한다. Replit에서 GitHub로 직접 push할 수 없어 게시 커밋 한 개를 Mac에서 SHA·부모·트리와 게시 메타데이터까지 대조해 원본대로 보존했다. 후속 병합은 기록과 개발 설정만 다뤄 추가 배포하지 않는다.
