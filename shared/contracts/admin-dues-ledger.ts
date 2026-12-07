export const ADMIN_DUES_LEDGER_PATH = "/api/admin/dues/ledger";

type PayerTotal = { label: string; count: number; amount: number };
type YearTotal = { year: number; count: number; amount: number; payers: PayerTotal[] };
type MemberTotal = {
  label: string;
  generation: string | null;
  unassigned: boolean;
  amounts: Record<string, number>;
  counts: Record<string, number>;
  total: number;
  count: number;
};

export type DuesLedgerReport =
  | { status: "awaiting_schema" }
  | {
      status: "ready";
      years: YearTotal[];
      members: MemberTotal[];
      ledgerVerifiedThrough: string | null;
    };
