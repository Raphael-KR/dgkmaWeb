# 관리자 명부와 계정 관리 6.11.0

## 기능과 적용 범위

관리자는 명부에서 전체·미가입·회원·권리회원·사망·명예회장·대학원·현직임원·전직임원을 선택하고 동문 한 사람의 계정 정보와 회비를 열람할 수 있다. 일반 회원의 명부 조회 범위는 가입한 같은 졸업기수 또는 지역의 동문이다. 본회 직책과 지역 한의사회 직책을 각각 표시한다. [제품·개발 계획](../product/planning-proposal.md)

회원은 계정 관리에서 양력 생년월일·현재 주소·직장과 직함을 직접 수정하고 수정 이력을 열어 볼 수 있다. 본인이 기본정보 확인을 마친 가입 계정은 관리자도 정정할 수 있다. 같은 항목의 이전 값이 달라졌으면 새로 읽은 뒤 저장하도록 한다. 본인·관리자·시스템 변경마다 수정자와 대상, 시각, 변경 항목을 기록한다. 과거 주소·생년월일 등 변경 전후의 값은 이력에 복제하지 않는다. 가입·탈퇴의 상태 이력은 별도로 관리한다. [DB 스키마](../reference/database-schema.md)

기존 프로필 수정과 회원 기본정보 수정 하위 대화상자 두 개와 호출부를 제거했다. 가입·재로그인의 본인 확인 단계와 주소·생년월일 입력 구성요소는 계정 관리에서도 사용한다. 회비 표시는 기존 회원용 집계와 권리 판정 경로를 재사용한다. 게시판 순서는 전체 → 자유 → 공지 → 행사 → 소식 → 부고 → 경사다. 기존 조회 경로와 호환되는 관리자 기능 추가로 MINOR를 올렸다.

## 운영 DB

2026년 12월 8일 운영 `neondb`에서 지역 직책 컬럼, 계정 수정 이력표, 기록 함수·보존 함수와 트리거를 미리보기 후 적용했다. 직책 분류는 별도 트랜잭션으로 처리했다. 지역 한의사회 직책 12건은 지역 컬럼으로, 학장 직함 1건은 직장·직함으로 옮겼다. ‘정회원’ 직책 표기 2건은 지웠다. 적용 전 계산한 예상값과 새 연결에서 확인한 명부 3,461명 전체의 지문이 일치했다. 본회 직책은 31건이고 시스템 수정 이력은 15건이다. 자유와 공지의 정렬값 2개를 교환했다.

운영 글 6,843건, 댓글 5,366건, 납부 1,938건의 전후 건수를 대조했다. 개발·운영에서 공식 카탈로그를 읽기 전용으로 조회했다. 각 환경에 테이블 19개, 컬럼 188개, 인덱스 41개, 시퀀스 13개, 트리거 7개가 있고 계정 이력의 제약·트리거·함수 정의가 일치했다. [DB 운영 절차](../runbooks/database-operations.md)

## 릴리스 후보 검사

마지막 운영 소스는 v6.10.0의 `9bf2a643999976785a58adb25cef1778a9361206`이다. 로컬과 Replit의 전체 미커밋 경로 59개는 추가·수정 파일 지문 및 삭제 경로가 일치했다. [기능 PR #69](https://github.com/Raphael-KR/dgkmaWeb/pull/69)를 병합한 소스는 `ef290a90a8a3be570054f553f83179a36e7f3562`, 검사한 트리는 `9fc1b37f5357ee474568038b925fe59f7837aabd`다.

2026년 12월 8일 Replit 개발 환경에서 Node 20.20.0, npm 10.8.2, TypeScript 5.6.3, ESLint 10.14.0, Prettier 3.9.10, Vite 6.4.3으로 확인했다. [검사 카탈로그](../runbooks/feature-checks.md)

| 대상 | 수행 결과 |
| --- | --- |
| 변경 JS·TS·TSX | ESLint와 Prettier 검사 통과 |
| 앱·테스트 타입 및 의존 경계 | `npm run check`, `npm run check:tests` 통과. 앱 경계 351개 파일 검사 |
| 권한·명부·회원·게시판·회비 계약 | 아래 14개 파일에서 99건 통과, 실패·건너뜀 0건 |
| 실제 PostgreSQL의 동시 정정과 이력 | 격리한 개발 스키마에서 검사 1건 통과. 두 연결의 경합에서 한쪽만 저장됐고, 본인·관리자·시스템 이력 및 UPDATE·DELETE·TRUNCATE 거부를 확인. 검사 후 격리 스키마 제거 확인 |
| 배포 빌드와 문서 | `npm run build` 통과. 변경 문서의 상대 링크와 staged·unstaged 공백 검사 통과 |

기능 검사 명령은 `node --import tsx --test --test-concurrency=1`에 다음 파일들을 지정했다. 기존 권한·가입·회비 검사는 유지했다. 추가한 PostgreSQL 검사는 `RUN_DEVELOPMENT_DB_TESTS=1 node --import tsx --test --test-concurrency=1 server/modules/registry/managed-account-database.test.ts`로 실행했다.

```text
client/src/app/routing/router.test.ts
client/src/features/admin/__tests__/admin-pending-registration-contract.test.ts
client/src/features/boards/__tests__/category-policy.test.ts
server/modules/dues/admin-payment-routes.test.ts
server/modules/dues/membership-status.test.ts
server/modules/identity/account-deletion-routes.test.ts
server/modules/identity/client-user.test.ts
server/modules/identity/kakao-oauth-routes.test.ts
server/modules/identity/member-profile-routes.test.ts
server/modules/registry/admin-pending-rejection-routes.test.ts
server/tests/module-composition.test.ts
server/tests/privacy-logging.test.ts
server/tests/route-security.test.ts
shared/contracts/parity.test.ts
```

실제 회원 로그인·관리자 편집·탈퇴, 모바일 브라우저 조작은 검사 범위 밖이다. 실제 회원 정보를 정정하는 QA는 실행하지 않았다.

## 운영 게시 및 확인

Replit은 01시 54분 22초(KST)에 `Published your App` 커밋 `befa47ba9d5a67e5e45494a8dab757acb785c75f`를 생성했다. 부모와 트리를 운영 후보에 대조하고 게시 커밋을 GitHub main에 fast-forward로 보존했다. 기존 배포 ID `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`에서 이번 게시가 진행 중에서 성공으로 전환됐다. 01시 55분(KST)에 성공 상태를 확인했다. [운영 홈페이지](https://dgkma.org) · [운영 소스 태그 v6.11.0](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.11.0)

01시 54분 58초(KST)에 운영 공개 페이지 17개와 로그인·명부·내 정보·검색·게시판의 HTML을 조회했다. 22개 경로 모두 HTTP 200을 반환했고 각 canonical 및 진입 파일이 후보와 일치했다. 명부·계정 관리·게시판과 관련된 파일을 포함해 정적 파일 10개의 SHA-256을 대조했고 운영 프로필 번들에서 6.11.0을 확인했다. 비로그인 상태의 계정·관리자 명부·본인 수정 이력·명부·회비 자격·본인 납부·게시판 분류 API 7개가 모두 401을 반환했다.

Replit의 개발 전용 환경 파일·별도 작업 사본·백업 8개 경로는 게시 후 제 위치에서 원래 지문과 일치했다. 기존 stash 17개를 확인했다. 운영 Secret 설정은 변경하지 않았다. 후속 문서 갱신은 앱 산출물에 영향을 주지 않는다.
