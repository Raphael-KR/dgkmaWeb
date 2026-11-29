# 동문회 Google 주소록 동기화

동문회 연락처의 입력은 Google Sheets `구글주소록양식`의 A:G다. 대상은 동문회 계정 `alumni.dkom@gmail.com`의 `2026-11-20` 라벨이다. 도구가 인식하는 가져오기 라벨 별칭은 [라벨 정의](../../scripts/alumni_contacts/formats.py)에 있다. `신문사` 라벨의 카드는 다른 라벨과 겹쳐도 보호한다.

일반 미리보기는 명부 휴대전화로 카드를 찾는다. `010-0000-…` 대체번호도 전체 자릿수를 보존한다. UUID 대조에서는 `통합주소록` A열과 카드의 사용자 지정 항목 `alumni_uid`로 같은 동문을 식별한다. 확인된 카드의 관리 필드는 명부 값을 쓰고, 다른 사용자 지정 항목·보조 연락처·소속 라벨은 보존한다.

### 비교와 판정

- 성(Family Name)은 명부의 기수 표기, 이름(Given Name)은 동문 성명이다. 번호의 하이픈·공백과 국내 번호의 `+82` 국제 표기를 정규화해 카드의 모든 전화번호와 대조한다.
- 같은 번호가 명부와 주소록에 각각 하나씩 있고 신원 충돌이 없으면 기수·성명·전화 유형·동문 분류·직책의 차이를 표시한다. 관리 가능한 조직 항목만 수정하며 병원명 등과 뒤섞인 항목은 검토로 보낸다.
- 기수와 성명이 같아도 전화 키가 다르면 번호 변경 후보로 둔다. 번호와 이름이 서로 다른 동문을 가리키거나 한 카드가 두 명부 행에 대응하면 수동 검토한다. 일반 동기화 CLI는 이들을 자동 분리·병합·삭제하거나 전화 키를 바꾸지 않는다.
- 신규 후보는 명부 키와 기수·성명이 모두 미발견인 행이다. 온라인 미리보기는 동문회 계정의 저장된 연락처 전체를 읽어 라벨 밖 중복을 확인한다. 라벨 밖 카드나 신문사 카드가 후보에 연결되면 생성을 보류한다. 검토 CSV에는 대상 라벨의 비보호 카드만 상세 표시한다.

### 로컬 준비

Mac에서 저장소 루트를 작업 디렉터리로 사용한다. Google Cloud 프로젝트에서 **Google People API**와 **Google Sheets API**를 사용 설정한다. Google Auth Platform에서 동의 화면을 설정하고 OAuth 클라이언트를 **Desktop app** 유형으로 만든다. 외부 앱의 게시 상태가 테스트라면 동문회 주소를 테스트 사용자에 추가한다. 다운로드한 클라이언트 JSON은 사용자 전용 경로 `~/.config/dgkma-alumni-contacts/desktop-client.json`에 저장하고 권한을 `600`으로 설정한다. 개인 주소록 접근에는 동문회 계정의 OAuth 동의가 필요하다. 외부 테스트 앱의 인증이 만료되면 같은 동문회 계정으로 다시 동의한다. [인증 정보 설정](https://developers.google.com/workspace/guides/create-credentials) · [테스트 사용자 인증](https://support.google.com/cloud/answer/15549945)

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
