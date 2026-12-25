# 검사 카탈로그

검사별 목적·선택 조건·명령·환경·부수 효과와 결과 재사용 기준의 정본이다. 릴리스 단계·실행 권한은 [replit.md](../../replit.md#최종-후보-검사), 개발 직후 정적 검사 범위는 [개발 안내](development.md)를 따른다. 이 목록은 전체 실행 순서나 QA 대기표가 아니다.

## 선택 방법

1. 마지막 실제 배포와 후보의 변경을 비교하고 공용 계약·소비자·동적 주입까지 영향 범위를 확인한다. 개발 작업은 해당 변경 범위를 사용한다.
2. 공통 필수 검사에서 적용 항목을 정하고, 영향받은 동작을 보호하는 선택 검사를 더한다. 선택 조건이 맞으면 필요한 검사다. 관련 없는 파일까지 같은 묶음이라는 이유로 실행하지 않는다.
3. 공통 인증·저장 계약·의존성 등 영향이 넓거나 좁힐 근거가 부족하면 관련 영역에서 일반 회귀 전체로 확대한다. 실패한 검사를 피하려고 범위를 축소하지 않는다.
4. 실행 전 선택한 파일의 import·fixture·환경 접근을 읽고 실제 부수 효과와 승인을 확인한다. DB·외부 API·브라우저·실계정 검사는 일반 테스트 선택만으로 승인되지 않는다. 기존 합성 자료 사용과 신규 합성 자료·시험 DB 생성도 구분한다.
5. 선택 이유와 실행/재사용 결과, 관련 있지만 확인하지 못한 경로를 기존 작업·릴리스 기록에 남긴다. 카탈로그의 파일 수를 통과 조건으로 사용하지 않는다.

기존 테스트의 현재 목록은 `node scripts/run-tests.mjs --list`로 파일만 읽어 확인한다. 검사 추가·삭제나 명령·적용 조건 변경 시 해당 카탈로그 항목을 함께 갱신한다. 기존 검사가 없는 기능은 인접 검사의 성공으로 검증됐다고 보고하지 않는다.

## 공통 필수 검사

코드가 실제 배포되는 후보에 적용한다. 변경 파일이 없는 항목은 해당 없음의 근거를 남긴다. 앱 산출물이 바뀌지 않는 문서·스킬 변경에는 문서 확인과 관련 스킬 형식 검사만 선택하며 앱 테스트·빌드를 추가하지 않는다. 개발 도구만 바뀌면 그 도구의 정적 검사를 선택한다.

별도 표기가 없으면 Replit 개발 워크스페이스 루트에서 설치된 lockfile의 도구를 사용한다. `--fix`·`--write`·의존성 설치는 읽기 전용 검사 명령에 포함하지 않는다.

| 검사 | 목적·실행 조건 | 명령 | 환경·부수 효과 |
|---|---|---|---|
| 문서·변경 정합성 | 모든 후보의 설명·링크·정책·현재/이력 구분, 삭제 후 참조 확인 | 변경 문서와 참조 파일을 읽어 대조하고 `git diff --check`. staged 변경은 `git diff --cached --check`도 확인 | 로컬/Replit 파일 읽기. 공백 명령 자체는 링크·내용을 검사하지 않음 |
| Lint | 변경·영향받는 JS/TS의 코드 오류·Hooks 규칙 | `./node_modules/.bin/eslint <선택한 파일...>`; 공통 lint 설정·관련 도구 의존성의 전체 영향은 `npm run lint` | Replit. 파일 읽기, 앱·DB 실행 없음 |
| 서식 | 변경 JS/TS/TSX·CSS의 공통 서식 | `./node_modules/.bin/prettier --check <선택한 파일...>`; 서식 설정의 전체 영향은 `npm run format:check` | Replit. 파일 읽기. 삭제 파일·원본·생성물은 대상에서 제외 |
| 앱 타입·의존 경계 | 앱 후보의 타입 오류, 브라우저/shared의 서버·DB 유입과 앱/sandbox 혼입 | `npm run check` | Replit. 타입 검사 캐시를 쓸 수 있음. 앱·DB 실행 없음. `check:boundaries`가 포함됨 |
| 배포 빌드 | 실제 배포 코드·버전·자산의 번들 생성 가능 여부 | `npm run build` | Replit의 배포와 호환되는 런타임·설정. `dist` 생성/덮어쓰기와 빌드 플러그인 실행. 서버 시작·배포·DB 작업은 하지 않음 |

## 변경 영향별 선택 검사

### 정적 검사와 별도 도구

| 검사 | 목적·실행 조건 | 명령 | 환경·부수 효과 |
|---|---|---|---|
| 테스트 타입 | 테스트·보조 파일·공용 계약 변경이 테스트의 타입에 영향을 줄 때 | `npm run check:tests` | Replit. 테스트와 import를 타입 분석하며 테스트 본문·DB는 실행하지 않음 |
| 의존 경계 단독 | import 경계나 검사기 자체만 바뀌어 앱 타입 검사를 함께 실행할 이유가 없을 때 | `npm run check:boundaries` | Replit. 파일 읽기. 같은 후보에서 `check`가 통과했으면 반복하지 않음 |
| 개인정보 로그 | 보호 대상 서버 경로·로그 처리·검사기 변경 | `node --import tsx --test server/tests/privacy-logging.test.ts` | Replit. 소스·AST만 읽음. 실제 요청·로그 전송은 확인하지 않음 |
| DB 설정·결제 보존 소스 | Drizzle session 제외, 탈퇴 시 결제 익명화·보존 처리 변경 | `node --import tsx --test server/tests/security-source-contract.test.ts` | Replit. 파일만 읽음. 실제 DB 적용·결제 행 보존의 증거는 아님 |
| 역사관 공개 자료 | 연혁·수상·기부·공개 문서와 최초 회장·임원 이관 원자료의 JSON·연결 파일 변경 | `node scripts/check-heritage-content.mjs` | Replit. 날짜·ID·자료/파일 참조 읽기. 비공개 앨범 존재·브라우저·DB·외부 서비스는 확인하지 않음 |
| 역대 임원 최초 이관 대조 | 빈 개발 재임표에 최초 자료를 이관할 때 | `node --import tsx scripts/import-officer-appointments.ts` | Replit 개발 DB와 이관용 비공개 연결 읽기. 최초 이관본과 원표·세 뷰를 대조한다. 이후 사무국이 정정한 값을 자동 덮어쓰지 않는다. |
| 단체·회비·경조 안내 최초 전환 | 공개 자료와 연도별 요율을 운영 DB로 전환할 때 | [판본·연도별 검산 명령](../reference/ssot-public-info.md#최초-전환-명령)과 회원 등급 검사 | Replit에서 개발·승인된 운영 조회 연결로 검증한다. 운영 표 두 개의 권한과 연말·연초의 공지 범위, 부과 전·유예 기간을 구분한다. |
| 일반회계 시험 이관 | 원거래·분개·증빙 이관, 결산 검증 변경 | [개발 미리보기와 검증](../reference/ssot-accounting.md#실행-순서) | 시트와 개발 DB를 읽는다. 검증값을 지정한 개발 반영과 운영 회비 읽기 전용 대조는 각각 허용 범위에서만 한다. 결산과 귀속·증빙 차이, 이력·원본 보존, 남은 반영 건수를 확인한다. 사무국 전용 자료는 개발 전용 역할과 일반 역할의 접근 차이를 확인한다. 거래·분개별 내용과 메모 일치, 중복·누락, 동일 자료의 재반영 대상 0건을 원문 출력 없이 확인한다. |
| 일반회계 직접 기장 | 계좌 잠금·정정·빠른조회 연결 변경 | [공통 기장](../reference/ssot-accounting.md#직접-기장과-정정) · `RUN_DEVELOPMENT_DB_TESTS=1 node --import tsx scripts/ssot/check-accounting-posting.mjs` | 별도 승인한 개발 격리 시험에서 가상 거래로 중복·재개·정정 이력·환급·미결·배분·오류 시 원상 복귀와 실거래 보존을 확인한다. 계좌 간 합산 환급의 수동 연결과 증빙 누락·자동 연결·한도 초과 차단, 오입금 전액 반환 제외와 조정 전후 잔액, 기업은행 ‘출금취소’의 원결제 확인 대기와 전액 환급, 관리자 회비의 연도별 ‘성명불상’과 배분 후 총액·회원별 합계·납부자 수·연결 해제 구분을 대조한다. 실제 은행과 시트·운영에는 연결하지 않는다. |
| 일반회계 전환 예행연습 | 최종 증분과 장애 복구 대조 | [대조 기준](../reference/ssot-accounting.md#전환-예행연습) · 위 직접 기장 검사에 `--response-loss` 추가 | 허가된 가상 거래로 저장 전 접속을 종료하고 새 연결에서 미확정 자료가 남지 않았는지 확인한다. 별도로 개발 DB 연결 전용 임시 표에 기장해 저장 후 응답 유실과 읽기 전용 재확인을 검증한다. 연결 종료 시 임시 표가 사라진다. 다른 DB 연결에서 같은 가상 자료를 읽는 시험과 구별한다. 실장부는 별도로 읽기만 한다. |
| 일반회계 열람 | 장부 화면·직책별 접근 변경 | [열람 기준](../reference/ssot-accounting.md#홈페이지-열람) · 앱 타입·경계, 변경 파일 lint, 개인정보 로그 검사 | 개발 재임표의 현 대수·직책과 로그인 요건을 구분한다. 허용·거절 및 월별 거래·분개·메모·증빙·이력의 조회 합계를 원문 출력 없이 대조한다. |
| 연간 안내 약정 | 약정 구조·이관 또는 계산 변경 | [약정 검산](../reference/ssot-notice.md#변경분과-기준일-대조) | 개발과 명시적 `--production`에서 DB만 사용하는 `--as-of`, 시트 대조 `--verify`, 전환 전수 대조 `--verify-import`를 구분한다. 적용 전후의 명단·입금 보존과 종료 경계, 부과 전 연도를 확인한다. 실제 변경분 적용은 별도 범위다. |
| 재임표와 회비 판정 대조 | 정정된 명단·재임 기간·직책별 판정의 운영 전환 | [운영 재임표 최초 반영 절차](database-operations.md#동문-기본명부-관리)에 따라 두 환경에서 [같은 판정 함수](../../server/modules/dues/annual-membership.ts)를 같은 날짜로 실행 | 승인된 Replit 환경에서 원표·세 뷰와 전체 동문 UUID별 적용 직책·월납·연납·등급·납부를 대조한다. 적용 후 새 읽기 전용 연결로 재확인하고 공개 응답의 내부 필드 노출을 점검한다. |
| 회원 사진첩 목록 | 사진첩 목록 계약·이관할 최종 목록 변경 | `node --import tsx scripts/check-heritage-catalog.ts <catalog.json>` | Replit. 지정 파일의 구조·참조만 확인. Storage·회원 API·DB 호출 없음. 공개 기록의 앨범 참조도 해당 목록과 대조 |
| 릴리스 스킬 형식 | 프로젝트 릴리스 스킬 변경 | `python3 /Users/raphael/.codex/skills/.system/skill-creator/scripts/quick_validate.py .agents/skills/dgkma-release` | 해당 공식 검사기가 설치된 로컬 Mac. 파일 읽기. Replit 앱 런타임 의존이 아니며 선택 기준·링크는 별도로 읽어 검토 |
| 설계 미리보기 타입 | `artifacts/mockup-sandbox` 코드·설정 변경 | `npm --prefix artifacts/mockup-sandbox run typecheck` | Replit의 별도 sandbox 의존성. 파일 읽기; 루트 앱 타입 검사가 대신하지 않음 |
| 설계 미리보기 빌드 | sandbox 배포 산출물·Vite 설정 변경 | `npm --prefix artifacts/mockup-sandbox run build` | Replit. sandbox 빌드 산출물 생성/덮어쓰기. 루트 앱 릴리스마다 실행하지 않음 |

### 기존 기능 테스트

아래는 선택할 파일과 보호 목적이다. **명령은 `node --import tsx --test <선택한 파일...>`**, 환경은 Replit 개발 워크스페이스다. 링크의 저장소 상대 경로를 명령에 넣는다. 하나의 행에서도 변경과 관련된 파일만 선택한다.

모든 행은 실행형 검사다. 메모리 대역·순수 함수도 정적 검사로 보고하지 않는다. HTTP 표기는 임시 loopback 서버와 메모리 대역을 뜻하며 실제 회원/provider를 호출하는 QA가 아니다. DB 병행 파일은 아래 별도 opt-in 없이는 DB 사례를 skip한다. `npm test -- --test-name-pattern=...`은 모든 발견 파일을 먼저 로드하므로 파일 격리 명령으로 쓰지 않는다.

| 파일 | 목적·선택 조건 | 추가 부수 효과·한계 |
|---|---|---|
| [router](../../client/src/app/routing/router.test.ts) | 공개/회원/관리자 접근 분기·lazy route·오류 fallback 변경 | React 렌더링·파일 탐색. 실제 브라우저 클릭·CSS 확인 없음 |
| [본문 서식과 붙여넣기](../../shared/editor/post-inline-marks.test.ts) | Markdown 밑줄·기울임·굵게, 물결표 구분선과 JSON/본문 표시 계약 변경 | 기존 예문과 단독·반복 구분선으로 문서 변환·정적 렌더링을 실행. 브라우저 키 입력·클립보드는 확인하지 않음 |
| [카테고리 정책](../../client/src/features/boards/__tests__/category-policy.test.ts) | 작성 가능 분류·카테고리 판정 변경 | 순수 정책 함수 |
| [권한 HTTP](../../server/tests/route-security.test.ts), [관리자 예외](../../server/middleware/auth-middleware.test.ts) | endpoint 인증·회원 승인 상태 재확인·관리자 접근과 사용자 조회 예외 변경 | HTTP/미들웨어 대역. DB·실계정 접근 없음 |
| [OAuth 설정](../../server/integrations/kakao/kakao-oauth-config.test.ts), [admin key 설정](../../server/integrations/kakao/kakao-admin-config.test.ts), [관리자 allowlist](../../server/integrations/kakao/kakao-admin-allowlist.test.ts) | 개발/운영 설정 선택·잘못된 키/ID 구성 처리 변경 | 제공된 환경값 대역. 실제 Secret 가용성 확인 아님 |
| [Kakao 전송](../../server/integrations/kakao/kakao-client.test.ts), [연결 해제](../../server/integrations/kakao/kakao-unlink.test.ts) | 토큰·사용자·약관 요청, 단계별 시간과 네트워크 오류 분류, 로그의 민감정보 제외 또는 unlink 계약 변경 | fetch 대역. 실제 카카오 호출 없음 |
| [OAuth 흐름](../../server/modules/identity/kakao-oauth-routes.test.ts) | state·세션 저장·신규/기존 회원·충돌·관리자 승인 흐름 변경 | HTTP, `identity/testing/` 보조·메모리 대역. 실제 로그인 없음 |
| [OAuth state](../../server/modules/identity/kakao-oauth-state.test.ts) | state 해시·만료·단일 소비 계약 변경 | 해시 함수와 DB 사례가 한 파일에 있음 |
| [회원 프로필](../../server/modules/identity/member-profile-routes.test.ts), [회원 DTO](../../server/modules/identity/client-user.test.ts) | 세션 회원 선택·활동 지역·보호 필드·날짜 직렬화 변경 | HTTP·입력 대역 |
| [탈퇴 요청](../../server/modules/identity/account-deletion-routes.test.ts) | 본인 확인·탈퇴 확인문·unlink 실패·세션 종료 변경 | HTTP·카카오/저장소 대역 |
| [가입 대기 DTO](../../client/src/features/admin/__tests__/admin-pending-registration-contract.test.ts), [가입 거절](../../server/modules/registry/admin-pending-rejection-routes.test.ts) | 관리자 응답 개인정보 범위·거부 보존·재심사·승인 취소·거부 신청 삭제/unlink 변경 | 클라이언트 폴더의 DTO 검사도 서버 HTTP 실행형 |
| [명부 일치](../../server/modules/registry/alumni-match.test.ts) | 유일한 후보 판정 변경 | 메모리 대역 |
| [최초 명부 가져오기](../../server/integrations/google-sheets.test.ts) | A:K 원본 열 처리·로그 노출 변경 | Sheets 대역 |
| [회비 API](../../server/modules/dues/admin-payment-routes.test.ts), [회원 등급](../../server/modules/dues/membership-status.test.ts) | 관리자 수기 연회비 차단·일반 결제·본인과 동일한 납부 조회, 직책별 월납·연납·10일까지의 유예와 운영·개발 공통 판정, 회원별 응답 범위 변경 | HTTP/저장소 대역. 현재 회비 판정을 검사하며 정책 변경 승인은 아님 |
| [전화번호](../../server/lib/phone-normalization.test.ts), [한국 날짜](../../server/lib/korea-date.test.ts), [생일](../../server/tests/birthday.test.ts) | 신원 연결 정규화·KST 연도 경계·양력/음력 생일 계산 변경 | 로컬 함수·달력 라이브러리 |
| [출처 정책](../../server/modules/events/event-source-policy.test.ts), [출처 읽기](../../server/modules/events/event-source-reader.test.ts), [부고 해석](../../server/modules/events/obituary-parser.test.ts) | URL 허용·본문 확보/실패·사용자 텍스트 보존·관계/이름 추출 변경 | 수집 대역·텍스트 파서. 실제 공개 링크·브라우저·OCR 확인 없음 |
| [직접 작성·URL 정정·저장](../../server/modules/events/notice-edit.test.ts) | 부고·결혼·개원 관리자 직접 작성·정정, 서명·권한·버전 확인과 URL 교체, 미리보기·저장 문안 변경 | 임시 esbuild 번들·파일 생성/정리, 프로세스 환경 대역, 실제 정적 작성기 실행. DB·수집·LLM은 대역 |
| [분석 요청 제한](../../server/modules/events/event-parse-limiter.test.ts) | quota 인수·429·동시 작업/해제·원자적 횟수 제한 변경 | HTTP와 DB 사례 병행 |
| [공개 요청](../../server/integrations/public-sources/public-page-fetcher.test.ts) | 공개 주소/DNS 고정·redirect·시간/크기/응답 제한 변경 | 제어된 loopback HTTP·DNS/전송 대역. 실제 외부 사이트 없음 |
| [공개 본문](../../server/integrations/public-sources/public-page-text.test.ts), [Gipoom 공개 응답](../../server/integrations/public-sources/gipoom-public-api.test.ts) | 전체 문서와 body가 생략된 본문, 구조화 자료·provider 응답 추출 변경 | 제공된 응답 대역. 다른 사이트·API 발견·규칙 저장/재사용·OCR의 실제 성공을 증명하지 않음 |
| [저장소 facade](../../server/tests/module-composition.test.ts), [공유 계약](../../shared/contracts/parity.test.ts) | 도메인 메서드 연결·서버 호환 export·입력/직렬화 타입 변경 | 모듈을 로드해 실행. 실제 DB 쿼리 없음 |
| [미연결 첨부](../../server/integrations/object-storage/upload-owner.test.ts) | 일반 첨부의 업로드·소유자 검증 변경 | 저장소 대역으로 본인·타인·다른 파일·환경·이관·소유자 미확인을 구분한다. 외부 파일을 쓰지 않는다. |
| [개발 DB 대상 보호](../../server/tests/development-db-target.test.ts) | DB 시험 opt-in·개발 host/DB 선택 로직 변경 | 환경/연결 대역. 실제 DB 시험과 구분 |
| [계정 수정 이력과 동시 정정](../../server/modules/registry/managed-account-database.test.ts) | 6열 이력 보존과 9열 전환, 동시 정정 충돌, 전체 행 변경·신규 컬럼 자동 감지, 한글 사유 200·201자 및 줄바꿈, 본인·관리자 조회 분리, 이력 변경·삭제 방지 | 개발 DB opt-in. 일회용 스키마의 독립 테이블과 시퀀스에 실제 확장 정의를 적용하고 두 연결에서 검사 후 제거한다. |
| [탈퇴 저장](../../server/modules/identity/account-deletion-storage.test.ts), [탈퇴/로그인 경쟁](../../server/modules/identity/kakao-termination-race.test.ts) | 관련 데이터 정리·진행 중 로그인과 탈퇴 경쟁 변경 | 실제 Development DB 쓰기. 아래 DB 조건 필요 |
| [회원 등록 경쟁](../../server/modules/registry/member-registration-concurrency.test.ts), [대기 등록 경쟁](../../server/modules/registry/pending-registration-concurrency.test.ts), [승인 경쟁](../../server/modules/registry/pending-registration-approval-race.test.ts) | 동일 신원·명부 claim·대기/승인 경쟁 처리 변경 | 실제 Development DB 쓰기·fixture 정리 |

### 전체 회귀·DB·브라우저·운영 확인

DB 연결 오류 처리 변경 시 승인된 Replit 개발 환경에서만 `RUN_DEVELOPMENT_DB_TESTS=1 RUN_DB_DISCONNECT_TESTS=1 node --import tsx --test --test-concurrency=1 server/tests/database-disconnect.test.ts`를 실행한다. 검사 자체가 만든 대기 연결과 읽기 전용 트랜잭션 연결만 종료하고 같은 서버에서 후속 요청이 성공하는지 확인한다. 회원 자료를 만들거나 실행 중인 다른 연결을 중단하지 않는다. 웹 공개 범위와 404 처리는 `server/tests/public-paths.test.ts`에서 로컬 HTTP 응답으로 대조한다.

| 검사 | 목적·실행 조건 | 명령 | 환경·부수 효과 |
|---|---|---|---|
| 일반 회귀 전체 | 공통 변경의 영향이 넓거나 특정 파일로 좁힐 근거가 부족할 때 | `npm test`; 일반 실행에서 `RUN_DEVELOPMENT_DB_TESTS`가 설정되지 않았는지 값 노출 없이 확인 | Replit. 위 메모리·HTTP·임시 번들·작성기 실행. DB skip은 DB 통과가 아님. 같은 실행에 포함된 파일은 다시 실행하지 않음 |
| 실제 DB 회귀 | 영향받는 트랜잭션·동시성·보존을 실제 DB에서 확인해야 하고 실행 범위가 승인됐을 때 | 선택 파일에 `RUN_DEVELOPMENT_DB_TESTS=1 node --import tsx --test --test-concurrency=1 <DB 검사 파일...>`; 전체 DB 영역이 영향받으면 `npm run test:development-db` | [DB 런북](database-operations.md#별도로-요청된-격리-개발-db-검사)의 Development `heliumdb`·PG*·opt-in 확인. DML, 일부 임시 DDL, fixture 생성·정리. 운영 연결·새 시험 DB를 자동 생성하지 않음 |
| 오래된 탭 복구 | lazy import·정적 자산 제공·cache/404·시작 오류 복구 변경을 브라우저로 확인해야 할 때 | `npm run test:route-recovery-browser` | Replit Chromium, `CHROMIUM_PATH` 사용 가능. 두 Vite 빌드의 자산 목록에서 교체된 화면과 의존 파일을 구해 404와 새로고침 후 실제 응답을 대조한다. `dist/public`을 덮어쓰며 임시 서버·프로필·파일을 생성/정리한다. 릴리스 빌드 전에 수행하고 검사 전용 빌드는 배포하지 않는다. |
| 운영 smoke | 승인된 Republish 성공 후 새 deployment의 공개 HTTP·canonical·회원 인증 차단·후보 자산 일치 확인 | 확정한 공개 대상에 `curl -sS -o /dev/null -w '%{http_code}\n' "$release_url"`; HTML 메타데이터와 후보/운영 자산 해시도 대조 | 프로덕션 비로그인 GET, 서버 접근 로그 발생. `shared/public-pages.ts`와 변경 범위로 대상을 선정. 상태 코드만으로 본문·자산 검증을 끝내지 않음 |

실제 공개 링크 수집·API 발견/규칙 재사용·OCR·OpenAI·Sheets·카카오 연결은 위 대역 테스트와 별개다. 필요할 때 대상·명령·데이터·비용·쓰기 범위를 정해 해당 작업의 승인을 따른다. 실계정 QA는 계속 보류한다. `db:push`, 마이그레이션, 서버 재시작과 Republish는 검사 카탈로그 선택으로 실행할 작업이 아니다.

## 결과 재사용 기준

- **입력 일치:** 검사한 소스·검사 파일·직접/간접 의존 파일·설정·관련 자산과 실행에 쓰인 의존성·도구 버전이 현재 대상과 같아야 한다. 의존성은 lockfile로 대조하고 후보 SHA/tree 또는 파일 해시와 실제 명령/범위를 기록한다. 같은 브랜치·버전 번호라는 이유만으로 재사용하지 않는다. SHA가 바뀌어도 해당 검사 입력과 조건의 일치를 입증하면 재사용할 수 있다.
- **환경 일치:** 관련 런타임 버전·OS·빌드 옵션·환경 선택이 같아야 한다. Secret 값은 기록하지 않는다. 값/선택 변경이 결과에 영향을 줄 수 있으면 해당 검사를 다시 수행한다. Mac 검사는 Replit 런타임 검증을 대신하지 않는다.
- **대상별 제한:** 빌드는 앱 버전·빌드 설정·전체 입력과 산출물 해시까지 일치해야 한다. 플랫폼이 배포 과정에서 요구하는 빌드를 임의로 생략하지 않는다. 브라우저 복구는 검사한 두 빌드·브라우저 조건을 연결한다. DB 검사는 대상·스키마·fixture/관련 상태가 달라지면 재사용하지 않는다. 새 deployment의 운영 smoke는 이전 배포 결과로 대체하지 않는다.
- **범위와 결과:** 실제 통과한 범위만 재사용하고 원래 환경·일시·로그 및 현재 일치 근거를 연결한다. 상위 `check`의 경계 검사나 일반 회귀에 포함된 선택 파일을 다시 실행하지 않는다. 일부 사례 skip·실패·미실행을 통과로 바꾸거나 좁은 검사를 전체 기능 확인으로 확대하지 않는다.

코드·기준·설정·환경이 바뀌면 영향받는 검사만 다시 수행한다. 무관한 문서 변경이나 같은 tree의 병합 메타데이터 때문에 앱 검사를 반복하지 않는다. 이번 변경 밖에서 실행한 이력도 위 조건을 충족할 때만 사용한다.

## 결과 기록

별도 대장을 만들지 않고 기존 작업/릴리스 기록에 선택 검사·목적·선택/미선택 이유·실제 파일/명령·후보/입력 식별자·도구/설정·환경·실행일·결과·재사용 출처·남은 공백을 적는다. 통과·경고·실패·미실행·해당 없음을 구분한다. 적용되는 검사를 승인 부족으로 못 했다면 미실행이며, 관련 없는 검사는 해당 없음이다.

필수 차단의 실패·미실행은 그 검사가 보호하는 배포 범위에 적용한다. 단순 형식/부가정보 경고를 기능 실패로 바꾸지 않는다. 검사 수량이나 과거 통과 건수를 현재 후보의 성공 근거로 쓰지 않는다.
