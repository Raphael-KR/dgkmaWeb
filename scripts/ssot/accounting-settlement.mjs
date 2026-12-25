import { check, fields, journal, uuid } from "./accounting-input.mjs";

// The first annual pivot is the accounting report. Other pivots can summarize
// a different dues year. Read the header and source rather than assuming J3.
const value = (cell) => cell.effectiveValue?.stringValue ?? cell.effectiveValue?.numberValue ?? "";
const label = (v) => String(v ?? "").trim();
const integer = (v) => Number.isSafeInteger(v);
const header = ["구분", "거래구분", "건수", "거래금액 합계"];
const directions = ["수입", "지출"];
const total = () => ({ count: 0, amount: 0 });
const same = (a, n, won) => a && a.count === n && a.amount === won;
const add = (group, amount) => {
  group.count++;
  group.amount += amount;
};

export function reconcileSettlement(book, raw, note) {
  const { issues } = book;
  const grid = raw.map((r) => (r.values ?? []).map(value));
  const first = grid.findIndex((r) => label(r[0]) === "거래일시");
  if (first < 0) return;
  const col = grid[first].findIndex(
    (v, i) => i >= 8 && header.every((s, j) => label(grid[first][i + j]) === s),
  );
  const source = raw[first].values?.[col]?.pivotTable?.source;
  if (
    !source ||
    source.sheetId !== book.sheet ||
    source.startRowIndex !== first ||
    source.startColumnIndex !== 1 ||
    source.endColumnIndex < 8 ||
    !integer(source.endRowIndex)
  ) {
    note(issues, "unverifiedSettlementRange", first + 1);
    return;
  }
  const result = {
    income: total(),
    expense: total(),
    transfers: total(),
    reversals: total(),
    carry: total(),
    net: 0,
    pivot: null,
    checksum: null,
    groups: 0,
  };
  book.settlement = result;
  const buckets = new Map();
  for (const line of [...book.transactions.flatMap((tx) => tx.parts), ...book.carryLines]) {
    const { kind, amount, row, category } = line;
    if (kind === "통장이전") {
      add(result.transfers, amount);
      continue;
    }
    if (category === "승인 후 전액취소") {
      add(result.reversals, amount);
      continue;
    }
    if (!directions.includes(kind)) {
      if (!line.carry || kind !== "이월") note(issues, "unknownEntryDirection", row);
      continue;
    }
    if (row > source.endRowIndex) note(issues, "outsideSettlementRange", row);
    if (line.carry) add(result.carry, amount);
    else add(kind === "수입" ? result.income : result.expense, amount);
    const id = JSON.stringify([kind, label(category)]);
    if (!buckets.has(id)) buckets.set(id, total());
    add(buckets.get(id), amount);
  }
  result.groups = buckets.size;
  if (result.transfers.amount !== 0) note(issues, "transferNet");
  if (result.reversals.amount !== 0) note(issues, "reversalNet");
  result.net = result.income.amount + result.expense.amount;
  if (book.opening == null || book.closing - book.opening !== result.net) {
    note(issues, "settlementNetMismatch");
  }
  const grand = total();
  let direction = "",
    subtotal = total();
  for (let i = first + 1; i < grid.length; i++) {
    const [name, category, count, amount] = grid[i].slice(col, col + 4);
    const current = label(name);
    if (current === "총계") {
      result.pivot = {
        count: integer(count) ? count : null,
        amount: integer(amount) ? amount : null,
      };
      if (
        direction ||
        buckets.size ||
        !same(grand, count, amount) ||
        amount !== result.net + result.carry.amount ||
        count !== result.income.count + result.expense.count + result.carry.count
      ) {
        note(issues, "settlementGrandTotal", i + 1);
      }
      break;
    }
    if (directions.includes(current)) {
      if (direction) note(issues, "missingSubtotal", i + 1);
      direction = current;
      subtotal = total();
    } else if (direction && current === direction + " 총계") {
      if (!same(subtotal, count, amount)) note(issues, "settlementSubtotal", i + 1);
      direction = "";
      continue;
    } else if (!direction || current) {
      note(issues, "unrecognizedSettlementRow", i + 1);
      break;
    }
    const id = JSON.stringify([direction, label(category)]);
    if (!same(buckets.get(id), count, amount)) note(issues, "settlementCategory", i + 1);
    if (!integer(count) || !integer(amount)) break;
    buckets.delete(id);
    subtotal.count += count;
    subtotal.amount += amount;
    grand.count += count;
    grand.amount += amount;
  }
  if (!result.pivot) note(issues, "missingSettlementTotal");
  const checksum = grid[0]?.findIndex((v, i) => i >= 8 && label(v) === "체크썸");
  if (checksum >= 0) {
    const amount = grid[0][checksum + 1];
    if (integer(amount)) result.checksum = amount;
    if (!integer(amount) || amount !== result.net) note(issues, "settlementChecksum", 1);
  } else if (book.requiresChecksum) note(issues, "missingChecksum", 1);
}

// Keep the source pivot unchanged. Only a clerk's explicit, balanced pairs
// enter this read-only reconciliation. No label or amount is a matching key.
export async function reviewSettlement(client, review) {
  fields(review, ["year", "opening", "closing", "refunds", "returns"]);
  const { year, opening, closing, refunds, returns } = review;
  check(
    integer(year) &&
      year >= 1900 &&
      year <= 9999 &&
      integer(opening) &&
      integer(closing) &&
      Array.isArray(refunds) &&
      Array.isArray(returns),
    "settlement_input",
  );
  const { rows } = await client.query(
    `SELECT t.id,t.bank_alias AS bank,t.amount AS gross,
       t.occurred_on::text || ' ' || t.occurred_time::text AS at,
       e.line_no AS line,e.amount,e.entry_kind AS kind,e.category,e.pending_code,
       e.refund_transaction_id IS NOT NULL AS linked,
       EXISTS (SELECT 1 FROM public.accounting_entries r
         WHERE (r.refund_transaction_id,r.refund_line_no)=(e.transaction_id,e.line_no)) AS refunded,
       l.transaction_id IS NOT NULL AS dues
     FROM public.accounting_transactions t
     LEFT JOIN public.accounting_entries e ON e.transaction_id=t.id
     LEFT JOIN public.accounting_receipt_links l ON l.transaction_id=t.id
     WHERE t.occurred_on >= make_date($1,1,1) AND t.occurred_on < make_date($1+1,1,1)
     ORDER BY t.id,e.line_no`,
    [year],
  );
  const ledger = new Map();
  let income = 0,
    expense = 0,
    transfers = 0,
    reversals = 0;
  check(rows.length, "empty_year");
  for (const row of rows) {
    const amount = Number(row.amount);
    check(row.line && integer(amount) && row.pending_code !== "refund", "unresolved_entry");
    if (!ledger.has(row.id))
      ledger.set(row.id, {
        id: row.id,
        bank: row.bank,
        at: row.at,
        amount: Number(row.gross),
        lines: new Map(),
        sum: 0,
        linked: false,
      });
    const tx = ledger.get(row.id);
    tx.lines.set(row.line, { ...row, amount });
    tx.sum += amount;
    tx.linked ||= row.linked;
    if (row.kind === "통장이전") transfers += amount;
    else if (row.category === "승인 후 전액취소") reversals += amount;
    else if (row.kind === "수입") income += amount;
    else if (row.kind === "지출") expense -= amount;
    else check(false, "unknown_direction");
  }
  for (const tx of ledger.values()) check(integer(tx.sum) && tx.sum === tx.amount, "split_total");
  const net = income - expense;
  check(
    transfers === 0 &&
      reversals === 0 &&
      integer(income) &&
      integer(expense) &&
      opening + net === closing,
    "settlement_balance",
  );
  const used = new Set();
  function take(ref, kind) {
    fields(ref, ["transactionId", "line"]);
    const tx = ledger.get(ref.transactionId);
    const entry = tx?.lines.get(ref.line);
    check(
      uuid(ref.transactionId) &&
        entry &&
        entry.kind === kind &&
        !entry.pending_code &&
        !entry.dues &&
        !tx.linked &&
        !["승인 후 전액취소", "회비수입"].includes(entry.category) &&
        (kind === "수입" ? entry.amount > 0 && tx.amount > 0 : entry.amount < 0 && tx.amount < 0),
      "settlement_target",
    );
    check(!used.has(entry), "duplicate_adjustment");
    used.add(entry);
    return { tx, entry };
  }
  const incoming = new Map();
  const payments = new Set();
  const mistaken = (entry) => /오입금|착오/.test(entry.category);
  let refundAmount = 0,
    returnAmount = 0;
  for (const item of refunds) {
    fields(item, ["transactionId", "line", "parts"]);
    const { transactionId, line, parts } = item;
    const { tx, entry } = take({ transactionId, line }, "수입");
    check(!mistaken(entry), "refund_target");
    check(Array.isArray(parts) && parts.length, "refund_parts");
    const entries = parts.map((part) => {
      fields(part, ["amount", "refundOf", "evidence"]);
      const origin = ledger.get(part.refundOf?.transactionId);
      const payment = origin?.lines.get(part.refundOf.line);
      check(
        payment &&
          origin.amount < 0 &&
          payment.kind === "지출" &&
          payment.amount < 0 &&
          !payment.pending_code &&
          !payment.dues &&
          !mistaken(payment) &&
          payment.category !== "승인 후 전액취소",
        "refund_target",
      );
      payments.add(payment);
      return { ...part, kind: "지출" };
    });
    const split = journal({ amount: entry.amount }, { entries });
    if (!incoming.has(tx.id)) incoming.set(tx.id, { tx, next: { entries: [] } });
    incoming.get(tx.id).next.entries.push(...split.entries);
    refundAmount += entry.amount;
  }
  for (const pair of returns) {
    fields(pair, ["deposit", "returned"]);
    const a = take(pair.deposit, "수입");
    const b = take(pair.returned, "지출");
    check(!b.entry.refunded && !payments.has(b.entry), "duplicate_adjustment");
    check(
      a.tx.at &&
        b.tx.at &&
        a.tx.at <= b.tx.at &&
        a.entry.amount === -b.entry.amount &&
        mistaken(a.entry) &&
        mistaken(b.entry),
      "return_pair",
    );
    returnAmount += a.entry.amount;
  }
  const adjustment = refundAmount + returnAmount;
  const adjusted = { income: income - adjustment, expense: expense - adjustment };
  check(integer(adjustment) && adjusted.income - adjusted.expense === net, "settlement_balance");
  return {
    year,
    opening,
    closing,
    net,
    book: { income, expense },
    adjusted,
    refundDeposits: incoming.size,
    refundAmount,
    returnPairs: returns.length,
    returnAmount,
    items: [...incoming.values()],
  };
}
