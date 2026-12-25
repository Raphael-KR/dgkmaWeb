import type { Express } from "express";
import { ADMIN_DUES_LEDGER_PATH, type DuesLedgerReport } from "@shared/contracts/admin-dues-ledger";
import { pool } from "../../db";
import { graduationClassLabel } from "../../lib/member-labels";
import type { RouteContext } from "../../lib/route-context";
import { getErrorType } from "../../lib/safe-logging";
import { adminDuesLedgerSql } from "./admin-ledger-query";

type PivotTotals = Omit<Extract<DuesLedgerReport, { status: "ready" }>, "status">;

export async function readDuesLedger(): Promise<DuesLedgerReport> {
  const schema = await pool.query<{ installed: boolean; reviews: boolean }>(
    "SELECT to_regclass('public.dues_receipts') IS NOT NULL AS installed, to_regclass('public.dues_source_reviews') IS NOT NULL AS reviews",
  );
  if (!schema.rows[0].installed) return { status: "awaiting_schema" };

  const totals = await pool.query<PivotTotals>(adminDuesLedgerSql(schema.rows[0].reviews));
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
