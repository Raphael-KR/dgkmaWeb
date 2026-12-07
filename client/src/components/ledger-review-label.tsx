import { formatKoreanCalendarDate } from "@shared/domain/korea-date";

export function LedgerReviewTime({ through }: { through: string }) {
  const [date, clock] = through.split("T");
  return (
    <time dateTime={through}>
      {formatKoreanCalendarDate(date)}
      {clock && ` ${clock.slice(0, 8)}`}
    </time>
  );
}

export function LedgerReviewLabel({ through }: { through: string | null }) {
  if (!through) return <p className="text-sm text-muted-foreground">회비 원장 검산 기록 없음</p>;
  return (
    <p className="text-sm text-muted-foreground">
      회비 원장 · <LedgerReviewTime through={through} /> 입금까지 검산 완료
      {through.includes("T") && " (한국 시간)"}
    </p>
  );
}
