import type { Client } from "pg";
import { koreaCalendarDay } from "@shared/domain/korea-date";

type VerifiedReceipt = { receivedOn: string; sourceRows: { occurredAt?: string }[] };

// The source parser normalizes bank times to whole seconds in Korea. A date without a
// time on the last day makes the order of that day's deposits unknowable.
export function lastVerifiedDeposit(receipts: readonly VerifiedReceipt[]): string {
  const day = receipts.reduce((last, r) => (r.receivedOn > last ? r.receivedOn : last), "");
  if (!day) throw new Error("검산할 회비 입금이 없습니다.");
  let last = day;
  for (const r of receipts) {
    if (r.receivedOn !== day) continue;
    if (!r.sourceRows.length) return day;
    for (const { occurredAt } of r.sourceRows) {
      if (!occurredAt || occurredAt === day) return day;
      if (
        !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+09:00$/.test(occurredAt) ||
        occurredAt.slice(0, 10) !== day
      ) {
        throw new Error("원장의 입금 날짜와 시각을 확인하세요.");
      }
      if (occurredAt > last) last = occurredAt;
    }
  }
  return last;
}

// The JSON field read also serves older databases which only recorded the day.
export function latestLedgerReviewSql(
  asOf: "$1::date" | "$2::date" | "(now() AT TIME ZONE 'Asia/Seoul')::date",
) {
  return `SELECT to_char(r.data_through,'YYYY-MM-DD') ||
          coalesce('T' || (to_jsonb(r)->>'data_through_time') || '+09:00','')
    FROM public.dues_source_reviews r
    WHERE r.kind='ledger' AND r.confirmed AND r.member_id IS NULL AND r.reviewed_on <= ${asOf}
    ORDER BY r.data_through DESC, r.reviewed_on DESC, r.id DESC LIMIT 1`;
}

export async function readLedgerReview(db: Client, on = koreaCalendarDay()) {
  const {
    rows: [row],
  } = await db.query<{ through: string | null }>(
    `SELECT (${latestLedgerReviewSql("$1::date")}) AS through`,
    [on],
  );
  return row.through;
}

// Call inside the same transaction that checked all receipts and member allocations.
export async function recordVerifiedLedgerReview(db: Client, through: string) {
  const on = koreaCalendarDay();
  const day = through.slice(0, 10);
  const time = through.length === 10 ? null : through.slice(11, 19);
  if (day > on) throw new Error("검산 범위에 미래 입금이 있습니다.");
  await db.query("SELECT pg_advisory_xact_lock(627031126)");
  const previous = await readLedgerReview(db, on);
  if (previous === through) return;
  if (previous && previous.slice(0, 10) > day)
    throw new Error("대조한 입금일이 이미 기록한 검산 범위보다 앞섭니다.");
  await db.query(
    `INSERT INTO public.dues_source_reviews
       (year,reviewed_on,data_through,data_through_time,kind,member_id,confirmed,source)
     VALUES (extract(year FROM $2::date)::int,$1::date,$2::date,$3::time,'ledger',NULL,true,$4)
     ON CONFLICT (year,reviewed_on,kind,member_id) DO UPDATE
     SET data_through=excluded.data_through, data_through_time=excluded.data_through_time,
         confirmed=true, source=excluded.source`,
    [on, day, time, "회비수입 원장·연도별 및 회원별 피벗 대조"],
  );
}

export async function hasLedgerReviewTime(db: Client): Promise<boolean> {
  const {
    rows: [row],
  } = await db.query<{ installed: boolean }>(
    `SELECT EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public'
      AND table_name='dues_source_reviews' AND column_name='data_through_time') AS installed`,
  );
  return row.installed;
}
