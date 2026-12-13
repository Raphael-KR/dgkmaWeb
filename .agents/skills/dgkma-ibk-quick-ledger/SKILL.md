---
name: dgkma-ibk-quick-ledger
description: dgkmaWeb 동문회 일반회계에서 송금 없이 기업은행 입출금을 확인하거나 장부를 최신화할 때 사용한다. ‘기업은행 장부 최신화해줘’, ‘일반회계 장부를 기업은행 입출금내역으로 최신화해줘’도 가상키보드 빠른조회로 처리한다. 조회만 요청하면 결과만 보고한다. 송금 후 기장이나 첨부한 은행 거래내역 기장은 dgkma-bank-ledger가 맡는다.
---

# 기업은행 빠른조회로 일반회계 장부 최신화

기업은행의 로그인 없는 빠른조회에서 일반회계 계좌의 입출금을 확보한다. ‘장부 최신화’는 은행 원장과 연도별 장부의 증분·검산까지, ‘입금됐는지만 확인’은 은행 조회 결과 보고까지다. 송금 직후에는 [일반회계 통장 기장](../dgkma-bank-ledger/SKILL.md)에서 기존 로그인 세션과 출금 결과를 이어 쓴다.

## 장부 최신화

빠른조회 기장은 [연결 실행 코드](scripts/connected-ledger.js)로 시작한다. 조회 시작일을 직접 넣지 않는다. 실행 코드가 두 장부에서 직전 검산 거래의 일시·부호 있는 금액·잔액을 확인하고, 해당 거래의 날짜부터 조회한다. 이전 검산 지점을 전달할 수 있다. 전달한 값이나 이번 세션의 검산 기록이 없으면 두 장부의 최신 거래와 결산·잔액 차이가 모두 일치하는지 확인하고 그 거래를 은행에서 다시 대조한다. 기존 장부에 차이가 있으면 직전 검산 기록을 찾는다.

실행 코드는 Google Drive 도구의 계정 목록에서 연결된 동문회 계정을 찾아 두 장부에 사용한다. 계정 기준은 [공통 기장 절차](../dgkma-bank-ledger/references/ledger-reconciliation.md#대상-찾기)를 따른다.

```javascript
const path = ".agents/skills/dgkma-ibk-quick-ledger/scripts/connected-ledger.js";
const source = await tools.exec_command({cmd:"cat " + path, max_output_tokens:12000});
if (source.exit_code !== 0) throw new Error(source.output);
const run = new Function("tools", "store", "load", source.output)(tools, store, load);
text(await run({phase:"prepare"}));
```

1. 새 조회를 준비할 때 같은 탭에서 기업은행 빠른조회 페이지를 새로고침한 뒤 계좌·기간을 설정한다. 이미 준비한 조회를 이어가거나 제출 결과를 읽을 때는 현재 화면을 사용한다. 반환된 작업 공간에서 아래 절차에 따라 사업자번호를 먼저 입력하고 계좌 비밀번호를 입력한다.
   같은 작업 공간에 다른 기간의 제출 기록이 남아 있으면 스크립트가 그 공간의 기존 조회 결과 표와 기간을 확인한 뒤에만 같은 페이지를 재준비한다. 제출 여부나 결과가 확인되지 않으면 상태 파일을 지우거나 새 공간을 만들지 말고 멈춘다.
2. 같은 실행 코드에 `run({phase:"submit", space:작업공간번호})`를 호출한다. 이미 조회를 눌렀으면 `phase:"read"`를 사용한다. 코드는 실제 스크롤바를 최신순으로 이동해 기준 거래까지 읽고, 시리얼 날짜와 표시 문자열을 초 단위로 정규화해 대조한다. 기준일의 앞선 거래가 화면 소계에 포함될 수 있으므로 증분만 읽은 경우 기준 거래와 최신 거래 사이의 연속 잔액으로 확인한다.
3. 은행 조회 뒤 양쪽 시트를 읽어 증분을 계획한다. 두 시트 모두 변경이 없으면 방금 읽은 자료로 거래·잔액·원장 합계·체크썸·피벗을 검산한다. 한쪽에라도 쓰기 요청이 있으면 반영 후 양쪽 시트를 다시 읽어 같은 항목을 검산한다. 기장 시 `production:true`가 필수다. 회비 증분과 정정은 `node scripts/sync-dues-development.mjs --production --apply`로 반영한다. 새 연결에서 회비수입·개발·운영 DB의 회원 UUID·귀속연도별 납부액과 횟수 차이, 추가·정정 잔여가 모두 0이고 양쪽 검산 기준시각이 마지막 회비 입금시각과 일치해야 기장 완료다. 신규 거래가 없어도 확인한다. 실패하면 기장 미완료로 남기고 은행 재조회 없이 보관한 구간에서 재개한다. 조회 이후 쓰기나 DB가 실패했으면 같은 세션에서 `phase:"resume"`으로 두 시트를 다시 읽고 남은 분량만 진행한다.
4. 기수·성명·회비가 은행 적요에 명시되고 기존에 확인된 UUID가 유일할 때만 자동 귀속한다. 추가 근거로 확인된 거래는 `classifications`에 거래의 `at, amount, balance`와 `content, category, memo, uuid`를 전달한다. 회비 메모는 `YYYY년도 회비`로 쓴다. 같은 세션에서 같은 조회 결과를 재개하면 직전에 확인한 분류를 유지한다. 다시 지정할 때는 해당 조회의 전체 분류 목록을 전달한다. 근거가 부족한 건은 은행 사실을 기장하고 원장 연도·행번호·일시·금액·적요를 보고한다. 과거 중간에 누락이 있거나 기존 분개와 충돌하는 건은 공통 기장 절차로 이어간다.
5. 한국 시각 입금일이 속하는 연도 탭에 기장하고, 근거가 확인된 선납·전년도분은 해당 귀속연도를 H열에 쓴다. 기준 거래가 전년도에 있으면 그 거래부터 연속 잔액을 확인한다. 각 연도의 입력 범위와 기초잔액·결산 피벗을 [연도 전환 절차](../dgkma-bank-ledger/references/ledger-reconciliation.md#연도-전환)에 따라 확인한다. 신규 연도 탭이나 필수 열이 빠지면 기장을 멈춘다.

## 조회 전용과 보안 입력

프로젝트 루트에서 [빠른조회 CLI](scripts/inquiry.mjs)를 사용한다. `ego-browser skill`은 설치된 브라우저의 사용법을 제공한다. 명령은 실제 조회 화면을 조작하며, 계좌번호와 사업자등록번호 뒤 7자리는 이 스킬의 Git 제외 `.env.local`에서 읽는다.

1. 단순 조회는 요청한 기간을 `prepare`에 준다. 종료일의 기본값은 한국시간 오늘이다.

   ```sh
   node .agents/skills/dgkma-ibk-quick-ledger/scripts/inquiry.mjs prepare --from YYYY-MM-DD
   ```

2. `prepare`가 같은 탭을 새로고침하고 계좌·기간·전체 입출금을 설정한 뒤 사업자번호 키패드를 연다. 출력된 `space`와 `page`에서 현재 열린 `#rnno_layout`의 0~9 버튼 중심을 뷰포트 CSS 픽셀 기준 숫자 순서로 [입력 모듈](scripts/quick-inquiry.mjs)의 `enterBusinessNumber(page, keyCenters)`에 넘긴다. 모듈이 `.env.local`에서 사업자번호 뒷 7자리를 읽어 로컬에서 입력한다. 입력이 끝나면 같은 탭에서 `#acnt_pwd`를 눌러 `#acnt_pwd_layout`의 현재 배열을 확인하고, 같은 방식으로 `enterAccountPassword(page, keyCenters)`를 호출한다. 계좌 비밀번호는 키체인에서 읽어 로컬에서 입력한다. 키패드가 첫 클릭에 열리지 않으면 계좌 입력란을 눌렀다가 해당 입력란을 다시 누른다. 숫자는 열린 패널에서 보이는 이미지로 확인한다. 두 함수는 입력값을 출력하지 않는다. 인증 오류에는 자동 재입력을 하지 않는다.

3. `submit --space N`을 실행한다. CLI가 입력 완료·계좌·기간을 확인하고 한 번 제출한 뒤 결과를 읽는다. 이미 직접 조회를 눌렀거나 제출 응답이 불명확하면 `read --space N`으로 이어간다. 금액이나 건수를 확인하려는 요청에는 기본 요약만 쓴다. 성공하면 해당 작업 창을 정리한다.

   ```sh
   node .agents/skills/dgkma-ibk-quick-ledger/scripts/inquiry.mjs submit --space N
   ```

4. 기장용 `--ledger` 결과는 연결 실행 코드가 받아 처리한다. 은행 원거래 전체를 터미널이나 채팅에 출력하지 않는다. `complete: false`면 해당 사유를 확인한다. 남은 조회 범위를 확인하기 전에 장부의 조회 기준일을 올리지 않는다.

## 신규 권리회원 안내로 이어갈 때

신규 회원 안내까지 요청받으면 `submit`, `read`, `resume` 또는 `audit` 호출에 `onboarding:true`를 넣는다. 연결 코드가 두 장부·개발·운영 DB 검산 후 이번 전환자와 기존 미처리 명단을 함께 확인해 `onboardingPlan.planPath`를 반환한다. 검산 결과만 보관해 둔 경우에는 프로젝트 루트에서 `node scripts/rights-member-onboarding.mjs plan --ledger-result <결과 파일>`로 이어간다. [CLI 사용법](../../../docs/product/kakaotalk-friend-name-cli-prd.md#cli-실행과-재개)에 따라 수신자·문안·방을 확인한다. 해당 입금으로 회원 등급이 바뀐 분은 1:1 초대 안내로 납부 확인을 겸한다.

이미 제출한 빠른조회 내역과 현재 장부·개발·운영 DB를 읽기 전용으로 다시 검증할 때에는 같은 연결 실행 세션에서 `run({phase:"audit", space:작업공간번호})`를 호출한다. 대조 대상은 당시 기준 거래 다음부터 은행 조회의 마지막 거래까지다. 차이가 있으면 해당 결과의 검산을 보류한다.

## 매일 오전 9시 앱에서 기장할 때

앱이 [예약 검산 CLI](../../../scripts/ibk-daily-ledger.mjs)의 `begin`으로 받은 당일 `requestId`를 사용한다. 같은 요청에서 각 `run` 호출에 `dailyRequestId:requestId, onboarding:true, production:true`를 전달한다. `prepare` 결과의 공간에서 기존 보안 입력 절차를 따르고, 이미 제출했다면 `read`, 장부 작업이 중단됐다면 보관한 결과로 `resume`한다. 이미 검산한 요청은 재조회 없이 확인된 집계만 반환한다. 연결 코드는 예약 안내 계획을 `plan --kakao-mcp-only`로 작성한다. 이 계획은 카카오톡 MCP로 신원·방·기존 원본을 조회하고 새 카카오톡 작업을 수동 처리 대기로 남긴다.

예약 실행에서 새 조회의 `prepare`는 Ego의 기존 은행 탭을 새로고침하고 사업자번호 입력란을 연다. 은행이 제공하는 보안 입력창에서 사업자번호 입력 완료를 확인한 뒤 같은 탭에서 계좌 비밀번호를 입력한다. 은행이나 브라우저가 사용자 직접 입력을 요구하면 해당 탭을 인계한다. 두 입력이 끝나면 기존 조회 제출 여부를 확인한 뒤 다음 단계로 진행한다.

Ego가 이미 사용자 제어 상태를 반환하면 `browser_user_control`로 멈춘다. 사용자가 명시적으로 재개를 요청하기 전에는 제어권을 다시 가져오지 않는다. 입력 모듈이 키체인 접근 실패를 반환하면 `keychain_access_failed`로 남긴다. 도구·운영체제에서 확인한 실제 승인 요구에만 `approval_required`를 쓴다. 마지막으로 실제 확인한 단계와 해당 사유를 남기고, 근거가 없는 중단 사유는 `unknown`으로 보고한다.

같은 날 재개 시 앱은 먼저 요청의 영수증과 기록된 장부 구간을 대조한다. 기존 조회를 읽도록 배정되면 `context`의 기존 공간으로 `read`를 호출한다. 이 요청에서는 `prepare`와 `submit`이 차단된다. 제출 표식이나 같은 조회 결과를 확인할 수 없으면 대기로 마무리한다. 종료 응답에는 실행기가 지정한 단계와 사유 코드만 남긴다.

시트 쓰기 전에 이번 은행 조회시각, 검산 시작·마지막 거래와 장부별 증분 건수를 고정한다. 한쪽 장부만 쓴 채 중단되면 그 검산 시작 거래를 보존한다. 같은 날 같은 요청을 재개하며, 다음 날에도 미완료 구간을 먼저 대조한다. 앱은 `verify --request`로 이번 은행 조회, 두 장부와 개발·운영 DB의 회원별 검산 결과, 그 결과에 연결된 안내 계획을 확인하고 미결 검토 뒤 운영 검산을 재확인한 다음 기존 회원 안내를 실행한다. 미확인 거래의 행번호는 비공개 검산 자료에서 확인한다. 조회 요청을 접수했거나 이전 거래가 일치했다는 사실만으로 안내 단계를 시작할 수 없다. [예약 운영 절차](../../../docs/product/kakaotalk-friend-name-cli-prd.md#매일-오전-9시-처리)

동국한의동문회 자동화 앱의 같은 오전 9시 실행이 이 검산 기록을 이어받아 [미결 거래 확인](../../../docs/runbooks/ledger-review.md)을 진행한다. 수동 실행에서는 `annualClassification`에 연도 전체의 거래구분 공란이 나온다. 수입·지출별 피벗과 차이가 있으면 확인 대기로 표시된다. 신규 거래가 0건이어도 공란과 기존 체크박스를 `node scripts/general-ledger-review.mjs coverage YYYY-MM-DD`로 대조한다. 미등록 건은 분류하거나 같은 거래의 체크박스에 기록하고 재조회한다. 자료 확인 중인 거래를 미결에 포함하고 사무국에 물을 건만 이 대화에서 하루 한 번 모은다.

## 수동 대조가 필요한 경우

각 탭의 거래일시 B열을 Google Sheets로 함께 읽고 `ranges` 명령의 표준입력에 `{from,to,bankDates,annualDates}`로 넘긴다. `bankDates`와 `annualDates`에는 Google Sheets의 원본 범위 응답(`structuredContent`)을 쓸 수 있다. `ranges`가 해당 날짜를 찾아 앞뒤 한 행을 포함한 은행·연도 장부의 A1 범위를 돌려준다. 일치 날짜가 없는 탭은 `null`이며, 이때 해당 탭의 비교 입력은 빈 `values`다.

이 범위로 읽은 기업은행 원장 A:M과 연도 장부 B:I의 연속 구간을 [기장 공통 대조 코드](../dgkma-bank-ledger/scripts/compare-ibk.mjs)에 전달한다. CLI `compare`가 표준입력으로 받는 JSON은 다음 필드를 사용한다.

| 필드 | 값 |
|---|---|
| `inquiry` | 같은 조회의 `--ledger` 결과 |
| `bank`, `annual` | 각 범위의 Google Sheets 응답 원본. 또는 실제 시작 행번호 `firstRow`와 셀 배열 `values`. |
| `checkpoint` | 확인된 기준 거래의 `at`(한국시간 초), 부호 있는 `amount`, `balance`. 검산 거래가 없으면 공통 절차의 기초잔액부터 대조한다. |
| `settlement` | 결산표의 범위 응답 `table`에서 ‘체크썸’과 ‘거래금액 합계’의 ‘총계’를 찾는다. 직접 확인한 `checksum`, `pivot`도 지원한다. 같은 계좌 범위의 `opening`, `closing`을 함께 주면 잔액 차이도 확인한다. |

`compare`는 거래별 출현 횟수를 보존해 각 장부의 일치 건수와 첫·마지막 일치 행, 누락된 은행 거래 순번, 초과 행과 원문 충돌 행을 반환한다. 시트 입력·재조회, 애매한 용도 판정, 분개와 결산 피벗의 범위 확인은 [공통 절차](../dgkma-bank-ledger/references/ledger-reconciliation.md) 2~4절을 따른다. 회비를 기장·정정했으면 같은 문서 5절에 따라 개발·운영 DB에 반영하고 회원별로 검산한다. 새로 확인한 회비는 [6절의 납부 확인 톡](../dgkma-bank-ledger/references/ledger-reconciliation.md#6-회비-납부-확인-톡)으로 이어간다. 조회만 요청했으면 은행 요약에서 종료한다.
