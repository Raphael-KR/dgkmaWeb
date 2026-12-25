export const accountingLedgerPath = "/api/accounting/ledger";
export const ledgerPageSize = 25;

export type LedgerMonths = { months: string[] };

type Note = {
  description: string | null;
  memo: string | null;
  evidence: string[];
};

type LedgerEntry = Note & {
  line: number;
  kind: string;
  category: string | null;
  amount: number;
  duesYear: number | null;
};

export type LedgerTransaction = Note & {
  date: string;
  time: string | null;
  bank: string;
  amount: number;
  balance: number;
  entries: LedgerEntry[];
  changes: {
    at: string;
    line: number | null;
    reason: string;
    fields: string[];
  }[];
};

export type LedgerPage = { total: number; transactions: LedgerTransaction[] };
