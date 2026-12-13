// Retired bootstrap entry point. Do not open a database or load credentials.
console.error(
  "통합주소록의 명부 일괄 덮어쓰기는 종료했습니다. users.id 기준 명부 등록·정정은 docs/runbooks/database-operations.md를 확인하세요.",
);
process.exitCode = 1;
