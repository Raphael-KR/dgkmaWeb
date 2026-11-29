---
name: dgkma-ibk-quick-ledger
description: dgkmaWeb 동문회 일반회계에서 송금 없이 기업은행 입출금을 확인하거나 장부를 최신화할 때 사용한다. ‘기업은행 장부 최신화해줘’, ‘일반회계 장부를 기업은행 입출금내역으로 최신화해줘’도 가상키보드 빠른조회로 처리한다. 조회만 요청하면 결과만 보고한다. 송금 후 기장이나 첨부한 은행 거래내역 기장은 dgkma-bank-ledger가 맡는다.
---

# 기업은행 빠른조회로 일반회계 장부 최신화

기업은행의 로그인 없는 빠른조회에서 일반회계 계좌의 입출금을 확보한다. ‘장부 최신화’는 은행 원장과 연도별 장부의 증분·검산까지, ‘입금됐는지만 확인’은 은행 조회 결과 보고까지다. 송금 직후에는 [일반회계 통장 기장](../dgkma-bank-ledger/SKILL.md)에서 기존 로그인 세션과 출금 결과를 이어 쓴다.

## 실행

프로젝트 루트에서 [빠른조회 CLI](scripts/inquiry.mjs)를 사용한다. `ego-browser skill`은 설치된 브라우저의 사용법을 제공한다. 명령은 실제 조회 화면을 조작하며, 계좌번호와 사업자등록번호 뒤 7자리는 이 스킬의 Git 제외 `.env.local`에서 읽는다.

1. 단순 조회는 요청한 기간을 사용한다. 기장 요청은 [공통 증분·검산 절차](../dgkma-bank-ledger/references/ledger-reconciliation.md) 1절에 따라 마지막 검산 거래가 있는 날짜를 시작일로 쓴다. 시작일과 선택한 종료일을 `prepare`에 준다. 종료일의 기본값은 한국시간 오늘이다.

   ```sh
   node .agents/skills/dgkma-ibk-quick-ledger/scripts/inquiry.mjs prepare --from YYYY-MM-DD
   ```

2. 출력된 `space`와 `page`에서 은행 가상키보드 입력을 마친다. 계좌번호·기간·전체 입출금 선택과 비밀번호 키패드 열기는 `prepare`가 수행한다. 두 키패드는 열릴 때마다 화면의 배열을 확인한다. 비밀번호는 열린 `#acnt_pwd_layout`의 0~9 버튼 중심을 뷰포트 CSS 픽셀 순서로 넘기면 [기존 입력 모듈](scripts/quick-inquiry.mjs)의 `enterAccountPassword(page, keyCenters)`가 키체인에서 읽어 로컬에서 누른다. `Enter`로 확정한 다음 `#rnno`를 열어 `#rnno_layout`의 이번 배열에 `readAccountDetails().businessNumberLast7`을 입력하고 `Enter`로 확정한다. 키패드의 같은 이미지 ID는 항상 현재 열린 패널 안에서 찾는다. 사용자가 은행 화면에서 두 칸을 직접 입력해도 같은 명령으로 이어진다. 인증 오류에는 자동 재입력을 하지 않는다.

3. `submit --space N`을 실행한다. CLI가 입력 완료·계좌·기간을 확인하고 한 번 제출한 뒤 결과를 읽는다. 이미 직접 조회를 눌렀거나 제출 응답이 불명확하면 `read --space N`으로 이어간다. 금액이나 건수를 확인하려는 요청에는 기본 요약만 쓴다. 성공하면 해당 작업 창을 정리한다.

   ```sh
   node .agents/skills/dgkma-ibk-quick-ledger/scripts/inquiry.mjs submit --space N
   ```

4. **기장 요청에서만** `submit` 또는 `read`에 `--ledger`를 추가해 `transactions`를 로컬 처리기에 넘긴다. 터미널이나 채팅에 원거래 전체를 출력하지 않는다. 은행이 표시한 날짜·잔액·입출금, 다음 페이지와 표시된 건수·합계를 검증한다. `complete: false`면 `issues`에 표시된 범위나 은행 화면을 확인한다. 남은 조회 범위를 확인하기 전에 장부의 조회 기준일을 올리지 않는다.

## 두 장부 대조

각 탭의 거래일시 B열을 Google Sheets로 함께 읽고 `ranges` 명령의 표준입력에 `{from,to,bankDates,annualDates}`로 넘긴다. `bankDates`와 `annualDates`에는 Google Sheets의 원본 범위 응답(`structuredContent`)을 쓸 수 있다. `ranges`가 해당 날짜를 찾아 앞뒤 한 행을 포함한 은행·연도 장부의 A1 범위를 돌려준다. 일치 날짜가 없는 탭은 `null`이며, 이때 해당 탭의 비교 입력은 빈 `values`다.

이 범위로 읽은 기업은행 원장 A:M과 연도 장부 B:I의 연속 구간을 [기장 공통 대조 코드](../dgkma-bank-ledger/scripts/compare-ibk.mjs)에 전달한다. CLI `compare`가 표준입력으로 받는 JSON은 다음 필드를 사용한다.

| 필드 | 값 |
|---|---|
| `inquiry` | 같은 조회의 `--ledger` 결과 |
| `bank`, `annual` | 각 범위의 Google Sheets 응답 원본. 또는 실제 시작 행번호 `firstRow`와 셀 배열 `values`. |
| `checkpoint` | 확인된 기준 거래의 `at`(한국시간 초), 부호 있는 `amount`, `balance`. 검산 거래가 없으면 공통 절차의 기초잔액부터 대조한다. |
| `settlement` | 결산표의 범위 응답 `table`에서 ‘체크썸’과 ‘거래금액 합계’의 ‘총계’를 찾는다. 직접 확인한 `checksum`, `pivot`도 지원한다. 같은 계좌 범위의 `opening`, `closing`을 함께 주면 잔액 차이도 확인한다. |

`compare`는 거래별 출현 횟수를 보존해 각 장부의 일치 건수와 첫·마지막 일치 행, 누락된 은행 거래 순번, 초과 행과 원문 충돌 행을 반환한다. 시트 입력·재조회, 애매한 용도 판정, 분개와 결산 피벗의 범위 확인은 [공통 절차](../dgkma-bank-ledger/references/ledger-reconciliation.md) 2~4절을 따른다. 회비를 기장·정정했으면 같은 문서 5절에 따라 개발 DB에 반영하고 회원별로 검산한다. 새로 확인한 회비는 [6절의 납부 확인 톡](../dgkma-bank-ledger/references/ledger-reconciliation.md#6-회비-납부-확인-톡)으로 이어간다. 조회만 요청했으면 은행 요약에서 종료한다.
