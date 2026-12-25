import { latestLedgerReviewSql } from "./ledger-review";

// Both tables use the same snapshot. Allocation labels are for reconciliation,
// never membership keys. A receipt without allocations has no member identity.
export function adminDuesLedgerSql(reviews: boolean) {
  return `
    WITH entries AS (
      SELECT p.year, p.amount, u.id AS member_id,
             CASE WHEN u.id IS NULL THEN 'detached' ELSE 'member' END AS kind,
             CASE WHEN u.id IS NULL THEN '회원 연결 해제'
                  WHEN btrim(src.item->>'label') IN ('성명불상', '회원 연결 해제')
                    THEN coalesce(nullif(btrim(u.alumni_name), ''), '원장 표기 없음')
                  ELSE coalesce(nullif(src.item->>'label', ''), '원장 표기 없음') END AS payer
      FROM public.payments p
      JOIN public.dues_receipts r ON r.id = p.dues_receipt_id
      LEFT JOIN public.users u ON u.id = p.user_id
        AND u.alumni_status NOT IN ('동문회 탈퇴자', '사망')
      LEFT JOIN LATERAL (
        SELECT item FROM jsonb_array_elements(r.source_rows) AS src_row(item)
        WHERE (item->>'allocationKey')::uuid = p.dues_allocation_key
        LIMIT 1
      ) src ON true
      WHERE p.status = 'ledger_staged'
      UNION ALL
      SELECT r.unallocated_year, r.amount, NULL::uuid, 'unallocated', '성명불상'
      FROM public.dues_receipts r
      WHERE r.unallocated_year IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.payments p WHERE p.dues_receipt_id = r.id)
    ), payer_totals AS (
      SELECT year, kind, payer AS label, count(*) AS count, sum(amount) AS amount
      FROM entries GROUP BY year, kind, payer
    ), member_years AS (
      SELECT member_id, year, sum(amount) AS amount, count(*) AS count
      FROM entries WHERE member_id IS NOT NULL GROUP BY member_id, year
    ), yearly_members AS (
      SELECT year, count(*) AS payers, sum(amount) AS amount, sum(count) AS payments
      FROM member_years GROUP BY year
    ), years AS (
      SELECT p.year, sum(p.count) AS count, sum(p.amount) AS amount,
             coalesce(m.payers, 0) AS "payerCount", coalesce(m.amount, 0) AS "memberAmount",
             coalesce(m.payments, 0) AS "memberPaymentCount",
             jsonb_agg(to_jsonb(p) - 'year' ORDER BY p.kind <> 'member', p.label) AS payers
      FROM payer_totals p LEFT JOIN yearly_members m ON m.year = p.year
      GROUP BY p.year, m.payers, m.amount, m.payments
    ), member_totals AS (
      SELECT member_id, jsonb_object_agg(year, amount) AS amounts,
             jsonb_object_agg(year, count) AS counts, sum(amount) AS total, sum(count) AS count
      FROM member_years GROUP BY member_id
    ), members AS (
      SELECT m.member_id, coalesce(nullif(btrim(u.alumni_name), ''), '명부 성명 미등록') AS label,
             u.generation, m.amounts, m.counts, m.total, m.count
      FROM member_totals m JOIN public.users u ON u.id = m.member_id
    )
    SELECT ${reviews ? `(${latestLedgerReviewSql("(now() AT TIME ZONE 'Asia/Seoul')::date")})` : "NULL::text"} AS "ledgerVerifiedThrough",
           coalesce((SELECT jsonb_agg(years ORDER BY year DESC) FROM years), '[]'::jsonb) AS years,
           coalesce((SELECT jsonb_agg(to_jsonb(members) - 'member_id'
                                      ORDER BY label, generation, member_id)
                     FROM members), '[]'::jsonb) AS members
  `;
}
