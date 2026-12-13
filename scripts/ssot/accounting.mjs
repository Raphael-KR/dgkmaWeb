import { randomUUID } from "node:crypto";
import { google } from "googleapis";
import { developmentClient } from "../lib/dues-db-preview.mjs";
import { normalizeDuesRows, sheetTime } from "../lib/dues-source.mjs";
import {
  annualSpreadsheetId,
  duesLayout,
  firstLedgerYear,
  resolveAnnualSheet,
  uuidStartYear,
} from "../lib/dues-year-config.mjs";

const text = (value) => String(value ?? "").trim();
const compact = (value) => text(value).replace(/\s/g, "");
const blank = (value) => text(value) === "";
const key = (...parts) => JSON.stringify(parts);
const identity = (tx) => key(tx.bank, tx.at, tx.amount, tx.balance);
const sum = (rows) => rows.reduce((total, row) => total + row.amount, 0);
const index = (rows, identify) => {
  const result = new Map();
  for (const row of rows) {
    const id = identify(row);
    if (!result.has(id)) result.set(id, []);
    result.get(id).push(row);
  }
  return result;
};
const yearOf = (at) => Number(at.slice(0, 4));
const yearNow = () =>
  Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Seoul",
      year: "numeric",
    }).format(),
  );
const won = (value) => {
  const raw = text(value);
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:원)?$/.test(raw)) return null;
  const number = Number(raw.replace(/[,원]/g, ""));
  return Number.isSafeInteger(number) ? number : null;
};
function bank(value) {
  const name = compact(value);
  if (/^(IBK)?기업(은행)?$/i.test(name)) return "기업";
  if (/^토스(뱅크)?$/.test(name)) return "토스";
  if (/^카카오(뱅크)?$/.test(name)) return "카카오";
  return null;
}

function note(group, code, row) {
  const issue = (group[code] ??= { count: 0, sampleRows: [] });
  issue.count++;
  if (row && issue.sampleRows.length < 6) issue.sampleRows.push(row);
}

// Use the actual hyperlinks, including separate links on runs in one cell.
// Never copy display names, query strings, Drive tokens or account numbers.
function evidence(cell, warnings, row) {
  if (!cell) return [];
  const links = [
    cell.hyperlink,
    cell.userEnteredFormat?.textFormat?.link?.uri,
    ...(cell.textFormatRuns ?? []).map((run) => run.format?.link?.uri),
  ];
  const formula = cell.userEnteredValue?.formulaValue;
  const content = text(cell.effectiveValue?.stringValue);
  if (formula) links.push(/^=HYPERLINK\(\s*"([^"]+)"/i.exec(formula)?.[1]);
  if (content.startsWith("https://")) links.push(content);
  const ids = new Set();
  for (const url of new Set(links.filter(Boolean))) {
    try {
      const { protocol, hostname, pathname, searchParams } = new URL(url);
      const id =
        /\/d\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(pathname)?.[1] ??
        (pathname === "/open" ? searchParams.get("id") : null);
      if (
        protocol === "https:" &&
        ["drive.google.com", "docs.google.com"].includes(hostname) &&
        id &&
        /^[A-Za-z0-9_-]+$/.test(id)
      ) {
        ids.add(id);
        continue;
      }
    } catch {
      /* an invalid link is reported by row only */
    }
    note(warnings, "invalidEvidenceLink", row);
  }
  if (!ids.size && (content || formula || cell.effectiveValue?.errorValue))
    note(warnings, "unresolvedEvidence", row);
  return [...ids].sort();
}

async function readBooks() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const secret = process.env.GOOGLE_PRIVATE_KEY;
  if (!email || !secret) throw new Error("sheets-auth");
  const auth = new google.auth.GoogleAuth({
    credentials: { client_email: email, private_key: secret.replace(/\\n/g, "\n") },
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const service = google.sheets({ version: "v4", auth }).spreadsheets;
  const spreadsheetId = annualSpreadsheetId;
  const meta = (
    await service.get({
      spreadsheetId,
      fields: "sheets(properties(sheetId,title,gridProperties(columnCount)))",
    })
  ).data.sheets;
  const books = [];
  const last = yearNow();
  for (let year = firstLedgerYear; year <= last; year++) {
    const book = { year, transactions: [], projections: [], issues: {}, warnings: {}, checks: 0 };
    books.push(book);
    try {
      const sheet = resolveAnnualSheet(meta, year);
      book.sheet = sheet.sheetId;
      book.range = "'" + year + "'!B2:" + (sheet.gridProperties.columnCount >= 15 ? "O" : "N");
    } catch {
      note(book.issues, "missingOrChangedTab");
    }
  }
  const ranges = books.filter((b) => b.range).map((b) => b.range);
  if (!ranges.length) return books;
  ranges.push("'" + duesLayout.title + "'!A1:J");
  // One grid snapshot contains raw serials, amounts, account aliases and all evidence links.
  const data = (
    await service.get({
      spreadsheetId,
      ranges,
      includeGridData: true,
      fields:
        "sheets(properties(sheetId,title),data(startRow,startColumn,rowData(values(" +
        "effectiveValue,hyperlink,textFormatRuns(format(link)),userEnteredFormat(textFormat(link))," +
        "userEnteredValue(formulaValue)))))",
    })
  ).data.sheets;
  const projection = data.find(
    (s) => s.properties.sheetId === duesLayout.sheetId && s.properties.title === duesLayout.title,
  );
  const duesRows = normalizeDuesRows(
    projection.data[0].rowData.map((row) =>
      (row.values ?? []).map(
        ({ effectiveValue: v }) =>
          v?.numberValue ?? v?.stringValue ?? (v?.errorValue ? "#ERROR!" : ""),
      ),
    ),
  );
  const parents = index(
    duesRows.filter((line) => line.parentReceipt),
    (line) => line.parentReceipt,
  );
  const splitFacts = index([...parents.keys()], (parent) =>
    key(parent.occurredAt, parent.amount, parent.balance),
  );
  for (const book of books.filter((b) => b.range)) {
    const sheet = data.find(
      (s) => s.properties.sheetId === book.sheet && s.properties.title === String(book.year),
    );
    const grid = sheet?.data?.[0];
    if (grid?.startRow !== 1 || grid.startColumn !== 1 || !grid.rowData?.length) {
      note(book.issues, "incompleteGrid");
      continue;
    }
    const rows = grid.rowData.map((row) =>
      (row.values ?? []).map(
        ({ effectiveValue: v }) =>
          v?.numberValue ?? v?.stringValue ?? (v?.errorValue ? "#ERROR!" : ""),
      ),
    );
    parseBook(book, rows, grid.rowData);
    for (const tx of book.transactions) {
      const candidates = (splitFacts.get(key(tx.at, tx.amount, tx.balance)) ?? []).filter(
        (parent) => parent.label === tx.label && bank(parent.account) === tx.bank,
      );
      if (candidates.length === 1) tx.groupEvidence = parents.get(candidates[0]);
    }
  }
  checkContinuity(books);
  return books;
}

function parseBook(book, rows, data) {
  const { year, issues, warnings, transactions } = book;
  const header = rows.slice(0, 4).findIndex((row) => compact(row[0]) === "거래일시");
  const headers = (rows[header] ?? []).map(compact);
  const categoryColumn = headers.indexOf("거래구분");
  if (
    !["거래일시", "구분", "거래금액", "거래후잔액"].every((v, i) => headers[i] === v) ||
    ![4, 5].includes(categoryColumn) ||
    headers[9 - categoryColumn] !== "내용" ||
    headers[6] !== "메모" ||
    (year >= uuidStartYear && headers[12] !== "동문UUID")
  ) {
    note(issues, "unrecognizedColumns", 3);
    return;
  }
  const single = rows.slice(0, header).find((row) => compact(row[0]) === "계좌번호");
  let declared = bank(text(single?.[1]).replace(/[\s\d-]+$/, ""));
  if (!declared && [2022, 2023].includes(year) && !headers[7]) {
    declared = "일반계좌@" + book.sheet;
    note(warnings, "provisionalBank");
  }
  const hasBank = headers[7] === "계좌";
  const hasEvidence = headers[13] === "지출증빙";
  const hasUuid = headers[12] === "동문UUID";
  const active = [];
  for (let i = header + 1; i < rows.length; i++) {
    const cells = rows[i],
      row = i + 2;
    const [date, kind, amount, balance] = cells;
    if ([date, kind, amount, balance].every(blank)) continue;
    const category = text(cells[categoryColumn]) || null;
    const gross = won(amount);
    if (
      [kind, category, cells[9 - categoryColumn]].some((v) =>
        /^(전기|차기)?이월(금|수입|지출)?$/.test(compact(v)),
      )
    ) {
      const field = active.length ? "endCarry" : "startCarry";
      if (gross === null || book[field] != null) note(issues, "invalidCarry", row);
      else book[field] = Math.abs(gross);
      continue;
    }
    let at;
    try {
      at = sheetTime(date, row);
    } catch {
      note(issues, "invalidDate", row);
      continue;
    }
    const duesYear =
      category === "회비수입"
        ? Number(/^(\d{4})년도회비$/.exec(compact(cells[6]))?.[1]) || null
        : null;
    if (yearOf(at) !== year) {
      book.projections.push({ row, at, amount: gross, duesYear });
      continue;
    }
    if (gross == null || gross === 0) {
      note(issues, "invalidAmount", row);
      continue;
    }
    const alias = hasBank && !blank(cells[7]) ? bank(cells[7]) : declared;
    const ids = hasEvidence ? evidence(data[i].values?.[13], warnings, row) : [];
    active.push({
      at,
      row,
      kind: compact(kind),
      amount: gross,
      bank: alias,
      balance: won(balance),
      label: text(cells[9 - categoryColumn]),
      category,
      duesYear,
      ids,
      uid: hasUuid ? text(cells[12]).toLowerCase() || null : null,
    });
  }
  // Account-level bank movements have a balance. A split has one movement and
  // several posting lines; detail amounts must add up even for mixed receipts.
  const details = [];
  for (const item of active) {
    if (item.balance == null) {
      details.push(item);
      continue;
    }
    if (!item.bank) note(issues, "missingBank", item.row);
    const split = item.kind === "분개" || item.category === "분개";
    const parts = split ? [] : [{ ...item, ids: [] }];
    transactions.push({ ...item, split, parts, sheet: book.sheet });
  }
  const parents = index(
    transactions.filter((tx) => tx.split),
    (t) => t.at,
  );
  for (const item of details) {
    const candidates = (parents.get(item.at) ?? []).filter(
      (t) => !item.bank || item.bank === t.bank,
    );
    if (candidates.length === 1) candidates[0].parts.push(item);
    else {
      const same = transactions.filter(
        (tx) => !tx.split && tx.at === item.at && (!item.bank || tx.bank === item.bank),
      );
      if (same.length === 1) same[0].parts.push(item);
      else note(issues, "unresolvedDetail", item.row);
    }
  }
  // Older journals sometimes record one deposit as several purposes without
  // an explicit parent. Only the exact balance delta can justify grouping.
  const balances = new Map();
  for (const group of index(transactions, (tx) => key(tx.at, tx.bank)).values()) {
    const tx = group.at(-1);
    const before = balances.get(tx.bank);
    const parts = group.flatMap((t) => t.parts).sort((a, b) => a.row - b.row);
    if (
      before != null &&
      group.every((t) => !t.split) &&
      parts.length > 1 &&
      before + sum(parts) === tx.balance &&
      (parts.length > group.length || group.every((t) => t.balance === tx.balance))
    ) {
      for (const earlier of group.slice(0, -1))
        transactions.splice(transactions.indexOf(earlier), 1);
      tx.amount = sum(parts);
      tx.parts = parts;
      for (const t of group) tx.ids = [...new Set([...tx.ids, ...t.ids])].sort();
      tx.split = true;
    }
    balances.set(tx.bank, tx.balance);
  }
  for (const tx of transactions) {
    if (!tx.parts.length || sum(tx.parts) !== tx.amount) note(issues, "splitMismatch", tx.row);
    for (const part of tx.parts) {
      if (part.category === "회비수입" && (!part.duesYear || part.amount < 0))
        note(warnings, "unresolvedFee", part.row);
      if (!part.category) note(warnings, "uncategorized", part.row);
    }
  }
  if (!transactions.length) note(issues, "noTransactions");
}

function checkContinuity(books) {
  const projected = index(
    books.flatMap((b) => b.transactions.flatMap((t) => t.parts)),
    (p) => key(p.at, p.amount, p.duesYear),
  );
  let previous;
  for (const book of books) {
    const { transactions, issues, warnings } = book;
    for (const row of book.projections) {
      const candidates = projected.get(key(row.at, row.amount, row.duesYear));
      if (!candidates?.length) note(warnings, "unmatchedProjection", row.row);
      else candidates.pop(); // preserve multiplicity, including identical repeated shares
    }
    if (!transactions.length) {
      previous = undefined;
      continue;
    }
    const closing = new Map();
    const openings = new Map();
    for (const [alias, items] of index(transactions, (t) => t.bank)) {
      // A sheet can list bank transactions in reverse order within the same
      // second. Preserve source rows and accept only a unique balance chain.
      for (let i = 1; i < items.length;) {
        let end = i + 1;
        while (end < items.length && items[end].at === items[i].at) end++;
        if (end - i > 1 && items[i].at.length > 10) {
          const rest = items.slice(i, end);
          const ordered = [];
          let running = items[i - 1].balance;
          while (rest.length) {
            const matches = rest.filter((t) => running + t.amount === t.balance);
            if (matches.length !== 1) {
              note(issues, "unresolvedBankOrder", items[i].row);
              break;
            }
            const next = matches[0];
            running = next.balance;
            ordered.push(next);
            rest.splice(rest.indexOf(next), 1);
          }
          if (!rest.length) items.splice(i, ordered.length, ...ordered);
        }
        i = end;
      }
      const first = items[0];
      const opening = first.balance - first.amount;
      openings.set(alias, opening);
      let before = opening;
      let last = "";
      for (const tx of items) {
        if (tx.at < last) note(issues, "outOfOrder", tx.row);
        if (before + tx.amount !== tx.balance) note(issues, "brokenBalance", tx.row);
        before = tx.balance;
        last = tx.at;
        book.checks++;
      }
      closing.set(alias, before);
      if (previous?.has(alias) && previous.get(alias) !== opening)
        note(issues, "accountOpeningMismatch", first.row);
    }
    for (const duplicate of index(transactions, identity).values()) {
      if (duplicate.length > 1) note(issues, "duplicateIdentity", duplicate[0].row);
    }
    const total = (amounts) => [...amounts.values()].reduce((a, b) => a + b, 0);
    if (previous)
      for (const [alias, amount] of previous) {
        // An old anonymous tab is a yearly source, not an additional bank
        // account to add again to the following year's documented carry.
        if (
          !openings.has(alias) &&
          amount !== 0 &&
          !alias.startsWith("일반계좌@") &&
          ![...openings.keys()].some((k) => k?.startsWith("일반계좌@"))
        ) {
          openings.set(alias, amount);
          closing.set(alias, amount);
        }
      }
    if (
      book.year === firstLedgerYear &&
      book.startCarry == null &&
      transactions[0].amount > 0 &&
      transactions[0].balance === transactions[0].amount
    ) {
      book.startCarry = 0;
    }
    if (book.startCarry == null && !previous) note(issues, "missingOpening");
    const declared = book.startCarry ?? (previous && total(previous));
    if (declared != null && total(openings) !== declared) note(issues, "openingTotalMismatch");
    if (previous && declared !== total(previous)) note(issues, "previousClosingMismatch");
    if (book.endCarry != null && total(closing) !== book.endCarry)
      note(issues, "closingTotalMismatch");
    if (declared != null && declared + sum(transactions) !== total(closing))
      note(issues, "netMismatch");
    previous = Object.keys(issues).length ? undefined : closing;
  }
}

const feeLines = (tx) => tx.parts.filter((p) => p.category === "회비수입");
const sameAmounts = (a, b) => JSON.stringify(a.sort()) === JSON.stringify(b.sort());

// Use existing allocation keys to validate the DB's own splits. No personal
// label, account number or UUID goes into the accounting tables or report.
function isReceipt(tx, receipt) {
  const fees = feeLines(tx);
  const closed = yearOf(tx.at) < uuidStartYear;
  const single = tx.bank?.startsWith("일반계좌@");
  // A closed annual journal may list a single group payment. Members
  // are known from the reconciled allocations, not the group label.
  const group =
    closed &&
    fees.length === 1 &&
    receipt.facts.length > 1 &&
    tx.parts.length === 1 &&
    receipt.facts.every((f) => f.year === fees[0].duesYear && f.id != null);
  if (group) {
    // Verify the parent in the same Sheets response, and every child against
    // the saved receipt. The child's account column can be an annotation.
    const expected = tx.groupEvidence;
    if (
      !expected ||
      !sameAmounts(
        expected.map((f) => key(f.occurredAt, f.year, f.amount, f.label, f.account)),
        receipt.facts.map((f) => key(f.at, f.year, f.amount, f.label, f.bank)),
      )
    )
      return false;
  }
  if (single && (!closed || receipt.facts.some((f) => !bank(f.bank) || f.balance !== tx.balance)))
    return false;
  if (
    tx.at.length <= 10 ||
    !fees.length ||
    fees.some((p) => !p.duesYear || p.amount <= 0) ||
    tx.amount !== receipt.gross ||
    sum(fees) !== receipt.amount ||
    tx.at.slice(0, 10) !== receipt.day ||
    (!group && receipt.facts.length !== fees.length) ||
    receipt.facts.some(
      (f) =>
        f.at !== tx.at ||
        (!group && !single && !blank(f.bank) && bank(f.bank) !== tx.bank) ||
        (f.balance != null && f.balance !== tx.balance),
    )
  )
    return false;
  const dbLines = [];
  const payments = new Map(receipt.payments.map((p) => [p.id, p]));
  if (payments.size !== receipt.payments.length || sum(receipt.facts) !== receipt.amount)
    return false;
  for (const fact of receipt.facts) {
    const allocation = payments.get(fact.id);
    if (fact.id == null) {
      if (
        receipt.unallocated !== fact.year ||
        fees.length !== 1 ||
        payments.size ||
        (closed && fact.balance !== tx.balance)
      )
        return false;
    } else if (
      receipt.unallocated != null ||
      !allocation?.uid ||
      allocation.amount !== fact.amount ||
      allocation.year !== fact.year ||
      !payments.delete(fact.id)
    )
      return false;
    if (closed && !fact.label) return false;
    dbLines.push(
      key(
        fact.year,
        fact.amount,
        yearOf(tx.at) >= uuidStartYear ? (allocation?.uid ?? null) : fact.label,
      ),
    );
  }
  return (
    !payments.size &&
    (group ||
      sameAmounts(
        dbLines,
        fees.map((p) =>
          key(p.duesYear, p.amount, yearOf(tx.at) >= uuidStartYear ? p.uid : p.label),
        ),
      ))
  );
}

async function readReceipts(client) {
  const { rows } = await client.query(`
    SELECT r.id, r.received_on::text AS day,r.bank_amount AS gross,r.amount,r.unallocated_year AS unallocated,
      (SELECT jsonb_agg(jsonb_build_object('at',s->'occurredAt','bank',s->'account','balance',s->'balance',
             'amount',s->'amount','year',s->'year','id',s->'allocationKey','label',s->'label'))
         FROM jsonb_array_elements(r.source_rows) s) AS facts,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.dues_allocation_key,'uid',p.user_id,
             'year',p.year,'amount',p.amount))
         FROM public.payments p WHERE p.dues_receipt_id=r.id),'[]') AS payments
    FROM public.dues_receipts r`);
  return rows;
}

async function readStored(client) {
  const { rows } = await client.query(`
    SELECT t.id,t.bank_alias AS bank,t.occurred_on::text ||
      CASE WHEN t.occurred_time IS NULL THEN '' ELSE 'T'||t.occurred_time::text||'+09:00' END AS at,
      t.amount::text,t.balance::text,t.evidence_file_ids AS ids,t.source_sheet_id::text AS sheet,
      l.receipt_id AS receipt,
      (SELECT jsonb_agg(jsonb_build_object('amount',e.amount,'category',e.category,
        'duesYear',e.dues_year,'ids',e.evidence_file_ids) ORDER BY e.line_no)
         FROM public.accounting_entries e WHERE e.transaction_id=t.id) AS parts
    FROM public.accounting_transactions t
    LEFT JOIN public.accounting_receipt_links l ON t.id=l.transaction_id`);
  return rows.map((r) => ({
    ...r,
    amount: Number(r.amount),
    balance: Number(r.balance),
    sheet: Number(r.sheet),
    parts: r.parts ?? [],
  }));
}

function totals(rows) {
  return {
    transactions: rows.length,
    deposits: sum(rows.filter((t) => t.amount > 0)),
    withdrawals: -sum(rows.filter((t) => t.amount < 0)),
    entries: rows.reduce((n, t) => n + t.parts.length, 0),
    net: sum(rows),
    entryTotal: sum(rows.flatMap((t) => t.parts)),
    dues: sum(rows.flatMap(feeLines)),
    evidence: rows.reduce(
      (n, t) => n + t.ids.length + t.parts.reduce((m, p) => m + p.ids.length, 0),
      0,
    ),
  };
}

function composition(tx) {
  return key(
    tx.sheet,
    tx.ids,
    tx.parts.map((p) => [p.amount, p.category, p.duesYear, p.ids]),
  );
}

function reconcile(books, existing, receipts) {
  const byTime = index(receipts, (r) => r.facts[0].at);
  const candidates = new Map();
  for (const book of books) {
    if (!book.warnings.provisionalBank) continue;
    const banks = new Set(
      receipts
        .filter((r) => yearOf(r.day) === book.year)
        .flatMap((r) => r.facts.map((f) => bank(f.bank))),
    );
    if (banks.has(null) || banks.size !== 1) note(book.issues, "ambiguousBank");
  }
  for (const tx of books.flatMap((b) => b.transactions)) {
    if (!feeLines(tx).length) continue;
    const matches = (byTime.get(tx.at) ?? []).filter((r) => isReceipt(tx, r));
    if (matches.length === 1) candidates.set(tx, matches[0].id);
  }
  const byReceipt = index([...candidates.values()], (id) => id);
  const linked = new Map(existing.filter((t) => t.receipt).map((t) => [t.receipt, t.id]));
  const additions = [],
    links = [],
    reports = [];
  for (const book of books) {
    const { year, transactions, checks } = book;
    const issues = structuredClone(book.issues);
    const warnings = structuredClone(book.warnings);
    const actual = existing.filter((tx) => yearOf(tx.at) === year);
    const unmatched = index(actual, identity);
    const newTx = [],
      newLinks = [];
    let confirmed = 0;
    for (const tx of transactions) {
      const stored = unmatched.get(identity(tx)) ?? [];
      if (stored.length > 1) {
        note(issues, "ambiguousStoredTransaction", tx.row);
        continue;
      }
      const prior = stored[0];
      const id = prior?.id ?? randomUUID();
      if (prior) {
        unmatched.delete(identity(tx));
        if (composition(tx) !== composition(prior)) note(issues, "changedEntryOrEvidence", tx.row);
      } else {
        newTx.push({
          id,
          bank_alias: tx.bank,
          occurred_on: tx.at.slice(0, 10),
          occurred_time: tx.at.slice(11, 19) || null,
          amount: tx.amount,
          balance: tx.balance,
          source_sheet_id: tx.sheet,
          source_row: tx.row,
          evidence_file_ids: tx.ids,
          entries: tx.parts.map((p, i) => ({
            transaction_id: id,
            line_no: i + 1,
            source_row: p.row,
            amount: p.amount,
            category: p.category,
            dues_year: p.duesYear,
            evidence_file_ids: p.ids,
          })),
        });
      }
      const receipt = candidates.get(tx);
      if (receipt && byReceipt.get(receipt).length === 1) {
        confirmed++;
        if (
          (prior?.receipt && prior.receipt !== receipt) ||
          (linked.has(receipt) && linked.get(receipt) !== id)
        )
          note(issues, "receiptAlreadyLinked", tx.row);
        else if (!prior?.receipt) newLinks.push({ transaction_id: id, receipt_id: receipt });
      } else if (prior?.receipt) note(issues, "existingLinkMismatch", tx.row);
      else if (feeLines(tx).length) note(warnings, "unconfirmedReceipt", tx.row);
    }
    if (unmatched.size) note(issues, "storedTransactionNotInSource");
    const source = totals(transactions);
    const db = totals(actual);
    const diff = Object.fromEntries(Object.keys(source).map((k) => [k, source[k] - db[k]]));
    const receiptCount = receipts.filter((r) => yearOf(r.day) === year).length;
    const blocked = Object.keys(issues).length > 0;
    if (!blocked) {
      additions.push(...newTx);
      links.push(...newLinks);
    }
    reports.push({
      year,
      blocked,
      source,
      db,
      diff,
      balanceChecks: checks,
      projectedRows: book.projections.length,
      receiptCount,
      identified: confirmed,
      unidentified: receiptCount - confirmed,
      linked: actual.filter((t) => t.receipt).length,
      insertable: blocked ? 0 : newTx.length,
      linkable: blocked ? 0 : newLinks.length,
      issues,
      warnings,
    });
  }
  const covered = new Set(books.map((b) => b.year));
  return {
    additions,
    links,
    reports,
    outsideYears: existing.filter((t) => !covered.has(yearOf(t.at))).length,
    outsideReceipts: receipts.filter((r) => !covered.has(yearOf(r.day))).length,
  };
}

async function insert(client, { additions, links }) {
  if (additions.length) {
    const records = additions.map(({ entries: _entries, ...tx }) => tx);
    await client.query(
      `INSERT INTO public.accounting_transactions
      (id,bank_alias,occurred_on,occurred_time,amount,balance,source_sheet_id,source_row,evidence_file_ids)
      SELECT id,bank_alias,occurred_on,occurred_time,amount,balance,source_sheet_id,source_row,evidence_file_ids
      FROM jsonb_populate_recordset(NULL::public.accounting_transactions,$1::jsonb)`,
      [JSON.stringify(records)],
    );
    await client.query(
      `INSERT INTO public.accounting_entries
      SELECT * FROM jsonb_populate_recordset(NULL::public.accounting_entries,$1::jsonb)`,
      [JSON.stringify(additions.flatMap((t) => t.entries))],
    );
  }
  if (links.length)
    await client.query(
      `INSERT INTO public.accounting_receipt_links(transaction_id,receipt_id)
    SELECT transaction_id,receipt_id FROM jsonb_populate_recordset(NULL::public.accounting_receipt_links,$1::jsonb)`,
      [JSON.stringify(links)],
    );
  await client.query("SET CONSTRAINTS ALL IMMEDIATE");
}

let stage = "arguments";
async function inspect(books, write) {
  stage = "development-target";
  const client = developmentClient({ write });
  try {
    await client.connect();
    await client.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const {
      rows: [target],
    } = await client.query("SELECT current_database() AS db,current_user AS role");
    if (target.db !== "heliumdb" || target.role !== process.env.PGUSER) throw new Error("target");
    stage = "database-comparison";
    if (write) {
      await client.query("LOCK TABLE public.dues_receipts,public.payments IN SHARE MODE");
      await client.query(
        "LOCK TABLE public.accounting_transactions,public.accounting_entries," +
          "public.accounting_receipt_links IN SHARE ROW EXCLUSIVE MODE",
      );
    }
    const plan = reconcile(books, await readStored(client), await readReceipts(client));
    if (write) {
      if (
        plan.reports.some(
          (r) =>
            r.blocked ||
            r.unidentified ||
            r.warnings.unconfirmedReceipt ||
            r.warnings.unmatchedProjection ||
            r.warnings.unresolvedEvidence ||
            r.warnings.invalidEvidenceLink,
        ) ||
        plan.outsideYears ||
        plan.outsideReceipts
      )
        throw new Error("unconfirmed source");
      stage = "insertion";
      await insert(client, plan);
      const checked = reconcile(books, await readStored(client), await readReceipts(client));
      if (
        checked.additions.length ||
        checked.links.length ||
        checked.reports.some(
          (r, i) =>
            !plan.reports[i].blocked &&
            (r.blocked || Object.values(r.diff).some((n) => n !== 0) || r.linked !== r.identified),
        )
      )
        throw new Error("transaction verification");
    }
    await client.query("COMMIT");
    return plan;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

async function main(args) {
  const mode = args[0] ?? "--preview";
  if (args.length > 1 || !["--preview", "--verify", "--apply"].includes(mode))
    throw new Error("arguments");
  // Reject non-development invocations before reading even the external source.
  developmentClient();
  stage = "sheets";
  const books = await readBooks();
  const write = mode === "--apply";
  const first = await inspect(books, write);
  const final = write ? await inspect(books, false) : first;
  const { reports, outsideYears, outsideReceipts } = final;
  const pending =
    reports.some(
      (r) =>
        r.blocked ||
        r.unidentified ||
        r.warnings.unconfirmedReceipt ||
        r.warnings.unresolvedEvidence ||
        r.warnings.invalidEvidenceLink ||
        r.warnings.unmatchedProjection,
    ) ||
    outsideYears ||
    outsideReceipts;
  const remaining = final.additions.length + final.links.length;
  const status =
    pending || (mode !== "--preview" && remaining)
      ? "partial"
      : mode === "--preview"
        ? "preview"
        : "verified";
  console.log(
    JSON.stringify({
      mode: mode.slice(2),
      database: "heliumdb",
      status,
      inserted: write ? first.additions.length : 0,
      linked: write ? first.links.length : 0,
      remaining,
      outsideYears,
      outsideReceipts,
      years: reports,
    }),
  );
  if (status === "partial") process.exitCode = 2;
}

main(process.argv.slice(2)).catch((error) => {
  const code = String(error?.code ?? "");
  console.error(
    JSON.stringify({
      status: "failed",
      stage,
      code: /^[0-9A-Z]{5}$|^[1-5][0-9]{2}$/.test(code) ? code : "unavailable",
      privateFields: "omitted",
    }),
  );
  process.exitCode = 1;
});
