# 6.11.1 릴리스

2026년 12월 8일에 기존 명부의 현직 본회 직책 표시를 수정한 패치 버전이다. 루트 패키지와 lockfile의 두 버전 항목을 6.11.0에서 6.11.1로 올렸다.

## 변경 범위

현직 직책과 재임 대수는 [대수별 임원명단](../../shared/heritage/officers.json)에서 읽는다. 명부 목록·현직 필터·홈·내 정보·관리자 상세와 가입 심사가 같은 회원에게 같은 직책을 표시한다. 저장된 현재 직책 문자열을 사용해 현직 여부를 별도로 판정하던 로직을 정리했다. 과거 재임과 명예회장·기장, 지역 한의사회 직책은 각각의 자료에서 읽는다. 회원 열람 범위와 관리자 권한은 유지한다.

동명이인 한 건은 사무국이 확인한 동문 UUID를 환경별 Replit 비공개 App Storage 설정에 등록했다. 두 DB의 같은 사람을 읽기 전용으로 대조한 뒤, 기존 설정이 없는 두 위치에만 생성하고 같은 세대의 값을 다시 읽어 확인했다. 명단의 성명·별칭 및 공개 학적과 연결이 일치해야 직책을 표시한다. 비공개 연결이 없을 때는 17명만 확인되며, 모호한 동명이인에게 직책을 주지 않는 것도 대조했다. 운영 DB 변경이나 Replit Secrets 변경은 없었다. [설정 위치와 관리 기준](../../replit.md#환경변수)

## 소스와 검증

- 기능 커밋 `a3b7e191047c7e73a26805d3ac39eb3e5ce81cd6`을 [PR 71](https://github.com/Raphael-KR/dgkmaWeb/pull/71)로 병합했다. 배포 후보는 `3b103e034b8d89207f5384cb7fd072fb7a133095`, tree는 `260f67e18c47ee0093ddacf40a36c281a6b32c7a`다. Replit 개발 사본의 변경 파일 27개를 바이트 단위로 대조했다.
- Replit 개발 환경은 Node 20.20.0, npm 10.8.2, TypeScript 5.6.3, ESLint 10.14.0, Prettier 3.9.10, Vite 6.4.3을 사용했다. `npm run check`에서 앱 파일 353개의 모듈 경계를 검사했다. `npm run check:tests`, 변경된 소스 18개의 ESLint·Prettier, `node scripts/check-heritage-content.mjs`, `npm run build`가 통과했다.
- 인증 응답, 회원 프로필, 관리자 가입 심사, 동문 대조, 경로 접근 권한, 개인정보 로그, 모듈 연결과 공유 계약의 기존 검사 57건을 실행해 모두 통과했다. 명령은 `node --import tsx --test --test-concurrency=1`이며 대상은 아래 9개 파일이다. 검사 축소나 삭제는 없었다.
- 개발 DB 명부 3,461명에서 현직 18명에게 서로 다른 UUID 18개가 연결됐고 다른 동명이인 3명은 제외됐다. 총회의장과 종전 명예회장 직책이 함께 표시되며 지역 한의사회 직책도 보존됨을 개발 상세 응답에서 대조했다. 운영 DB에서도 읽기 전용으로 같은 코드와 운영 설정을 적용해 18명 및 총회의장 표시를 확인했다.
- 변경된 기준 문서 7개의 상대 링크 218개와 Git 공백 검사를 확인했다. 실제 사용자 로그인, 관리자 편집, 모바일 화면 조작은 검증 범위 밖이다.

```text
server/modules/identity/client-user.test.ts
server/modules/identity/member-profile-routes.test.ts
server/modules/identity/kakao-oauth-routes.test.ts
server/modules/registry/alumni-match.test.ts
client/src/features/admin/__tests__/admin-pending-registration-contract.test.ts
server/tests/route-security.test.ts
server/tests/module-composition.test.ts
server/tests/privacy-logging.test.ts
shared/contracts/parity.test.ts
```

## 운영 게시

Replit에서 04시 13분 41초(KST)에 게시 진행 상태를 받았다. 04시 20분 42초에 생성된 게시 커밋 `98ecfc600cfb46133187ee23153268c069f82330`은 배포 후보를 부모로 하며 tree가 같다. 04시 20분 50초에 배포 ID `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`의 성공 상태를 확인했다. 해당 게시 커밋을 원래 SHA로 GitHub main에 보존하고 실제 배포 후보에 주석 태그를 게시했다. [운영 홈페이지](https://dgkma.org) · [v6.11.1 소스](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.11.1)

04시 21분 13초에 운영 HTML 22개가 HTTP 200을 반환했고 canonical과 진입 파일을 대조했다. 명부·프로필·홈·임원 화면을 포함한 정적 파일 11개의 SHA-256이 Replit 빌드와 일치했고 프로필 번들에서 6.11.1을 확인했다. 인증·명부·회비·관리자 가입 심사 및 임원 비공개 설정의 직접 경로 등 9개가 모두 비로그인 요청에 HTTP 401을 반환했다.

게시 중 개발 환경 파일, 작업 사본, 비공개 백업과 빌드에 쓰이지 않는 첨부 자료 83개 경로를 작업 폴더 밖에 보관했다. 공개 로고 두 개를 빌드에 사용했다. 게시 후 새 SSH 연결에서 83개 경로의 복원과 원본 지문, 기존 stash 17개의 일치를 확인했다. 문서 전용 후속 기록은 운영 산출물에 영향을 주지 않는다.
