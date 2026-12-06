# 데이터베이스 운영 런북

개발 DB는 `heliumdb`, 운영 DB는 `neondb`다. 작업할 때는 접속한 DB, 변경할 대상, 보존할 자료를 먼저 확인한다. 테이블과 제약은 [DB 스키마 기준서](../reference/database-schema.md), 도구별 대상과 쓰기 범위는 [DB 스크립트 분류](../reference/database-scripts.md)를 따른다.

## 환경 선택

| 작업 | 연결 | 실행 전 확인 |
|---|---|---|
| 일반 개발·개발 DB 변경 | Replit 개발 워크스페이스의 `PG*` | `SELECT current_database();` 결과가 `heliumdb` |
| 승인된 운영 조회 | Replit Secret `PROD_DATABASE_READONLY_URL`을 지정한 별도 연결 | 실제 DB가 `neondb`이고 읽기 전용인지 확인 |
| 승인된 운영 변경 | 운영 전용 프로세스에만 `PROD_DATABASE_URL` 전달 | `neondb`에서 대상 객체·행과 미리보기 결과를 다시 대조 |

문서 정리와 정적 검사는 DB 연결 없이 수행한다. 개발 DB 적용, 운영 DB 적용, 앱 배포는 각각 요청된 범위에서 수행한다.

### SSH 접속

로컬 Mac에서 Replit 개발 워크스페이스에 접속한다.

```sh
ssh -i ~/.ssh/replit -p 22 dc5e5541-525b-4ad6-b914-2d2db70cb4a9@ssh.sisko.replit.dev
```

접속 후 `cd /home/runner/workspace`에서 작업한다. 접속 주소가 바뀌면 Replit 워크스페이스의 SSH 명령을 확인한다. 이 셸의 기본 연결은 개발 DB다.

### DB 선택 원리

[앱 연결 코드](../../server/db.ts)는 `PGHOST`·`PGUSER`·`PGDATABASE`가 갖춰지면 Replit `PG*`를 사용하고, 그 외에는 `DATABASE_URL`을 사용한다. 개발·시험에서는 `PG*`를 유지한다. [Drizzle 설정](../../drizzle.config.ts)은 `DATABASE_URL`을 직접 읽으므로 Drizzle로 작업할 때도 실제 DB 이름을 확인한다.

### Secret 수명과 명시적 연결

운영 도구는 Replit Secrets에서 선택한 URL을 해당 프로세스의 `pg.Client` 또는 `pg.Pool`에 전달한다. 앱 연결 코드를 쓰는 운영 전용 도구에서 `PG*` 해제가 필요하면 해당 자식 프로세스로 한정한다. 운영 읽기 전용 URL이 없는 경우, 승인된 조회는 owner 연결에서 `BEGIN READ ONLY`로 제한한다.

Secret을 점검할 때는 설정 유무만 확인한다. URL·비밀번호·토큰은 명령행 인자, 셸 기록, Mac `.env`, 문서, Git과 채팅에 남기지 않는다. 운영 owner Secret은 정식 오픈 전 반복 운영 작업 동안 Replit Secrets에 유지한다. 사용자가 작업 종료 또는 정식 오픈 보안 정비를 지시하면 수명 기준을 갱신하고 제거한다.

## 개발 변경

1. 개발 워크스페이스와 `heliumdb`를 확인한다. 데이터 변경은 대상 행과 의존 관계·보존 건수를, 스키마 변경은 대상 객체와 의존 객체를 조사한다.
2. 데이터 변환과 스키마 변경을 구분해 적용 순서와 미리보기를 확인한다. `db:push`를 사용할 때는 제안된 SQL에서 이름 변경·삭제와 SQL로 관리하는 객체의 영향을 확인한다. `session`은 Drizzle 관리 대상에서 제외된다.
3. 가능한 한 한 트랜잭션에서 승인된 변경만 적용한다. 쓰기 직전에 대상이 미리보기와 달라졌으면 다시 대조한다.
4. 새 연결에서 영향 행·보존 건수와 기대값을 확인한다. DB 객체를 변경했으면 [카탈로그 재검증](#스키마-카탈로그-재검증)을 수행하고 스키마 기준서를 갱신한다. 적용 결과는 대상 환경·건수·차이로 기록하고 연결을 닫는다.

JSONB 안의 편집 문서나 업로드 검증만 변경하고 물리 스키마와 기존 행을 바꾸지 않는 작업은 [개발 직후 점검](../../AGENTS.md#개발-직후-점검)을 따른다.

### 스키마 카탈로그 재검증

실제 DB 구조를 확인할 때 [조회 SQL](../../scripts/database-schema-catalog.sql)을 사용한다. 다음은 Replit 개발 워크스페이스에서 실행하는 명령이다.

```sh
psql -X --csv -v ON_ERROR_STOP=1 -v expected_database=heliumdb -f scripts/database-schema-catalog.sql
```

운영에서는 운영 읽기 전용 연결을 먼저 선택하고 `expected_database=neondb`를 지정한다. 두 환경 모두 실제 이름, `READ ONLY`, `ROLLBACK`, `__CATALOG_INSPECTION_COMPLETE__`를 확인한다. 테이블·열·기본값·제약·인덱스·시퀀스·뷰·트리거·RLS·정책·루틴·enum·domain을 코드 및 [스키마 기준서](../reference/database-schema.md)와 비교한다. 확인한 환경의 차이와 검증 상태만 기준서에 반영한다.

### 별도로 요청된 격리 개발 DB 검사

`npm run test:development-db`는 격리된 Replit 개발 DB에 임시 회원·신청·세션 등을 쓰고 정리한다. 이 검사가 요청되고 임시 레코드 사용이 승인된 경우 [대상 검증 코드](../../server/tests/development-db-target.ts)의 opt-in과 허용 호스트, 실제 DB 이름 `heliumdb`를 확인한다. 실행 후 임시 레코드가 남았는지 확인한다. 검사 선택은 [검사 카탈로그](feature-checks.md)를 따른다.

## 운영 변경

1. 승인된 대상·행위·보존 범위와 후보 SQL을 확정한다. 별도 읽기 전용 연결에서 `neondb`, 현재 구조, 대상 건수와 외래키를 확인한다. 미리보기에서 변경·제거될 객체나 데이터를 식별한다.
2. 코드와 DB가 함께 바뀌면 기존 코드와의 호환성을 확인한다. 호환되는 추가 변경은 새 코드보다 먼저 적용할 수 있다. 비호환 변경은 기존 쓰기를 멈출 시점, 잠금, 변환, 새 코드 활성화와 서비스 재개 순서를 정한다.
3. 쓰기 연결을 열어 대상과 미리보기가 여전히 일치하는지 확인한 뒤 승인된 범위만 트랜잭션으로 적용한다. 필요한 구조가 이미 갖춰져 있으면 DDL을 생략한다. Replit Publishing이 스키마 검토를 요구하면 실제 구조와 제안된 SQL을 대조한다.
4. 새 읽기 전용 연결에서 구조·대상 건수·변경값과 보존 범위를 검증하고 연결을 닫는다. 스키마 작업은 카탈로그와 기준서를 갱신한다. 배포까지 승인된 경우 검증 후 [Replit 배포 절차](../../replit.md#배포)를 따른다.

Publishing의 SQL은 테이블·제약·인덱스를 이전할 수 있다. 함수와 트리거는 별도로 대조한다. 회비 반영 전에는 직책의 근거·기간 검증과 탈퇴 시 개인 근거 정리 트리거 및 함수가 개발·운영에서 일치하는지 확인한다. [환경별 객체](../reference/database-schema.md#비테이블-객체와-재검증) · [Replit의 게시 검토 절차](https://docs.replit.com/features/data-and-storage/publish-database-changes)

## 동문 기본명부 관리

두 환경 모두 `users.id`가 고정 동문 UUID이며 `users`의 명부 필드가 가입 대조·명부 조회·정정의 기준이다. `alumni_database`는 앱의 명부 조회나 정정에 사용하지 않는다. 시트의 동문 UUID도 같은 사람의 `users.id`를 가리킨다.

**신규 등재.** 기장이 제출한 새 기수와 명부에서 누락된 동문은 먼저 기존 동문 여부를 대조한다. 신규 동문은 연락처 유무와 관계없이 고정 UUID를 부여한다. Replit 개발 워크스페이스에서 [기수 등록 SQL](../../scripts/add-roster-cohort-development.sql)에 UTF-8 CSV를 표준입력으로 전달한다. 헤더 순서는 다음과 같다.

```csv
id,department,generation,alumni_name,admission_date,graduation_date,alumni_mobile,alumni_group,alumni_status,alumni_position,alumni_memo
```

`ROSTER_CSV`는 접근을 제한한 입력 파일 경로다. 첫 명령으로 등록 예정 건수를 대조하고, 적용할 때 같은 파일로 두 번째 명령을 실행한다.

```sh
psql -X -v ON_ERROR_STOP=1 -f scripts/add-roster-cohort-development.sql < "$ROSTER_CSV"
psql -X -v ON_ERROR_STOP=1 -v apply=true -f scripts/add-roster-cohort-development.sql < "$ROSTER_CSV"
```

UUID 누락·중복·기등록 등 충돌이 있으면 입력을 정정한다. 공란·정상 상태인 신규 동문은 `미가입`으로 등록한다. 사망자로 등재하는 경우 `사망` 상태·`본인사망` 그룹·고유 대체번호를 함께 확인한다. 카카오 연결·가입 승인·가입일은 새 기수 등록으로 부여하지 않는다. 등록 후 새 연결에서 대상 UUID와 건수를 대조한다.

**기존 동문 정정.** UUID로 해당 행 하나를 잠그고 확인한 명부 필드만 수정한다. 예를 들어 휴대전화 정정은 `alumni_mobile`에 적용하며 사망자의 대체번호는 [사망 처리 절차](#동문-사망-처리)를 따른다. 가입 프로필·권한을 보존하고, 예상한 한 행만 바뀐 것을 확인한 뒤 커밋한다. 결과가 다르면 롤백한다.

개발 DB에서 명부 휴대전화를 정정하는 예다. psql에서 `SELECT current_database();`로 `heliumdb`를 확인하고 값을 입력한다. `UPDATE 1`을 확인한 뒤 `COMMIT`하고 그 외에는 `ROLLBACK`한다.

```sql
\prompt '동문 UUID: ' roster_id
\prompt '정정할 명부 휴대전화: ' roster_mobile
BEGIN;
SELECT id FROM users WHERE id = :'roster_id'::uuid AND alumni_name IS NOT NULL FOR UPDATE;
UPDATE users SET alumni_mobile = nullif(:'roster_mobile', '')
WHERE current_database() = 'heliumdb' AND id = :'roster_id'::uuid
  AND alumni_name IS NOT NULL AND alumni_status <> '사망';
```

별칭은 같은 UUID의 `alumni_name_aliases`에 현재 이름·이전 이름과 정규화 이름을 기록하고 대표 이름은 최대 하나로 둔다. 동명이인 구분용 A/B를 명부 성명에 붙이면 본래 실명을 같은 UUID의 가입 대조용 별칭으로 유지한다. 대기·거부 신청은 기존 신청을 재대조한다. 새 연결에서 변경 필드와 별칭 소유자를 확인한다. 운영 명부는 [운영 변경](#운영-변경) 절차에 따라 대상 UUID와 필드를 지정한다.

### 승인 상태 변경의 데이터 경계

- 가입 승인·승인 취소·거부·재심사는 앱의 관리자 심사 경로를 사용한다. `pending_registrations.status`는 신청 상태, `users.alumni_status`는 동문의 현재 상태다. 앱은 심사 결과·회원의 승인 상태와 세션 접근을 같은 트랜잭션에서 처리한다. 자동 가입이나 관리자 승인으로 가입이 확정될 때 `users.joined_at`을 기록한다. 기존 계정의 빈 가입일은 소급하지 않으며 재로그인 시 기존 신청과 최초 신청 시각을 유지한다.
- 거부한 신청은 재심사를 위해 보관한다. 거부 신청의 삭제가 명시된 경우 카카오 연결 해제를 확인한 뒤 신청을 삭제하며 기존 회원의 명부·콘텐츠·회비 연결을 보존한다.
- 탈퇴원은 카카오 연결 해제를 확인한 뒤 회원 상태·가입 프로필·세션을 정리하는 트랜잭션에서 접수하고, 그 트랜잭션의 시작 시각을 기록한다. 명부의 고정 UUID는 유지하고 게시 콘텐츠와 납부의 회원 연결을 해제한다. 실패하면 처리 결과를 요청자에게 알려 재시도할 수 있게 한다. [회원 자료 처리 범위](../reference/database-schema.md#무결성과-수명)
- 회원 상태 변동은 DB 트리거가 `users.membership_history`에 기록한다. 최초 가입·재승인·재가입은 모두 ‘가입 확정’으로 기록한다. 사무국은 권한 있는 연결에서 UUID를 바인딩해 `SELECT alumni_status, membership_history FROM public.users WHERE id = $1`로 확인한다. 회원 검색에는 이력을 노출하지 않는다.

### 등록용 회원명부 준비

회원 신상 정보와 입회 근거는 `users`가 정본이다. 자동·관리자 승인 시 최초 접수 시각, 승인 시각과 카카오가 확인한 세 약관의 동의 근거를 동문 UUID에 연결한다. 본인이 확인한 양력 생년월일과 현재 주소, 주소에서 결정한 지부는 함께 저장한다. 기존 회원의 신상정보 보완은 보완 시각으로만 기록한다. [제품 기준](../product/planning-proposal.md#비영리민간단체-등록용-회원명부)

- [회원 신상 정보 SQL](../../scripts/add-member-details.sql)의 대상 DB와 `users` 변경을 확인한다. 개발 기본 실행은 트랜잭션 검토 후 롤백한다. 적용할 때만 `psql -X -v ON_ERROR_STOP=1 -v apply=true -f scripts/add-member-details.sql`을 사용하고 새 연결에서 카탈로그를 대조한다.
- 승인된 환경에서 `node --import tsx scripts/registration-roster.ts --on YYYY-MM-DD`로 기준일의 권리회원과 자료 완성 건수를 대조한다. 승인된 운영 조회에는 `--production`을 추가해 `PROD_DATABASE_READONLY_URL`로 접속한다. 전체 UUID의 의결권을 공통 판정으로 계산한다. 홈페이지 가입 근거, 신상신고·동의 완료, 의결권 및 제출 준비 인원은 각각 집계한다. 제출 준비에는 기준일까지 본인이 확인한 정보와 해당 환경의 회칙·수집이용·서울시 제공 동의 태그 및 시각이 필요하다.
- 내부 확인 목록은 `--review-output`, 제출 초안은 `--output`으로 `local-backups/member-registration/` 아래의 새 CSV 경로를 지정한다. 파일은 권한 0600으로 생성한다. 제출 가능한 데이터가 확인된 사람이 100명 미만이면 제출 초안을 만들지 않는다. 사무국은 검토와 제출에 필요한 기간 동안만 출력 사본을 관리한다. 실제 제출 전 대외 제공 근거와 범위를 확인한다.

### 동문 사망 처리

사무국은 해당 동문의 고정 UUID를 대조한 뒤 Replit 개발 워크스페이스에서 [사망 처리 CLI](../../scripts/record-alumni-death.ts)를 사용한다. `ROSTER_ID`는 대상 UUID다. 실제 사망일이 확인된 경우에만 두 명령에 같은 `--date YYYY-MM-DD`를 추가한다.

```sh
node --import tsx scripts/record-alumni-death.ts --id "$ROSTER_ID"
node --import tsx scripts/record-alumni-death.ts --id "$ROSTER_ID" --apply "$PREVIEW_HASH"
```

1. 첫 명령은 읽기 전용이다. 변경 항목을 확인하고 출력된 지문을 `PREVIEW_HASH`에 넣어 적용한다. 도구는 명부를 잠그고 같은 동문·변경 내용인지 재확인한다.
2. 최초 처리 시 `010-0000-XXXX` 대체번호의 최댓값에 1을 더해 배정하고, 그룹을 `본인사망`, 상태를 `사망`으로 바꾼다. 새 번호가 필요할 때 최댓값이 9999이면 중단한다. 이미 사망 처리된 동문은 배정된 번호·성명·학적을 유지한다.
3. 상태 트리거는 ‘사망 기록’과 DB 기록 시각을 남기고 기존 승인·관리자 권한·세션을 정리한다. 실제 사망일은 확인한 경우에만 기존 명부 메모에 `사망일: YYYY-MM-DD`로 덧붙인다. 날짜만 보완하면 상태 이력은 추가되지 않는다. 날짜가 충돌하거나 누구의 날짜인지 모호하면 원자료를 대조한다.
4. 새 연결로 첫 명령을 다시 실행해 `변경 없음`을 확인한다. 발송 명단에서는 사망 상태와 대체번호를 제외한다.

## 개발 회비수입원장 이관

회비 입금 추가 또는 분개 정정 후 Mac 프로젝트 루트에서 [회비 동기화 CLI](../../scripts/sync-dues-development.mjs)를 실행한다. 이 도구는 Replit의 읽기 전용 Sheets 계정으로 연도 장부와 `회비수입`을 읽고 개발 DB만 반영한다. 날짜가 붙은 최신 사무국 대조표는 `local-backups/community-dues-review/`에서 찾으며 `--review`로 파일을 지정할 수 있다. 비공개 대조표와 원장 식별 비밀키는 Mac에 둔다.

| 명령 | 용도 |
|---|---|
| `node scripts/sync-dues-development.mjs` | 원장 전체를 검산하고 개발 DB와의 차이를 미리 본다. |
| `node scripts/sync-dues-development.mjs --apply` | 쓰기 직전 원장·배분 키를 DB와 대조해 새 입금과 분개 정정을 트랜잭션으로 반영한다. 이어서 새 연결로 회원·귀속연도별 금액과 횟수를 검산한다. |
| `node scripts/sync-dues-development.mjs --verify` | 쓰기 없이 현재 시트와 개발 DB를 전수 대조한다. |

- 2026년 이후 **실제 입금**은 연도 장부 N열의 동문 UUID와 `회비수입` I열을 대조한다. UUID가 빈 단독 입금은 미배분으로, 미확인 배분이 섞인 복합 입금은 사무국 확인 대상으로 둔다. 마감된 2025년까지의 입금은 사무국 대조표와 확인된 예외를 사용한다. 성명불상·계정 미연결 실명·회원 연결 해제분을 구별한다.
- 같은 입금에서 이름과 금액이 같은 분개가 반복돼도 원장 행별 귀속을 보존한다. 은행 총액(`dues_receipts.bank_amount`)이 회비 몫(`amount`)과 다른 용도의 분개 합계를 더한 금액과 일치하는지 확인하고 개인별 배분은 회비 몫과 대조한다. 연도 장부 사이에 겹치는 입금은 원거래로 한 번만 센다. 행의 계좌가 공란이면 장부 상단에 단일 계좌가 명시되고 거래 후 잔액까지 일치할 때만 원거래를 연결한다. 출처가 불분명하면 원장 행을 확인한 뒤 다시 실행한다.
- 두 피벗을 점검할 때는 Replit 개발 워크스페이스에서 `node scripts/reconcile-dues-ledger.mjs`를 옵션 없이 실행한다. K2 피벗은 귀속연도별 금액·건수, Q1 피벗은 표시된 연도의 회원별 금액을 대조한다. 접힌 연도의 개인 상세는 미검사로 남긴다. 시트에서 기장을 마치고 DB 단계만 실패한 경우 동기화 명령부터 재개한다.
- **관리자 → 회비수입**의 회원별 연간 납부액과 횟수는 동문 UUID와 귀속연도로 합산한다. 현재 명부 성명·졸업기수로 표시하고, 미배분액은 총액에 한 번 포함하며 회원 연결 해제분은 익명으로 집계한다. 2026년 입금은 `회비수입` AA2부터의 UUID별 금액·횟수와 대조한다. 권리회원 납부현황은 O열 UUID로 조회한 F·G·J열을 확인한다. 원장 기장 절차는 [일반회계 기장·검산 기준](../../.agents/skills/dgkma-bank-ledger/references/ledger-reconciliation.md)을 따른다.

### 회비 원장의 운영 반영

- Mac에서 `node scripts/sync-dues-development.mjs --production`으로 검산된 개발 자료와 운영 차이를 미리 본다. `--production --apply`는 개발 검산 후 운영에서 신규 입금과 확인된 분개 정정만 반영하고 새 연결에서 회원·귀속연도별 건수와 금액을 다시 확인한다. `--production --verify`는 양쪽을 읽기 전용으로 대조한다.
- 최초 전환에는 `--production --initial-evidence`를 함께 쓴다. 보호 함수·트리거는 구조 단계에서 설치하고, 자료 단계에서는 빈 운영 근거 테이블에 요율·직책 자료와 원장 검산 근거를 등록한다. 기존 직책이 참조하는 출처 행도 함께 보존한다. 회원 기간은 해당 환경의 UUID 명부를 읽는다. 이미 채운 근거는 같은 내용인지 확인한다. 과거 확정 등급, 회원 계정과 게시판은 이전 대상에서 제외한다. 동일 기준일의 전 회원 납부·자격 대조를 마친 뒤 운영 코드를 게시한다.
- 개인별 원장 연결이 해제되었거나 거래 증빙·회원 상태가 충돌하면 해당 쓰기를 중단하고 사무국에서 대조한다. 운영 자료와 명단을 리셋해 차이를 해소하지 않는다.

### 개발 권리회원 판정

회비수입원장과 회원별 배분을 대조한 뒤, 실제 확인한 마지막 입금 일시를 한국 시간으로 기록한다. 예를 들어 12월 1일 정오 입금까지 대조했다면 ‘12월 1일 12시 00분 입금까지 검산 완료’로 표시한다. 원장에 날짜만 있으면 그 정밀도를 유지한다. 사무국은 월말 마감이나 월별 자격 명단 확정 작업을 수행하지 않는다.

현행 [개발 CLI](../../scripts/annual-dues-decisions.ts)의 `--ledger-through YYYY-MM-DD --on YYYY-MM-DD`는 각각 마지막 입금일과 검산한 날짜만 저장한다. Replit 개발 셸에서 `node --import tsx scripts/annual-dues-decisions.ts`에 두 인수를 전달하면 미리보기 후 롤백하고, `--apply`를 추가하면 반영한다. 같은 날 어느 입금까지 대조했는지는 이 기록으로 구분할 수 없다. 홈페이지 등급은 기장된 납부액으로 조회 때 계산한다. [권리회원 판정 설계](../product/annual-dues-database-design.md#판정과-홈페이지-표시)

## 게시판·사진첩 이전

다음카페와 밴드는 각각 로컬 백업에서 개발로 이관한다. 운영 이전의 입력은 검증된 개발 게시글·댓글·첨부·사진첩이다. 개발 이전 시 이관 글·댓글의 원작성자와 출처를 보존하고 홈페이지 계정과 편집 권한은 연결하지 않는다. 밴드 자료 추가 시 기존 게시글·댓글·사진첩을 보존한다. 원문과 백업 SQLite는 로컬에 보관한다. 첨부 파일과 회원 전용 사진첩은 비공개 Object Storage에서 관리하고, 공개 역사관 정적 자료는 코드 릴리스 절차를 따른다. [커뮤니티 이관 절차](community-migration.md#개발-완료본--운영-이전)

1. 운영 이전이 승인되면 개발 완료본을 내보내고 묶음의 ID·상위 댓글·첨부 참조·크기·해시를 검증한다.
2. 운영 읽기 전용 미리보기로 `neondb`의 기존 게시글·종속 댓글·대상 분류와 카탈로그를 확인한다. 게시판 전체 교체는 리셋까지 승인된 경우에만 선택한다.
3. 파일을 검증하고 글·댓글을 트랜잭션으로 반영한 뒤 사진첩 카탈로그를 마지막에 교체한다. 새 DB 연결과 저장소에서 원본 묶음의 건수·관계·해시, 보존 대상인 회원·심사·세션·회비를 대조한다. 실패하면 파일 검증·DB 커밋·카탈로그 게시 중 어디까지 끝났는지 구분해 보고한다.

## 정식 오픈 전 초기화

[정식 오픈 전 데이터 정책](../../replit.md#정식-오픈-전-데이터-정책)에 따라 범위가 정해진 테스트 데이터를 초기화할 수 있다. 개발에서는 필요한 초기화를 수행하고, 운영은 대상 환경과 범위가 명시된 경우에 수행한다. 특정 자료를 보존하라는 요청이 있으면 해당 초기화를 즉시 중단한다. 상시 허용은 정식 운영 개시 선언까지 적용한다.

- 대상 환경의 [실제 외래키](../reference/database-schema.md#현행-관계)와 논리 참조를 먼저 확인한다. 게시판은 글·종속 댓글·답글의 범위를, 회비는 `payments`가 원입금 `dues_receipts`와 회원을 참조하는 관계를 확인한다.
- 회원을 포함하면 글·댓글·납부·명부 별칭·옛 명부의 회원 참조·사용량 제한뿐 아니라 세션·OAuth·가입 심사의 논리 참조도 확인한다. 개발에서는 `dues_decisions`가 참조하는 직전 판정·요율·검토 근거, `dues_member_roles`와 `dues_source_reviews`의 회원 참조를 함께 확인한다.
- 보존할 연결을 먼저 처리하고 참조 순서에 따라 승인된 데이터만 트랜잭션으로 정리한다. 새 연결에서 대상·보존 테이블 건수를 대조한다. 분류와 수집 규칙은 별도로 지정한 경우에만 초기화한다. 스키마·테이블, Object Storage 파일, Secrets, Git 이력과 로컬 원본의 삭제는 데이터 초기화 범위에서 제외한다.

## DB 복구·백업 기본 정책

개발·운영 DB는 Replit의 7일 복구를 기본으로 사용한다. 개발은 체크포인트, 운영은 시점 복구(PITR)를 사용한다. 복원이 필요하면 해당 환경의 실제 설정과 이용 가능한 복구 시점을 먼저 확인한다. [Replit 데이터 복구 안내](https://docs.replit.com/features/data-and-storage/data-recovery)

- 스키마 변경·데이터 변환·명부 작업·초기화·릴리스 때 별도 dump, 행 사본, 추가 스냅샷, 예약 백업을 기본 단계로 만들지 않는다. 변경 전후의 집계·구조·미리보기 결과는 필요한 범위에서 기록한다.
- 별도 백업이 명시적으로 요청·승인된 경우 대상·위치·보존 기간을 정한다. Replit의 비공개 디렉터리는 `0700`, 파일은 `0600`으로 제한한다. Mac·Git·채팅에 사본을 두지 않는다.
- 장애가 나면 실제 DB, 연결 방식, 전후 집계와 커밋 여부를 먼저 확인한다. 미커밋 변경은 롤백한다. 커밋 후 원복, 실제 복원, 기존 백업 삭제와 복구 설정 변경은 해당 작업이 별도 승인된 경우에 수행한다. 보고에는 오류 유형·영향 범위·남은 조치만 남기고 개인정보와 접속 자격 증명은 제외한다.
