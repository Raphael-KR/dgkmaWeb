// Retired bootstrap entry point. Do not open a database or load credentials.
console.error(
  "옛 명부의 정수 ID 변환는 종료했습니다. users.id 기준 명부 등록·정정은 docs/runbooks/database-operations.md를 확인하세요.",
);
process.exitCode = 1;
