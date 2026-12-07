export function LedgerReviewLabel({ through }: { through: string | null }) {
  if (!through) return <p className="text-sm text-muted-foreground">회비 원장 검산 기록 없음</p>;
  const [date, clock] = through.split("T");
  const [year, month, day] = date.split("-").map(Number);
  return (
    <p className="text-sm text-muted-foreground">
      회비 원장 ·{" "}
      <time dateTime={through}>
        {year}년 {month}월 {day}일{clock && ` ${clock.slice(0, 8)}`}
      </time>{" "}
      입금까지 검산 완료{clock && " (한국 시간)"}
    </p>
  );
}
