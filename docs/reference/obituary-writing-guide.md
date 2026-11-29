# 부고 작성 기준과 구현 위치

제품 정책은 [경조사 입력·등록](../product/planning-proposal.md#경조사-입력과-등록)과 [부고·결혼·개원 문안](../product/planning-proposal.md#부고결혼개원-문안)을 따른다. 경사 작성 기준은 [프로젝트 경사 스킬](../../.agents/skills/dgkma-celebration-writer/SKILL.md)에 있다.

## 현재 작성 경로

- 입력은 짧은 텍스트·공개 링크이며 상세 필드 폼은 사용하지 않는다. 누락·충돌한 사실만 질문하고 작성자가 미리보기 확인 후 게시한다.
- 사실 JSON은 `posts.event_data`, 생성 본문은 `posts.content`의 Tiptap JSONB로 구분한다. 회원 신원·등급·본인/관리자 대리 등록은 서버가 판단한다.
- 호칭은 동문·회원·권리회원이며 정회원은 회원으로 정규화한다. 없는 날짜·관계·계좌·연락처를 추측하지 않는다. 본인상은 대상 동문과 고인을 일치시키고 유가족 연락처를 사용한다. 명예회장 직함이 명시되면 제목과 본문 머리말에 `본회 이름 명예회장님(학적, 회원 유형) 관계상`을 사용한다.
- 공개 수집은 [공통 수집기](../../server/integrations/public-sources/notice-collector.ts), 자연어 해석은 [서버 추출](../../server/modules/events/notice-extraction.ts), 정규화·문안은 [렌더러](../../server/modules/events/notice-rendering.ts)를 사용한다.
- 부고 원본 스킬에서 가져온 Python 생성·형식 코드는 [저장소 작성기](../../server/modules/events/writer/README.md)에 포함돼 있다. Replit은 Mac의 스킬 경로에 의존하지 않는다. 원본 CLI의 외부 URL 조회를 앱 서버의 공개 주소 검사 대신 사용하지 않는다.
- 웹서비스 산출물은 홈페이지 게시문이다. 카카오톡·문자 발송 기능이나 전송 승인을 뜻하지 않는다.
