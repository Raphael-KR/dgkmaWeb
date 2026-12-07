# 회원 명부·프로필·회비 조회 6.10.0

## 기능과 호환성

- 명부와 홈은 같은 신상 카드를 쓴다. 명부와 통합검색은 동명이인 표기를 포함한 명부 성명을, 홈은 카카오 성명을 사용한다. 일반 회원에게는 가입한 같은 졸업기수 또는 같은 지역의 동문을 보여 주고, 관리자는 전체 명부를 조회한다. 학적·사진과 회비 기준에 따른 권리회원 표시를 두 화면에 연결했다. [제품·개발 계획](../product/planning-proposal.md)
- 내 정보에서 프로필 및 기본정보 수정을 계정 관리로 모았다. 양력 생년월일을 연도까지 표시하고, 확인 가능한 카카오 음력 생일은 양력으로 변환해 본인이 수정할 수 있다. 최초 입회일·재입회일·실제 홈페이지 가입일을 구분하고, 저장된 날짜의 정밀도를 유지한다.
- 회비 화면에서 납부한 귀속연도별 총액을 보여 준다. 연도별로 납부내역을 열고 닫을 수 있고 각 납부에는 날짜·금액만 표시한다. 정산 표시는 원장에 확인된 마지막 입금 일시를 사용한다. [연도별 회비 기준](../product/annual-dues-database-design.md)
- 기존 홈 전용 카드와 설정 대화상자의 중복 UI, 전체 내역 펼치기 버튼을 제거했다. 날짜 표시의 역사관 호환 export와 기존 입금일·가입일 누락 처리에는 실제 소비자가 있어 유지했다. 기존 권한 및 저장 형식과 호환되는 기능 추가로 MINOR를 올렸다. DB 변경은 기존 컬럼을 읽는 필드 선택에 한정됐다. 운영 DDL·데이터·Secret 변경은 없었다.

## 검사와 범위

2026년 12월 8일 Replit 개발 워크스페이스(Node 20.20.0, npm 10.8.2)에서 검사했다. 기능 변경 42개 파일과 변경 이력·버전 파일 3개의 SHA-256이 로컬과 일치했다. GitHub 병합 커밋과 검사한 Replit 트리는 `896bd8e6a3c125304f9742f26ed8339a6011addb`다.

| 검사 | 결과 |
| --- | --- |
| 변경 JS·TS·TSX 35개에 ESLint와 Prettier `--check` | 모두 통과 |
| `npm run check`, `npm run check:tests` | 앱 및 테스트 타입 검사 통과. 앱 의존 경계 345개 파일 통과 |
| 기존 기능 검사 12개 파일 | 85건 통과, 실패·건너뜀 0건 |
| `node scripts/check-heritage-content.mjs`, `npm run build` | 역사관 날짜·자료 정합성과 Vite·서버 번들 빌드 통과 |
| 변경 문서 7개와 Git 변경분 | 상대 파일 링크 누락 0건. `git diff --check`와 `git diff --cached --check` 통과 |

기능 검사 명령은 `node --import tsx --test --test-concurrency=1`에 아래 파일을 지정했다. 가입과 탈퇴의 외부 연결은 기존 메모리 대역을 사용했다. 접근 권한, 회원·회비 API와 보호 필드 응답, 음력·한국 날짜 경계, 공유 계약과 라우팅을 확인했다.

```text
server/tests/birthday.test.ts
server/lib/korea-date.test.ts
server/tests/privacy-logging.test.ts
shared/contracts/parity.test.ts
server/modules/identity/client-user.test.ts
server/modules/identity/member-profile-routes.test.ts
server/modules/identity/kakao-oauth-routes.test.ts
server/modules/identity/account-deletion-routes.test.ts
server/modules/dues/membership-status.test.ts
server/modules/dues/admin-payment-routes.test.ts
server/tests/route-security.test.ts
client/src/app/routing/router.test.ts
```

기존 가입·탈퇴·프로필 테스트를 새 회원 정보 응답에 맞췄다. 생일 변환과 입회일을 확인하는 사례도 함께 실행했다. 관련 검사를 삭제하거나 다른 검사 통과로 대체하지 않았다. 실제 DB의 가입·탈퇴 동시성, 브라우저 클릭·모바일 화면, 실계정 로그인과 회원별 실데이터 표시는 검증 범위 밖이다. 릴리스 중 운영 데이터·가입 상태를 수정하는 검사는 실행하지 않았다.

## Git과 운영 게시

- [기능 PR #67](https://github.com/Raphael-KR/dgkmaWeb/pull/67)의 병합 커밋 `9bf2a643999976785a58adb25cef1778a9361206`을 게시했다. [v6.10.0 주석 태그](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.10.0)가 이 커밋을 가리킨다.
- Replit은 2026년 12월 8일 00시 25분 16초(KST)에 게시 커밋 `7010126e28675d9ec819f367884c8289f0338ca8`을 만들었다. 부모는 위 병합 커밋이고 트리가 일치한다. 기존 배포 ID `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`에서 이번 게시가 진행 중에서 성공으로 전환되는 것을 확인했다. 게시 커밋은 GitHub main에 fast-forward로 보존했다.
- 00시 26분 08초(KST) 운영에서 공개 페이지 17개와 로그인·명부·내 정보·검색의 HTML을 확인했다. 21개 경로 모두 HTTP 200이었고 canonical과 실제로 불러오는 진입 JS·CSS가 후보와 일치했다. 명부·프로필·홈·검색·기본정보 양식·개인정보 처리방침을 포함한 정적 파일 12개의 SHA-256이 일치했다. 운영 프로필 번들에서 6.10.0을 확인했다. [운영 홈페이지](https://dgkma.org)
- 비로그인으로 본인 정보, 명부, 회비 등급, 본인 납부, 게시글 검색, 관리자 원장 API를 각각 요청해 모두 401을 확인했다. 개발 전용 환경 파일과 추적되지 않은 백업 등 7개 경로는 게시 후 원래 위치에서 지문이 일치했다. 기존 Replit stash 17개 보존도 확인했다.
- 운영 확인 뒤 추가된 이사회 개최 시각 정정은 규정 개정안의 문서 변경이다. 배포 기록과 함께 Git에 반영했다. 앱 번들에는 영향이 없다. [규정 개정안](../product/membership-privacy-amendment.md)
