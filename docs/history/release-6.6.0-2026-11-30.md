# 6.6.0 운영 회비 원장과 권리회원 자동 판정

2026년 11월 30일 01:33 KST에 Replit 게시 성공을 확인했다. 사무국 회비 기장이 운영 홈페이지의 회원별 납부 이력과 당일 권리 판정에 반영되는 기능을 제공해 MINOR를 올렸다. [릴리스 PR #51](https://github.com/Raphael-KR/dgkmaWeb/pull/51) · [배포 소스 v6.6.0](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.6.0)

## 운영 DB 대조

구글 회비수입원장과 개발 DB를 대조하고, 운영 대상 `neondb`에서 빈 원장과 대상 회원 UUID를 확인했다. 직책·기간 검증과 탈퇴 시 개인 근거를 정리하는 함수·트리거 두 쌍을 먼저 적용했다. 자료 반영은 별도 트랜잭션으로 처리했다. [운영 절차](../runbooks/database-operations.md#회비-원장의-운영-반영)

| 운영 검증 항목 | 결과 |
|---|---:|
| 실입금 / 개인 배분 | 1,351건 / 1,915건 |
| 연도별 요율 / 직책 / 자료 확인 근거 | 7건 / 225건 / 226건 |
| 운영으로 복사한 고정 등급 | 0건 |
| 회원·귀속연도별 납부액·횟수 차이 | 0건 |
| 같은 기준일에 대조한 동문 / 납부·등급 차이 | 3,461명 / 0명 |
| 새 연결에서 재검산한 신규 / 정정 원입금 | 0건 / 0건 |

검산한 마지막 입금일은 11월 29일이다. 미배분 입금은 원장에 보존했다. 입회 근거가 부족한 사례에는 ‘등급 확인 필요’를 표시한다. 카탈로그 조회 SQL을 두 환경에서 읽기 전용으로 실행했다. 각각 테이블 18개, 열 175개, 제약 91개, 인덱스 39개, 시퀀스 12개, 트리거 4개, 루틴 5개였다. 두 보호 함수와 트리거의 정의도 일치했다. [DB 스키마](../reference/database-schema.md)

## 개발 검사와 운영 확인

- Replit 개발 워크스페이스의 Node 20.20.0, npm 10.8.2에서 변경 JS/TS에 ESLint와 Prettier를 적용하고 `npm run check`, `npm run check:tests`, `npm run build`를 통과했다. 초기 보호 SQL은 개발에서 사용한 정의를 재사용했다.
- `node --import tsx --test --test-concurrency=1`로 기존 회비 API·회원 등급·경조사·계약·모듈 구성·접근 권한·로그 보호 검사를 실행했다. 검사 파일은 `server/modules/dues/{membership-status,admin-payment-routes}.test.ts`, `server/modules/events/notice-edit.test.ts`, `shared/contracts/parity.test.ts`, `server/tests/{module-composition,route-security,privacy-logging}.test.ts`다. 10일·11일 경계와 양쪽 환경의 같은 등급 조회 경로를 확인했다.
- 운영에서 쓰던 고정 연회비 판정과 월말 명단 의존을 제거했다. 과거 검토 자료의 저장 구조와 기존 일반 납부의 본인 조회는 보존했다. 실계정 로그인 QA는 보류했다.
- 게시 커넥터의 상태가 pending, building, running, promoting, success로 전환됐다. 커넥터가 반환한 deployment ID는 `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`로 직전과 같았다. 새 게시 커밋 `592b0baa44344fba4367692a9335b8e0c4232bdf`의 부모는 배포 후보 `68c61ceca0fc31baa1f491a853a1ed81432dd0ae`이며 두 tree는 `4c200caf848e3c630fddbb8f9101e459b812c13c`로 일치한다.
- 운영 `/`, `/about`, `/about/intro`, `/about/dues`에서 HTTP 200과 canonical을 확인했다. 본인 등급, 카카오 권리회원 초대, 본인 납부 내역, 관리자 원장 API는 비로그인 요청에 모두 HTTP 401을 반환했다. 배포 진입 JS·CSS 및 홈·프로필·등급·관리자 자산 7개가 Replit 빌드의 SHA-256과 일치했고 운영 프로필 자산에서 6.6.0을 확인했다.
