# 6.16.0 모바일 사진 보기와 회비 원장 연동

## 범위와 변경 기준

2026년 12월 13일 한국 시각에 [6.15.0](release-6.15.0-2026-12-13.md) 이후의 프로젝트 변경 98개를 여섯 커밋으로 나눴다. 이전 운영 소스에서 작업 시작 시점의 main `a2254b3`까지는 문서와 게시 기록만 바뀌었다. 모바일 사진 탐색과 연회비 입력 방식이 바뀌어 MINOR를 올렸다. 회원 링크와 기존 납부·발송 기록은 유지한다.

- 게시글·댓글·역사관은 공통 사진 보기에서 좌우 각 ⅓ 터치와 상하 쓸기를 지원한다. 모바일 화살표를 숨기며 확대 중에는 사진을 이동한다. 회원 기본정보를 저장한 직후 이전 상태로 다시 확인 화면을 열던 경로를 제거했다. [개발 시 기존 화면 검사와 한계](launch-readiness-review-2026-12-13.md#6150-게시-후-사진과-기본정보-확인)
- 연회비는 입금 원장에 연결한 배분으로만 등록한다. 관리자만 별도로 조회하던 함수를 없애고 회원용 내역 조회를 공유한다. 다른 지급 유형과 기존 저장 자료를 보존한다. 명부 쓰기용 구 시트·CSV 경로는 종료하고 UUID에 기반한 대조는 남긴다.
- 게시판 목록·작성·수정에서 분류명을 고정한 중복 목록을 없앴다. 실제 활성 분류를 적용하고 전체 필터와 경조사 전용 경로는 유지한다. 공개 계좌 라벨과 중복 문의 정보는 공개 자료로 통합했다. 운영은 승인한 판본을 사용하며 공개 정보 DB 조회는 개발에 한정한다.
- [정본 전환 기록](entity-ssot-transition-2026-12-13.md)의 개발 이관 도구와 문서를 포함했다. 신규 시험 표 9개와 관련 객체는 운영에 이관하지 않는다. 게시 후보에 한해 Replit 자동 DB 이전을 끄고 후속 기록에서 해당 설정만 정리했다. 기존 운영 조회 권한과 비밀 설정을 유지한다.

## 권리회원 안내 무발송 검증

- 기존 조회 구간 11건을 읽어 원장 검산 도구의 `snapshot`, `verify`, `production-preview`, `production-verify`, `production-rights`를 호출했다. 입력 증빙과 카카오 정보는 구분하고 운영 자격 재조회에는 UUID와 회비 귀속 근거만 사용했다. 12월 12일 21시 39분까지 원입금 1,404건과 배분 1,995건을 대조했다. 개발·운영의 정정·추가·개인별 귀속 차이는 0건이다.
- 납부 전후 판정 54건 중 전환 21건에 전년도 납부 제외 18건을 적용했다. 남은 3명 모두 기존 처리 기록이 있었고, 별도 인계 5건도 운영 재조회와 일치했다. 가장 최근 구간의 전환 1명은 전년도 납부 이력이 있었다.
- Mac 후보 1.4.9(17)를 빌드·서명하고 `DGKMAAutomation --check`로 기존 안내를 재확인했다. 최초 격리 실행에서 7명의 원문 확인이 보류돼 접근 가능한 읽기 전용 경로로 재검사했다. 기존 계획 8개, 대상 8명 모두 처리 완료, 대기·실패 0명이다. 기존 1:1 안내·초대·입장 각 7명, 환영 게시 2건·멘션 7명을 확인했다. 대화명 변경·발송·초대·게시 시도는 모두 0건이다.
- 종합 상태는 `partial`(종료 2)이다. 보관한 계획에 당시 거래 구분이 미확인된 4건이 남아 있다. 같은 날 별도 일반회계 검토 결과는 미분류 0건이다. 과거 기록으로 현재 미결 수를 추정하지 않는다. 계획·승인·진행·검산·인계 파일 38개의 전후 해시가 같다. 원장 쓰기, 은행 조회, 실제 예약 실행은 하지 않았다.

## 릴리스 검사

[검사 카탈로그](../runbooks/feature-checks.md)에 따라 Replit 개발 Node 20.20.0, npm 10.8.2의 잠금 파일과 프로젝트 설정을 사용했다. 도구는 ESLint 10.14.0, Prettier 3.9.10, TypeScript 5.6.3이었다. 현행 테스트는 세션·접근권, 자격 판정과 사용자 정보 범위를 보호하므로 유지했다. 별도 GitHub 상태 검사는 PR에서 관찰되지 않았다.

- 최초 검사 트리 `fc804ab5eeb3005402704d15f0c1461363e066a8`에서 변경 코드 54개의 ESLint와 CSS 포함 55개의 Prettier, `npm run check`로 앱 타입과 362개 파일의 의존 경계, `npm run check:tests`로 테스트 타입, 역사관 공개 자료를 확인했다. 서버 HTTP 검사 한 건이 고정 분류 목록을 전제했다. [활성 분류 정책](../product/planning-proposal.md)을 근거로 기존 동적 분류 사례의 정상 작성과 세션 작성자를 검증하도록 수정했다. 없는 분류·비활성·전체·부고·경사 거절은 그대로 검사한다.
- 최종 후보에서 달라진 HTTP 검사 파일의 ESLint·Prettier, 테스트 타입과 아래 11개 파일의 회귀 검사를 다시 실행했다. 37건 통과, 실패·건너뜀 0건이다. 앱 소스·도구·설정이 같아 앱 타입·경계와 나머지 파일의 정적 검사 결과를 재사용했다. `npm run build`로 배포 파일을 생성했다.
- 로컬에서 변경 문서 22개의 상대 링크와 Git 공백, Python 4개 파일의 구문, 기장 모듈과 연결 함수 본문, 예약 앱 빌드 스크립트 및 속성 파일을 검사했다. 운영 DB 쓰기와 실계정 QA, 실제 기기에서 수정 후 재확인은 제외했다.

```sh
env -u RUN_DEVELOPMENT_DB_TESTS node --import tsx --test --test-concurrency=2 client/src/app/routing/router.test.ts client/src/features/boards/__tests__/category-policy.test.ts server/tests/route-security.test.ts server/tests/privacy-logging.test.ts server/tests/security-source-contract.test.ts server/modules/identity/member-profile-routes.test.ts server/modules/identity/client-user.test.ts server/modules/dues/admin-payment-routes.test.ts server/modules/dues/membership-status.test.ts server/lib/korea-date.test.ts server/modules/registry/alumni-match.test.ts
```

## 게시 확인

- [PR #84](https://github.com/Raphael-KR/dgkmaWeb/pull/84)의 마지막 커밋 `947cb3d3eca070c24f236e3473a34842ca548b34`과 병합 후보 `793d804fa8c02d4a6b1e43ba09308fb5729c9b04`의 트리는 `06e282c4ee5ae611153b01cb39098942367f1a4f`로 일치했다. Replit의 빌드 입력과 소스 변경이 없는 게시 커밋 `05919b4e90c7c1a2b38fc296c78ef4f54a5b02d3`에서도 같은 트리를 확인했다. 게시 커밋의 부모는 병합 후보다.
- 2026년 12월 13일 15시 42분 42초(KST)에 Replit이 게시 커밋을 남겼고 15시 43분에 [운영 홈페이지](https://dgkma.org/)의 성공을 확인했다. 커넥터가 반환한 deployment ID는 `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`다. 같은 ID가 이전에도 쓰여 게시 중에서 성공으로 바뀐 상태와 실제 배포 파일을 함께 확인했다.
- 비로그인 경로 25개에서 HTTP 200, 대표 주소, Open Graph 주소, 검색 지시와 진입 파일이 일치했다. 회원 전용 API 6개는 모두 401이었다. 운영 JS·CSS 22개가 빌드 결과와 SHA-256 기준으로 일치했다. 진입 파일은 `/assets/index-DMPN7QsR.js`, 해시는 `d03ed18a9cf977d2ae722da5ed9afd5e13221d24508085af338b3705fb18285e`다.
- 성공 확인 후 병합 후보에 [v6.16.0](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.16.0) 태그를 게시했다. 게시 기록과 자동 이전 설정 복원은 앱 산출물에 영향을 주지 않아 다시 배포하지 않는다. 다음 게시에서도 개발 전용 표가 운영 이전 제안에 포함되는지 확인한다.
- 이번 릴리스에서 운영 DB·Secrets·Mac 설치본과 예약은 변경하지 않았다. 설치된 1.4.8은 구 검산 형식만 처리하므로 새 형식으로 예약을 실행하기 전에 앱 교체가 필요하다. 빌드 결과와 서명된 앱, 비공개 원자료, 안내 기록과 검산 파일은 저장소에 넣지 않았다.
