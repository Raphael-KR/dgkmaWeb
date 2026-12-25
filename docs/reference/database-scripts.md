# DB 스크립트 분류

명령은 표시한 환경의 프로젝트 루트에서 실행한다. 개발 DB는 `heliumdb`, 운영 DB는 `neondb`다. 읽기 전용 명령도 실제 DB에 접속하므로 정적 검사와 구분한다. 접속 대상 확인·쓰기 승인·새 연결에서의 검증은 [DB 운영 런북](../runbooks/database-operations.md)을 따른다.

## 운영 권한 분리

[업무별 역할과 잠금 함수](../../scripts/lib/operations-roles.sql)는 대상 DB와 기존 역할·함수 부재를 확인한 후 관리 연결의 단일 트랜잭션에서 적용한다. 기본값은 로그인 불가다. 개발에서 역할별 허용·차단과 잠금을 검증하고 결과를 보고한 뒤에만 운영에 적용한다. 운영 로그인 설정은 새 Secret과 연결하며 SQL 파일에는 자격 증명을 넣지 않는다. [운영 런북](../runbooks/database-operations.md#secret-수명과-명시적-연결)

[안내 자격 조회](../../scripts/lib/dues-assessment-access.sql)는 기존 역할 설치 뒤에 별도로 적용한다. [전환 절차](../runbooks/database-operations.md#정본-전환-검증)의 대상 환경과 기존 권한을 확인한다. 이 파일은 사용자 자료를 수정하지 않는다.

운영 적용 후 로컬 `node scripts/sync-dues-development.mjs --production --verify --compare-rights`로 운영과 개발의 기준일별 UUID 집합·납부액·횟수·요율·등급을 대조한다. 실행 성공과 자격 차이 0건을 구분하고 `membership.differences`를 직접 확인한다. 회원 변동 등 실제 차이를 개발 자료로 덮어쓰지 않는다. [신규 안내 절차](../product/kakaotalk-friend-name-cli-prd.md)에 따라 운영 조회가 불가능하면 안내를 보류한다.

## 정본 전환용 개발 도구

4단계는 [공개 안내 운영 전환 절차](ssot-public-info.md#운영-전환과-검산)를 따른다. 5단계는 [기간별 약정 전환](ssot-notice.md#전수-대조와-최초-이관)과 전용 명령을 쓴다. 아래 일반 시험 이관 절차는 개발 전용인 6~7단계에 적용한다. [전환 검증](../runbooks/database-operations.md#정본-전환-검증) 순서에 따라 최초 한 번만 각 SQL을 독립된 트랜잭션에서 적용한다. 표가 있으면 DDL을 반복하지 않는다. 개발 명령은 옵션 없이 미리 보고, 6단계는 미리보기 검증값을 `--apply <검증값>`에 지정해 개발 DB에만 적용한다. 7단계는 검토된 신규분을 `--apply`로 추가한다. `--verify`는 원본과 DB를 읽기만 한다. 자료가 다르면 먼저 원인을 확인한다.

| 순서와 대조 범위 | 구조 | Replit 개발 명령 |
|---|---|---|
| 4. [단체·회비·경조 안내](ssot-public-info.md) | [공개 단체 정보와 지원 기준](../../scripts/ssot/public-info.sql) | `node --import tsx scripts/ssot/public-info.ts` |
| 5. [개인별 약정](ssot-notice.md) | [안내 대상과 적용 기간](../../scripts/ssot/notice.sql) | `node scripts/ssot/notice.mjs --production --as-of YYYY-MM-DD` · 최초 이관 이후에는 [변경분과 기준일 대조](ssot-notice.md#변경분과-기준일-대조) |
| 6. [일반회계](ssot-accounting.md) | [원거래·분개·입금 연결·정정 이력](../../scripts/ssot/accounting.sql) · [구분·증빙 이력](../../scripts/ssot/accounting-evidence.sql) | `node scripts/ssot/accounting.mjs --preview` · `--verify --compare-production`은 개발 자료와 운영 회비를 읽기 전용으로 대조 · [사무국 전용 표와 역할](../../scripts/ssot/accounting-office.sql) 적용 후 `--verify --preview-office`로 대조, `--apply-office <검증값>`으로 개발에 누락분만 추가, `--verify-office`로 재확인 |
| 6. [신규 기장·정정](ssot-accounting.md#직접-기장과-정정) | [직접 기장](../../scripts/ssot/accounting-posting.sql) | [개발 전용 처리기](../../scripts/ssot/accounting-posting.mjs) · [환급·오입금 결산](ssot-accounting.md#환급-연결과-결산) · [격리 시험](../../scripts/ssot/check-accounting-posting.mjs) |
| 7. [역사관과 사진첩](ssot-heritage.md) | [공개 자료와 비공개 목록](../../scripts/ssot/heritage.sql) | `node --import tsx scripts/ssot/heritage.ts` |

## 조회 도구

| 작업 | 환경과 명령 | 동작 |
|---|---|---|
| 스키마 카탈로그 확인 | Replit 개발 셸에서 `psql -X --csv -v ON_ERROR_STOP=1 -v expected_database=heliumdb -f scripts/database-schema-catalog.sql` | DB 이름과 읽기 전용 상태를 확인하고 객체 메타데이터를 조회한 후 롤백한다. |
| 운영 구조 확인 | 승인된 운영 읽기 전용 연결에서 같은 [카탈로그 SQL](../../scripts/database-schema-catalog.sql)에 `-v expected_database=neondb`를 지정 | 기대 이름은 검사용이다. 실제 접속 대상은 별도로 선택한다. |

카탈로그를 변경 전후에 대조할 때는 [재검증 절차](../runbooks/database-operations.md#스키마-카탈로그-재검증)와 [DB 스키마 기준서](database-schema.md)를 사용한다.

## 명부 운영 CLI

| 작업 | Replit 개발 명령 | 적용과 검증 |
|---|---|---|
| 동문 기수·누락 동문 신규 등재 | `psql -X -v ON_ERROR_STOP=1 -f scripts/add-roster-cohort-development.sql < "$ROSTER_CSV"` | 기본 실행은 입력을 임시 테이블에서 대조하고 롤백한다. 같은 입력에 psql 옵션 `-v apply=true`를 추가해 새 UUID만 등록한다. [등록 SQL](../../scripts/add-roster-cohort-development.sql) |
| 동문 사망 처리·실제 사망일 보완 | `node --import tsx scripts/record-alumni-death.ts --id "$ROSTER_ID" --reason "$ROSTER_REASON"` | 실제 사망일이 확인되면 `--date YYYY-MM-DD`를 추가한다. 적용 시 같은 인자에 `--apply "$PREVIEW_HASH"`를 붙인다. 새 연결에서 다시 미리보기로 결과를 확인한다. [사망 처리 CLI](../../scripts/record-alumni-death.ts) |

역대 임원은 [재임표·조회 뷰 SQL](../../scripts/add-officer-appointments.sql), [회비 적용 기간 SQL](../../scripts/add-officer-dues-period.sql), [개발 최초 이관 CLI](../../scripts/import-officer-appointments.ts) 순으로 반영한다. 이미 재임표를 사용 중이면 필요한 기간 열만 추가하고 사무국이 확인한 재임 기록을 정정한다. 기본 실행은 미리보기이며, 적용 순서와 확인 범위는 [DB 운영 런북](../runbooks/database-operations.md#동문-기본명부-관리)을 따른다.

기존 명부 정정은 `users.id`의 해당 행을 잠그고 필요한 필드만 변경한다. 운영 명부에는 승인된 UUID·필드 범위로 운영 SQL을 사용한다. [명부 등록·정정](../runbooks/database-operations.md#동문-기본명부-관리) · [사망 처리](../runbooks/database-operations.md#동문-사망-처리)

명부 직책 분리는 [지역 한의사회 직책 컬럼 추가](../../scripts/add-regional-association-position.sql)와 [기존 직책 분류](../../scripts/split-roster-positions.sql) 순서로 실행한다. 두 SQL 모두 기본값은 개발 DB 미리보기다. 운영은 승인된 연결에 `-v expected_database=neondb`를 지정한다.

계정 이력표가 없으면 [설치 SQL](../../scripts/add-account-change-history.sql), 기존 이력표에는 [전체 변경 기록 확장 SQL](../../scripts/expand-account-change-history.sql)을 사용한다. 둘 다 [공통 이력 정의](../../scripts/lib/account-change-fields.sql)를 적용한다. 대상 DB 확인, 미리보기와 적용은 [DB 운영 런북](../runbooks/database-operations.md)을 따른다.

## 주간 백업과 확인

[운영 백업](../../scripts/backup-production.mjs)은 전용 읽기 연결로 DB와 첨부 증분을 암호화한다. [검증 도구](../../scripts/verify-production-backup.py)와 [복구 지침](../runbooks/production-backup-guide.md)에 따라 무결성과 목록·첨부 재사용 관계를 확인한다. 릴리스 과정에서는 실제 백업이나 복구를 실행하지 않는다.

## 개발 회비수입원장

| 작업 | 실행 위치와 명령 | 읽기·쓰기 |
|---|---|---|
| 원장과 두 피벗 검산 | Replit 개발 셸에서 `node scripts/reconcile-dues-ledger.mjs` | 옵션 없이 실행하면 Google Sheets에서 원장·귀속연도별·회원별 집계를 읽어 비교한다. DB 쓰기 없음. [검산 CLI](../../scripts/reconcile-dues-ledger.mjs) |
| 회비 추가·분개 정정 | 로컬 Mac에서 `node scripts/sync-dues-development.mjs` | 기본은 시트·개발 DB 차이 미리보기다. `--apply`는 새 입금과 분개 정정을 트랜잭션으로 반영한 뒤 새 연결로 검산한다. `--verify`는 쓰기 없이 전수 대조한다. [동기화 CLI](../../scripts/sync-dues-development.mjs) |
| 회비 원장 운영 반영 | 같은 CLI에 `--production` 추가 | 개발에서 검산한 거래의 운영 미리보기·적용·재검산. 최초 요율·직책 및 원장 검산 근거 등록에는 `--initial-evidence`도 지정한다. [운영 절차](../runbooks/database-operations.md#회비-원장의-운영-반영) |
| 원장 확인 범위 기록 | 로컬에서 `node scripts/sync-dues-development.mjs --record-review` | [회비 동기화 CLI](../../scripts/sync-dues-development.mjs)가 시트·개발 DB를 대조하고 검산 기록만 저장한다. `--verify`는 읽기 전용이다. 기존 DB에 [시각 컬럼 추가 SQL](../../scripts/add-dues-review-time.sql)을 적용할 때는 대상 DB를 먼저 확인한다. |

회원별 금액과 횟수는 동문 UUID와 회비 귀속연도로 대조한다. 비공개 대조표 지정, 미배분·회원 연결 해제분 처리와 월말 유예 기준은 해당 절차에 있다. [회비수입원장 반영·검산](../runbooks/database-operations.md#개발-회비수입원장-이관) · [개발 권리회원 판정](../runbooks/database-operations.md#개발-권리회원-판정)

## 게시판·사진첩 이전

다음카페와 밴드는 각각 확정된 자료를 개발에 반영한다. 운영에는 검증한 개발 완료본의 게시글·댓글·첨부·영상·사진첩을 함께 이전한다. [게시판·사진첩 이전 절차](../runbooks/database-operations.md#게시판사진첩-이전)

| 작업과 도구 | 입력·대상 | 실행 모드 |
|---|---|---|
| 다음카페 [게시글](../../local-backups/community/tools/apply-post-migration.mjs)·[사진첩](../../local-backups/community/tools/apply-heritage-albums.mjs) | 로컬에서 준비한 자료 → 개발 DB·비공개 저장소 | `--validate`로 파일 검사, `--preview`로 대상 조회, `--apply`로 반영한다. 게시판 전체 리셋이 승인된 경우에만 게시글 도구의 `--reset-and-apply`를 쓴다. 사진첩은 파일 검증 후 목록을 교체한다. |
| 밴드 [실명 대조](../../scripts/resolve-band-authors.py) | Mac의 백업 작성자와 개발 명부 | `python3 scripts/resolve-band-authors.py YYYY-MM-DD`로 개발 명부를 읽고 로컬 대조 결과를 만든다. |
| 밴드 [게시글·댓글](../../scripts/apply-band-development.mjs) | 검증한 명세·해시와 첨부 영수증 → 개발 DB | `--preview`로 대상 조회, `--apply`로 반영한다. `--verify`는 DB 쓰기 없이 명세·상위 댓글 관계를 대조하고 새 검증 영수증을 기록한다. |
| 밴드 [첨부·영상](../../scripts/upload-band-development.mjs)·[사진첩](../../scripts/apply-band-albums-development.mjs) | 검증한 파일 묶음 → 개발 비공개 저장소 | 일반 첨부는 `--validate` 후 `--upload`, 영상은 `--validate-videos` 후 `--upload-videos`로 처리한다. 발급된 영수증을 게시글 명세와 대조한다. 앨범은 `--preview`로 확인한 기존 목록의 해시를 `--apply`에 전달해 병합한다. |
| [개발 완료본 운영 이전](../../local-backups/community/tools/promote-community-content.mjs) | 개발 완료본 → 운영 DB·비공개 저장소 | `--export-development`로 묶음을 만들고 `--validate`로 검사한다. `--preview-production`으로 운영을 조회한 뒤 빈 게시판에는 `--apply-production`을 사용한다. 전체 교체까지 승인된 경우에만 `--reset-and-apply-production`을 선택한다. |

전체 명령의 인자 순서와 적용 후 대조 항목은 플랫폼별 런북을 따른다. [다음카페 도구 인자](../runbooks/community-migration.md#다음카페-도구의-공통-인자와-환경) · [밴드 개발 이관](../runbooks/community-migration.md#개발-이관과-검산) · [개발 완료본의 운영 이전](../runbooks/community-migration.md#개발-완료본--운영-이전)
