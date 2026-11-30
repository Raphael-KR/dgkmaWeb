# 6.7.0 동문 UUID 기준 권리회원 판정

2026년 11월 30일 10시 57분 KST에 운영 게시 성공을 확인했다. 전체 동문 UUID와 그해 회비를 연결해 판정 대상을 확대했으므로 MINOR를 올렸다. [릴리스 PR #53](https://github.com/Raphael-KR/dgkmaWeb/pull/53) · [배포 소스 v6.7.0](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.7.0)

## 회원 기간과 회비

2026년까지 등재된 동문은 졸업일을, 2027년부터 신규 등재되는 동문은 최초 가입 승인일을 최초 입회일로 인정한다. 기존 명부에서 졸업일이 비어 있는 3명의 정확한 최초 입회일은 미상으로 유지했고, 세 사람의 회비는 각자의 UUID로 판정했다. 탈퇴 후의 새 회원 기간은 재입회 승인일부터 시작한다. [회비 판정 기준](../product/annual-dues-database-design.md)

홈·내 정보, 권리회원 단체방, 경조사 호칭은 같은 판정 함수를 사용한다. 해당 함수의 기준일 명단 조회와 개발 CLI의 고정 명단 등록 옵션을 제거했다. 직책·명예회원 출처, 원장 검산 범위, 과거 판정 기록과 회원 API 계약은 보존했다. 운영 DB와 Secrets는 변경하지 않았다.

## 개발·운영 원장 대조

11월 29일 입금까지 기장된 자료를 기준으로 `node scripts/sync-dues-development.mjs --production --initial-evidence --verify`를 읽기 전용으로 실행했다. 시트 원입금 1,351건, 개인 배분 1,915건을 대조했고 신규·정정 및 회원·귀속연도별 납부액·횟수 차이는 0건이었다.

| 11월 30일 판정 | 개발 | 운영 |
|---|---:|---:|
| 권리회원 | 179명 | 179명 |
| 일반회원 | 3,282명 | 3,282명 |
| 등급 확인 필요 | 0명 | 0명 |
| 전체 | 3,461명 | 3,461명 |

회원 UUID별 판정 차이는 0건이었다. 기존에 입회 근거 확인이 필요했던 두 회원도 각각의 입금일부터 권리회원으로 판정됐다.

## 후보 검사와 실제 게시

- 로컬과 Replit 개발의 후보 파일 14개가 SHA-256으로 일치했다. 변경 문서의 상대 링크 189개와 Git 공백 검사를 확인했다.
- Replit에서 변경 JS·TS 5개에 ESLint와 Prettier를 실행하고 `npm run check`, `npm run check:tests`, `npm run build`를 통과했다. 타입 검사는 모듈 경계 332개 앱 파일을 포함했다.
- 회원 기간·월납 기한·회비 API·경조사 표시·접근권한·공유 계약을 검사했다. `node --import tsx --test --test-concurrency=1`에 `server/modules/dues/membership-status.test.ts`, `server/modules/dues/admin-payment-routes.test.ts`, `server/modules/events/notice-edit.test.ts`, `server/tests/route-security.test.ts`, `shared/contracts/parity.test.ts`를 지정했다. 기존 시험 대역으로 40건이 통과했다. 고정 명단 전제의 단언은 날짜·금액 기준으로 바꾸었고, 10일·11일 경계, 연도 전환과 재입회 검사를 유지했다.
- Replit 커넥터가 반환한 deployment ID는 `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b`로 직전과 같았다. 새 게시 요청에서 `pending → building → running → promoting → success`를 확인했다. 게시 커밋 `596154df479da26585564fa9eae66510f68937ee`의 부모는 배포 후보 `1652468edb8dc928a187f2152d88be634c3a2334`이며 두 tree는 `28ff3071f0cfb677c894e032004026cc371122f0`으로 일치한다.
- 운영의 공개 홈, 동문회 홈, 소개, 회비 안내, 회원관리 및 회계 규정이 HTTP 200과 예상 canonical을 반환했다. 비로그인 등급·단체방 초대·본인 납부 내역·관리자 원장 요청은 모두 401이었다. 운영 진입 JS·CSS, 홈, 프로필, 회원 등급 표시, 관리자 및 통계 자산 7개의 SHA-256이 후보 빌드와 일치했고 실제 프로필 자산에서 6.7.0을 확인했다. 실계정 로그인 QA는 보류했다.
