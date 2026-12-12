# 6.12.0 릴리스 · 2026-12-12

## 배포 소스

[PR 73](https://github.com/Raphael-KR/dgkmaWeb/pull/73)에서 기능 커밋 `7e3e67ce9ca061a8e8c756b6469f42a25b4ad7e2`을 병합했다. `main`의 배포 후보는 `8e6d764665f6756e6e58c747924ad2e1c5dc565d`, tree는 `eb6ad9597ce0b74601d69f3788f21886f05b75d9`다. 로컬과 Replit 개발 사본에서 변경 경로 73개와 전체 Git tree를 대조했다. 직책의 기간별 조회와 회비 판정 기능이 추가되어 부 버전을 올렸다.

## 변경 범위와 보존 근거

- [제품 계획](../product/planning-proposal.md)과 [연도별 판정 기준](../product/annual-dues-database-design.md)에 따라 한 재임표에서 명부·프로필·가입 심사·임원명단·역사관과 회비 판정에 필요한 정보를 읽는다. 해당 연도 시작부터 판정일까지 실제 맡은 직책 중 최고 요율을 쓴다. 기장 자료의 직책 표기는 재임 근거로 사용하지 않는다. 명예회원 판정과 원장의 납부·배분 기록은 유지했다.
- 홈페이지에서 기존 정적 명단과 이름으로 현직을 추정하던 경로를 제거했다. 명부와 가입 심사는 UUID별 재임 이력을, 공개 화면은 `/api/public/officers`를 사용한다. 과거 자료와 동명이인 연결을 읽는 도구는 최초 이관용으로 분리했다. 이미 정정한 재임표에는 최초 이관을 다시 실행하지 않았다.
- 기장 대조, 안내 작업 재개, 운영 명부와의 연락처 비교 도구도 검토해 포함했다. 실제 은행 거래·기장·연락처 변경이나 메시지 발송은 수행하지 않았다. [DB 기준서](../reference/database-schema.md), [DB 운영 절차](../runbooks/database-operations.md)와 [검사 카탈로그](../runbooks/feature-checks.md)를 현행 절차에 맞췄다.

## 운영 DB와 전수 대조

운영 DB를 읽기 전용으로 먼저 확인하고 전환 과정을 트랜잭션에서 예행한 뒤 롤백했다. 운영에 `scripts/add-officer-appointments.sql`과 `scripts/add-officer-dues-period.sql`을 적용했다. 구조 변경을 마친 다음 빈 재임표에 개발의 검증된 행을 반영했다. 회원과 게시판, 기존 회비 원장, 과거 판정 기록과 Replit Secrets는 변경하지 않았다.

- 운영 PostgreSQL 16.16에서 `scripts/database-schema-catalog.sql`로 메타데이터를 재검사했다. 테이블 20개, 테이블 컬럼 208개, 뷰 3개, 제약 103개, 인덱스 45개, 시퀀스 14개, 트리거 7개, 루틴 8개를 확인했다. 두 날짜 컬럼과 기간 제약을 확인했다.
- 적용 후 개발·운영에 각각 새 읽기 전용 연결을 열었다. 제1~22대 재임표 105행이 일치했다. 실제 재임 102행은 모두 동문 UUID에 연결됐고 참고 자료는 3행이다. 재임표의 식별자 포함 SHA-256은 `db46714e7e3f6200208e5c51a1b7fa3ae5197d7d9ee27188e6d8d855bd2246e6`이다. 대수별 명단, 역대 회장과 회원별 이력 뷰를 대조했다. 제22대 임원은 회장 임명 이사 3명을 포함한 21명이다.
- 한국 시간 2026년 12월 12일 기준, 양쪽의 동문 UUID 3,461개가 일치했다. 직책, 월·연 요율, 등급, 권리 인정과 완납 여부, 판정 사유, 납부 횟수·금액 및 배분 근거의 차이는 0건이다. 2026년 귀속분은 785건, 15,832,000원이다. 두 환경 모두 권리회원 204명, 일반회원 3,257명, 확인 필요 0명이다. 임원 외 동문 1명의 명부 성명 차이는 같은 UUID의 회비 판정에 영향이 없어 이번 작업에서 수정하지 않았다.

| 최소 월회비 | 연납 기준 | 개발·운영 각각 |
|---:|---:|---:|
| 2,000원 | 50,000원 | 3,440명 |
| 10,000원 | 200,000원 | 14명 |
| 30,000원 | 400,000원 | 5명 |
| 50,000원 | 600,000원 | 1명 |
| 100,000원 | 1,200,000원 | 1명 |

## 후보 검사

Replit 개발은 Node 20.20.0, npm 10.8.2, TypeScript 5.6.3, ESLint 10.14.0, Prettier 3.9.10과 Vite 6.4.3을 사용했다.

- `npm run check`의 모듈 경계 검사 354개 파일과 타입 검사, `npm run check:tests`, 변경된 소스 42개 파일의 ESLint와 서식 검사, `node scripts/check-heritage-content.mjs`와 `npm run build`가 통과했다. 빌드는 모듈 2,009개를 변환했다.
- 사무국 스크립트 9개는 서식 차이가 있어 Prettier의 구문 트리 대조 후 정리하고 해당 범위의 린트·서식을 다시 확인했다. 외부 연결용 함수 본문은 독립 실행 파일로 검사할 때 최상위 반환문 오류가 있어 실제 로더와 같은 함수 문맥에서 실행 없이 구문을 확인했다. Python·plist와 셸 빌드 파일도 구문을 확인했다.
- 인증·명부·관리자 심사·회비·회원 경로·접근 통제·개인정보 로그와 화면 경로가 영향을 받는다. 관련 기존 검사 81건이 모두 통과했고 실패·건너뜀은 0건이다. 삭제하거나 완화한 검사는 없다. 앱 코드가 같은 범위는 결과를 재사용했다. 후보 문서 19개의 상대 링크 500개와 Git 공백 검사도 통과했다.
- `node --import tsx --test --test-concurrency=1`에 전달한 파일은 다음과 같다.

```text
client/src/app/routing/router.test.ts
server/modules/identity/client-user.test.ts
server/modules/identity/member-profile-routes.test.ts
server/modules/identity/kakao-oauth-routes.test.ts
server/modules/registry/alumni-match.test.ts
client/src/features/admin/__tests__/admin-pending-registration-contract.test.ts
server/tests/route-security.test.ts
server/tests/module-composition.test.ts
server/tests/privacy-logging.test.ts
shared/contracts/parity.test.ts
server/modules/dues/membership-status.test.ts
server/modules/dues/admin-payment-routes.test.ts
server/middleware/auth-middleware.test.ts
server/tests/security-source-contract.test.ts
```

실계정 로그인, 관리자 편집, 신규 가입·탈퇴를 수반하는 DB 회귀 검사, 브라우저·모바일 조작 및 외부 업무 자동화의 실제 실행은 검증 범위에 포함하지 않았다.

## 게시와 운영 검증

Replit Publishing에서 `in_progress`가 `success`로 전환됐다. 14시 27분 9초(KST)에 생성된 게시 커밋은 `e6aeea31ea14db88745ba7d7231a0083e636d381`이다. 배포 후보가 이 커밋의 부모이며 두 tree가 일치했다. 14시 30분 4초에 성공 상태와 [운영 주소](https://dgkma.org)를 재확인했다.

- 커넥터의 deployment ID는 `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`로 직전과 같았다. 이번 게시 커밋의 빌드 ID는 `a4345f61-e958-440a-92d7-9a29b799729b`로 직전과 달랐다. 상태 전환·커밋·응답을 함께 확인했다.
- 14시 27분 19~26초에 공통 정의의 공개 HTML 17개와 로그인·검색·명부·내 정보·관리자 진입 HTML을 조회했다. 22개 모두 HTTP 200, canonical과 진입 파일이 일치했다. 운영 정적 자산 15개의 SHA-256이 Replit 빌드와 같고 프로필 번들에서 6.12.0을 확인했다.
- [공개 임원 API](https://dgkma.org/api/public/officers)는 HTTP 200을 반환했다. 제1~22대, 역대 회장 22명과 제22대 임원 21명을 포함한 전체 응답이 개발 조회와 일치했다. UUID, 연락처 및 회비 적용 정보가 없음을 확인했다. 인증·명부·관리자·회비·단톡방·사진첩의 보호 경로 10개는 비로그인 요청에 모두 HTTP 401을 반환했다.
- 게시 후 새 읽기 전용 연결에서 전체 동문 UUID별 요율과 등급, 재임표 및 납부 기준을 다시 대조했다. 게시 전과 결과가 같았다.

## 파일과 Git 보존

공개 로고 두 개를 빌드에 남기고 환경 파일, 개발 작업 사본, 비공개 자료와 임시 파일을 포함한 미사용 경로 202개를 게시 중에만 작업 폴더 밖에 두었다. 새 SSH 연결에서 원위치와 원본 지문, 기존 stash 17개 및 작업 사본을 확인하고 임시 지문표와 빈 보관 폴더를 정리했다.

Replit의 GitHub 쓰기 인증을 사용할 수 없어 게시 커밋 한 개를 로컬에서 원래 SHA·부모·tree와 대조한 다음 GitHub `main`에 fast-forward로 보존했다. [주석 태그 v6.12.0](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.12.0)의 대상이 로컬·Replit·GitHub 모두 배포 후보임을 확인했다. Replit이 따로 생성한 게시 이력은 개발 저장소의 `archive/replit-agent-v6.12.0-20261212` 태그와 `refs/replit/agent-ledger`에서 복구할 수 있음을 확인한 뒤 자동 생성 브랜치를 정리했다. 후속 문서만으로 다시 게시하지 않는다.
