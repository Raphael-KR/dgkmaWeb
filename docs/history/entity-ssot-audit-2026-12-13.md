# 동국한의동문회 홈페이지 데이터 정본 조사

2026년 12월 13일 KST · 운영 6.15.0 기준 · 조사 기록

**회원 명부와 본회 임원 재임은 운영 DB에서 바로잡는다. 일반회계 거래·분개와 회비 귀속은 아직 구글 연도 장부에서 바로잡는다.** 홈페이지는 검산을 마친 입금·배분을 운영 DB에서 읽고, 조회일마다 권리회원 여부를 계산한다. 따라서 명부 시트와 회계 시트의 사용 종료 조건이 다르다.

이 보고서에서 정본(SSOT)은 같은 사실이 서로 다를 때 우선하고 정정할 곳이다. 실제 거래나 동의가 일어난 곳, 사무국이 기록을 확정하는 곳, 홈페이지가 조회하는 곳을 나눴다. 별도 표시가 없는 DB는 운영 PostgreSQL `neondb`다. 아래 권고는 변경 결정이나 실행 기록이 아니다.

## 1. 실측한 범위

Replit에서 개발 `heliumdb`와 운영 `neondb`를 각각 읽기 전용 트랜잭션으로 조회했다. 운영에는 조회 전용 역할을 썼다. 두 DB 모두 종료 시 `ROLLBACK`을 확인했다. 개인별 원본은 보고서에 싣지 않았다.

| 확인 항목 | 개발 | 운영 | 비교한 내용 |
|---|---:|---:|---|
| public 테이블 / 테이블 열 / 뷰 | 20 / 211 / 3 | 20 / 211 / 3 | 테이블·뷰의 이름, 종류, 열 수 일치 |
| 기본명부 | 3,461명 | 3,461명 | 명부 성명이 있는 동문의 UUID 집합 일치 |
| 회비 원입금 | 1,404건 | 1,404건 | 원입금 ID별 실제 입금일·은행 총액·회비 몫·미배분 연도 일치 |
| 회비 몫 합계 | 46,157,000원 | 46,157,000원 | 혼합 입금 중 다른 용도 금액 제외 |
| 개인별 배분 | 1,995건 | 1,995건 | 회원 UUID × 귀속연도 587개 조합의 금액·횟수 일치 |
| 배분액 | 46,133,000원 | 46,133,000원 | 회원 연결이 해제된 원장 배분 0건 |
| 미배분 | 12건 / 24,000원 | 12건 / 24,000원 | 원입금에만 남김. 입금별 배분 합계 오류 0건 |
| 원장 연결 없는 수기 완료 연회비 | 0건 | 0건 | 등록 API는 남아 있음 |
| 2027년 귀속 납부 | 0건 | 0건 | 이사회 의결 전 미부과 |
| 마지막 검산 입금 | 12월 12일 21시 39분 | 12월 12일 21시 39분 | 2026년 한국 시각. 검산 작업 실행 시각과 구분 |

**검산식**　46,133,000원 + 24,000원 = 46,157,000원. 단체 대납 한 건에 개인 배분이 여러 건 붙으므로 입금과 배분 건수는 다르다. 587은 회원과 연도를 묶은 수다.

이번 조회는 DB 구조 목록과 위 집계·대조에 한정했다. 나머지는 [스키마 기준서](../reference/database-schema.md), [제품 정책](../product/planning-proposal.md), [DB 운영 절차](../runbooks/database-operations.md), [6.15.0 게시 기록](release-6.15.0-2026-12-13.md) 및 실제 읽기·쓰기 코드로 확인했다. 로컬과 Replit 개발 HEAD는 `a2254b3`이며, 게시 커밋 `27869ab`과 로컬의 `server/`·`shared/` 차이는 없다. 연도 전환 도구와 화면의 미커밋 변경은 운영 적용으로 세지 않았다. 운영의 전체 개인정보, 임원·요율 행, 외부 시트·카카오·저장소의 실제 내용이나 설치 앱을 이번에 전수 재검증하지 않았다.

## 2. 회원·가입·임원

| 엔터티 | 정본과 정정 주체 | 홈페이지·업무에서 사용하는 방법 |
|---|---|---|
| 동문 한 사람 | 사무국이 관리하는 `users.id` UUID | 홈페이지 미가입자도 한 행이다. 시트와 주소록의 `alumni_uid`는 같은 키다. 이름·휴대전화로 새 ID를 만들지 않는다. |
| 명부 성명·연락처·학적 | `users.alumni_name`, `alumni_mobile`, `department`, `generation`, `admission_date`, `graduation_date` | 사무국이 확인한 자료로 UUID별 정정. 명부와 동문 검색은 A/B 포함 명부 성명을 표시한다. 졸업기수는 `generation`이며, 졸업연도는 명부 졸업일에서 읽는다. `graduation_year`는 가입 시 복사되는 계정 필드다. |
| 별칭·개명 전 이름 | 사무국이 같은 UUID에 연결하는 `alumni_name_aliases` | 가입 대조는 명부 이름 또는 별칭과 명부 휴대전화가 한 사람에게 일치해야 한다. 별칭이 명부 표기를 덮지 않는다. |
| 카카오 신원·사진 | 카카오 계정이 제공한 값을 로그인 시 `users.kakao_id`, `name`, `email`, `phone_number`, `profile_image` 등에 저장 | 프로필과 회원이 쓴 글·댓글의 현재 이름에 쓴다. 명부 성명·휴대전화는 별도 정정한다. |
| 생년월일·현재 주소·직장 | 본인이 확인한 `users.birth_date`, `residence_address`, `affiliation`. 관리자는 사유를 남기고 정정 | 카카오 생일·역법·윤달은 입력 참고값이다. 양력 생년월일과 현재 주소는 비공개다. 직장·직함은 한 줄이고 `affiliation_title`은 현행 편집에서 쓰지 않는다. |
| 지부·명부 열람 대상 | 주소에서 산출한 `users.activity_region`과 확인 시각, 졸업기수, 승인·관리자 권한 | 일반 회원은 승인된 동문 중 같은 졸업기수 또는 주소 확인이 끝난 같은 지부를 본다. 관리자는 전체 명부를 본다. 별도 기수·지부 명단을 편집하지 않는다. |
| 가입 신청·심사 | 심사 대상은 `pending_registrations.status`와 신청 당시 자료. 승인·거부는 관리자 심사 경로 | 카카오 계정으로 접수해 최초 신청 시각을 보존한다. 자동 가입은 기존 UUID에 바로 확정한다. 미매칭 신청은 동문 한 명으로 세지 않는다. |
| 현재 회원 상태·접근 권한 | 상태는 `users.alumni_status`, 승인 여부는 `is_verified`, 관리자는 `is_admin` | 가입·심사·탈퇴·사망 처리에서 함께 관리한다. 카카오 관리자 설정은 로그인 시 자동 승격에 쓰인다. 현재 권리회원 여부는 별도 계산한다. |
| 입회 신청·승인·동의 근거 | 카카오싱크의 회칙·개인정보 두 동의 결과와 실제 신청·승인 기록을 `users.admission_record`에 저장 | 태그·동의 시각·이전 동의 근거를 보존한다. 마지막 본인 확인은 `member_details_confirmed_at`·`member_details_version`이다. 기존 회원 정보 보완을 새 입회로 기록하지 않는다. |
| 홈페이지 가입일·동문회 입회 기간 | 홈페이지 가입 확정은 `users.joined_at`. 동문회 기간은 명부 등록 시점·졸업일·상태 이력으로 산출 | 2026년까지 등록한 동문은 명부 졸업일의 원래 정밀도를 쓰고 미상은 임의 보정하지 않는다. 2027년 이후 신규 등록자는 최초 승인일, 재입회자는 재승인일부터 새 기간을 계산한다. |
| 상태 변동·사망 | DB 트리거가 `users.membership_history`에 상태 사건을 기록. 사무국이 확인한 실제 사망일은 `alumni_memo` | 가입 확정·탈퇴원 접수·사망 기록 등의 시각을 재구성한다. 사망 기록 시각과 실제 사망일은 구분한다. |
| 계정과 명부의 수정 이력 | DB 트리거가 `account_change_history`에 대상·처리자·경로·항목·시각·사유 기록 | 회원 자격 이력과 구분한다. 본인은 제한된 항목, 관리자는 내부 항목과 사유까지 본다. 과거 개인정보 원문을 복구하는 자료로 쓸 수 없다. |
| 본회 현직·역대 임원·회장 | 사무국이 근거를 확인해 `officer_appointments`에서 재임 한 건씩 정정 | 재임 ID가 기본키이고 `member_id`가 동문 UUID다. 겸직·여러 대수를 보존한다. 원문 이름은 당시 기록이고 공식 현 대수는 회장 행으로 지정한다. |
| 임원 조회 3종 | 공개 `officer_term_roster`, `officer_presidents`와 내부 `officer_member_history` 모두 재임표의 뷰 | 공개 임원명단·역대 회장·명부 직책이 같은 원표를 읽는다. 최초 이관 JSON과 노션 명단은 근거 자료다. |
| 보충 직책·지역 직책 | 사무국이 `users.alumni_position`과 `regional_association_position`에서 각각 정정 | 기장·명예회장 등 보충 표시와 지역 한의사회 직책을 본회 재임과 구분한다. 이 문구로 회비 요율을 지정하지 않는다. |
| 옛 명부·구글 주소록 | `alumni_database`는 남아 있는 구표다. 현행 연락처 갱신은 운영 `users`에서 동문회 Google 주소록으로 단방향 | UUID로 기수·명부 성명·번호를 대조한다. 주소록의 보조 정보는 보존한다. 기존 `통합주소록`과 파생 탭은 현행 가입·검색 입력에서 빠져 있다. |

근거는 [명부 대조](../../server/modules/registry/roster.ts), [가입 승인](../../server/modules/registry/registration-approval.ts), [카카오 갱신](../../server/modules/identity/kakao-login-updates.ts), [신상·동의 저장](../../server/modules/identity/member-registration-storage.ts), [지부와 조회 범위](../../server/modules/registry/directory-storage.ts), [입회 기간](../../server/modules/dues/association-membership-period.ts), [직책 표시](../../server/modules/registry/directory-offices.ts), [임원 조회](../../server/modules/heritage/officer-catalog.ts), [연락처 절차](../runbooks/alumni-google-contacts.md)에서 확인했다.

## 3. 일반회계·회비·권리회원

**입금이 잘못 연결됐다면** 사무국은 은행 거래를 확인하고 구글 장부의 실제 입금연도 탭에서 해당 분개·귀속연도·회원 UUID를 정정한다. 회비수입과 피벗을 대조하고 개발 검산을 거쳐 운영에 반영한다. 등급이나 회원별 납부 합계만 따로 수정하지 않는다.

| 엔터티 | 정본과 정정 주체 | 홈페이지·업무에서 사용하는 방법 |
|---|---|---|
| 은행 원거래 | 은행이 기록한 실제 거래일시·금액·잔액. [은행별 통장 원장](https://docs.google.com/spreadsheets/d/1d9C3cMd_0MomQtF5cfAk-9doVKRxsy8OKiO1MqvYqA0/edit)은 대조용 사본 | 계좌·일시·금액·거래 후 잔액 등으로 대조한다. 시트 행 번호는 위치다. |
| 일반회계 거래·분개·지출·환급 | 사무국이 [일반계좌 거래내역](https://docs.google.com/spreadsheets/d/1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k/edit)의 실제 거래연도 탭에 기장 | 용도·분개·회비 귀속을 여기서 확정한다. 일반회계 전체를 담는 운영 DB 표는 아직 없다. |
| 회비 납부자·귀속연도 | 연도 탭의 분개와 H열 귀속 근거, 2026년 이후 실입금의 N열 회원 UUID | 입금연도와 귀속연도는 다를 수 있다. 2025년까지 결산한 실입금은 사무국 대조표와 확정 예외를 쓴다. |
| 회비수입표와 피벗 | [회비수입](https://docs.google.com/spreadsheets/d/1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k/edit#gid=379091912)은 연도 탭의 집계 결과 | I열 UUID를 대조한다. K2는 귀속연도·원장 표기, Q1은 표시 연도의 회원별 금액, AA2는 UUID별 검산에 쓴다. |
| 홈페이지 원입금 | `dues_receipts`에 원입금 UUID당 한 행. 검산 도구가 반영 | 은행 총액 `bank_amount`와 회비 몫 `amount`를 구분한다. 미배분은 원입금에 한 번만 남긴다. |
| 홈페이지 개인별 납부 | `payments`의 원입금 ID와 배분 키가 한 건을 식별. `user_id`와 `year`가 회원별 집계 기준 | 회원 가입 전에도 UUID로 연결할 수 있다. 단체 대납은 한 입금에 여러 배분을 둔다. 탈퇴로 해제한 연결은 기장만으로 되살리지 않는다. |
| 원장 검산 범위·자격자료 확인 | `dues_source_reviews`에 원장·직책 확인·재연결 근거 기록 | `data_through`와 `data_through_time`은 마지막으로 대조한 입금 시각이다. `reviewed_on`은 검산을 수행한 날짜다. |
| 연도별 회비 기준 | 의결·시행된 규정이 근거이며 운영 `dues_rates`에서 연도·직책·효력일·버전별 금액을 조회 | 해당 연도에 유효한 요율을 읽는다. **2027년분은 이사회 의결 전 미부과**로, 전년도 금액을 이월하거나 미납으로 간주하지 않는다. |
| 연중 본회 직책·명예회원 자격 | 실제 재임은 `officer_appointments`의 회원 UUID와 기간. `dues_member_roles`는 현행 판정에서 명예회원 행만 사용 | 연초부터 기준일까지 실제 맡은 최고 요율을 적용한다. 명예회장만 있으면 일반 요율이며 명예회원은 납부만으로 권리회원이 되지 않는다. |
| 당일 권리회원·과거 판정 | 현재 자격은 [공통 판정 함수](../../server/modules/dues/annual-membership.ts)의 결과다. `dues_decisions`는 과거 확정·정정 기록용 | 회원 기간·직책·요율·검산 근거·원장에 연결된 귀속연도별 배분을 종합한다. 1~10일은 전월 권리를 유지할 수 있고 11일부터 당월 기준이다. 1월에는 전년 12월 자격을 확인한다. 별도 월말 명단을 입력하지 않는다. |
| 개인 약정·회비 안내 대상 | 사무국이 [연도별 권리회원 납부현황](https://docs.google.com/spreadsheets/d/1aStEZeCSHIUqS4W81umlW8B3pMCJpx-u5Oe_IHcD49k/edit#gid=291120261)에서 O열 UUID별 안내 대상·방식·약정액·고정액을 관리 | 미납 안내 대상과 홈페이지 권리회원이 다를 수 있다. 약정과 실제 납부는 별개다. |
| 지출 증빙·미결 업무 | 원본 파일은 동문회 Drive의 연도별 지출증빙 폴더, 확인 작업 상태는 [노션 일반회계 미결 거래](https://app.notion.com/p/41e2225d9c4d81c09c9accbf9c91f965) | 장부의 거래·분개에 증빙을 연결한다. 미결을 해소할 때 장부와 확인 작업을 각각 갱신한다. |
| 권리회원 안내·카카오톡 참여 | 안내 후보는 검산 전후 판정 차이와 사무국 보류 기록. 실제 발신·초대·입장·게시는 카카오톡 기록 | 홈페이지의 단톡방 링크는 운영 판정으로 허용한다. 자동화의 신규 후보 산출에는 개발 검산 결과가 쓰인다. 친구 연결·재개 기록은 사무국 Mac에서 별도 관리한다. |

근거는 [기장 및 정정](../runbooks/ledger-review.md), [시트 역할](../product/roster-dues-uuid-design.md), [회비 반영 CLI](../../scripts/sync-dues-development.mjs), [원장 변환](../../scripts/lib/dues-source.mjs), [입금 시각](../../server/modules/dues/ledger-review.ts), [요율·유예 계산](../../server/modules/dues/annual-eligibility.ts), [관리자 집계](../../server/modules/dues/admin-ledger.ts), [안내 업무](../product/kakaotalk-friend-name-cli-prd.md)에서 확인했다.

## 4. 게시판·경조사·파일·역사관

| 엔터티 | 정본과 정정 주체 | 홈페이지·업무에서 사용하는 방법 |
|---|---|---|
| 게시판 분류 | 관리자가 관리하는 `categories`의 이름·표시명·순서·활성 상태 | ‘전체’는 목록 필터다. 작성 가능 여부는 [코드의 6개 이름](../../shared/domain/category-policy.ts)도 통과해야 한다. |
| 게시글·공지·행사·소식 | 작성자가 저장한 `posts`의 제목·본문·분류·게시 시각·발행 여부·가림·수정 버전 | 본문은 Tiptap JSON이다. 목록·상세·홈·검색은 같은 글을 읽는다. 관리자의 가림 처리는 글에 남는다. |
| 부고·결혼·개원 | 신청 자료와 링크를 바탕으로 작성자가 확인한 사실은 `posts.event_data`, 게시 문안은 같은 행의 `title`·`content` | 초안·게시·정정은 동일 글의 버전으로 관리한다. 정정 시 사실과 표시 문안을 함께 갱신한다. 초안 원문 `source_text`는 게시 때 비운다. |
| 링크 수집 규칙·호출량 | `source_collection_rules`는 도메인·페이지 패턴별 읽기 방법, `event_parse_rate_limits`는 회원별 시간 구간·요청 수 | 서버가 갱신한다. 행사 사실은 매번 원자료에서 확인한다. 수집 규칙이나 호출 횟수가 행사 기록을 대신하지 않는다. |
| 댓글·답글 | `comments`의 글 ID·상위 댓글 ID·본문·가림·첨부 | 같은 글의 댓글에만 답글을 연결한다. 열람은 원글과 개별 댓글의 권한을 함께 따른다. |
| 작성자 표시 | 계정 연결 글·댓글은 현재 `users.name`, 직장·직함은 게시 당시 복사한 각각의 `author_affiliation` | 이름만 현재 값을 따른다. 새 직장으로 변경해도 과거 글의 직함은 바뀌지 않는다. |
| 이관 글·댓글 및 원출처 | 홈페이지 게시본은 `posts`·`comments`. 원작성자 표기는 `author_name`, 출처는 글 `import_data`와 댓글 `import_source_id` | 다음카페·밴드 원본과 이관 증거는 로컬 보관 자료다. 이름이 같아도 계정·편집 권한을 부여하지 않는다. 이관 게시본을 고치더라도 보존 원본은 유지한다. |
| 첨부파일·사진 | 실제 파일은 Replit 비공개 Object Storage. 참조는 `posts.content`·`image_urls`와 `comments.attachment` | 연결된 글·댓글의 권한을 검사한다. 미연결 일반 파일은 업로더가 확인될 때 본인만 읽는다. 파일만 복원해도 게시 위치·권한은 복원되지 않는다. |
| 이관 영상 | 원글별 영상 목록 JSON과 MP4 파일은 환경별 비공개 저장소 | 밴드 원글 식별자를 대조하고 해당 글의 열람 권한을 확인한다. 댓글 첨부는 댓글의 참조를 따른다. |
| 회원 사진첩 | 비공개 `heritage/production/catalog.json`에 앨범·순서·표지·설명·파일 관계, 같은 영역에 사진 원본 | 사무국이 파일을 검증해 목록을 갱신한다. 회원 전용이며 원글 연결 앨범은 글의 공개 상태도 따른다. 개발 카탈로그는 별도다. |
| 연혁·기부 | 홈페이지 게재본은 [timeline.json](../../shared/heritage/timeline.json) | 연혁과 기부 페이지가 같은 기록을 읽는다. 회계 입금 사실은 은행·장부에서 확인한다. |
| 수상·공개 역사 문서 | [awards.json](../../shared/heritage/awards.json), [documents.json](../../shared/heritage/documents.json), 공개 승인된 문서·사진 파일 | 담당자가 근거를 확인하고 소스와 파일을 정정해 게시한다. 임원 재임은 2절의 DB 뷰에서 읽는다. |

근거는 [게시판과 첨부](../../server/modules/content/storage.ts), [댓글](../../server/modules/content/comment-storage.ts), [경조사 저장](../../server/modules/events/storage.ts), [수집 규칙](../../server/modules/events/collection-rule-store.ts), [영상](../../server/modules/content/imported-video-routes.ts), [앨범 카탈로그](../../server/modules/heritage/catalog-store.ts), [연결 글 권한](../../server/modules/heritage/routes.ts), [역사관 자료 기준](../reference/heritage-content.md), [원자료 보존](../runbooks/community-backup.md)에서 확인했다.

## 5. 공개 안내·운영 기록

| 엔터티 | 현재 기준과 정정 위치 | 해석 |
|---|---|---|
| 단체명·대표·주소·문의·입금 계좌 | 홈페이지는 [사이트 정보](../../shared/site.ts)와 [단체 정보](../../shared/association.ts)를 읽는다. [공개 홈](../../client/src/features/home/public-home.tsx)과 [소개](../../client/src/features/about/intro.tsx)에도 대수·인사말 등 직접 기재한 내용이 있다. | 사무국이 확인한 원자료를 바탕으로 소스 변경·게시가 필요하다. 현직 회장 변경만으로 모든 안내가 바뀌지 않는다. |
| 회칙·규정·개인정보·동의문 | 의결·승인본을 근거로 [회칙](../../client/src/features/about/bylaws.tsx)·[규정](../../client/src/features/about/regulations.tsx)·[처리방침](../../client/src/features/legal/privacy.tsx)·[버전별 동의문](../../client/public/documents/consent/)을 게시 | 문안 버전과 카카오 설정의 약관 태그를 대조한다. 개인별 동의 사실은 [가입 계약](../../shared/contracts/member-registration.ts)에 따라 DB에 남긴다. |
| 공지된 회비·혜택·경조 비용 | [회비 안내](../../client/src/features/about/dues.tsx), [경조사 안내](../../client/src/features/about/condolence.tsx), [공개 페이지 제목](../../shared/public-pages.ts)에 고정된 문구·금액 | 현행 요율 DB와 별도다. 의결된 규정의 당시 원문과 오늘 보여 줄 금액을 구분한다. |
| 관리자 통계·검색·합계 | [통계 쿼리](../../server/modules/statistics/queries.ts), 명부·게시글 조회, 회원별 납부 집계가 요청 시 원표에서 계산 | 승인 회원 수·명부 인원·가입 심사 건수·권리회원 수는 정의가 다르다. 각각의 결과를 원표로 다시 입력하지 않는다. |
| 로그인 세션·카카오 인증 | `session`은 로그인 연결, `kakao_oauth_states`는 일회성 인증 요청, `kakao_identity_terminations`는 종료된 신원별 최신 종료 표시 | 서버가 관리하는 보안 자료다. 가입·탈퇴 사실은 회원 상태 이력에서 읽는다. 세션·인증 요청 두 표는 주간 백업에 데이터 없이 빈 구조만 보관한다. |
| 소스·실행 설정·백업 | 공유 소스는 GitHub main, 실제 실행 버전은 [게시 기록](release-6.15.0-2026-12-13.md), 운영 설정은 Replit과 카카오의 해당 앱 설정 | [복구용 사본](../runbooks/production-backup-guide.md)은 특정 시점의 DB·첨부 상태를 보존한다. 운영 자료를 정정하는 입력 경로로 사용하지 않는다. |

## 6. 정본이 갈라질 수 있는 지점과 권고

아래는 확인된 구조를 바탕으로 한 개선 순서다. 실제 오기장이나 권한 오용이 있었다는 판정은 아니다.

| 우선순위 | 확인한 구조와 영향 | 권고 및 확인 기준 |
|---|---|---|
| 높음 · 연회비 | [관리자 수기 등록](../../server/modules/dues/routes.ts)은 원입금 없이 완료 연회비를 만들 수 있다. [본인 납부 조회](../../server/modules/dues/storage.ts)는 이를 포함하고 등급 판정은 원장 연결분만 센다. 별도 관리자 `GET /api/payments/user/:userId`는 원장 배분을 제외한다. 현행 명부 상세는 [본인 내역과 같은 조회](../../server/modules/registry/managed-account.ts)를 쓴다. | 신규 연회비 입력을 원입금 배분으로 제한하고 별도 조회 API의 사용처를 정리한다. 같은 UUID·연도·기준일에 같은 배분을 읽는지 확인한다. 현재 수기 완료분은 0건이다. |
| 높음 · 개발 DB 의존 | [운영 반영 도구](../../scripts/sync-dues-development.mjs)가 개발 검산을 선행한다. [신규 권리회원 안내](../../scripts/lib/rights-onboarding-files.mjs)는 입금이 있는 경우 개발 DB 검산 결과를 요구한다. [전후 비교](../../scripts/lib/rights-ledger-members.mjs)는 홈페이지와 같은 함수를 쓰지만 회원 이력이 다른 환경이면 대상이 달라질 수 있다. | 운영에 반영된 결과로 안내 대상 자격을 최종 확인한다. 개발은 변경 검증에 쓰고 실제 안내 여부는 운영 UUID·기준일로 결정한다. 두 환경의 등급 차이가 0건인지 별도 검산한다. |
| 높음 · 명부 역반영 | 전역 지침의 과거 시트·구표 설명과 [현행 프로젝트 지침](../../AGENTS.md)이 다르다. [구 시트 기반 주소록 쓰기 명령](../../scripts/alumni_contacts/__main__.py)도 남았다. [12월 13일 기존 대조](launch-readiness-review-2026-12-13.md#명부-정본과-기존-시트-대조)에서 시트 성명 2건이 정정 전 값이었다. | 전역 설명을 운영 명부 기준으로 맞추고 옛 경로의 쓰기를 닫는다. [운영 명부 기반 경로](../../scripts/alumni_contacts/production.py)만 남기는 방향이다. 업무 종료한 9개 탭의 실제 삭제·공유 변경은 별도 결정한다. |
| 높음 · 새해 요율 | DB 판정과 공개 안내가 분리돼 있다. 판정 모듈에도 2026년 기본표가 있으나 홈페이지는 DB에서 읽은 해당 연도 요율을 넘긴다. [기장 준비 기록](launch-readiness-review-2026-12-13.md#2027년-기장-준비와-회비-재검산)에는 새해 탭과 피벗 범위 준비가 남아 있다. | 부과 전에는 고지·미납 판정을 하지 않는다. 의결 후 요율·적용일을 한 곳에 등록하고 안내와 판정이 일치하는지 확인한다. 거래연도와 귀속연도, 1월 10일과 11일을 각각 비교한다. |
| 중간 · 회계 복구 | 과거 귀속 대조에는 Mac의 비공개 사무국 대조표와 식별키가 필요하다. [분개 정정](../../scripts/lib/dues-sync-development.mjs)으로 배분을 갱신·제거할 수 있다. 현재 DB 행만으로 모든 정정 전후를 재현하기 어렵다. | 재기장에 필요한 자료의 복구 가능성을 별도로 검증한다. 일반회계를 옮길 때 은행 원거래·분개·정정 이력·약정·증빙 연결을 함께 설계하고, 잔액과 회원별 배분이 모두 일치한 뒤 기장처를 바꾼다. |
| 중간 · 단체 정보·분류 | 공개 대표·대수·계좌가 코드에 있고, 게시판은 [관리자 분류 생성](../../server/modules/content/routes.ts)과 작성 허용 목록을 별도로 관리한다. | 대표·연락처 등 변경되는 업무 값은 승인된 한 곳에서 조회한다. 분류 추가 시 목록·작성·검색의 지원 여부를 함께 검증한다. 원문·과거 문안·당시 직함은 당시 기록으로 유지한다. |

**범위의 한계**　외부 시트의 모든 참조·Apps Script·개인별 수동 반출까지 사용 종료됐다고 단정할 수 없다. 운영 조회 권한으로 열람할 수 없는 요율·재임표 행과 전체 동문 등급은 이번에 직접 대조하지 않았다. 2027년 요율·납부를 가정한 시험이나 새해 기장도 하지 않았다. 이번 작업은 조사와 보고에 한정했다.
