# 부고 작성 기준과 구현 위치

제품 정책은 [경조사 입력·등록](../product/planning-proposal.md#경조사-입력과-등록)과 [부고·결혼·개원 문안](../product/planning-proposal.md#부고결혼개원-문안)을 따른다. 경사 작성 기준은 [프로젝트 경사 스킬](../../.agents/skills/dgkma-celebration-writer/SKILL.md)에 있다.

## 현재 작성 경로

- [관리자 직접 작성](admin-direct-notices.md)은 학적·명부 일치 없이 제목과 본문을 붙여넣거나 생성 결과를 편집하고 확인한 미리보기대로 게시한다. 아래 자동 생성 규칙은 직접 작성의 필수 입력이 아니다.
- 자동 생성 입력은 짧은 텍스트·공개 링크이며 상세 필드 폼은 사용하지 않는다. 누락·충돌한 사실만 질문하고 작성자가 미리보기 확인 후 게시한다.
- 사실 JSON은 `posts.event_data`, 생성 본문은 `posts.content`의 Tiptap JSONB로 구분한다. 회원 신원·등급·본인/관리자 대리 등록은 서버가 판단한다.
- 호칭은 동문·회원·권리회원이며 정회원은 회원으로 정규화한다. 없는 날짜·관계·계좌·연락처를 추측하지 않는다. 본인상은 대상 동문과 고인을 일치시키고 유가족 연락처를 사용한다. 명예회장 직함이 명시되면 제목과 본문 머리말에 `본회 이름 명예회장님(학적, 회원 유형) 관계상`을 사용한다.
- 공개 수집은 [공통 수집기](../../server/integrations/public-sources/notice-collector.ts), 자연어 해석은 [서버 추출](../../server/modules/events/notice-extraction.ts), 정규화·문안은 [렌더러](../../server/modules/events/notice-rendering.ts)를 사용한다.
- 부고 원본 스킬에서 가져온 Python 생성·형식 코드는 [저장소 작성기](../../server/modules/events/writer/README.md)에 포함돼 있다. Replit은 Mac의 스킬 경로에 의존하지 않는다. 원본 CLI의 외부 URL 조회를 앱 서버의 공개 주소 검사 대신 사용하지 않는다.
- 웹서비스 산출물은 홈페이지 게시문이다. 카카오톡·문자 발송 기능이나 전송 승인을 뜻하지 않는다.

## 상주 선택형 계좌

6.18.0부터 [원문 읽기](../../server/modules/events/event-source-reader.ts)에 다큐다 부고 한 건과 작성자가 확인한 대상 상주 한 명을 함께 전달한다. 서버의 기존 모듈을 Replit 프로젝트 루트에서 `node --import tsx --input-type=module`로 불러올 수 있다. 아래 변수에는 공개 원부고 URL과 확정 성명을 메모리에서 넘긴다. 링크·이름·계좌·응답 원문을 명령행 인자나 로그로 출력하지 않는다.

```js
import { readEventSources } from "./server/modules/events/event-source-reader.ts";
const result = await readEventSources(url, { targetMourner: name }, AbortSignal.timeout(60000), "obituary");
const source = result.sources[0];
```

이 호출은 초안을 만들거나 수정하지 않는다. 다큐다 원문의 공개 HTML에서 상주별 선택 정보를 읽으며 원문 스크립트·발송·복사 기능을 실행하지 않는다. DB 규칙 저장과 AI 호출은 필요 없다. `source.status`는 원문을 읽은 결과이고 `source.accountStatus`는 아래와 같이 별개로 판정한다.

| 계좌 상태 | 처리 |
|---|---|
| `matched` | 한 건의 원문에서 대상·선택 항목·예금주가 일치했다. `result.obituaryAccount`의 `bank`, `number`, `holder`를 함께 사용한다. 공개 범위는 별도 확인한다. |
| `needs_confirmation` | 대상 누락·불일치·중복 등의 사유를 해소한 후 재조회한다. 다른 상주를 선택하지 않는다. |
| `unregistered` | 원문이 계좌 미등록을 명시한 경우에만 사용한다. |
| `unsupported` | 지원하지 않는 링크·선택 구조다. 수집기 개선 대상으로 남긴다. |
| `failed` | 해당 원문을 정상적으로 읽지 못했다. 접근·만료·응답 오류를 확인한다. |
| 상태 없음 | 이 판정을 적용하지 않은 출처다. 계좌 부재를 의미하지 않는다. |

자동 작성과 정정에서는 원문 링크와 함께 `대상 상주: 성명`을 별도 줄로 지정할 수 있다. 신규 생성은 `eventData.sources`, 정정 미리보기는 `sources`에서 출처별 결과를 확인한다. [관리자 직접 작성](admin-direct-notices.md)의 미리보기와 저장은 링크 수집을 실행하지 않는다. 수집을 먼저 마치고 검증한 문안만 사용한다.

## 부고 링크와 사무국 안내

- [전환 기준](../product/event-desk-transition-plan.md#5-승인한-개선-기준-9건)에 따라 명시적으로 생략한 향년을 추측해 넣지 않는다. 배우자상은 동문과 고인의 관계가 확인된 때만 쓴다. 연락처는 공개를 허용한 명의와 번호를 함께 확인하고, 명부 정정과 구분한다.
- 단톡과 장문에는 조문 제한을 그대로 전달하고, 단문에 조건을 담기 어려우면 장문을 권한다. 본인상 문의처는 유가족이며 고인을 멘션하지 않는다. 원부고에 댓글 기능이 있다고 단정하지 않는다. 홈페이지에서 아직 표현할 수 없는 예외는 시안과 실제 게시 가능 여부를 구분한다.

- 홈페이지 본문의 유가족·장례식장 위치 안내에는 원부고 주소만 쓴다. 원부고가 없으면 안내 줄을 생략한다.
- 사무국은 카카오톡·문자에 게시를 확인한 해당 부고 글 주소(`https://dgkma.org/p/<글 번호>`)를 우선 사용한다. 게시글 주소가 없으면 원부고 주소를 쓰고, 둘 다 없으면 링크를 생략한다. 과거 밴드 이관 글의 출처는 보존한다.
- 홈페이지 글은 회원 전용이다. 전회원 안내에는 링크를 열지 않아도 회원명·관계·빈소·발인·문의처를 알 수 있는 장문 문자를 사용한다. 단문은 회원용 요약에 쓴다.
- [사무국 부고 안내 절차](../product/pre-migration-database-design.md#사무국-부고-안내-절차)에 따라 상주가 허용한 항목과 채널을 확인한다. 실제 게시와 발송에는 해당 대상과 최종 문안에 대한 승인이 필요하다.
