# Replit 개발 및 배포 운영

로컬에서 수정한 코드는 Replit 개발 워크스페이스에서 검사한다. 운영에 게시할 때는 검사한 후보를 GitHub `main`에 병합하고 Replit을 그 커밋에 맞춰 배포한다. DB 작업과 검사 선택은 각 기준서를 따른다. [DB 운영 런북](docs/runbooks/database-operations.md) · [검사 카탈로그](docs/runbooks/feature-checks.md)

## 환경 구분

| 환경 | 접속·역할 | 소스와 데이터 |
|---|---|---|
| 로컬 Mac | 코드·문서 편집, Git 작업 | GitHub `main`이 공유 기준. 개발 파일을 Replit에 직접 반영한다. |
| Replit 개발 워크스페이스 | [개발 홈페이지](https://dc5e5541-525b-4ad6-b914-2d2db70cb4a9-00-9l7ud0m7ov7g.sisko.replit.dev), SSH 경로 `/home/runner/workspace` | 앱 실행·검사. 기본 DB는 `heliumdb`다. [SSH 접속](docs/runbooks/database-operations.md#ssh-접속) |
| Replit Publishing | [운영 홈페이지](https://dgkma.org), Autoscale 배포 | 게시한 후보를 실행한다. 운영 DB는 `neondb`다. |
| 운영 SQL 콘솔·운영 전용 도구 | 승인된 운영 조회·변경 | 운영 연결을 명시하고 `current_database()`로 대상을 확인한다. |

개발 SSH는 개발 워크스페이스에 연결된다. 운영 DB·파일 작업은 승인된 프로세스에서만 별도로 대상을 선택한다. `dgkma.replit.app`은 보조 접근 도메인이며 공식 주소와 운영 OAuth 콜백에는 `dgkma.org`를 사용한다.

### 현재 적용 상태

소스와 배포를 확인할 때는 다음 세 곳을 대조한다.

- **로컬·개발**에서 `git status --short --branch`와 `git rev-parse HEAD`로 커밋과 미커밋분을 확인한다. 직접 반영한 파일은 실제 파일 내용이나 해시까지 대조한다.
- **GitHub**의 `main`은 `git ls-remote origin refs/heads/main`으로 확인한다. 릴리스 태그가 가리키는 커밋과 후속 문서를 포함한 최신 `main`을 구별한다.
- **운영**은 Replit Publishing에서 현재 서비스 중인 deployment ID·성공 상태를 확인한다. 해당 게시 소스와 릴리스 태그의 tree, 운영 HTTP·자산을 대조한다. 버전별 변경과 배포 증거는 [CHANGELOG](CHANGELOG.md)와 [릴리스 수행 기록](docs/history/README.md)에서 찾는다.

## 개발 시작

[Replit 설정](.replit)은 Node.js 20·PostgreSQL 16·Python 3.13과 Chromium을 지정한다. Replit 셸에서 프로젝트 루트로 이동하고, 의존성이 없거나 lockfile이 바뀐 경우 `npm ci`를 실행한다. 개발 서버를 시작할 때는 Run의 `Project → Start application` 또는 `npm run dev`를 사용한다. 기본 내부 포트는 `5000`이다. 앱 시작 시 개발 DB의 세션 테이블·인덱스를 확인하므로 실행 중인 서버를 중복으로 띄우지 않는다. [개발 시작 안내](docs/runbooks/development.md)

### 개발 HTML과 변경 감지

개발 화면에서 변경 반영이 늦으면 `/src/main.tsx` 요청과 Vite HMR·React Fast Refresh를 확인한다. 개발 HTML은 요청마다 템플릿을 읽어 `transformIndexHtml`과 SEO 처리를 거친다. 진입 주소는 고정하고 Vite가 변경된 모듈의 캐시를 갱신하도록 둔다. 운영은 빌드 산출물의 해시를 사용한다.

### 설계 미리보기 서비스

`artifacts/mockup-sandbox`는 앱과 독립된 Vite 서비스다. 미리보기를 실행할 때는 해당 패키지 디렉터리에서 전용 의존성과 lockfile을 사용하고 `PORT`·`BASE_PATH`를 설정한 뒤 `npm run dev`를 실행한다. [패키지 명령](artifacts/mockup-sandbox/package.json) · [Vite 설정](artifacts/mockup-sandbox/vite.config.ts)

### 운영 분석 스크립트

운영 통계 연동을 점검할 때는 배포 HTML의 Replit 분석 스크립트·`data-website-id`와 앱의 `window.umami?.track` 호출을 함께 확인한다. SDK 로딩은 플랫폼에 맡긴다. [앱 분석 코드](client/src/lib/analytics.ts)

## GitHub 동기화

### 개발 반영과 릴리스 동기화

| 시점 | 순서 |
|---|---|
| 개발 | 로컬·Replit의 변경을 먼저 대조 → 변경 파일만 개발 사본에 직접 반영 → 필요한 정적 검사 |
| 전체 릴리스 | 최종 개발 후보 검사 → 커밋·push·PR·GitHub `main` 병합 → Replit을 병합된 후보와 Git 동기화 → 승인된 운영 배포 |

양쪽에서 수정한 파일은 내용을 대조해 합친다. Replit에서 수정한 패키지·lockfile도 후보에 포함한다. 검사 결과에는 파일 해시나 후보 tree를 연결한다. 병합 후 소스·설정·도구·환경이 같으면 유효한 결과를 재사용하고, 차이가 있으면 영향을 받는 검사만 다시 수행한다.

### GitHub 커밋 동기화

로컬과 Replit 각각에서 `git status --short --branch`, `git fetch origin main`으로 현재 브랜치·변경·커밋 차이를 확인한다. 깨끗한 `main`이 뒤처져 있으면 `git pull --ff-only origin main`을 사용한다. 미커밋·고유 커밋이 있으면 먼저 보존하고 정상 병합한다. Replit의 `postMerge`는 [병합 후 스크립트](scripts/post-merge.sh)로 의존성을 설치한다.

## 환경변수

비밀값은 Replit Secrets에 둔다. 실행 환경을 점검할 때는 Replit이 제공하는 변수와 직접 설정한 Secret의 설정 여부만 확인한다. [.env.example](.env.example)

| 용도 | 설정 |
|---|---|
| 서버·세션 | `PORT`, `SESSION_SECRET`. `APP_URL`은 SEO용 기준 주소를 지정할 때 사용한다. |
| DB | 개발 앱은 `PGHOST`·`PGUSER`·`PGDATABASE`가 갖춰지면 Replit `PG*`를 우선하며 그 외에는 `DATABASE_URL`을 사용한다. Drizzle은 `DATABASE_URL`을 직접 읽는다. |
| 운영 DB 작업 | 조회·회비 반영·백업은 각각 `PROD_DATABASE_READONLY_URL`·`PROD_DUES_DATABASE_URL`·`PROD_BACKUP_DATABASE_URL`을 사용한다. `PROD_DATABASE_URL`은 별도 승인된 관리 작업에서만 한시적으로 사용한다. [Secret 수명과 연결](docs/runbooks/database-operations.md#secret-수명과-명시적-연결) |
| 비공개 파일 | `PRIVATE_OBJECT_DIR`은 앱의 비공개 저장소 루트다. 개발 완료본을 운영으로 이전하는 도구는 `PROD_PRIVATE_OBJECT_DIR`에 실제 운영 앱의 루트를 지정한다. |
| 임원명단 최초 이관 | 이관 CLI는 개발의 기존 서버 전용 `PRIVATE_OBJECT_DIR/registry/development/officer-identities/<대수>.json`에서 사무국이 확인한 동명이인 연결을 읽는다. 홈페이지는 두 환경 모두 재임표에 저장한 UUID를 사용한다. 기존 비공개 연결 파일은 보존한다. |
| 회비 시트 검산 | Replit 개발의 `GOOGLE_SERVICE_ACCOUNT_EMAIL`·`GOOGLE_PRIVATE_KEY`로 일반회계 장부를 읽는다. [회비수입원장 절차](docs/runbooks/database-operations.md#개발-회비수입원장-이관) |
| 카카오 채널·권리회원 단톡방 | `VITE_KAKAO_CHANNEL_URL`은 공개 채널 주소다. `KAKAO_RIGHTS_GROUP_INVITE_URL`은 서버 전용이며 참여 요청 때 회원의 권리를 확인한 뒤 제공한다. |
| 인증 진단 | `DEBUG_KAKAO_AUTH`로 필요한 진단만 활성화한다. 키·토큰·인가 코드·개인정보를 출력하지 않는다. |

### 현재 동문 명부 연동

개발·운영 앱의 가입 대조와 명부 조회는 각 DB의 `users`를 읽는다. 시트의 동문 UUID와 `users.id`를 같은 키로 사용한다. 신규 등재·기존 명부 정정·별칭 관리는 [동문 기본명부 관리](docs/runbooks/database-operations.md#동문-기본명부-관리)를 따른다.

## 카카오 로그인

브라우저는 `/api/auth/kakao/start`로 시작한다. 서버는 `REPLIT_DEPLOYMENT="1"`이면 운영 설정을, 그 외에는 개발 설정을 선택한다. 카카오 인가 요청과 토큰 교환에는 같은 환경의 REST API 키와 콜백을 사용한다. [OAuth 설정 코드](server/integrations/kakao/kakao-oauth-config.ts)

로그인 장애 시 운영 로그의 `kakao_login_api`에서 `token`(토큰 교환), `user`(회원정보), `terms`(약관) 순서로 확인한다. 각 호출에서 요청 시작부터 응답 본문을 읽거나 실패하기까지의 밀리초, HTTP 상태와 허용한 오류 분류·원인 코드만 기록한다. HTTP 상태가 없으면 응답 헤더를 받기 전이다. DNS 조회 실패, 연결 시간 초과·거부, 응답 중단을 구분하되 시간 초과만으로 발신 IP 차단을 단정하지 않는다. 인가 코드, 요청 주소·본문·헤더, 토큰, 회원 식별자, 응답과 예외 원문은 기록하지 않는다.

| 환경 | 로그인 설정 | 콜백 |
|---|---|---|
| 개발 | `KAKAO_DEV_REST_API_KEY`, `KAKAO_DEV_CLIENT_SECRET`, `KAKAO_DEV_REDIRECT_URI` | 개발 홈페이지의 HTTPS 주소 + `/kakao-callback`. `REPLIT_DEV_DOMAIN`이 제공되면 호스트까지 정확히 일치해야 한다. |
| 운영 | `KAKAO_PROD_REST_API_KEY`, `KAKAO_PROD_CLIENT_SECRET`, `KAKAO_PROD_REDIRECT_URI` | `https://dgkma.org/kakao-callback`. 채널 추가 상태 및 내역(`plusfriends`)은 운영 카카오 앱에서만 선택 동의로 설정한다. |

개발 주소가 바뀌면 [카카오 테스트 앱](https://developers.kakao.com/console/app/1283524)의 **앱 → 플랫폼 키 → REST API 키 → 카카오 로그인 리다이렉트 URI**와 Replit의 `KAKAO_DEV_REDIRECT_URI`를 함께 수정한다. 설정을 바꿨으면 개발 앱을 재시작하고 로그인 시작 응답에서 `redirect_uri`와 콜백 페이지 HTTP 상태를 확인한다.

- `KAKAO_DEV_ADMIN_KEY`·`KAKAO_PROD_ADMIN_KEY`는 서버가 회원 탈퇴나 거부 신청 삭제 시 카카오 연결을 해제하는 데 사용한다.
- `KAKAO_DEV_ADMIN_USER_IDS`·`KAKAO_PROD_ADMIN_USER_IDS`는 환경별 관리자 복구 목록이다. 쉼표로 구분한 양의 숫자형 카카오 회원번호만 허용한다. 값이 없으면 자동 승격하지 않으며 기존 관리자 권한은 유지한다.
- 자동 가입·관리자 승인 시 실제 가입일을 기록한다. 재로그인 시 가입 프로필 갱신과 심사는 [회원 정책](docs/product/planning-proposal.md#회원과-카카오-로그인)과 [가입 심사 절차](docs/runbooks/database-operations.md#승인-상태-변경의-데이터-경계)를 따른다.
- 일반 인가 요청은 카카오 콘솔의 개인정보 동의항목 설정을 사용한다. `scope`는 기존 연결에서 출생연도·생일 추가 동의가 필요할 때 사용한다. 기존 회원에게 새 필수 약관을 표시하려면 새 문안의 태그를 `service_terms`로 전달한다. 회원이 해당 문안에 동의하고 현재 정보를 저장하면 다음 로그인부터 바로 입장한다.
- 6.15.0은 회칙 태그 `dgkma_bylaws_20260228`을 유지하고 회원 개인정보 수집·이용은 `dgkma_member_privacy_20261213`을 사용한다. [콘솔 설정과 동의 이력 보존](docs/runbooks/kakao-consent-review-guide.md#가입용-서비스-약관)을 확인한다.
- 개발 앱의 공개 약관 태그와 생년월일 설정은 [Replit 환경 설정](.replit)의 `KAKAO_DEV_` 값으로 관리한다. 운영은 같은 파일의 배포 시작 명령에서 운영 앱의 공개 약관 태그와 생년월일 설정을 지정한다. 앱 키와 시크릿은 환경별 Secrets에서 읽는다. 현재 주소는 홈페이지에서 국내 주소 검색 또는 직접 입력으로 받는다.
- 출생연도(`birthyear`)와 생일(`birthday`)을 받아 양력 생년월일을 표시하려면 해당 카카오 앱의 동의항목 권한을 확인한다. 필수 동의 권한은 생년월일 수집의 처리 근거와 최소 필요성을 확인한 뒤 실제 가입 화면·개인정보 처리방침과 함께 신청한다. 환경별 권한이 확인된 뒤 해당 환경의 `KAKAO_DEV_BIRTH_DATE_SCOPE_ENABLED` 또는 `KAKAO_PROD_BIRTH_DATE_SCOPE_ENABLED`를 `1`로 설정한다. 카카오의 생년월일이 없으면 양력 연월일을 직접 입력한다. 홈페이지의 국내 주소 검색에는 카카오 우편번호 서비스의 공개 스크립트를 사용한다. API 키나 카카오싱크 배송지 권한은 필요하지 않다. 해외 주소와 검색 실패 시에는 전체 주소를 직접 입력한다. 회원이 확인한 주소에서 지부를 산출한다. [주소 검색 안내](https://postcode.map.kakao.com/guide) `KAKAO_*_REGISTRATION_TERMS`에는 카카오 콘솔의 회칙·회원 개인정보 수집이용 태그 2개를 순서대로 쉼표로 구분해 설정한다. [회원명부 기준](docs/product/planning-proposal.md#비영리민간단체-등록용-회원명부) · [카카오싱크 설정](https://developers.kakao.com/docs/ko/kakaosync/prerequisite)

## 경조사 런타임과 수집 경계

서버는 프로젝트 루트에서 Python 작성기와 `Asia/Seoul` 시간대 자료를 사용한다. 텍스트·정정 해석은 서버의 `OPENAI_API_KEY`로 Responses API Structured Outputs를 호출하며 `store: false`를 지정한다. `OPENAI_NOTICE_MODEL`을 생략하면 [추출 코드](server/modules/events/notice-extraction.ts)의 기본 모델을 사용한다.

공개 자료 수집은 저장된 규칙·공개 API와 정적 페이지를 먼저 확인한다. 렌더링이나 OCR이 필요할 때만 Chromium 작업자를 사용한다. `COLLECTOR_CHROMIUM_PATH`로 실행 파일을 지정할 수 있다. 작업자는 브라우저 sandbox와 일회성 컨텍스트를 사용하며 회원 세션과 서버 Secrets를 전달받지 않는다. HTTP 중계는 주소·DNS·리다이렉트·하위 요청을 검증한다. 실제 수집과 유료 호출은 요청된 범위에서 수행한다. 장애 보고에는 실패 단계·오류 코드·상태·한도를 남긴다. [수집 경계](docs/architecture/threat-model.md) · [수집 한도](server/integrations/public-sources/extraction-limits.ts)

## DB 연결 중단과 웹 요청 처리

- 대기 중인 연결은 PostgreSQL 풀에서, 사용 중인 연결은 대여부터 반환까지 해당 클라이언트에서 오류를 받는다. 로그에는 처리 단계와 허용된 오류 코드만 남긴다. 연결이 끊긴 요청과 트랜잭션은 자동 재실행하지 않는다. 오류 응답 후 같은 예외를 다시 던지지 않는다. 시작 시 필수 조건 검사는 그대로 유지한다.
- 작업 폴더는 공개 경로로 연결하지 않는다. 개발과 운영에서 실제 공개 파일을 우선 제공하고, 없는 설정·서버 파일이나 설치하지 않은 서비스 경로는 404로 처리한다. 일반 화면의 HTML 응답과 없는 API의 JSON 404를 유지한다.
- [검사 카탈로그](docs/runbooks/feature-checks.md#전체-회귀db브라우저운영-확인)에 따라 개발에서 전용 연결을 끊은 뒤 같은 프로세스의 다음 요청, 작업 폴더 접근 차단, 공개 파일과 화면 응답을 확인한다. 운영에서는 연결을 끊지 않는다.

## 데이터베이스 운영

[공개 안내 정본 전환](docs/reference/ssot-public-info.md#운영-전환과-검산)은 운영 DB의 두 표와 공개 자료·요율을 새 연결에서 대조한 뒤 게시한다. 개발의 미의결 경조사 판본이나 6~7단계 개발 전용 표를 운영에 자동 반영하지 않는다. [5단계 약정](docs/reference/ssot-notice.md)은 별도 승인한 SQL로만 변경한다.

개발·운영 DB의 접속, 스키마 변경, 회비·명부 처리와 사후 검증은 [DB 운영 런북](docs/runbooks/database-operations.md)과 [DB 스크립트 분류](docs/reference/database-scripts.md)를 따른다. 스키마 변경과 데이터 반영은 별도 단계다. `npm run db:push`는 승인된 개발 스키마 작업에서 실제 대상과 차이를 확인한 뒤 사용한다. `session`은 앱 시작 시 관리하며 Drizzle 대상에서 제외한다. 운영에는 대상이 명시된 SQL·도구를 사용한다.

개발은 체크포인트, 운영은 시점 복구 최대 7일을 사용한다. 운영 DB는 [백업 지침](docs/runbooks/production-backup-guide.md)에 따라 요금제 최장 보존 일일 백업과 동문회 Drive 주간 암호화 백업을 병행한다. 적용 여부는 런북에서 확인한다. 실제 복원은 별도 승인 후 진행한다. [DB 복구·백업 기본 정책](docs/runbooks/database-operations.md#db-복구백업-기본-정책)

### 개발과 운영 데이터 보존

2026년 12월 13일 최종 점검부터 개발과 운영의 회원·명부·회계·커뮤니티 등 데이터를 모두 보존한다. 초기 개발 중 상시 초기화 허용은 종료한다. 데이터 정리는 대상·범위별 명시적 승인이 필요하다. [보존 절차](docs/runbooks/database-operations.md#데이터-보존과-예외-정리)

## 개발 직후 정적 점검

변경 범위에 맞춰 Replit 개발 워크스페이스에서 선택한다. [검사 카탈로그](docs/runbooks/feature-checks.md)

| 변경 | 검사 |
|---|---|
| 문서·지침 | 내용, 링크와 기준 간 일치, `git diff --check` |
| JS·TS·TSX·CSS | JS·TS·TSX는 변경 파일에 ESLint를 실행한다. 이들 파일과 CSS는 Prettier `--check`로 서식을 확인한다. 전체 확인은 `npm run lint`, `npm run format:check`를 사용한다. |
| 앱 타입·의존 경계 | `npm run check`. 브라우저·서버 의존 경계 검사도 포함한다. |
| 테스트 코드의 타입 | `npm run check:tests` |
| 정적 자료·도구 | 변경된 자료의 ID·참조·파일 또는 해당 스크립트의 형식을 검사한다. |

`npm run format`은 소스를 수정한다. `npm test`는 실행형 검사이며, 임시 레코드를 쓰는 `npm run test:development-db`에는 [격리 개발 DB 검사 절차](docs/runbooks/database-operations.md#별도로-요청된-격리-개발-db-검사)를 적용한다. 빌드·재시작·브라우저·실계정 QA는 일상 정적 검사와 분리한다.

## 릴리스 버전 관리 규칙

릴리스 준비·실행 시 [프로젝트 전용 dgkma-release 스킬](.agents/skills/dgkma-release/SKILL.md)과 이 절을 사용한다. 준비 요청은 준비 단계까지 수행하며, 전체 릴리스는 아래의 Git 마무리를 포함한다.

### 버전 번호와 정본

루트 `package.json`의 `version`이 앱 버전이다. `package-lock.json`의 최상위 `version`과 `packages[""].version`을 맞추고, 화면은 `APP_VERSION`을 사용한다. 설계 미리보기 패키지는 별도로 관리한다. 마지막 실제 배포와 GitHub의 번호 태그를 대조해 릴리스 후보에서 한 번 정한다. 여러 변경은 가장 큰 증가 기준을 적용한다.

| 변경 | 버전 처리 |
|---|---|
| 보장한 호환 계약을 깨는 변경 | MAJOR 증가, MINOR·PATCH는 0 |
| 호환성을 유지하는 기능 추가·개선·동작 변경 | MINOR 증가, PATCH는 0 |
| 호환되는 오류·보안·문구·CSS 수정, 동작을 보존한 정비 | PATCH 증가 |
| 앱 산출물에 영향 없는 문서·개발 도구 | 앱 버전 유지 |

릴리스 태그는 `vX.Y.Z` 형식의 annotated tag를 사용한다. `archive/*` 보존 태그는 번호 계산에서 제외한다. [SemVer 기준](https://semver.org/lang/ko/)

#### 호환성 판정 범위

외부 소비자에게 지원하기로 한 API·입출력·주소, 보존 대상 데이터의 읽기와 의미를 확인한다. 문서에 빠진 실제 소비자나 보존 의무가 발견되면 담당 기준서에 먼저 반영한다. 함께 배포되는 내부 API·DB 구조나 폐기 가능한 테스트 데이터만 바뀐 경우에는 사용자 동작과 호환성에 미치는 영향으로 판정한다. 각 증가 이유를 기록하고, MAJOR는 보장 근거·영향받는 소비자 또는 데이터·깨지는 동작을 명시한다.

### 앱 배포가 없는 변경

마지막 실제 배포와 **후보 전체**의 소스·실행 의존성·배포 설정·공개 자산을 비교한다. 앱 산출물에 영향 없는 문서·개발 도구만 바뀌면 필요한 정적 검사와 요청받은 Git 단계로 마친다. 앱 버전·릴리스 태그를 새로 만들거나 Republish하지 않는다. 같은 소스나 Secret 설정만 바꾼 재배포를 명시적으로 요청하면 같은 앱 버전으로 게시하고 새 deployment ID와 결과를 기록한다.

### 릴리스 전 정리와 검증

1. 마지막 실제 배포 커밋과 후보의 차이를 확인한다. 로컬·Replit의 staged·unstaged·untracked 파일, 변경된 함수·이벤트·라우트·UI·CSS·테스트의 사용처까지 대조한다. 동적 import·등록·외부 주입도 확인한다.
2. 변경으로 사용처가 없어진 구현과 연결을 제거한다. 기존 데이터·권한·외부 소비자·동적 의존을 보호하는 구현은 근거와 함께 보존한다. 확인이 부족한 항목은 미확인으로 남긴다.
3. 확정된 정책은 담당 기준 문서부터 갱신하고 실제 기능·경로·명령과 맞춘다. 코드·문서·검사·버전 파일을 정리한 최종 후보를 검증한다.

#### 불필요·중복·과잉 검사 정리

변경에 영향받는 테스트·정적 검사·CI의 목적, 막는 위험, 적용 대상, 실패 유형, 실행 비용·빈도·차단 조건을 검토한다. 폐기 기능만 보는 검사는 제거하고, 같은 조건에서 같은 위험을 확인하는 검사는 통합한다. 구현에 과도하게 의존하는 검사는 현재 동작 기준으로 수정한다.

보호 범위와 남는 검사를 확인한 뒤 과도한 범위·빈도·차단을 줄이거나 경고로 바꾼다. 권한·보안·저장 호환성·확인된 회귀에 필요한 검사는 유지한다. 실패를 숨기거나 실패 이력이 없다는 이유로 검사를 제거하지 않는다. 기준이 바뀌면 검사 카탈로그·공통 명령·관련 CI도 맞추고, 제거·통합·축소·유지 근거와 남은 검증 공백을 보고한다.

#### 최종 후보 검사

[공통 필수 검사](docs/runbooks/feature-checks.md#공통-필수-검사)에 [변경 영향별 선택 검사](docs/runbooks/feature-checks.md#변경-영향별-선택-검사)를 더한다. 인증·공통 모듈·스키마·의존성 변경으로 영향을 한정하기 어려우면 관련 영역 또는 일반 회귀 전체로 넓힌다.

검사마다 후보 SHA/tree, 대상·명령·환경·부수 효과와 결과를 기록한다. 소스·설정·도구·환경이 일치할 때만 [기존 결과를 재사용](docs/runbooks/feature-checks.md#결과-재사용-기준)한다. 필수 검사의 실패·미실행은 해당 배포를 보류한다. 경고·미검증·해당 없음을 통과와 구분한다. 합성 자료·시험 DB·외부 호출·유료 호출·운영 변경·실계정 QA에는 해당 작업의 승인 범위를 적용한다.

### 후보 준비와 변경 기록

1. `codex/` 작업 브랜치에서 포함할 변경과 버전 증가 이유를 정한다. `release_version`에 정한 번호를 넣고 Replit에서 `npm version "$release_version" --no-git-tag-version --ignore-scripts`로 패키지와 lockfile에 반영한다.
2. `CHANGELOG.md`의 미배포 항목 중 후보에 포함되는 것만 `X.Y.Z — 배포 준비`로 옮긴다. 정리·검사한 코드와 문서, 버전 파일과 변경 기록을 같은 릴리스 PR에 포함한다.
3. PR에는 변경 결과, 제거·보존 근거, 검사 결과·재사용 근거와 미검증 범위, DB·Secret 적용 조건을 기록한다. 병합한 `main` 후보의 커밋과 tree를 고정하고 Replit 개발 사본에 Git으로 반영한다. 실제 빌드 입력이 검사한 후보와 같은지 확인한다.

## 배포

1. 운영 배포가 요청되면 Replit에서 최종 후보·버전·lockfile과 빌드 결과를 대조한다. Autoscale은 `npm run build`로 클라이언트와 서버를 빌드하고 `npm run start`로 `dist/index.js`를 실행한다. 같은 후보의 검증용 빌드 결과를 재사용할 수 있다.
2. 운영 DB 변경이 필요하면 [운영 변경 절차](docs/runbooks/database-operations.md#운영-변경)에 따라 별도 승인 범위에서 미리보기·코드 호환·적용 순서를 확인한다.
3. Replit 커넥터의 `publish_app` 또는 승인된 Publishing 조작으로 Republish한다. 웹에서 스키마 검토를 요구하면 제안된 SQL을 대조한 뒤 진행한다. 새 배포는 `get_publish_status` 또는 Publishing에서 해당 deployment ID와 상태 전이를 확인한다.
4. 새 배포에서 비로그인 공개 페이지의 HTTP·canonical, 회원 API의 401, 후보 정적 자산의 해시를 확인한다. 실계정 QA는 별도 요청 시 수행한다. 실패하면 실패 단계와 실제 상태를 기록한다. 커밋·태그·배포의 원복은 별도 승인을 따른다.

### 배포 커밋과 완료 기록

- 새 배포 성공과 운영 smoke를 확인한 뒤 `vX.Y.Z` 태그를 실제 게시한 소스와 tree가 같은 **`main` 후보 커밋**에 붙인다. 기존 태그는 강제로 변경하지 않는다. 해당 태그만 push하고 로컬·Replit·GitHub의 태그 대상이 같은 커밋인지 확인한다. GitHub Releases 게시글은 요청된 경우에만 작성한다.
- `CHANGELOG.md`의 후보를 실제 배포일(KST)의 `X.Y.Z — YYYY-MM-DD`로 옮긴다. 버전·태그·후보 SHA/tree·PR·Replit 게시 커밋·deployment ID·성공 시각·검사 결과와 미검증 범위·DB/Secret 변경 여부는 `docs/history/`의 릴리스 문서에 기록한다. 이 운영 안내는 환경·명령·확인 절차가 바뀔 때 갱신한다.
- 성공 후 작성한 문서와 게시 메타데이터만 바뀌면 다시 배포하거나 태그를 옮기지 않는다. 앱 산출물이 달라지면 새 버전·검사·배포 절차를 따른다. 배포 전 실패한 동일 후보는 같은 버전으로 재시도할 수 있다.

### 전체 미커밋분과 Git 마무리

전체 릴리스는 전체 미커밋분의 커밋·push·PR·`main` 병합, 후속 기록 반영, 세 환경의 `main` 일치와 브랜치 정리까지 포함한다. 사용자가 제한한 단계·자료·브랜치는 그 지시를 따른다.

1. 로컬·Replit의 변경과 이후 추가된 변경까지 대조한다. 프로젝트의 추적 대상은 빠짐없이 커밋하고 비밀정보·캐시·빌드·로그·무관한 사용자 자료는 제외 이유를 남긴다. 제외 파일을 삭제하거나 stash로 숨겨 완료 처리하지 않는다.
2. `Published your App` 등 Replit 고유 커밋의 내용과 부모를 확인한다. 같은 tree의 게시 커밋도 정상 병합이나 fast-forward로 보존한다. 후속 문서까지 GitHub `main`에 반영한 뒤 로컬·Replit의 `main`을 fast-forward한다. 강제 push·hard reset으로 이력을 맞추지 않는다.
3. 로컬·Replit·GitHub의 `main` 외 브랜치는 반영 여부, 열린 PR, 고유 커밋, 활성 worktree·stash를 대조한다. squash 병합은 PR과 내용도 확인한다. 고유 작업은 승인된 범위에서 병합하거나 태그·번들로 원본을 복구할 수 있음을 확인한 뒤 정리한다. 별도 작업을 정리 목적으로 병합하지 않는다. 보존이 불확실한 브랜치는 남긴다.
4. 오래된 원격 추적 참조를 정리하고 실제 원격 refs를 다시 조회한다. `git status --short --branch`, `git rev-parse HEAD`, `git branch --list`와 `git ls-remote --heads origin`으로 마무리 상태를 확인한다. 로컬·Replit의 HEAD와 `main`, GitHub의 `refs/heads/main` SHA가 일치하고 세 곳 모두 `main`만 남았는지 확인한다. 제외한 파일·남은 브랜치·미완료 단계가 있으면 구체적으로 보고한다.
5. 실제 배포 후보와 후속 문서를 포함한 최종 `main`을 구분해 보고한다. 커밋·push·PR·병합·개발 반영·Republish·운영 smoke·태그·브랜치 정리의 결과를 각각 기록한다.

## 장애 확인 순서

문제가 발생한 단계에서 후보 커밋·빌드 결과, 실제 연결 DB, 필요한 Secret의 존재, 게시 상태와 HTTP 오류, 환경별 콜백을 확인한다. 오류 유형·기대값·실제 상태를 기록하고 인증정보·개인정보 값은 제외한다.

## 릴리스 후 파일 정리

요청된 경우에만 로컬과 Replit의 재생성 가능한 캐시·구형 빌드·전송 사본을 정리한다. 최신 `dist`와 검증 근거, 실행 중인 앱·미리보기의 의존성, Nix 환경, 미커밋 worktree, 유일한 원본과 사용자 자산은 보존한다. 전송 사본은 보존 위치와 내용을 대조한다. 정리한 대상·근거·확보한 용량을 기록한다.
