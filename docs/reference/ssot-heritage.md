# 7단계 역사관 자료와 회원 전용 사진첩

[정본 전환 순서](../product/planning-proposal.md#정본-전환-순서)의 7단계 개발 시험이다. [DB 스키마 기준서](database-schema.md#정본-전환-대상과-단계)에 따라 Replit 개발 DB `heliumdb`에 두 표를 준비한다. [역사관 콘텐츠 기준](heritage-content.md)과 현재 화면의 읽기 경로를 유지한다. 개발 시험을 마쳐도 운영 홈페이지의 자료 원천은 자동으로 바뀌지 않는다.

## 원본과 저장 형식

두 표의 기본키는 `(kind, source_id)`이고, `(kind, display_order)`는 고유하다. 원문 ID는 변경하지 않는다. `display_order`는 원본 배열의 1부터 시작하는 위치다. `payload`는 원본 객체에서 ID만 분리한 JSONB다. `source_ref`는 공개 JSON의 저장소 상대 경로나 비공개 사진첩 영역 기준의 카탈로그 파일명이다. 배열 순서와 선택 항목의 유무를 보존한다.

| 표 | 종류 | 원본·검증 기준 |
|---|---|---|
| `public.heritage_records` | `timeline` | [연혁](../../shared/heritage/timeline.json)의 기록일 정밀도·제목·설명·강조·출처·회장 대수·앨범 및 문서 참조·기부 배열을 보존한다. 기부 내역은 해당 연혁 ID와 배열 순서로 확인한다. 기부 여부·금액·목적·결의·재원 조성·전달·학교 지급 구분을 유지하고 별도 회계 거래를 생성하지 않는다. |
| 같은 표 | `award` | [수상과 성취](../../shared/heritage/awards.json)의 구분·수여 기관·수상자·근거와 앨범 참조를 보존한다. |
| 같은 표 | `document` | [공개 문서](../../shared/heritage/documents.json)의 경로와 제목 및 실제 공개 파일의 SHA-256을 `document_sha256`에 기록한다. 원본 파일은 이동하지 않는다. 회장 문서 연결과 대수는 기존 `officer_presidents` 뷰에 대조한다. |
| `public.heritage_albums` | `album` | 개발 비공개 영역 `heritage/development/catalog.json`의 `albums`에서 대표 사진과 순서 있는 사진 ID 목록을 포함해 보존한다. 밴드 원글 연결은 앨범 ID의 원글 번호를 개발 게시글의 출처에 대조한다. |
| 같은 표 | `photo` | 같은 목록의 `photos`에서 설명·제공자·해시 파일명을 한 번씩 보존한다. 서로 다른 앨범이 하나의 사진을 참조할 수 있다. `file_bytes`, `file_type`, `file_generation`은 실제 개발 사진 객체의 바이트 수·MIME·저장 버전이다. |

공개 표에는 기존 공개 JSON의 승인된 필드만 옮긴다. 공개 앨범 연결에는 ID만 둔다. 회원 전용 표는 경로의 비공개 접두사·인증 정보·공개 URL을 담지 않는다. 두 표 모두 `PUBLIC`에 열람을 허용하지 않는다. 현재 [회원 전용 경로](../../server/modules/heritage/routes.ts)의 승인 회원 확인과 연결 글의 가림·삭제·접근 권한은 계속 적용한다. 임원 재임표·회원 명부·동문 UUID·회계 원장에는 쓰지 않는다.

## 개발 실행과 검산

[DB 운영 런북](../runbooks/database-operations.md#정본-전환-검증)의 개발 환경과 변경 승인 범위를 먼저 확인한다. 아래 명령은 Replit 개발 워크스페이스의 프로젝트 루트에서 실행한다. 운영 URL을 사용하지 않는다.

1. `SELECT current_database(), to_regclass('public.heritage_records'), to_regclass('public.heritage_albums');`로 개발 대상과 기존 표를 확인한다. 이미 있는 표는 구조와 기존 자료부터 대조한다.
2. [구조 SQL](../../scripts/ssot/heritage.sql)의 실행 전후에는 [카탈로그 SQL](../../scripts/database-schema-catalog.sql)로 열·기본키·고유 제약·검사 제약·열람 권한을 대조한다. 새 구조는 상위 트랜잭션의 한 단계로 실행한다. 단독 적용 명령은 `psql -X -v ON_ERROR_STOP=1 --single-transaction -f scripts/ssot/heritage.sql`이다. 이미 설치된 표를 교체하거나 재생성하지 않는다.
3. `node --import tsx scripts/ssot/heritage.ts`로 원본·파일·참조와 기존 DB의 차이를 미리 본다. `--preview`도 같다. 새 행과 동일 행 수를 구분한다. 기존 ID의 내용·순서가 다르거나 원본에 없는 행이 있으면 중단한다.
4. 차이를 검토한 뒤 `node --import tsx scripts/ssot/heritage.ts --apply`를 실행한다. 쓰기 잠금 뒤 원본과 DB를 다시 비교하고 없는 행만 추가한다. 커밋 전에 전체 항목을 다시 읽어 비교하고 원본의 변경 여부도 확인한다. 차이가 있으면 두 표의 변경 모두 취소한다.
5. `node --import tsx scripts/ssot/heritage.ts --verify`는 새 읽기 전용 연결에서 원본을 다시 가져와 종류별 건수·원래 순서·모든 항목·문서·회장 대수·앨범·사진 참조를 대조한다. 미반영·불일치·추가 행이 모두 0이어야 한다. `--apply`도 커밋 후 새 연결에서 이 검산을 수행한다. 사후 검산 실패는 이미 커밋된 자료를 자동 삭제하거나 덮어쓰지 않는다.

검증은 공개 문서의 실제 바이트와 회원 사진의 카탈로그 참조·파일명·메타데이터를 대상으로 한다. 사진 바이너리의 전체 재다운로드나 재해 복구 시험은 [백업 지침](../runbooks/production-backup-guide.md) 대상이다. 이 단계에서는 원본 JSON·카탈로그·사진과 문서 파일을 고치지 않는다. 운영 적용 전에는 새 표의 백업 권한, 향후 DB 읽기 경로, 승인 회원 및 원글별 열람 제한을 별도로 검증한다.
