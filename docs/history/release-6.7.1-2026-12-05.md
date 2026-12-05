# 6.7.1 회비 조회와 회계 운영 도구 정비

2026년 12월 5일 17시 11분 KST에 Replit 운영 게시 성공을 확인했다. 사무국 CLI의 회비 전후 비교에 쓰이는 내부 쿼리를 보완했다. 일반 회원 화면과 API가 기존 판정 규칙으로 전체 적격 납부를 조회하는 동작을 유지하므로 PATCH를 올렸다. [릴리스 PR #56](https://github.com/Raphael-KR/dgkmaWeb/pull/56) · [v6.7.1](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.7.1)

## 포함한 변경

- 기장에 따른 권리회원 전환을 대조할 때, 같은 날의 판정에서 이번에 반영한 배분만 선택적으로 제외한다. 공유 조회 함수의 기본 제외 목록은 비어 있다. 웹앱은 기존 `dues_allocation_key`와 납부 원장을 사용한다. [회비 판정 코드](../../server/modules/dues/annual-membership.ts)
- 기업은행 빠른조회에서 동문회 Google Sheets 연결을 찾아 두 장부에 사용한다. 원장 검산을 오전 예약 앱, 지출증빙·미결 대조, 신규 권리회원 안내 준비에 연결했다. 스킬의 동적 모듈 로딩, 실제 계정 확인, 거래·지출증빙 셀 보존과 수동 발송 절차를 검토했다. 일반회계 담당 대화의 식별자는 Mac의 비공개 설정으로 분리했다. [회계 절차](../runbooks/ledger-review.md) · [권리회원 안내 기준](../product/kakaotalk-friend-name-cli-prd.md)
- 12월 4일까지 밴드 게시글을 증분 백업한 뒤 개발과 운영에 추가한 두 글의 검산 기록을 포함했다. [밴드 반영 기록](band-increment-2026-12-05.md)

## 후보와 검사

- 이전 게시 버전은 `v6.7.0`이다. 후보 파일 39개의 로컬·Replit SHA-256 목록 지문은 `5cdfd230603421b3f9b84556eef978980b9ebdd496828242cf55686024e2d22b`로 일치했다. 릴리스 커밋은 `920f5d3a3e8e801fbf46af726c670dbddf707eea`다. 작업용 이미지, 로그와 컴파일 캐시는 로컬에 보존했다.
- Replit 개발의 Node 20.20.0에서 변경 JS·TS 18개에 ESLint와 Prettier를 실행했다. `npm run check`, `npm run check:tests`, `npm run build`가 통과했다. 앱 타입 검사에 모듈 경계 332개 파일이 포함됐다. 빌드에서 `dist`를 생성했다.
- `node --import tsx --test --test-concurrency=1 server/modules/dues/membership-status.test.ts server/modules/dues/admin-payment-routes.test.ts`에서 기존 메모리·loopback 테스트 14건이 통과했다. 등급 경계, 납부 입력, 회원 세션 범위를 보호하는 검사와 실행 조건을 유지했다. 기존 조회와 배분 제외 조회의 SQL 바인딩도 메모리 대역에서 대조했다.
- 변경 문서의 상대 링크 220개와 Git 공백을 확인했다. 스킬에 연결된 기장 스크립트와 실행 예시의 구문, 두 장부의 동문회 연결 선택을 확인했다. Mac에서는 Swift 파일 두 개의 타입, plist 두 개와 빌드 셸 구문을 검사했다. 실제 은행·시트·카카오 동작과 Mac 예약 앱 설치, 실계정 로그인은 이번 검증 범위 밖이다.

## 운영 게시

- 게시 후보 `0e01a3d44d8b8097d44429636b0b975fc418a371`와 Replit 게시 커밋 `46f303460350403109a6b0e70edd582b74512db1`의 tree는 `4da748dbbba018cd3b9df341d7c8930cb0a769c2`로 일치했다. 게시 커밋은 이 후보를 부모로 한다. annotated 태그 `v6.7.1`은 후보 커밋을 가리킨다.
- Replit의 deployment ID `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`에서 새 게시의 `in_progress`와 `success`를 확인했다. 운영의 앱 진입 JS·CSS와 프로필 JS 해시 세 개가 후보 빌드와 일치했다. 운영 프로필 자산에서 `6.7.1`을 확인했다.
- 공개 페이지 다섯 곳의 HTTP 200과 canonical을 확인했다. `/about`은 공개 홈과 같은 대표 주소를 사용한다. 밴드 글 두 곳은 HTTP 200, 회원 등급·초대·납부·관리자 원장·두 글의 본문 API는 비로그인 요청에 모두 401을 반환했다. [운영 홈페이지](https://dgkma.org) · [검사 기준](../runbooks/feature-checks.md)
- 게시 작업은 후보 코드 배포와 확인으로 완료했다. 스키마·운영 레코드와 Secrets에 별도 적용할 변경은 없었다.
