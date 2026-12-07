import type { Express } from "express";
import { ADMIN_DUES_LEDGER_PATH, type DuesLedgerReport } from "@shared/contracts/admin-dues-ledger";
import { pool } from "../../db";
import { graduationClassLabel } from "../../lib/member-labels";
import type { RouteContext } from "../../lib/route-context";
import { getErrorType } from "../../lib/safe-logging";
import { latestLedgerReviewSql } from "./ledger-review";

type PivotTotals = Omit<Extract<DuesLedgerReport, { status: "ready" }>, "status">;

export async function readDuesLedger(): Promise<DuesLedgerReport> {
  const schema = await pool.query<{ installed: boolean; reviews: boolean }>(
    "SELECT to_regclass('public.dues_receipts') IS NOT NULL AS installed, to_regclass('public.dues_source_reviews') IS NOT NULL AS reviews",
  );
  if (!schema.rows[0].installed) return { status: "awaiting_schema" };

  // Each row is either a member allocation or one unallocated receipt. Group
  // payments by their dues year, which can differ from the bank deposit year.
  const totals = await pool.query<PivotTotals>(`
    WITH entries AS (
      SELECT p.year, p.amount, u.id AS member_id,
             CASE WHEN u.id IS NULL THEN '회원 연결 해제'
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
      SELECT r.unallocated_year, r.amount, NULL::uuid, '미배분'
      FROM public.dues_receipts r WHERE r.unallocated_year IS NOT NULL
    ), payer_totals AS (
      SELECT year, payer AS label, count(*) AS count, sum(amount) AS amount
      FROM entries GROUP BY year, payer
    ), years AS (
      SELECT year, sum(count) AS count, sum(amount) AS amount,
             jsonb_agg(jsonb_build_object('label', label, 'count', count, 'amount', amount)
                       ORDER BY label) AS payers
      FROM payer_totals GROUP BY year
    ), member_years AS (
      SELECT member_id, CASE WHEN member_id IS NULL THEN payer END AS unassigned_label,
             year, sum(amount) AS amount, count(*) AS count
      FROM entries GROUP BY member_id, unassigned_label, year
    ), member_totals AS (
      SELECT member_id, unassigned_label, jsonb_object_agg(year, amount) AS amounts,
             jsonb_object_agg(year, count) AS counts, sum(amount) AS total, sum(count) AS count
      FROM member_years GROUP BY member_id, unassigned_label
    ), members AS (
      SELECT m.member_id, coalesce(m.unassigned_label, nullif(btrim(u.alumni_name), ''),
                                   '명부 성명 미등록') AS label,
             u.generation, m.unassigned_label IS NOT NULL AS unassigned,
             m.amounts, m.counts, m.total, m.count
      FROM member_totals m LEFT JOIN public.users u ON u.id = m.member_id
    )
    SELECT ${schema.rows[0].reviews ? `(${latestLedgerReviewSql("(now() AT TIME ZONE 'Asia/Seoul')::date")})` : "NULL::text"} AS "ledgerVerifiedThrough",
           coalesce((SELECT jsonb_agg(years ORDER BY year DESC) FROM years), '[]'::jsonb) AS years,
           coalesce((SELECT jsonb_agg(to_jsonb(members) - 'member_id'
                                      ORDER BY unassigned, label, generation, member_id)
                     FROM members), '[]'::jsonb) AS members
  `);
  const { years, members, ledgerVerifiedThrough } = totals.rows[0];
  return {
    status: "ready",
    years,
    ledgerVerifiedThrough,
    members: members.map((member) => ({
      ...member,
      generation: graduationClassLabel(member.generation) ?? member.generation,
    })),
  };
}

export function registerAdminDuesLedgerRoute(app: Express, { requireAdmin }: RouteContext): void {
  app.get(ADMIN_DUES_LEDGER_PATH, requireAdmin, async (_req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      res.json(await readDuesLedger());
    } catch (error) {
      console.error("Admin dues ledger read failed", { errorType: getErrorType(error) });
      res.status(500).json({ message: "회비수입 집계를 불러오지 못했습니다." });
    }
  });
}
