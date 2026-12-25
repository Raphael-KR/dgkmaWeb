# 데이터베이스 스키마 기준서

dgkmaWeb의 개발·운영 PostgreSQL 테이블, 관계, 제약과 JSON 계약을 정의한다. 제품 정책은 [제품·개발 계획](../product/planning-proposal.md), DB 작업은 [운영 런북](../runbooks/database-operations.md)과 [DB 스크립트 분류](database-scripts.md)를 따른다.

역대 회장과 임원은 [역대 임원 재임](#역대-임원-재임)의 테이블 한 개와 조회 뷰 세 개로 관리한다. 공개 연혁·수상·기부·문서는 정적 자료이며, 회원 전용 사진첩은 환경별 비공개 Object Storage를 사용한다. [역사관 콘텐츠 기준](heritage-content.md)

## 업무별 운영 권한

[운영 절차](../runbooks/database-operations.md#secret-수명과-명시적-연결)에 따라 조회·회비·백업을 나눈다. 앱 런타임 연결과 별개다. 개발과 운영에 [세 역할과 잠금 함수](../../scripts/lib/operations-roles.sql)를 적용했다. 개발에서는 세 역할의 직접 로그인을 막고, 운영에서는 업무별로 독립된 연결을 사용한다.

- `dgkma_read`는 연락처 대조용 회원 열과 원장·납부·검산 기록을 읽는다. 안내 자격 판정은 [전용 뷰와 열 권한](../../scripts/lib/dues-assessment-access.sql)을 사용한다. 임원 재임표 10열·회장 뷰 3열·회비 요율 6열·회원 직책 6열로 제한한다. 회원 메모·생년월일·상세 주소와 쓰기 권한은 제공하지 않는다.
- `dgkma_backup`은 공개 스키마를 논리 백업하는 읽기 역할이다. 시퀀스는 조회만 허용한다. 세션·OAuth 임시표 두 개는 읽기와 덤프에서 제외하고 빈 표 구조를 [암호화 목록에 따로 보관](../runbooks/production-backup-guide.md#6-db와-함께-보존할-자료)한다.
- `dgkma_dues`는 회원 식별·상태·이력과 회비 자료를 대조한다. 원입금·배분·검산 기록을 추가·정정하며 삭제는 배분 정정에 필요한 납부 표에만 허용한다. 회원·직책·요율을 변경할 수 없다.
- `public.lock_dues_promotion()`은 기존 6개 표를 회원표부터 고정 순서로 잠근다. 인자·반환 자료가 없으며 소유자 권한으로 고정된 잠금문만 실행한다. 검색 경로는 `pg_catalog, pg_temp`로 고정하고 모든 대상은 스키마를 명시한다. 일반 실행 권한을 회수하고 회비 반영 역할에만 실행을 허용한다. 잠금 획득 후 새로 대조한다.

## 정본 전환 대상과 단계

DDL과 기존 자료 반영을 분리한다. 다음 객체는 각 환경의 카탈로그 검증을 마친 뒤에만 적용된 것으로 본다. 4단계 공개 안내 두 표와 5단계 사무국 약정 한 표는 운영에서 사용한다. 6~7단계는 개발에서만 사용한다. 운영에 생성된 빈 표와 미적용 기능은 아래 관찰 기록으로 구분한다.

| 단계 | 객체 및 무결성 | 확인 기준 |
|---|---|---|
| 3 | `dues_assessment_members`는 UUID·학적 일자·등록과 가입 시각·상태·상태 이력·메모에서 추출한 사망일만 노출한다. `dgkma_read`는 이 뷰와 임원·회장 재임 기간, 요율, 명예회원 판정에 쓰이는 열만 추가 조회한다. | 메모·계정 원문 조회와 쓰기 금지, 같은 날짜의 일반 조회와 제한 조회 결과가 일치해야 한다. |
| 4 | `association_profiles`, `association_benefits`에는 적용 기간, 공개 허용 값과 근거를 둔다. 회비는 `dues_rates`, 회장은 `officer_presidents`, 분류는 `categories`를 사용한다. | 적용일이 같은 값이 중복되지 않아야 한다. 미부과 연도에 이전 요율을 적용하지 않는다. |
| 5 | `dues_notice_terms`는 귀속연도·회원 UUID·시작일을 기본키로 한다. 회원 FK와 같은 연도 안의 기간·금액 제약을 두며 종료일 단축만 허용한다. `guard_notice_term`은 회원 행 잠금 후 중복 기간과 미의결 요율을 차단한다. `stop_notice_terms`는 탈퇴·사망 시 `withdrawn_on`을 기록한다. | 수식 산출액·자격을 복제하지 않는다. 명단 밖 입금과 미납부 대상을 구분한다. |
| 6 | `accounting_transactions`는 계좌별 불변 거래, `accounting_entries`는 거래별 분개, `accounting_entry_history`는 분개·증빙 정정 이력, `accounting_postings`는 직접 기장 요청과 변경 내역이다. `accounting_receipt_links`로 거래와 회비 원입금을 일대일 연결하고 `accounting_office_notes`에 사무국용 내용과 메모를 둔다. | 은행 거래번호가 없으면 계좌·일시·금액·잔액의 중복을 막는다. 분개와 연결을 저장할 때 귀속연도별 배분·미배분 합계까지 대조한다. 과거 정정 이력을 추정하지 않는다. |
| 7 | `heritage_records`는 공개 역사 자료, `heritage_albums`는 회원 전용 목록·순서·사진 참조다. 종류별 불변 ID와 원본 출처를 보존한다. | 원본과 수량·순서·내용·사진 참조가 일치해야 한다. 바이너리와 비공개 경로의 공개 범위를 넓히지 않는다. |

각 표의 열·제약·자료 범위와 검산은 [공개 안내](ssot-public-info.md), [개인 약정](ssot-notice.md), [일반회계](ssot-accounting.md), [역사관·사진첩](ssot-heritage.md)을 따른다. 별도 SQL로 관리하며 개발 스키마와 운영의 차이를 자동 마이그레이션으로 적용하거나 제거하지 않는다. 4단계에는 새 시퀀스가 없다. 경조사 지원 범위는 `support`의 `public_data.familyScope` 한 곳에 둔다. 연도별 공지 문구는 횟수와 채널만 담는다.

6단계 개발 DB에 [구분과 증빙 이력](../../scripts/ssot/accounting-evidence.sql)을 적용했다. `accounting_entries.entry_kind`는 수입·지출·통장이전 중 장부의 구분을 저장한다. 열 자체는 nullable이지만 검증된 `accounting_entry_kind_check`가 NULL과 허용값 외 입력을 막는다. `accounting_entry_history`는 거래 FK와 기존 복합 FK를 함께 쓴다. `line_no IS NULL`은 거래 수준의 증빙 이력이다. `protect_accounting_records`는 원거래의 증빙 이외 열을 고정하고, 분개 정정 및 거래별 증빙 변경의 전후와 사유를 남긴다. 개발 보완은 운영 회비 표·권한·트리거를 바꾸지 않는다.

[직접 기장용 구조](../../scripts/ssot/accounting-posting.sql)는 개발 DB에 적용했다. 시트에서 이관한 거래의 출처는 유지한다. 직접 기장 거래는 출처 시트 ID와 행을 모두 비우고, 시트에 없는 분개는 출처 행을 비운다. 분개의 미결 사유와 환급 대상 거래·분개를 구분한다. `accounting_postings`는 요청 ID·거래별로 입력 검증값, 경로, 처리자, 사유, 시각, 정정 전후와 확인 근거를 보존한다. 직접 기장 시 사무국 표의 원거래 행은 은행 적요와 메모, 분개 행은 장부의 거래처와 용도다. `(request_id, transaction_id)`는 기본키, `(transaction_id, revision)`은 고유키다. `accounting_postings_immutable`이 변경·삭제를 막고 `accounting_refunds_balanced`가 원결제·누적 환급 한도를 확인한다. 개발 전용 표에는 새 시퀀스가 없고 `dgkma_read`, `dgkma_dues`, `dgkma_backup`의 조회를 허용하지 않는다. [처리 절차](ssot-accounting.md#직접-기장과-정정)를 따른다.

개발 DB의 [계좌 간 환급 검증](ssot-accounting.md#환급-연결과-결산)은 `check_accounting_refunds()`에서 다른 계좌인 경우 최신 수동 처리 이력의 분개·금액·원결제·증빙과 원결제 쪽 증빙을 대조한다. `accounting_refund_evidence`는 거래 증빙 변경 때도 같은 검사를 수행하는 지연 제약 트리거다. 새 표·열·권한은 추가하지 않는다.

[사무국 전용 내용·메모](ssot-accounting.md#사무국-전용-거래-내용과-메모)는 [개발 전용 DDL](../../scripts/ssot/accounting-office.sql)로 관리한다. `accounting_office_notes`는 행 UUID, 거래 FK와 선택 분개 순번, 내용·메모, 이관 시각·DB 실행 계정을 기록한다. 거래와 분개 순번의 복합 FK, NULL도 같은 값으로 보는 복합 UNIQUE, 양수 순번 및 내용·메모 중 하나 이상 존재하는지 확인하는 CHECK를 둔다. 거래 단위는 순번 NULL 한 건까지만 허용한다.

`dgkma_accounting_office`는 직접 로그인하지 않는다. 사무국 표를 조회하고 거래·순번·내용·메모 네 열만 추가한다. 변경·삭제와 다른 역할로의 권한 위임은 허용하지 않는다. DB 관리 계정은 원문을 읽을 수 있다. 개발의 일반 조회·회비 반영·백업 역할에는 권한을 부여하지 않는다. 운영 전환 때 백업 권한을 별도로 확인한다.

6~7단계의 여덟 표와 `accounting_entry_history_id_seq`는 두 환경에 있다. 운영에서는 여덟 표가 비어 있고 회계 보호 함수와 트리거가 없다. `dgkma_backup`도 이 여덟 표와 시퀀스를 읽을 수 없다. [운영으로 전환하는 객체](../runbooks/database-operations.md#신규-테이블의-drive-백업-권한)는 개별 권한을 점검한다. 약정표는 `dgkma_read`에 근거와 출처 이외의 열 조회, `dgkma_dues`에 조회·약정 추가·종료일 단축 및 요율 산출 5열 조회, `dgkma_backup`에 전체 조회만 부여한다. 두 트리거 함수는 외부 직접 호출을 허용하지 않는다.

## 기준 소스와 마지막 DB 관찰

[스키마 카탈로그 SQL](../../scripts/database-schema-catalog.sql)로 `public` 스키마를 확인한 날짜는 개발과 운영 모두 **2026-12-25 KST**다. 두 환경 모두 전체 변경 이력을 기록한다.

구조 정의는 [Drizzle 테이블](../../server/db/schema/index.ts), [런타임 세션 테이블](../../server/index.ts), [회원 상태 제약과 트리거](../../scripts/lib/member-status-contract.sql), [회비 원장과 배분](../../scripts/lib/dues-ledger-contract.sql), [연도별 회비 판정 구조를 정의하는 개발용 SQL](../../scripts/add-annual-dues-development.sql)에 있다. `shared/schema.ts`는 Drizzle 정의와 타입을 다시 내보낸다. [회원 신상 정보와 입회 근거](#회원-신상-정보와-입회-근거)의 컬럼·CHECK와 탈퇴·사망 시 정리 함수·트리거는 두 환경에 적용했다.

| 객체 | 개발 | 운영 |
|---|---|---|
| DB / PostgreSQL | heliumdb / 16.10 | neondb / 16.16 |
| tables / table columns | 31 / 302 | 31 / 302 |
| PK / FK / non-PK UNIQUE / CHECK | 31 / 29 / 20 / 115 | 31 / 29 / 20 / 115 |
| EXCLUDE / constraint trigger | 3 / 5 | 3 / 0 |
| indexes / sequences | 69 / 15 | 69 / 15 |
| view / trigger / policy / routine / enum / domain | 4 / 20 / 0 / 14 / 0 / 0 | 4 / 10 / 0 / 11 / 0 / 0 |
| RLS | 모든 public 테이블 비활성 | 모든 public 테이블 비활성 |

개발과 운영에 동일한 안내 자격 조회용 뷰와 제한 권한을 적용했다. `dgkma_backup`은 뷰를 읽을 수 있다. `PUBLIC`과 `dgkma_dues`에는 이 뷰의 권한을 부여하지 않는다. 4단계 공개 안내 두 표와 5단계 약정표는 양쪽에 있다. 운영의 공개 안내 두 표는 `dgkma_backup`이 읽을 수 있고 `dgkma_read`는 `source_ref`를 제외한 열과 회장 뷰의 공개 성명·현직 여부를 읽는다. `PUBLIC`과 `dgkma_dues`에는 두 표의 읽기를 허용하지 않는다.

제약 트리거 5개는 개발의 사용자 트리거 20개에 포함된다. 개발·운영 모두 원장 검산 시각을 `dues_source_reviews.data_through_time`에 저장한다. 두 환경에는 회원 신상정보 정리 트리거, 계정 수정 이력표와 기록·보존 트리거, 본회와 지역 한의사회의 별도 직책 컬럼이 있다. `users`와 `posts`는 일부 컬럼의 물리적 순서가 다르다. 양쪽 모두 제약이 검증되어 있으며 모든 인덱스의 `indisvalid`와 `indisready`가 참이다. 설치된 확장은 `plpgsql` 하나다.

운영에는 Replit이 관리하는 `_system.replit_database_migrations_v1`이 별도로 있다. 컬럼 5개, PK 1개, 인덱스 2개이며 앱 테이블을 참조하는 FK는 없다. 개발의 사용자 테이블은 모두 `public`에 있다.

## 현행 관계

### 역대 임원 재임

`officer_appointments`의 기본키는 재임 기록의 `id`다. `member_id`는 확인된 경우 `users.id`를 참조하며 회원 행 삭제 시 NULL로 보존한다. `term`, `position`, `recorded_name`, `start_year`, `end_year`, `source_refs`는 대수·직책·원문 성명·확인된 재임 기간·근거를 담는다. 학적·설명·사진·문서와 그룹·순서는 당시 공개 명단의 값을 보존한다. 참고 수록과 실제 재임을 구분한다. 공식 현 대수는 회장 행 하나에만 표시하고, 대수별 표시 순서와 현 대수 표시의 유일성을 DB에서 검사한다.

회비 판정은 실제 재임 행의 동문 UUID와 회비 적용 기간을 사용한다. `dues_from`과 `dues_through`는 시작일·종료일을 포함하는 nullable `date`이며 기본값은 없다. 확인된 날짜만 기록하고 연도까지만 알려진 경계는 재임 연도로 판단한다. `officer_dues_period_check`는 두 날짜의 순서와 재임 연도 범위를 검사한다. 두 날짜는 공개 뷰에 포함하지 않는다. [회비 직책 기준](../product/annual-dues-database-design.md#회비-판정에-쓰는-본회-직책)

`officer_term_roster`와 `officer_presidents`는 공식 현 대수까지의 공개 열만 제공한다. `officer_member_history`는 확인된 UUID별 실제 재임과 현 대수를 제공하는 서버 전용 뷰다. 세 뷰는 원표가 바뀌면 즉시 갱신된다. 두 환경에서 세 뷰의 열은 각각 16개·9개·6개이며, 공개 뷰 두 개에 `member_id`가 없음을 확인했다.

### 계정 수정 이력

기존 환경은 [이력 확장 SQL](../../scripts/expand-account-change-history.sql), 새 환경은 [이력 설치 SQL](../../scripts/add-account-change-history.sql)로 [공통 트리거](../../scripts/lib/account-change-fields.sql)를 적용한다. 개발과 운영 DB 모두 아래 아홉 컬럼, 기록 트리거 두 개와 이력 보호 트리거를 사용한다. [운영 전환 절차](../runbooks/database-operations.md#계정-정정과-수정-이력)를 따른다.

정정 사유는 앞뒤 공백을 제거한 한 줄의 1~200자다. 한글 등 다중 바이트 문자도 UTF-8 코드 포인트 단위로 센다. SQL_ASCII 개발 DB와 UTF8 DB에서 동일한 문안이 허용되어야 한다. 빈칸만 있거나 제어 문자 또는 줄·문단 구분 문자가 들어간 사유는 거절한다.

`users_record_account_change`는 AFTER INSERT·UPDATE·DELETE에서 행별로 최종 컬럼명을 비교한다. 생성·삭제에는 값이 있던 항목을, 수정에는 실제 바뀐 항목을 저장한다. 컬럼을 추가해도 감지한다. `users_record_account_truncate`는 BEFORE TRUNCATE에 삭제 대상별 기록을 남긴다. 두 트리거 모두 `record_account_change()`를 실행한다. 변경과 같은 트랜잭션에서만 기록하며 전후 값과 JSON 본문은 복사하지 않는다. `users.membership_history`는 회원 상태와 권리 판정에 계속 사용한다.

`account_change_append_only`는 이력의 UPDATE·DELETE·TRUNCATE를 거부한다. UUID에 연쇄 삭제를 두지 않는다. 확인된 처리자만 UUID를 남긴다. 경로와 사유는 관리자만 읽는다. 본인 조회는 계정·명부 공개 항목을 가진 행을 먼저 선별한 뒤 페이지를 나누며 내부 항목을 제외한다. 기존 12개 항목 키도 그대로 읽는다.

```mermaid
erDiagram
  users o|--o{ officer_appointments : member_id
  users o|--o{ posts : author_id
  users o|--o{ comments : author_id
  users o|--o{ payments : user_id
  dues_receipts o|--o{ payments : dues_receipt_id
  users o|--o{ alumni_database : matched_user_id
  users ||--o{ alumni_name_aliases : user_id
  users ||--o| event_parse_rate_limits : user_id
  categories o|--o{ posts : category_id
  posts ||--o{ comments : post_id
  comments o|--o{ comments : parent_in_same_post
```

두 환경의 FK 19개에는 임원 재임의 `member_id`에서 `users.id`로 연결하는 FK가 포함된다. 댓글의 상위 참조는 `(post_id, parent_comment_id) → comments(post_id, id)`다. `dues_source_reviews`는 회원, `dues_member_roles`는 회원·검토 근거, `dues_decisions`는 회원·요율·회원 검토·원장 검토·직전 판정을 참조한다. session·OAuth·가입 심사·수집 규칙은 별도 FK가 없다. JSON 안의 회원·출처와 Object Storage 경로는 논리 참조다.

## 현행 테이블 사전

개발·운영 DB에는 [연도별 회비 판정 테이블](#연도별-회비-자격) 4개와 계정 수정 이력표, 임원 재임표를 포함해 공통 테이블 23개가 있다. 이 중 공개 안내 두 표와 약정 한 표는 [정본 전환 대상](#정본-전환-대상과-단계)에서 다룬다. 회원 PK와 이를 참조하는 FK는 UUID다. 사전 등록 회원의 이메일은 NULL일 수 있다. serial은 명시된 nextval 기본값을 쓰고 회비 판정 테이블 4개의 정수 PK는 `GENERATED ALWAYS AS IDENTITY`다. 표의 `—`는 기본값 없음, NULL 열의 `허용`은 nullable이다.

### TABLE_ROW: dues_notice_terms

[약정 기준](ssot-notice.md)과 [별도 SQL](../../scripts/ssot/notice.sql)을 적용한다. 양쪽 모두 열 11개, 기본키·외래키 각 1개와 CHECK 9개를 확인했다. `valid_from`과 `valid_until`은 같은 해의 양 끝을 포함한다. 두 트리거는 고정 검색 경로의 전용 함수로만 실행한다.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `year` | integer | 불가 | — |
| `member_id` | uuid | 불가 | — |
| `valid_from`, `valid_until` | date | 불가 | — |
| `dues_category`, `payment_method` | text | 불가 | — |
| `monthly_amount`, `annual_fixed_amount` | integer | 허용 | — |
| `basis` | text | 허용 | — |
| `source_ref` | text | 불가 | — |
| `withdrawn_on` | date | 허용 | — |

### TABLE_ROW: officer_appointments

두 환경에 적용했다. `id`는 serial PK이며 `term`·`display_order`의 조합은 유일하다. 내부 UUID는 nullable이며 FK의 삭제 동작은 SET NULL이다. `recorded_name`, `position`, `group_key`, `group_title`은 비어 있지 않은 텍스트다. `source_refs`에는 한 개 이상의 원자료 참조를 보관한다. `start_year`, `end_year`, `admission_year`, `graduation_class`는 nullable 정수이고 `subtitle`, `photo`는 nullable 텍스트다. `document_ids`는 기본값이 빈 배열인 text[]다.

`holds_office` 기본값은 true, `is_current_term` 기본값은 false다. `officer_current_president_check`와 부분 유일 인덱스 `officer_one_current_term`이 공식 현 대수 지정을 회장 한 행으로 제한한다. `officer_appointment_fields_check`와 `officer_appointment_period_check`가 필수 값·범위·기간 순서를 검사한다. `officer_member_term_idx`는 개인별 이력을 조회한다. [구조 SQL](../../scripts/add-officer-appointments.sql)

두 환경의 `dues_from`·`dues_through`는 NULL을 허용하는 `date`이며 기본값이 없다. `officer_dues_period_check`의 범위와 사용 방법은 [역대 임원 재임](#역대-임원-재임)을 따른다. [회비 적용 기간 SQL](../../scripts/add-officer-dues-period.sql)

### TABLE_ROW: account_change_history

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('account_change_history_id_seq')` |
| `member_id` | `uuid` | 불가 | — |
| `actor_id` | `uuid` | 허용 | — |
| `actor_kind` | `text` | 불가 | — |
| `changed_at` | `timestamp with time zone` | 불가 | `clock_timestamp()` |
| `fields` | `text[]` | 불가 | — |
| `operation` | `text` | 불가 | `update` |
| `source` | `text` | 불가 | `legacy` |
| `reason` | `text` | 허용 | — |

PK는 `id`이고 `account_change_member_idx`는 `(member_id, id)` 순으로 조회한다. `account_change_actor_check`는 주체와 UUID, `account_change_fields_check`는 비어 있지 않은 항목 배열, `account_change_operation_check`는 insert·update·delete, `account_change_source_check`는 처리 경로, `account_change_reason_check`는 사유 유무와 한 줄 200자 제한을 검사한다. 기존 행은 update·legacy로 읽고 사유는 비워 둔다. [계정 수정 이력](#계정-수정-이력)

### TABLE_ROW: users

기본명부의 동문 한 사람을 `users.id` UUID 하나로 식별한다. 명부의 `통합주소록` A열과 같은 값이며 기본값은 없다. 가입 전에는 카카오 ID·이메일 없이 등록하고, 가입이 확정되면 같은 행에 계정과 프로필을 연결한다.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `uuid` | 불가 | — |
| `kakao_id` | `text` | 허용 | — |
| `email` | `text` | 허용 | — |
| `name` | `text` | 불가 | — |
| `graduation_year` | `integer` | 허용 | — |
| `is_verified` | `boolean` | 허용 | `false` |
| `is_admin` | `boolean` | 허용 | `false` |
| `kakao_sync_enabled` | `boolean` | 허용 | `false` |
| `profile_image` | `text` | 허용 | — |
| `phone_number` | `text` | 허용 | — |
| `created_at` | `timestamp without time zone` | 허용 | `now()` |
| `updated_at` | `timestamp without time zone` | 허용 | `now()` |
| `birthday` | `text` | 허용 | — |
| `birthday_type` | `text` | 허용 | — |
| `is_leap_month` | `boolean` | 허용 | — |
| `activity_region` | `text` | 허용 | — |
| `affiliation` | `text` | 허용 | — |
| `affiliation_title` | `text` | 허용 | — |
| `joined_at` | `timestamp with time zone` | 허용 | — |
| `department` | `text` | 허용 | — |
| `generation` | `text` | 허용 | — |
| `alumni_name` | `text` | 허용 | — |
| `admission_date` | `text` | 허용 | — |
| `graduation_date` | `text` | 허용 | — |
| `alumni_mobile` | `text` | 허용 | — |
| `alumni_group` | `text` | 허용 | — |
| `alumni_status` | `text` | 불가 | `'미가입'::text` |
| `alumni_position` | `text` | 허용 | 명예회장·기장 등 보충 본회 직책. UUID가 연결된 재임은 임원 재임표에서 조회 |
| `regional_association_position` | `text` | 허용 | 지역 한의사회·분회 직책 |
| `alumni_memo` | `text` | 허용 | — |
| `membership_history` | `jsonb` | 불가 | `'[]'::jsonb` |
| `birth_date` | `date` | 허용 | — |
| `residence_address` | `text` | 허용 | — |
| `member_details_confirmed_at` | `timestamp with time zone` | 허용 | — |
| `member_details_version` | `text` | 허용 | — |
| `admission_record` | `jsonb` | 허용 | — |

계정 관리의 ‘직장·직함’은 `affiliation`에 한 줄로 저장한다. 앞뒤 공백을 제거한 최대 100자이며 빈 입력은 NULL이다. `affiliation_title`은 현재 프로필 응답·수정에서 사용하지 않는다.

`joined_at`은 홈페이지 가입 확정 시각이다. 명부 행 생성 시각은 `created_at`에 기록한다. 한국 날짜로 2026년까지 등록한 동문은 `graduation_date`, 2027년 이후 신규 동문은 최초 승인 기록으로 최초 입회일을 산출한다. 가입 확정 시각을 알 수 없으면 `joined_at`은 NULL이다.

`alumni_status`는 미가입·가입 대기·가입 완료·가입 거부·동문회 탈퇴자·사망 중 하나다. 사망은 최종 상태이며 가입 완료에는 승인된 카카오 계정이 필요하다. `users_alumni_status_check`, `users_approval_status_check`, `users_membership_history_check`가 상태·승인·이력 배열을 검사한다.

BEFORE 트리거 `users_record_membership_change`와 함수 `public.record_membership_change()`가 홈페이지·직접 SQL에서 발생한 상태 변경을 `membership_history`에 `{type, at}`로 기록한다. 같은 상태를 다시 저장하면 사건을 추가하지 않는다. 최초 가입·재승인·재가입은 모두 ‘가입 확정’이다. ‘사망 기록’의 `at`은 DB 기록 시각이고, 확인한 실제 사망일은 `alumni_memo`에 적는다. 사망으로 변경하면 세션과 권한을 종료한다. 명부와 매칭되지 않은 가입 신청의 심사 상태는 `pending_registrations`에서 관리한다.

원본 `통합주소록` B~K의 10개 항목 중 직책은 본회와 지역 한의사회 직책으로 나누어 저장하며, 개발·운영 모두 `users`를 명부 정본으로 사용한다. `alumni_name`은 명부 성명, `generation`은 졸업기수, `name`은 계정에 표시하는 이름이다. 명부 날짜의 정밀도와 대체 휴대전화번호를 유지한다. [시트 필드 대응](../product/roster-dues-uuid-design.md#구글-시트와-홈페이지의-역할)

PK `users_pkey(id)`; UNIQUE `users_email_unique(email)`, `users_kakao_id_unique(kakao_id)`. 같은 이름의 btree 인덱스 3개. FK 없음.

관리자 심사는 두 직책을 포함한 users의 명부 정보와 가입 프로필을 구분해 읽는다. 일반 회원 명부 응답은 UUID·연락처·메모를 제외한다. 가입 심사 기록은 pending_registrations에 보존한다.

### TABLE_ROW: categories

소유: Community Content. 목적: 공통 게시판 분류.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('categories_id_seq'::regclass)` |
| `name` | `text` | 불가 | — |
| `display_name` | `text` | 불가 | — |
| `color` | `text` | 허용 | `'#6b7280'::text` |
| `badge_variant` | `text` | 허용 | `'secondary'::text` |
| `is_active` | `boolean` | 허용 | `true` |
| `sort_order` | `integer` | 허용 | `0` |
| `created_at` | `timestamp without time zone` | 허용 | `now()` |
| `updated_at` | `timestamp without time zone` | 허용 | `now()` |

PK `categories_pkey(id)`; UNIQUE `categories_name_unique(name)`. 같은 이름의 btree 인덱스 2개. 부고·경사는 각각 obituary·celebration으로 분류하며 all은 목록 필터다.

### TABLE_ROW: posts

소유: Community Content / 경조사 모듈. 목적: 모든 게시글·경조사 초안·본문·첨부 경로.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('posts_id_seq'::regclass)` |
| `title` | `text` | 불가 | — |
| `content` | `jsonb` | 불가 | — |
| `category_id` | `integer` | 허용 | — |
| `author_id` | `uuid` | 허용 | — |
| `author_name` | `text` | 허용 | — |
| `author_affiliation` | `text` | 허용 | — |
| `import_data` | `jsonb` | 허용 | — |
| `is_published` | `boolean` | 허용 | `true` |
| `created_at` | `timestamp without time zone` | 허용 | `now()` |
| `updated_at` | `timestamp without time zone` | 허용 | `now()` |
| `image_urls` | `text[]` | 허용 | — |
| `event_data` | `jsonb` | 허용 | — |
| `source_text` | `text` | 허용 | — |
| `revision` | `integer` | 불가 | `0` |
| `published_at` | `timestamp without time zone` | 허용 | — |
| `is_hidden` | `boolean` | 불가 | `false` |

PK는 `posts_pkey(id)`다. `posts_author_id_users_id_fk`와 `posts_category_id_categories_id_fk`는 각각 `users.id`와 `categories.id`를 참조하며 삭제 동작은 NO ACTION이다.

`posts_content_document_check`, `posts_notice_type_check`, `posts_revision_check`, `posts_import_data_check`가 본문·경조사·리비전·이관 출처를 검사한다. 부분 고유 인덱스 `posts_notice_draft_unique`는 미발행 경조사 초안을 작성자·행사 유형별로 하나만 허용한다. `posts_import_source_unique`는 [이관 글의 원본 식별자](#게시글-이관-출처-저장) 중복을 막는다.

### TABLE_ROW: comments

소유: Community Content. 목적: 게시글 댓글.

밴드 이관 댓글은 확인된 원작성자 실명을 `author_name`에 저장하며 `author_id`는 NULL이다. `parent_comment_id`는 같은 게시글의 상위 댓글을 참조하고 원댓글에서는 NULL이다. `import_source_id`는 글 안에서 고유하며, 답글의 출처 키에는 상위 원댓글 번호를 포함한다. 일반 댓글 등록·수정 API는 작성자 이름과 이관 출처·상위 댓글을 입력받지 않는다.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('comments_id_seq'::regclass)` |
| `post_id` | `integer` | 불가 | — |
| `author_id` | `uuid` | 허용 | — |
| `author_name` | `text` | 허용 | — |
| `author_affiliation` | `text` | 허용 | — |
| `parent_comment_id` | `integer` | 허용 | — |
| `import_source_id` | `text` | 허용 | — |
| `content` | `text` | 불가 | — |
| `created_at` | `timestamp without time zone` | 허용 | `now()` |
| `is_hidden` | `boolean` | 불가 | `false` |
| `edited_at` | `timestamp without time zone` | 허용 | — |
| `revision` | `integer` | 불가 | `0` |
| `attachment` | `jsonb` | 허용 | — |

PK는 `comments_pkey(id)`다. `comments_author_id_users_id_fk`는 `users.id`를 참조하며 삭제 동작은 NO ACTION이다. `comments_post_id_posts_id_fk`는 `posts.id`를 참조하며 ON DELETE CASCADE다. `comments_post_id_id_unique(post_id, id)`와 `comments_same_post_parent_fk`가 같은 글 안의 상위 댓글 관계를 강제한다. 부분 고유 인덱스 `comments_import_source_unique(post_id, import_source_id)`는 출처가 있는 행에 적용된다. `comments_import_origin_check`는 일반 댓글과 이관 댓글의 작성자·출처 조건을 검사한다.

`comments_revision_check`는 revision ≥ 0을, `comments_attachment_check`는 첨부 구조를 확인한다. 일반 댓글의 `attachment`는 NULL 또는 `objectPath`·`name`·`size`·`contentType`을 가진 단일 객체다. 밴드 이관 댓글·답글에는 같은 JSONB 컬럼에 원본 순서대로 사진·영상 메타데이터 배열도 저장할 수 있다. 배열은 비어 있을 수 없으며 각 항목은 전용 비공개 경로를 사용한다. 서버는 App Storage의 실제 파일과 메타데이터를 검증한다. 댓글 본문은 `TEXT`다. 일반 등록·수정 API는 1,000자로 제한하며 밴드 이관 CLI는 원본에서 확인한 더 긴 댓글을 한 행으로 보존한다. 첨부가 있으면 빈 문자열을 허용한다.

작성자만 수정·삭제하고 관리자는 가리기·복원한다. 수정만 edited_at을 갱신하며 수정·가리기·복원은 revision을 증가시킨다. 일반 회원의 가린 댓글 응답은 content·attachment를 NULL로 지워 전달한다. 작성자·관리자에게도 부모 게시글 열람 권한을 적용하며 첨부 직접 접근은 부모 게시글과 댓글 상태를 모두 확인한다.

### TABLE_ROW: dues_receipts

실입금 한 건을 한 행으로 기록하는 회비수입 원장이다. 같은 입금에서 배분한 회원별 납부는 `payments`로 연결한다.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `uuid` | 불가 | — |
| `received_on` | `date` | 불가 | — |
| `amount` | `integer` | 불가 | — |
| `bank_amount` | `integer` | 불가 | — |
| `unallocated_year` | `integer` | 허용 | — |
| `source_rows` | `jsonb` | 불가 | — |

PK `dues_receipts_pkey(id)`가 원거래의 중복을 막는다. CHECK 5개가 유한한 입금일, 양의 회비 몫(`amount`), 회비 몫 이상의 은행 총액(`bank_amount`), 미배분 회비의 귀속연도(1000~9999), 비어 있지 않은 원장 행 배열을 검증한다. 입금일은 한국 날짜이고 금액 단위는 원이다. 혼합 입금의 다른 용도 금액은 `bank_amount - amount`로 계산한다. 연도별·회원별 회비 집계에는 회비 몫만 포함한다.

`source_rows`에는 회비수입 A:H에서 추린 거래 사실, J열의 회원 표기, 귀속연도와 배분 키를 기록한다. 2026년 실입금부터 I열의 동문 UUID를 `payments.user_id`에 연결하며 JSON에는 그 UUID를 복제하지 않는다. 대표 수입과 개인별 분개가 함께 있으면 귀속연도가 있는 분개만 배열에 넣는다. 성명불상 입금은 원장에 미배분으로 남긴다. [원장 변환 코드](../../scripts/lib/dues-source.mjs)

### TABLE_ROW: payments

동문 UUID와 회비 귀속연도별 납부를 기록한다. 회원 등급의 판정 기준은 [회비 정책](../product/planning-proposal.md#회원-등급과-회비)을 따른다.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('payments_id_seq'::regclass)` |
| `user_id` | `uuid` | 허용 | — |
| `amount` | `integer` | 불가 | — |
| `year` | `integer` | 불가 | — |
| `type` | `text` | 불가 | — |
| `status` | `text` | 불가 | `'completed'::text` |
| `receipt_url` | `text` | 허용 | — |
| `created_at` | `timestamp without time zone` | 허용 | `now()` |
| `dues_receipt_id` | `uuid` | 허용 | — |
| `dues_allocation_key` | `uuid` | 허용 | — |

양쪽 DB에 PK `payments_pkey(id)`와 FK `payments_user_id_users_id_fk(user_id → users.id)`가 있다. `dues_receipt_id`는 `dues_receipts.id`를 참조하고 두 FK의 삭제·갱신 동작은 NO ACTION이다. `payments_dues_allocation_unique`가 원입금·배분 키 조합의 중복을 막는다. 두 제약에 각각 btree 인덱스가 있다.

`payments_dues_allocation_check`는 일반 납부에서는 원장 연결 두 값을 모두 NULL로 두고 `ledger_staged` 상태를 제외한다. 원장 배분에는 두 값을 모두 지정하고, 상태 `ledger_staged`, 유형 `연회비`, 양의 금액과 귀속연도 1000~9999를 요구한다. 본인 납부 내역은 연결된 원장의 입금일과 개인 배분액을 표시한다. 홈페이지 권리회원 판정은 검산된 배분과 실입금일을 사용한다.

회원 연결이 해제되면 `payments_clear_dues_source_labels`가 해당 배분의 `user_id` 변경 후 실행된다. 트리거 함수 `clear_dues_allocation_identity()`는 `redact_dues_source_labels(jsonb, uuid[])`를 사용해 원장의 해당 `allocationKey`에 연결된 `label`·`memberLabel`을 ‘연결 해제’로 바꾼다. 원장 재대조 때도 해제된 연결과 원래 이름 표기를 되살리지 않는다. [DB 운영 런북](../runbooks/database-operations.md#개발-회비수입원장-이관)

### 연도별 회비 자격

당일 판정은 요율·직책·자료 확인 테이블과 원장의 회원별 배분을 읽는다. `officer_appointments`에서 UUID별 실제 재임을 읽고 `dues_member_roles`에서는 명예회원 자격만 읽는다. [회비 판정 SQL](../../scripts/add-annual-dues-development.sql) · [회비 정책](../product/annual-dues-database-design.md)

| 테이블 | 컬럼 | 보관하는 근거 |
|---|---|---|
| `dues_rates` | `id`, `year`, `role`, `version`, `effective_on`, `monthly`, `annual`, `source` | 회비연도·효력일·버전·직책별 월납 및 연납 기준과 규정 출처 |
| `dues_source_reviews` | `id`, `year`, `reviewed_on`, `data_through`, `kind`, `member_id`, `confirmed`, `source`, `data_through_time` | 원장 검산 범위, 연도별 직책·명예회원과 회비 재연결의 확인 근거. 과거 판정이 참조한 출처도 보관한다. |
| `dues_member_roles` | `id`, `member_id`, `year`, `role`, `observed_on`, `term_from`, `term_to`, `review_id` | 동문·연도·직책, 실제 임기가 확인된 경우의 효력 기간 또는 직책이 확인된 기준일, 자료 출처 |
| `dues_decisions` | `id`, `member_id`, `as_of`, `kind`, `eligible`, `reason`, `paid`, `payment_count`, `rate_id`, `member_review_id`, `ledger_review_id`, `version`, `is_current`, `previous_id`, `correction_reason` | 동문별 기준일·월말 확정, 판정 사유·회비표·자료 확인 기록·당해 납부액, 정정 버전 |

홈페이지는 전체 `users.id`를 기준으로 회원 기간과 직책을 확인하고, 1~10일의 권리 유지를 포함해 해당 UUID에 기장된 회비로 자격을 계산한다. `dues_decisions`의 월말 구분은 기존 기록에 남을 수 있다. `reviewed_on`은 대조를 수행한 날짜, `data_through`는 대조한 마지막 입금의 날짜다. 원본에 시각이 있으면 같은 행의 `data_through_time`(한국 시간, `time(0) without time zone`, NULL 허용)에 초까지 저장한다. 마지막 날에 시각을 알 수 없는 입금이 있으면 이 값은 NULL이다. 원본의 정밀도는 `dues_receipts.source_rows`의 `occurredAt`에서 확인한다. [판정 설계](../product/annual-dues-database-design.md)

개발·운영 DB 모두 탈퇴 시 개인별 과거 납부액을 복원할 수 있는 판정 연결을 정리한다. [환경별 트리거](#비테이블-객체와-재검증)

### TABLE_ROW: alumni_database

보존용 명부 복제본이다. 가입·심사·조회·정정은 `users`의 기본명부 필드를 사용한다.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('alumni_database_id_seq'::regclass)` |
| `department` | `text` | 불가 | — |
| `generation` | `text` | 불가 | — |
| `name` | `text` | 불가 | — |
| `admission_date` | `text` | 허용 | — |
| `graduation_date` | `text` | 허용 | — |
| `address` | `text` | 허용 | — |
| `mobile` | `text` | 허용 | — |
| `phone` | `text` | 허용 | — |
| `group` | `text` | 허용 | — |
| `status` | `text` | 허용 | — |
| `alumni_position` | `text` | 허용 | — |
| `memo` | `text` | 허용 | — |
| `is_matched` | `boolean` | 허용 | `false` |
| `matched_user_id` | `uuid` | 허용 | — |

PK `alumni_database_pkey(id)`; FK `alumni_database_matched_user_id_users_id_fk(matched_user_id → users.id)` NO ACTION; UNIQUE `alumni_database_mobile_unique(mobile)`. PK·UNIQUE 인덱스. `alumni_database_matched_user_id_unique`가 동문 UUID의 중복 연결을 막는다. 사전 등록 여부와 가입 연결 여부(`is_matched`)를 구분한다.

`address`와 `phone`은 NULL을 허용하는 보존용 주소·유선전화 컬럼이다. `통합주소록`의 관리 항목에 두 값이 없어 명부를 가져오거나 정정할 때 기존 값을 덮어쓰지 않는다. 명부의 휴대전화와 가입 계정의 연락처는 각각 `users.alumni_mobile`과 `users.phone_number`에 보관한다.

### TABLE_ROW: alumni_name_aliases

명부 성명과 개명 전 이름을 같은 동문 UUID에 연결한다.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('alumni_name_aliases_id_seq'::regclass)` |
| `user_id` | `uuid` | 불가 | — |
| `name` | `text` | 불가 | — |
| `normalized_name` | `text` | 불가 | — |
| `alias_type` | `text` | 불가 | — |
| `is_preferred` | `boolean` | 불가 | `false` |
| `created_at` | `timestamp without time zone` | 불가 | `now()` |

PK `alumni_name_aliases_pkey(id)`; FK `alumni_name_aliases_user_id_users_id_fk(user_id → users.id)` ON DELETE CASCADE. CHECK `alumni_name_aliases_type_check`는 current_name/former_name, `alumni_name_aliases_normalized_not_blank`는 비어 있지 않은 normalized_name. UNIQUE 인덱스 `alumni_name_aliases_alumni_normalized_unique(user_id, normalized_name)`, `alumni_name_aliases_preferred_unique(user_id) WHERE is_preferred = true`; lookup 인덱스 `alumni_name_aliases_normalized_idx(normalized_name)`. preferred 최대 1개를 강제한다.

### TABLE_ROW: pending_registrations

소유: Membership Registry. 목적: 가입 신청과 현재 심사 상태 보존.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('pending_registrations_id_seq'::regclass)` |
| `kakao_id` | `text` | 불가 | — |
| `email` | `text` | 불가 | — |
| `name` | `text` | 불가 | — |
| `user_data` | `jsonb` | 허용 | — |
| `status` | `text` | 허용 | `'pending'::text` |
| `created_at` | `timestamp without time zone` | 허용 | `now()` |

`created_at`은 신청 건의 최초 접수 시각이며 재로그인·재심사에서 보존한다.

PK·인덱스 `pending_registrations_pkey(id)`; FK·별도 UNIQUE 없음. user_data는 제한된 가입 payload이며 승인 취소로 생성·갱신한 신청은 conflictReason=`approval_cancelled`로 구분한다. 앱은 `pending`(승인 대기)·`approved`(인증 완료)·`rejected`(승인 거부)를 사용한다. 거부는 행을 보존하고 재심사는 rejected → pending으로만 이동한다. rejected 신청의 명시적 삭제는 unlink 성공 후 해당 카카오 신원의 신청 행을 지우고 기존 users·콘텐츠·회비·명부 연결은 보존한다. 기존 회원은 is_verified=false를 유지하며 kakao_sync_enabled=false로 연결 상태를 표시한다. 새 OAuth 재접속은 관리자 심사 신청으로 재등록한다. 자동 가입 회원은 신청 행이 없을 수 있어 인증 완료 목록은 users.is_verified=true를 기준으로 조회한다. 승인 취소는 회원의 is_verified=false와 pending 신청을 같은 트랜잭션에서 확정하고 세션을 삭제한다. 재승인 시 기존 회원 ID와 본인 명부 연결을 재사용한다.

<a id="회원-신상-정보와-입회-근거-변경안"></a>

### 회원 신상 정보와 입회 근거

회원 신상 정보와 입회 근거는 같은 `users.id`에 둔다. 개발·운영 DB에서 아래 다섯 컬럼과 검증된 CHECK 두 개, 활성화된 상태 변경 트리거를 확인했다. 기존 회원의 값은 본인이 정보를 확인할 때 채운다. 가입 심사에는 최초 접수 시각과 신청 당시 카카오가 확인한 회칙·회원 개인정보 수집이용 동의 근거만 신청 정보에 기록한다. 생년월일과 주소는 자동 승인한 UUID에 함께 저장하고, 심사가 필요한 신청은 승인 후 본인이 보완한다. 지부는 주소와 같은 UPDATE에서 갱신한다.

| 컬럼 | 타입 | 기록 기준 |
|---|---|---|
| `birth_date`, `residence_address` | date, text | 본인이 확인한 전체 생년월일과 현재 주소. 두 항목은 함께 저장한다. |
| `member_details_confirmed_at`, `member_details_version` | timestamptz, text | 본인이 마지막으로 생년월일·현재 주소를 확인해 저장한 시각과 당시의 신상신고 문안 버전·카카오 약관 태그 두 개. 로그인만으로 갱신하지 않는다. |
| `admission_record` | jsonb | 실제 신규 신청의 접수·승인 시각(`submittedAt`, `confirmedAt`), 문안 버전과 승인 방식(`automatic`, `administrator`). 가입 근거가 없는 기존 회원이 신상정보를 보완하면 `existing_member`와 실제 보완 시각(`detailsConfirmedAt`)만 기록하고 과거 입회 신청·승인 시각은 만들지 않는다. 신상 정보 갱신 시 최초 신청·승인 시각을 보존한다. `serviceTerms`에는 회칙과 회원 개인정보 수집·이용에 대한 카카오 약관 태그, 실제 동의 여부와 동의 시각을 기록한다. 재동의로 값이 달라지면 종전 근거를 `previousServiceTerms`에 보존한다. |

`users_member_details_check`는 생년월일·주소·확인 시각·문안 버전 네 값이 함께 비어 있거나 함께 채워지도록 하고, 주소는 앞뒤 공백을 제외해 3~300자로 제한한다. `users_admission_record_check`는 입회 근거가 입력되면 문안 버전, 방식과 그 방식에 필요한 시각을 검사한다. 모든 추가 컬럼은 NULL을 허용하고 기본값은 없다. 공통 계정·명부·검색·게시판의 명시적 응답 필드에는 이 컬럼을 포함하지 않는다. 최초 입회일과 홈페이지 가입일은 기존 기준으로 산출한다. 명부 보존 항목과 회원 변동 이력은 기존 기준을 따르며 탈퇴·사망 상태로 전환하면 회원 신상 정보와 입회 확인 자료를 비운다. [적용용 SQL](../../scripts/add-member-details.sql)

### TABLE_ROW: kakao_oauth_states

소유: Identity/Session. 목적: 일회성 OAuth state와 세션 binding.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `state_hash` | `text` | 불가 | — |
| `session_binding_hash` | `text` | 불가 | — |
| `expires_at` | `timestamp with time zone` | 불가 | — |
| `created_at` | `timestamp with time zone` | 불가 | `now()` |
| `started_at` | `timestamp with time zone` | 불가 | `now()` |

PK `kakao_oauth_states_pkey(state_hash)`; UNIQUE `kakao_oauth_states_session_binding_hash_unique(session_binding_hash)` 및 같은 이름의 인덱스 2개. FK 없음. 원문 state는 저장하지 않고 10분 만료와 일회성 소비를 앱이 처리한다.

### TABLE_ROW: kakao_identity_terminations

소유: Identity/Session. 목적: 연결 해제와 OAuth 종료 경쟁 marker.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `identity_hash` | `text` | 불가 | — |
| `terminated_at` | `timestamp with time zone` | 불가 | `now()` |

PK·인덱스 `kakao_identity_terminations_pkey(identity_hash)`; FK·별도 UNIQUE 없음. 카카오 회원번호/소문자 이메일의 도메인 분리 SESSION_SECRET HMAC-SHA-256과 종료 시각을 저장한다. identity별 최신 marker 1건만 upsert하며 종료보다 먼저 시작된 OAuth를 차단한다.

### TABLE_ROW: session

소유: Identity/Session. 목적: express-session·connect-pg-simple 런타임 저장소.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `sid` | `character varying` | 불가 | — |
| `sess` | `json` | 불가 | — |
| `expire` | `timestamp(6) without time zone` | 불가 | — |

PK `session_pkey(sid)`; btree `session_expire_idx(expire)`와 PK 인덱스. FK 없음. sess.userId는 논리 참조다. 앱 runtime DDL이 관리하고 Drizzle tablesFilter에서 제외한다. cookie maxAge 7일·prune 60초.

### TABLE_ROW: event_parse_rate_limits

소유: 경조사 모듈. 목적: 회원별 수집/생성 호출 제한.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `user_id` | `uuid` | 불가 | — |
| `window_started_at` | `timestamp with time zone` | 불가 | `now()` |
| `request_count` | `integer` | 불가 | `0` |
| `updated_at` | `timestamp with time zone` | 불가 | `now()` |

PK·인덱스 `event_parse_rate_limits_pkey(user_id)`; FK `event_parse_rate_limits_user_id_users_id_fk(user_id → users.id)` ON DELETE CASCADE. 앱이 윈도우별 카운터를 원자적으로 갱신한다.

### TABLE_ROW: source_collection_rules

소유: 경조사 모듈. 목적: 공개 API 조회·추출 규칙.

| 컬럼 | PostgreSQL 타입 | NULL | 기본값 |
|---|---|---|---|
| `id` | `integer` | 불가 | `nextval('source_collection_rules_id_seq'::regclass)` |
| `domain` | `text` | 불가 | — |
| `page_pattern` | `text` | 불가 | — |
| `rule` | `jsonb` | 불가 | — |
| `version` | `integer` | 불가 | `1` |
| `created_at` | `timestamp with time zone` | 불가 | `now()` |
| `updated_at` | `timestamp with time zone` | 불가 | `now()` |
| `last_success_at` | `timestamp with time zone` | 불가 | — |

PK `source_collection_rules_pkey(id)`; UNIQUE `source_collection_rules_domain_pattern_unique(domain, page_pattern)` 및 같은 이름의 인덱스 2개. CHECK `source_collection_rules_version_check`는 version > 0, `source_collection_rules_json_check`는 rule object·schemaVersion=1을 IS TRUE로 확인한다. FK 없음. 앱 서버만 저장소를 사용한다.

## 본문 Tiptap JSONB 계약

`posts.content jsonb NOT NULL`이 유일한 본문 정본이다. 표준 `{ "type": "doc", "content": [...] }` 문서를 저장한다. HTML·Markdown·일반 텍스트는 입력 또는 파생 결과이며 별도 편집 가능한 원본 컬럼이 없다. 본문 CHECK는 object·type=doc·content array를 IS TRUE로 확인한다.

- 지원 노드는 `doc`, `paragraph`, `text`, `heading`(H1~H4), `hardBreak`, `blockquote`, `codeBlock`, `horizontalRule`, `bulletList`, `orderedList`, `listItem`, `image`, `youtube`, `table`, `tableRow`, `tableCell`, `tableHeader`다.
- 지원 마크는 `bold`, `italic`, `strike`, `underline`, `code`, `link`다.
- YouTube 영상은 공식 `youtube` 노드에 검증된 영상 주소와 표시 속성을 저장한다. 빈 본문 안내와 글자 수는 편집 화면에서 계산한다.
- 일반 첨부 파일은 `paragraph` 안의 `text`와 `link`로 표현한다. `href`에는 `/objects/` 경로를, 링크 텍스트에는 파일명과 크기를 넣는다. 파일 원본·다운로드 이름·실제 크기는 App Storage에 둔다.
- 표의 `colspan`·`rowspan`은 양의 정수, `colwidth`는 NULL 또는 열 수에 맞는 비음수 정수 배열, `align`은 NULL 또는 `left`·`center`·`right`다. 병합 셀을 펼친 격자도 10,000칸 이내여야 한다. 행별 셀 수와 Tiptap `TableMap`으로 충돌과 누락을 검사한다.
- [공통 문서 계약](../../shared/contracts/post-document.ts)과 [Tiptap 스키마](../../shared/editor/post-document.ts)가 노드·속성·크기·링크를 검증한다. `image.src`에는 유효한 `/objects/` 상대 경로만 저장한다. `image_urls`에는 본문과 별도로 첨부한 사진 경로를 둔다. 파일 개수와 열람 권한 검사에는 표 안의 이미지, 본문 파일 링크, 별도 첨부가 모두 포함된다. 가린 게시글에도 같은 열람 조건을 적용한다.
- 편집·복원·미리보기·상세·저장 API는 같은 JSON 문서를 사용한다. 목록 요약과 본문 검색은 텍스트 노드와 줄 경계를 기준으로 한다. HTML·Markdown 붙여넣기와 경조사 문안 생성은 입력을 JSON으로 변환한다. [본문 편집기 기준](post-editor.md)

## 게시글과 경조사 JSON 계약

일반 게시글의 제목은 1~300자다. 본문 이미지·일반 파일 링크와 별도 첨부 이미지를 합해 최대 40개다. 이 중 일반 파일은 고유 `/objects/` 경로 기준 최대 5개, 파일당 10MB까지다. 이미지는 파일당 5MB까지다. 이 조건은 작성·수정 API에서 검사한다. [게시글 입력과 초안 수명](../product/planning-proposal.md#일반-게시글-입력과-초안-수명)

밴드 이관에서 원글과 사진 색인을 대조한 일반 글은 전체 사진 경로를 원래 순서대로 `posts.image_urls`에 저장할 수 있다. 사진 수가 40개를 초과하는 경우에도 같은 원글에서 확인한 사진 ID와 저장 파일을 검증한다. 역사관에 수록한 사진은 회원 전용 카탈로그에 두고 `posts.content`에서 해당 앨범으로 연결한다. [밴드 이관 절차](../runbooks/community-migration.md#개발-이관과-검산)

- 모든 posts·categories·댓글·검색·첨부 API는 회원 전용이다. 본문 공개 여부를 JSON·클라이언트가 정하지 않는다. 작성자 본인 수정·삭제와 관리자 가리기/다시 표시하기를 서버가 분리한다.
- is_published는 초안/게시, is_hidden은 가림 상태다. 정상 목록·검색은 게시됨+가리지 않음으로 제한한다. 가린 글은 작성자/관리자만 관리하고 댓글 추가는 막는다. 작성자 수정은 가림·최초 게시 시각을 바꾸지 않는다.
- 경조사 사실은 content와 별개인 event_data다. [NoticeData](../../shared/contracts/notices.ts)는 schemaVersion=1, eventType=obituary/wedding/opening, facts, questions, sources 및 선택 fieldSources를 가진다. 일반 글은 event_data/source_text가 NULL이다.
- 선택 필드 `sources[].accountStatus`는 [상주 선택형 계좌](obituary-writing-guide.md#상주-선택형-계좌)의 대조 상태만 담는다. 기존 출처에 값이 없으면 미판정이다. 선택자의 원문과 가족별 계좌 목록은 저장하지 않는다. 게시용 계좌는 기존 `facts.accounts`를 사용한다. 테이블 구조 변경은 없다.
- posts_notice_type_check는 JSON schemaVersion·eventType을 IS TRUE로 검사하고 posts_revision_check는 revision >= 0이다. 세부 사실·신원·회원 등급은 서버가 판정한다. partial UNIQUE와 작성자/유형 advisory lock으로 유형별 미발행 초안 하나를 관리한다.
- source_text는 초안의 작성자 입력만 저장하고 게시할 때 지운다. 게시 응답에 입력 원문과 내부 사실 JSON을 노출하지 않는다. 원문 변경·생성·게시와 편집은 revision으로 충돌을 확인한다.
- [관리자 직접 작성](admin-direct-notices.md)은 같은 schemaVersion 1과 유형을 사용한다. 최종 게시문은 title과 content에 둔다. 직접 확정한 문안에서 학적이나 별도 사실을 추정하지 않고 facts는 null, questions는 빈 배열로 둔다. 기존 출처와 필드별 출처는 보존한다. 선택 키 directKey는 최초 직접 게시 요청의 재시도 식별값이다. 관리자와 유형별 잠금 안에서 같은 요청과 동일 문안의 중복을 방지한다. 기존 자료와 DB 구조는 그대로 둔다.
- AI 작성 경조사는 텍스트·링크 → 정규화된 사실 → 질문/정적 문안 → 미리보기 → 작성자 확인 후 게시 흐름이다. 게시된 글 정정은 15분 서명에 글·작성자·revision을 묶고 저장 직전 신원·문안을 다시 확인한다. 별도 DB 미리보기 사본은 없다.
- 정정 입력의 출처를 먼저 배치하고 같은 URL은 최신 결과로 갱신한다. 다른 기존 출처·필드별 근거는 보존하고 링크 없는 정정은 기존 링크를 유지한다. 차단된 링크는 표시하지 않는다.
- 결혼 선택 키 groomName/brideName/weddingPartyRole/childAdmissionYear/childGraduationClass/address/meal/parking/flowerPolicy를 지원한다. 호환 childAlumniInfo/childMemberType은 회원 신원·등급의 권위가 아니다. 자녀도 명부·회원 상태로 확인하며 계좌·연락처 공개 범위는 [제품 정책](../product/planning-proposal.md#부고결혼개원-문안)을 따른다.

## 수집 규칙 JSON 계약

[source_collection_rules의 앱 계약](../../server/integrations/public-sources/collection-contract.ts)은 strict schema다. schemaVersion=1, domain, pagePattern, 선택 noticeTypes, id.source/key/transform, request.method/urlTemplate, fields[].field/path, shape[].path/type을 저장한다.

- noticeTypes는 obituary/wedding/opening이며 이 필드가 없는 규칙은 부고 전용으로 읽는다. 실제 수집한 유형과 응답 구조·필수 사실을 충족한 규칙만 사용한다.
- 요청은 인증 없는 GET, ID는 URL path/query의 identity/base64url 변환만 지원한다. 개별 ID 대신 `{id}` 템플릿을 저장한다. 허용된 짧은 청첩장 slug도 같은 페이지 대응 검사를 거친다.
- 매핑은 부고·결혼·개원의 유형별 필드를 구분한다. 필드별 출처 kind는 user/html/api/rendered/ocr/unresolved이며 posts.event_data.fieldSources에 연결한다. 개별 원문·개인정보·쿠키·인증정보·실행 코드는 규칙에 넣지 않는다.
- 앱 서버의 [규칙 저장소](../../server/modules/events/collection-rule-store.ts)가 같은 domain/page_pattern을 upsert하며 version+1·updated_at·last_success_at을 갱신한다. 재사용 성공은 last_success_at만 갱신한다. 외부 브라우저에는 DB 접속정보를 전달하지 않는다.
- 최신 원본을 재조회하고 불일치 시 범용 수집으로 재탐색한다. HTTP 200만으로 성공 처리하지 않으며 저장 규칙에도 공개 주소·응답 검사를 적용한다.

## 무결성과 수명

- 같은 DB를 쓰는 modular monolith를 유지한다. Identity/Registry의 가입·승인·탈퇴와 명부 claim은 관련 행을 한 트랜잭션으로 처리한다. 도메인을 나눴다는 이유로 트랜잭션을 분산하지 않는다.
- 신규 기수 등록과 명부 정정은 고정 UUID를 기준으로 전용 CLI 또는 SQL에서 처리한다. pending/payment 상태 허용값, category와 post의 표시 관계는 앱 계약이며 모두 DB CHECK로 강제된 것은 아니다.
- 가입 거부·승인 취소는 계정·콘텐츠·납부·명부 연결을 보존하고 대기·거부 상태와 세션 접근을 관리한다. 진행 중 OAuth는 기존 종료 marker로 무효화하고, 서버는 저장된 회원 승인 상태를 다시 확인한다. 거부 신청 삭제는 Kakao unlink 확인 후 신청만 삭제하며 기존 회원 자료를 유지한다. 회원 탈퇴는 Kakao unlink 확인 후 아래 계정 정리를 수행한다. 미발행 경조사 초안은 삭제하고 게시 콘텐츠·납부 기록의 회원 연결은 해제한다. 명부의 고정 UUID를 보존하고 가입 연결 상태와 카카오 프로필을 해제한다.
- 작성자가 게시글을 삭제하면 FK의 ON DELETE CASCADE가 댓글도 삭제한다. Object Storage 파일은 보존한다. 가리기는 게시글과 댓글을 모두 보존한다.
- 회원·명부·본문·연락처·계좌는 필요한 업무 저장소에서만 취급한다. 스키마 문서와 카탈로그에는 Secret·연결 문자열·행 원문을 포함하지 않는다.

## 비테이블 객체와 재검증

기본 serial 소유 시퀀스는 `categories`, `posts`, `comments`, `payments`, `alumni_database`, `alumni_name_aliases`, `pending_registrations`, `source_collection_rules`, `account_change_history`, `officer_appointments`의 10개다. 두 환경 모두 회비 판정 테이블의 identity 시퀀스 4개와 일반회계 정정 이력 시퀀스 1개를 포함해 15개다.

두 환경에서 `users_clear_ended_member_details`는 회원 상태가 ‘동문회 탈퇴자’ 또는 ‘사망’으로 바뀌면 `clear_ended_member_details()`를 실행한다. 두 환경에서 `record_membership_change()`, `clear_dues_allocation_identity()`, `redact_dues_source_labels(jsonb, uuid[])`를 사용한다. [회비 보호 SQL](../../scripts/lib/annual-dues-triggers.sql)에는 직책의 근거와 임기 중복을 검사하는 트리거 `dues_role_period`와 함수 `check_dues_role_period()`, 탈퇴 시 개인별 판정 근거를 정리하는 트리거와 함수 `clear_withdrawn_dues_evidence`가 있다.

Drizzle 모델 외에 런타임 DDL이 `session`을, 전용 SQL이 회비 원장·납부 연결 컬럼·연도별 판정 테이블을 관리한다. [Drizzle 설정](../../drizzle.config.ts)의 `tablesFilter`는 `session`만 제외하므로 개발 DB 전체에 `db:push`를 실행하면 전용 SQL로 관리하는 객체가 삭제 후보에 포함될 수 있다.

환경별 구조 확인에는 [카탈로그 SQL](../../scripts/database-schema-catalog.sql)과 [런북의 읽기 전용 검증 절차](../runbooks/database-operations.md#스키마-카탈로그-재검증)를 사용한다. 카탈로그 기준일은 실제 조회일을 따른다.

## 로컬 커뮤니티 백업·이관 작업 DB

`local-backups/community/archive.sqlite3`는 로컬 전용 SQLite다. `sources`는 플랫폼별 수집 상태, `source_items`는 원본 ID·본문과 파일 참조·해시, `assets`는 파일 확보 상태, `conversions`는 형식 변환과 검증, `migration_items`는 원본과 대상의 ID 대응·분류·변환 본문·환경별 적용 상태를 관리한다.

각 자료는 원본 복합 키로 식별한다. 재수집 목록에 없는 원본도 보존한다. `conversions/selected-overrides.json`에 지정된 변환본은 원본·변환본 해시를 확인한 뒤 우선 사용한다. [백업 운영 문서](../runbooks/community-backup.md) · [이관 기준](../product/community-archive-migration-proposal.md)

## 게시글 작성자 이름 표시

회원 작성분의 이름은 조회 시점에 `users.name`에서 읽는다. `posts.author_affiliation`과 `comments.author_affiliation`에는 작성자 프로필의 `users.affiliation` 한 줄(최대 100자)을 최초 게시·댓글 등록 시 저장한다. NULL은 당시 기록이 없는 경우다. 작성·수정 API는 이 값을 입력받지 않는다. 기존 글·댓글에는 현재 프로필을 소급하지 않는다.

`posts.author_name`은 계정에 연결되지 않은 이관 글의 원작성자 실명이다. `author_id`가 있으면 연결된 `users.name`, 없으면 `author_name`, 둘 다 없으면 ‘작성자 정보 없음’으로 표시한다. 밴드에서 이관한 글·댓글은 사무국이 작성 당시 학생회 직책을 확인한 재학생을 ‘당시 직책 실명’으로 표시한다. 일반 작성·수정 API는 원작성자 이름을 입력받지 않으며, 수정·삭제 권한은 계정 연결을 기준으로 판정한다.

## 게시글 이관 출처 저장

이관 글의 원문은 `posts.content`, 원작성자 실명은 `posts.author_name`, 원작성일과 출처는 `posts.import_data`에 저장한다. `import_data`는 일반 글에서 NULL이다. 일반 작성·수정 API는 원작성자 이름과 이관 메타데이터를 입력받지 않는다.

`posts_import_data_check`는 아래 필드를 모두 요구하고 추가 키를 허용하지 않는다. 부분 고유 인덱스 `posts_import_source_unique`는 `import_data`가 있는 행의 `(platform, containerId, sourceId)` 조합을 유일하게 유지한다.

표시일은 `originalCreatedAt`과 `timePrecision`으로 정한다. `day`는 한국 날짜만, `minute`은 한국 날짜와 시각을 표시한다. `published_at`은 정렬에 쓰는 원작성 시각(UTC)이고 `created_at`은 홈페이지 DB의 행 생성 시각이다. 원문 경로와 개별 원문 링크는 개발 화면의 [출처 표시](../../client/src/features/boards/post-source.tsx)에서 사용한다.

| JSON 필드 | 계약 |
|---|---|
| schemaVersion | 숫자 1 |
| platform | daum-cafe 또는 band |
| containerId | 카페/밴드 식별자, 1~500자 |
| sourceId | 게시판을 포함한 원본 고유 ID, 1~500자. 밴드 이관 글은 피드의 원글 번호. 가입 환영 카드 번호는 로컬 백업에서만 관리 |
| boardPath | 원본 대분류→게시판 문자열 배열, 1~8단계 |
| url | 인증정보 없는 HTTP(S) 원문 주소, 최대 4096자 |
| originalCreatedAt | 시간대가 포함된 ISO 원작성 시각 |
| timePrecision | day 또는 minute. 날짜만 확인되면 KST 해당 날짜의 자정을 저장하되 시각을 표시하지 않음 |
| importedAt | 시간대가 포함된 ISO 이관 시각 |

[앱 검증 계약](../../shared/contracts/post-import.ts)과 [DB CHECK](../../server/db/schema/post-import-check.ts)가 출처 객체의 필드·타입·값을 검사한다.
