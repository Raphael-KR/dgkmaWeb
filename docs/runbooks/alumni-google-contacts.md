# 동문회 Google 주소록 동기화

동문회 연락처는 운영 DB의 기본명부에서 동문회 계정 `alumni.dkom@gmail.com`의 `2026-11-20` 라벨로 단방향 반영한다. 입력은 운영 DB의 고정 동문 UUID, 명부 기수·성명·휴대전화다. `신문사` 라벨의 카드는 다른 라벨과 겹쳐도 보호한다. 가져오기 라벨 별칭은 [라벨 정의](../../scripts/alumni_contacts/formats.py)에 있다.

### 운영 명부 기준

Mac에서 운영 DB를 읽기 전용으로 조회하고 저장된 연락처 전체에서 `users.id`와 카드의 사용자 지정 항목 `alumni_uid`를 대조한다. 홈페이지 가입 여부와 관계없이 기본명부 행을 비교한다. 동기화 관리 필드는 기수 표기, 명부 성명(A/B 포함), 명부 휴대전화다. 보조 연락처·조직·라벨은 보존한다. 신규 카드에는 동문 UUID와 대상 라벨을 함께 기록한다. 구글시트는 이 경로의 입력이나 쓰기 대상에 포함하지 않는다.

먼저 읽기 전용 미리보기에서 신규·수정·중복·수동 검토 대상을 구분한다. 카드의 UUID가 없거나 충돌하거나, 다른 카드에 기수·성명 또는 번호가 겹치면 자동으로 연결하지 않는다. 운영 명부에 없는 카드는 삭제하지 않는다. 적용은 검토한 계획에서 지정한 UUID만 대상으로 하며, 변경 직전에 최신 원본·연락처와 비교하고 적용 후 같은 카드를 재조회한다.

학과가 `대학원`이고 졸업기수가 SQL `NULL`인 동문은 Google 주소록의 성(Family Name)에 `동국한의대학원`, 이름(Given Name)에 명부 성명을 기록한다. 신규 등록과 기존 카드 수정에 같은 규칙을 적용한다. 입학일·졸업일 확인 여부와 관계없이 같은 동문 UUID로 대조한다. [대학원 동문 학적 기준](database-operations.md#동문-기본명부-관리)

Mac의 저장소 루트에서 실행한다. [운영 DB 조회 경로](../../scripts/alumni_contacts/production_source.py)는 Replit의 운영 읽기 전용 연결을 우선하고 `neondb`와 `READ ONLY`를 확인한다. Google은 이미 동의한 동문회 연결을 사용한다. 미리보기에서는 연락처·라벨 조회만 호출한다.

```sh
review_dir="local-backups/production-contacts-$(date +%Y%m%d-%H%M%S)"
local-backups/.alumni-contacts-venv/bin/python -B -m scripts.alumni_contacts.production preview --output "$review_dir"
```

`summary.json`은 명부 행 기준 건수와 명부에 연결되지 않은 라벨 카드 건수를 따로 표시한다. `candidates.csv`에는 검토할 항목·근거·필드와 번호 끝 네 자리를 담는다. `plan.json`에는 신규·수정 가능한 UUID와 원본·카드 버전이 들어 있다. 이 결과는 로컬 비공개 폴더에 보관한다.

적용할 동문 UUID를 지정한 경우에만 아래 명령을 사용한다. 같은 계획에서 여러 UUID를 공백으로 구분할 수 있다.

```sh
local-backups/.alumni-contacts-venv/bin/python -B -m scripts.alumni_contacts.production apply \
  --plan "$review_dir/plan.json" --uids "${alumni_uid:?검토한 동문 UUID를 설정하세요}"
```

### 기존 시트 도구

아래의 시트·CSV 절차는 과거 내보내기와 시트 기준 자료 비교에 사용한다. 입력은 Google Sheets `구글주소록양식`의 A:G다.

일반 미리보기는 명부 휴대전화로 카드를 찾는다. `010-0000-…` 대체번호도 전체 자릿수를 보존한다. UUID 대조에서는 `통합주소록` A열과 카드의 사용자 지정 항목 `alumni_uid`로 같은 동문을 식별한다. 확인된 카드의 관리 필드는 명부 값을 쓰고, 다른 사용자 지정 항목·보조 연락처·소속 라벨은 보존한다.

### 비교와 판정

- 성(Family Name)은 명부의 기수 표기, 이름(Given Name)은 동문 성명이다. 번호의 하이픈·공백과 국내 번호의 `+82` 국제 표기를 정규화해 카드의 모든 전화번호와 대조한다.
- 같은 번호가 명부와 주소록에 각각 하나씩 있고 신원 충돌이 없으면 기수·성명·전화 유형·동문 분류·직책의 차이를 표시한다. 관리 가능한 조직 항목만 수정하며 병원명 등과 뒤섞인 항목은 검토로 보낸다.
- 기수와 성명이 같아도 전화 키가 다르면 번호 변경 후보로 둔다. 번호와 이름이 서로 다른 동문을 가리키거나 한 카드가 두 명부 행에 대응하면 수동 검토한다. 일반 동기화 CLI는 이들을 자동 분리·병합·삭제하거나 전화 키를 바꾸지 않는다.
- 신규 후보는 명부 키와 기수·성명이 모두 미발견인 행이다. 온라인 미리보기는 동문회 계정의 저장된 연락처 전체를 읽어 라벨 밖 중복을 확인한다. 라벨 밖 카드나 신문사 카드가 후보에 연결되면 생성을 보류한다. 검토 CSV에는 대상 라벨의 비보호 카드만 상세 표시한다.

### 로컬 준비

2026-12-08에 동문회의 기존 외부(External) OAuth 앱을 게시하고 Google Auth Platform에서 **프로덕션 단계**를 확인했다. 앱 홈페이지와 개인정보처리방침 URL을 설정하고 `dgkma.org`를 승인된 도메인으로 등록했다.

같은 날 Mac의 쓰기 모드에서 운영용 권한을 저장했다. 새 Python 프로세스가 저장된 권한으로 동의창 없이 액세스 토큰을 갱신했고, 같은 동문 UUID의 명부 행과 연락처 카드를 각각 재조회했다.

Mac에서는 저장소 루트에서 실행한다. **Google People API**와 **Google Sheets API**를 사용하는 동문회 프로젝트의 기존 **Desktop app** 클라이언트 JSON을 `~/.config/dgkma-alumni-contacts/desktop-client.json`에 저장하고 권한을 `600`으로 설정한다. [Google 인증 정보 설정](https://developers.google.com/workspace/guides/create-credentials)

동문회 계정으로 필요한 모드(읽기·쓰기)마다 최초 한 번 오프라인 접근에 동의한다. 이후 CLI는 저장한 갱신 토큰으로 액세스 토큰을 자동 갱신한다. 외부 앱의 테스트 단계에서 이 권한으로 발급한 갱신 토큰에는 7일 제한이 있다. 프로덕션 단계에서 발급한 토큰은 이 제한을 받지 않는다. 갱신 토큰 만료 또는 접근 권한 철회가 확인되면 같은 상태 폴더에서 해당 모드의 `read-token.json` 또는 `write-token.json`만 이름을 바꾸고, 다음 실행 때 같은 계정으로 다시 동의한다. [Google OAuth 갱신 토큰 만료 조건](https://developers.google.com/identity/protocols/oauth2#expiration)

```sh
python3 -m venv local-backups/.alumni-contacts-venv
source local-backups/.alumni-contacts-venv/bin/activate
python -m pip install -r scripts/alumni_contacts/requirements.txt
```

### 읽기 전용 미리보기

원본 시트 URL의 `/d/`와 `/edit` 사이 값을 `ALUMNI_SPREADSHEET_ID`에 설정한다. 다음 명령을 처음 실행하면 동문회 계정을 선택해 Sheets 읽기, 연락처 읽기 및 계정 이메일 확인에 동의한다. 검토 폴더는 실행할 때마다 새 경로를 사용한다.

```sh
alumni_client="$HOME/.config/dgkma-alumni-contacts/desktop-client.json"
alumni_review="local-backups/alumni-review-$(date +%Y%m%d-%H%M%S)"
python -B -m scripts.alumni_contacts preview \
  --client "$alumni_client" --sheet-id "${ALUMNI_SPREADSHEET_ID:?원본 시트 ID를 설정하세요}" \
  --output "$alumni_review"
```

`review.csv`에서 명부 행 번호, 판정, 주소록의 대응 카드, 변경 필드를 확인한다. 전화번호 열에는 끝 네 자리만 표시한다. `plan.json`은 검토 시점 데이터의 지문과 적용 가능 행을 담는다. 이미 내보낸 자료로만 비교할 때는 다음 명령을 사용한다. CSV 미리보기의 판정 범위는 제공한 내보내기 자료이며, 이 파일로 만든 계획은 쓰기에 사용할 수 없다.

```sh
python -B -m scripts.alumni_contacts csv-preview \
  --source-csv "$alumni_roster_csv" --contacts-csv "$alumni_contacts_csv" \
  --output "$alumni_review"
```

### 확인한 행 적용

운영자가 이번 온라인 미리보기에서 적용할 행을 확정한 뒤 실행한다. 아래 예시는 확인한 명부 행 번호 하나를 `alumni_row`에 설정한 경우다. 여러 행은 `--rows` 뒤에 공백으로 나열할 수 있다. 최초 적용 시에는 동일한 동문회 계정으로 연락처 쓰기 권한에 별도 동의한다.

```sh
python -B -m scripts.alumni_contacts apply \
  --client "$alumni_client" --sheet-id "$ALUMNI_SPREADSHEET_ID" \
  --plan "$alumni_review/plan.json" --rows "${alumni_row:?확인한 명부 행 번호를 설정하세요}"
```

적용 시 원본과 전체 주소록을 다시 읽고 미리보기 지문을 확인한다. 신규 카드는 가져오기 라벨에 생성한다. 기존 카드 수정에는 바뀐 필드만 보내며, 직전에 대상 라벨과 CONTACT 소스 버전을 다시 확인한다. 각 쓰기 뒤 연락처 ID로 재조회하고 관리 값과 라벨을 검증한다. 기존 연락처에서는 관리 필드에 함께 들어 있는 부가값도 대조한다. 각 실행 뒤 새 미리보기에서 반영한 행의 `일치` 여부를 확인한다. [Google People API 연락처 관리](https://developers.google.com/people/v1/contacts)

읽기·쓰기 토큰과 작업 기록은 사용자 전용 `~/.local/state/dgkma-alumni-contacts/`에 보관한다. 같은 상태 디렉터리를 계속 사용한다. 도구는 로컬 적용 실행을 잠그고 각 요청 전에 `operations.jsonl`에 행과 상태를 기록한다. 중간에 멈추면 이전 행은 이미 반영됐을 수 있다. 새 미리보기와 기록을 대조하고 결과가 불명확한 생성 요청은 재전송하지 않는다. 외부 기기에서의 동시 생성은 People API가 휴대전화 고유 제약을 제공하지 않으므로, 적용 시간에는 다른 가져오기나 수동 편집을 피한다.

### UUID 대조 결과 확인

[UUID 대조 도구](../../scripts/alumni_contacts/reconcile.py)의 `verify`는 지정한 폴더의 `plan.json`을 읽고 동문회 주소록과 명부를 다시 조회한다. UUID별 대상 카드, 관리 필드와 라벨, 보호 카드와 대상 밖 카드의 변경 여부를 확인한다. 일반 행별 미리보기의 `plan.json`과 형식이 다르므로 UUID 대조로 만든 폴더를 지정한다.

```sh
python -B -m scripts.alumni_contacts.reconcile verify "$alumni_uuid_review"
```
