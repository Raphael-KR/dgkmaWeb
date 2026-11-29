# 6.5.0 릴리스

2026년 11월 29일 회원 프로필 수정, 본인 회비 내역, 관리자 회원별 연간 회비 집계를 운영 홈페이지에 게시했다. 기존 회원 접근을 유지하면서 회원·관리자 기능을 추가해 MINOR를 올렸다. 제품·DB·Replit·검사 기준 문서는 현행 정책과 절차를 안내하도록 정리했다. [PR #49](https://github.com/Raphael-KR/dgkmaWeb/pull/49) · [변경 이력](../../CHANGELOG.md)

## Replit 개발 환경에서 검사한 후보

프로젝트 변경 116개 파일을 검토했다. Replit에서 검사한 소스와 GitHub `main`의 배포 커밋 `4ef4e6ff177f6ebe9c3fcfa84199aec31185412a`는 같은 Git tree `2170825fbca1a227d6f8515217c07bb50773a1f6`였다. 패키지와 lockfile의 버전은 모두 `6.5.0`이었다. 로컬의 개인 증빙 이미지 한 장은 커밋에서 제외했다.

| 검사 | 결과 |
|---|---|
| 앱·테스트 타입과 모듈 경계 | `npm run check`, `npm run check:tests` 통과. 앱 소스 330개 경계 확인 |
| 변경 코드·스킬 | 변경 소스 43개 ESLint·Prettier, 회계 스킬 JavaScript 5개 구문 검사, 변경 스킬 4개 형식 검사 통과 |
| 회원·회비·가입·권한·개인정보 회귀 | 아래 14개 파일에서 98개 통과, 실패·건너뜀 0개 |
| 배포 산출물·문서 | `npm run build`, `git diff --check` 통과. 배포 후보 Markdown 162개에서 상대 링크와 문서 내 참조 1,139개 확인 |

```sh
node --import tsx --test --test-concurrency=2 \
  client/src/features/admin/__tests__/admin-pending-registration-contract.test.ts \
  server/integrations/kakao/kakao-oauth-config.test.ts \
  server/lib/korea-date.test.ts \
  server/modules/dues/admin-payment-routes.test.ts \
  server/modules/dues/membership-status.test.ts \
  server/modules/events/notice-edit.test.ts \
  server/modules/identity/account-deletion-routes.test.ts \
  server/modules/identity/client-user.test.ts \
  server/modules/identity/kakao-oauth-routes.test.ts \
  server/modules/identity/member-profile-routes.test.ts \
  shared/contracts/parity.test.ts \
  server/tests/module-composition.test.ts \
  server/tests/route-security.test.ts \
  server/tests/privacy-logging.test.ts
```

운영 권리회원 판정의 49,999원·50,000원 경계를 같은 검사에서 확인했다. 다른 연도·회비 외 항목·대기·원장 임시 배분은 운영 판정 합계에서 제외된다. 개발의 연도별 판정과 유예, 회원 본인의 납부 조회 권한, 관리자 집계와 카카오 개발 설정을 변경 영향에 따라 검사했다. 실제 은행·시트 쓰기와 실계정 로그인은 검사 범위에서 제외했다. [검사 카탈로그](../runbooks/feature-checks.md)

## 승인된 운영 DB 변경

Replit Publishing이 제안한 SQL 13문을 검토하고 20:26 KST에 게시를 승인했다. 네 테이블 생성, 고유 인덱스 하나, 외래 키 여덟 개 추가로 구성되며 기본 키·고유·검사 제약은 테이블 정의에 포함됐다. 개발 데이터 복사 옵션은 꺼 둔 상태였다. 새 읽기 전용 연결에서 다음 건수를 대조했다.

| 운영 자료 | 게시 전 | 게시 후 |
|---|---:|---:|
| 동문 (`users`) | 3,461 | 3,461 |
| 게시글 | 6,838 | 6,838 |
| 댓글·답글 | 5,365 | 5,365 |
| 가입 심사 | 1 | 1 |
| 납부·회비 입금 원장 | 각 0 | 각 0 |
| `dues_rates`, `dues_member_roles`, `dues_source_reviews`, `dues_decisions` | 테이블 없음 | 각 0 |

개발·운영 catalog에서 각각 테이블 18개, 컬럼 175개, 제약 91개, 인덱스 39개, 시퀀스 12개를 확인했다. 직책 근거·기간 검증 및 탈퇴 시 판정 근거 정리용 트리거 2개와 대응 함수는 개발에만 있다. 운영 권리회원 판정은 당해 연회비 납부 완료액 합계 5만 원 기준을 유지한다. 회계 자료와 연도별 자격의 운영 이전은 별도 작업이다. [DB 스키마 기준서](../reference/database-schema.md#연도별-회비-자격)

## 게시와 운영 확인

Replit에서 빌드와 실행을 거쳐 20:41 KST에 `success`를 확인했다. 배포 ID는 `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`다. Replit이 생성한 게시 커밋 `4d531e9a26f5178f556c45cf67e7d527af07102e`의 부모는 배포 커밋이며 두 tree는 일치한다. 운영 확인 후 배포 커밋에 태그 `v6.5.0`을 게시했다.

- 운영 `/`, `/about`, `/about/intro`에서 HTTP 200을 확인했다. 앞의 두 페이지는 공개홈 `/`을, 소개 페이지는 `/about/intro`를 canonical로 지정한다.
- 비로그인 요청에 본인 등급·납부 내역·관리자 회비 원장 API가 모두 HTTP 401을 반환했다.
- 진입 JavaScript·CSS, 홈·프로필·회원 등급·명부·관리자·카카오 콜백 자산 8개의 SHA-256이 Replit 후보 빌드와 일치했다. 운영 프로필 자산의 버전도 `6.5.0`이었다.
- 게시 후 릴리스 기록과 운영 DB 기준을 반영한 Markdown 163개의 내부 링크 1,147개를 확인했고 끊어진 참조는 0개였다.
