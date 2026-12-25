import type { Express } from "express";
import {
  accountingLedgerPath,
  ledgerPageSize,
  type LedgerMonths,
  type LedgerPage,
} from "@shared/contracts/accounting-ledger";
import { pool } from "../../db";
import { requireAuthenticated } from "../../middleware/auth";

// Use the official term and the member UUID. A group label, former office,
// annual dues rate, or site administrator flag cannot authorize a ledger read.
export const ledgerOfficersSql = `
  SELECT DISTINCT a.member_id
    FROM public.officer_appointments AS a
    JOIN public.officer_appointments AS president
      ON president.is_current_term AND president.holds_office AND president.term = a.term
    CROSS JOIN (SELECT (now() AT TIME ZONE 'Asia/Seoul')::date AS today) d
   WHERE a.holds_office AND a.member_id IS NOT NULL
     AND a.position IN ('회장','수석부회장','부회장','부회장(부산지부장)','감사')
     AND (a.dues_from IS NULL OR a.dues_from <= d.today)
     AND (a.dues_through IS NULL OR a.dues_through >= d.today)
     AND (a.start_year IS NULL OR a.start_year <= extract(year FROM d.today))
     AND (a.end_year IS NULL OR a.end_year >= extract(year FROM d.today))`;

// Repeat the check in the same statement as each read, including page changes.
const allowed = `
  current_database() = 'heliumdb' AND EXISTS (
    SELECT 1 FROM public.users u JOIN (${ledgerOfficersSql}) s ON s.member_id = u.id
    WHERE u.id = $1::uuid AND u.is_verified IS TRUE AND u.alumni_status = '가입 완료'
  )`;

export const ledgerMonthsSql = `
  SELECT ARRAY(
    SELECT DISTINCT to_char(occurred_on, 'YYYY-MM') AS month
    FROM public.accounting_transactions ORDER BY month DESC
  ) AS months WHERE ${allowed}`;

export const ledgerPageSql = `
  WITH selected AS MATERIALIZED (
    SELECT t.id, t.occurred_on, t.occurred_time, t.source_row, t.bank_alias, t.amount, t.balance, t.evidence_file_ids
    FROM public.accounting_transactions t
    WHERE t.occurred_on >= $2::date AND t.occurred_on < $2::date + interval '1 month'
      AND ${allowed}
  ), page AS (
    SELECT * FROM selected
    ORDER BY occurred_on DESC, occurred_time DESC NULLS LAST, source_row DESC, id DESC
    LIMIT $3 OFFSET $4
  ), legacy AS (
    -- The old ledger identifies its sole account by a sheet key. Display a
    -- bank name only if its linked receipts agree, never the key or raw text.
    SELECT t.bank_alias
    FROM public.accounting_transactions t
    JOIN public.accounting_receipt_links l ON l.transaction_id=t.id
    JOIN public.dues_receipts r ON r.id=l.receipt_id
    WHERE t.bank_alias LIKE '일반계좌@%' AND t.bank_alias IN (SELECT bank_alias FROM page)
    GROUP BY t.bank_alias
    HAVING bool_and(regexp_replace(coalesce(r.source_rows->0->>'account',''),'[[:space:]]','','g')
                    IN ('카카오','카카오뱅크'))
  )
  SELECT (SELECT count(*)::int FROM selected) AS total, COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'date',t.occurred_on, 'time',t.occurred_time,
      'bank', CASE WHEN t.bank_alias IN (SELECT bank_alias FROM legacy) THEN '카카오뱅크'
                   ELSE split_part(t.bank_alias, '@', 1) END,
      'amount',t.amount, 'balance',t.balance, 'description',n.description,
      'memo',n.memo, 'evidence',t.evidence_file_ids,
      'entries', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'line',e.line_no, 'kind',e.entry_kind, 'category',e.category,
          'amount',e.amount, 'duesYear',e.dues_year, 'description',p.description,
          'memo',p.memo, 'evidence',e.evidence_file_ids
        ) ORDER BY e.line_no)
        FROM public.accounting_entries e
        LEFT JOIN public.accounting_office_notes p USING (transaction_id, line_no)
        WHERE e.transaction_id=t.id
      ),'[]'::jsonb),
      'changes', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'at',to_char(h.changed_at AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD HH24:MI:SS'),
          'line',h.line_no, 'reason',h.reason,
          'fields',ARRAY(
            SELECT k FROM unnest(ARRAY['amount','category','dues_year','entry_kind','evidence_file_ids']) k
            WHERE h.before_values->k IS DISTINCT FROM h.after_values->k
          )
        ) ORDER BY h.changed_at DESC, h.id DESC)
        FROM public.accounting_entry_history h WHERE h.transaction_id=t.id
      ),'[]'::jsonb)
    ) ORDER BY t.occurred_on DESC, t.occurred_time DESC NULLS LAST, t.source_row DESC, t.id DESC)
    FROM page t LEFT JOIN public.accounting_office_notes n ON n.transaction_id=t.id AND n.line_no IS NULL
  ),'[]'::jsonb) AS transactions WHERE ${allowed}`;

export function registerAccountingLedger(app: Express) {
  app.get(accountingLedgerPath, requireAuthenticated, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const { month, page } = req.query;
    const listMonths = Object.keys(req.query).length === 0;
    if (
      !listMonths &&
      (Object.keys(req.query).length !== 2 ||
        typeof month !== "string" ||
        !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month) ||
        typeof page !== "string" ||
        !/^[1-9]\d{0,4}$/.test(page))
    ) {
      return res.status(400).json({ message: "조회할 월과 페이지를 확인해 주세요." });
    }
    // Phase 6 has no production cutover. Fail closed even if a new schema is published.
    const denied = () =>
      listMonths
        ? res.json({ months: [] })
        : res.status(403).json({ message: "일반회계 열람 권한이 없습니다." });
    if (process.env.REPLIT_DEPLOYMENT === "1" || process.env.PGDATABASE !== "heliumdb")
      return denied();
    const viewer = req.session.userId;
    try {
      const result = listMonths
        ? await pool.query<LedgerMonths>(ledgerMonthsSql, [viewer])
        : await pool.query<LedgerPage>(ledgerPageSql, [
            viewer,
            month + "-01",
            ledgerPageSize,
            (Number(page) - 1) * ledgerPageSize,
          ]);
      return result.rows.length ? res.json(result.rows[0]) : denied();
    } catch {
      return res.status(500).json({ message: "일반회계 장부를 불러오지 못했습니다." });
    }
  });
}
