# 6.15.0 계정·명부 이력과 개인정보 수집·이용 재동의

## 후보와 변경 범위

기준은 v6.14.0, 작업 시작 main은 `6783645`다. 계정 이력과 동의 개편, 운영 도구와 개장 점검 문서를 함께 검토한다. 기존 사용자·이력과 과거 동의 문안은 보존한다. 회칙 태그는 유지한다. 사용자 계정에 가상의 동의 시각이나 가입일을 만들지 않는다.

## 검사 기준

- [격리 검사와 미리보기](account-change-history-2026-12-12.md#12월-13일-격리-검증과-운영-미리보기)를 거친다. 실제 전환은 기존 앱의 쓰기를 중지하고 운영 SQL과 서버를 함께 적용한다.
- [검사 카탈로그](../runbooks/feature-checks.md)의 변경 파일 ESLint·Prettier, 앱과 테스트 타입, 의존 경계, 빌드, 변경 문서 링크와 Git 공백 검사를 사용한다. 계정·권한·카카오 로그인·심사·탈퇴는 응답 대역으로 확인한다.
- 운영에서 실회원 자료를 만드는 시험, 실제 동의 대행, 백업 실행과 복구는 이번 릴리스 검사에 포함하지 않는다.

## 변경과 검사 결과

[PR #81](https://github.com/Raphael-KR/dgkmaWeb/pull/81)은 64개 파일을 운영 권한·백업, 계정 변경 이력, 개인정보 문안, 개장 점검, 버전의 다섯 커밋으로 나눴다. 개발·운영 DB의 로그인 정보를 분리하고 업무 전용 도구가 관리용 URL을 대신 쓰던 경로를 없앴다. 종전 동의문은 동의 당시 내용을 확인할 수 있도록 남겼다. 고정 필드만 추적하던 로직을 공통 기록 함수로 바꾸고 회원에게 보여 줄 항목 목록은 조회에 사용한다. 이전 이력은 원문이나 사유를 만들지 않고 그대로 보존한다.

2026년 12월 13일 KST Replit 개발의 Node 20.20.0과 npm 10.8.2에서 검사했다. 변경 경로와 파일별 SHA-256을 정렬해 계산한 목록 해시는 `1fb7d7f1322f6fad1ea7e1c2e891cb48de2b17e7cfb109961ac55e6405c74be7`이다. 검사한 작업 사본의 Git 트리와 병합된 후보 트리가 같아 병합 후 같은 검사를 반복하지 않았다.

- `git diff --check`, 문서 상대경로, 변경 코드 31개 파일의 ESLint·Prettier, `npm run check`(355개 앱 파일 경계 포함), `npm run check:tests` 및 `npm run build` 통과. 백업 도구는 원본의 문법·권한·호출 경로를 검토했다.
- HTTP는 로컬 루프백, 카카오와 저장소는 대역을 사용했다. 본인·관리자 권한, 요청의 개인정보 기록 방지, 가입·심사·프로필·탈퇴, 개발 DB 대상 제한과 카카오 동의 결과를 검사했다. 12개 파일의 95건이 통과했다.
- 가상 회원을 사용하는 계정 테스트 파일은 별도 프로세스에서 실행했다. 사유 입력과 격리 DB 두 검사 모두 통과했다. 생성한 스키마는 제거했고 실제 회원·이력 건수와 이력 시퀀스에 변동이 없었다. 카카오 실계정 가입·탈퇴나 동의 대행을 하지 않았다.

```bash
env -u RUN_DEVELOPMENT_DB_TESTS node --import tsx --test --test-concurrency=2 server/tests/{privacy-logging,security-source-contract,development-db-target,route-security}.test.ts server/modules/registry/admin-pending-rejection-routes.test.ts server/modules/identity/{kakao-oauth-routes,member-profile-routes,account-deletion-routes,client-user}.test.ts client/src/features/admin/__tests__/admin-pending-registration-contract.test.ts server/integrations/kakao/{kakao-registration-consent,kakao-oauth-config}.test.ts
RUN_DEVELOPMENT_DB_TESTS=1 node --import tsx --test --test-concurrency=1 server/modules/registry/managed-account-database.test.ts
```

기존 앱을 일시 중지하고 [DB 전환과 검증](account-change-history-2026-12-12.md#12월-13일-격리-검증과-운영-미리보기)을 수행했다. Replit이 운영 정정 사유 제약을 개발의 옛 정의로 바꾸는 SQL을 제안해 해당 게시 요청을 취소했다. 승인 후 개발의 사유 제약과 기록 함수를 검증한 정의로 교체했다. 별도 코드 전용 설정을 준비한 [PR #82](https://github.com/Raphael-KR/dgkmaWeb/pull/82)는 병합 없이 닫았다. 자동 DB 검토는 유지했고 Replit Secrets를 변경하지 않았다.

## 운영 게시와 카카오싱크 확인

2026년 12월 13일 KST에 게시했다. 개발 미리보기 서버를 재시작하고 새 동의 태그로 로그인 요청이 시작되는지 확인했다. 운영은 Replit Autoscale에서 같은 후보를 빌드하고 승격했다.

| 구분 | 확인 결과 |
|---|---|
| [v6.15.0](https://github.com/Raphael-KR/dgkmaWeb/tree/v6.15.0) 배포 후보 | `72210027a7a6daea334229c7ed22d26e6c35db44` |
| 후보와 게시 커밋의 공통 트리 | `2390948efd33f0f141b15db9869d513a020a5e83` |
| Replit 게시 커밋 | `27869ab54e8dc577a1c82d2a867b302b02812e2c` · 배포 후보의 직접 후속 커밋, 07시 57분 43초 |
| Replit 활성 배포 | `c80fe105` · 프로비저닝, 보안 검사, 빌드, 번들, 승격 모두 성공 |
| 커넥터 | `eb4a4e6a-1633-4882-8ee8-c1e1b9313e8b` · 기존 연결에서 07시 57분 50초에 성공 상태 확인 |
| 진입 파일 | `index-BDpVjrUg.js` · SHA-256 `cce4dd82357b185552aa20142f49f27ff071cfd16c8f085d603c8e723254ccde` |

- 운영 HTML 경로 23개의 HTTP 응답, 대표 주소, OG 주소, 검색 지시와 진입 파일을 확인했다. 6개 보호 API는 비로그인 요청을 모두 401로 거절했다. 본인 이력과 명부는 캐시 저장도 차단했다. JS·CSS 파일 11개는 개발 빌드와 SHA-256이 일치했다.
- 첫 대조에서는 `/about`의 대표 주소와 두 동의문의 전체 파일 해시가 달랐다. [대표 주소 규칙](../../shared/site.ts)에 따라 `/about`은 홈페이지 루트로 확인했다. 12월 7일과 13일 동의문은 Replit이 닫는 body 태그 앞에 자동 삽입한 분석 스크립트 한 개씩만 제외하고 원본과 바이트 단위로 일치했다. 이 조건으로 재검사한 결과 오류는 0건이었다.
- [카카오 동의항목 심사 가이드](../runbooks/kakao-consent-review-guide.md#가입용-서비스-약관)에 따라 개발과 운영에서 회칙 약관을 유지하고 개인정보 약관 `dgkma_member_privacy_20261213`을 활성화했다. 12월 7일 약관은 비활성 상태다. 두 앱 미리보기에서 필수 서비스 약관 두 건을 확인했다. 운영 로그인 시작은 카카오로 302 응답했고 운영 콜백과 회칙·개인정보 태그가 일치했다. 실제 회원의 재동의 여부는 확인하지 않았다.
- 이번 범위에서 기존 UI·CSS·이벤트 연결이나 보호 검사를 삭제하거나 완화하지 않았다. 연관된 회원·계정 경로와 트리거를 집중 검사했다. 회원 대상 메시지, 실제 카카오 동의, 실계정 로그인, 백업·복원, 회비 반영은 실행하지 않았다.
- Replit의 별도 자동 게시 이력 `74249ad`는 개발 저장소의 `archive/replit-agent-v6.15.0-20261213` 태그와 `refs/replit/agent-ledger`로 확인했다. 중단한 PR #82의 설정 커밋 `9dae972`는 로컬 전용 Git 번들에 보존하고 무결성을 확인했다. 게시 이력과 문서만 추가하는 후속 병합으로 다시 배포하거나 태그를 옮기지 않는다.
