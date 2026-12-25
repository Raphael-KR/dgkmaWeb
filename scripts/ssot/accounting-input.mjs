import { createHash } from "node:crypto";
import { evidence } from "../lib/ledger-dues-evidence.mjs";

export class PostingError extends Error {}
export function check(ok, code) {
  if (!ok) throw new PostingError(code);
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, canonical(value[k])]),
  );
}
export const digest = (data) =>
  createHash("sha256")
    .update(JSON.stringify(canonical(data)))
    .digest("hex");
export const uuid = (id) =>
  typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
export const key = (row) => JSON.stringify([row.at, row.amount, row.balance]);
const won = Number.isSafeInteger;
const year = (n) => Number.isInteger(n) && n >= 1900 && n <= 9999;
const text = (v, max = 2048) => typeof v === "string" && v.length <= max && !v.includes("\0");
const code = (s) => text(s, 64) && /^[a-zA-Z가-힣][a-zA-Z가-힣\d_.-]*$/.test(s);
export function fields(value, names) {
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => names.includes(k)),
    "unexpected_field",
  );
}
export const point = (row) => {
  const { at, amount, balance, reference = null } = row ?? {};
  check(
    typeof at === "string" &&
      /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(at) &&
      Number.isFinite(Date.parse(at.replace(" ", "T") + "Z")) &&
      new Date(at.replace(" ", "T") + "Z").toISOString().slice(0, 19).replace("T", " ") === at &&
      won(amount) &&
      amount !== 0 &&
      won(balance) &&
      (reference === null || (text(reference, 100) && reference.trim() !== "")),
    "invalid_point",
  );
  return { at, amount, balance, reference };
};

function files(ids) {
  check(
    Array.isArray(ids) &&
      ids.every((id) => text(id, 200) && /^[\w-]+$/.test(id)) &&
      new Set(ids).size === ids.length,
    "invalid_evidence",
  );
  return [...ids].sort();
}
function normalizeLine(line, index, old) {
  fields(line, [
    "line",
    "kind",
    "amount",
    "category",
    "duesYear",
    "evidence",
    "content",
    "memo",
    "pending",
    "refundOf",
  ]);
  const row = {
    line: index + 1,
    category: null,
    duesYear: null,
    evidence: [],
    content: null,
    memo: null,
    pending: null,
    refundOf: null,
    ...old,
    ...line,
  };
  check(
    row.line === index + 1 &&
      won(row.amount) &&
      row.amount !== 0 &&
      ["수입", "지출", "통장이전"].includes(row.kind),
    "invalid_entry",
  );
  check(
    [row.content, row.memo].every((s) => s === null || text(s)),
    "invalid_office_text",
  );
  row.content ||= null;
  row.memo ||= null;
  check(
    !row.category ||
      (text(row.category, 80) &&
        row.category.trim() === row.category &&
        !/[\p{Cc}<>@]|\d{7}/u.test(row.category)),
    "invalid_category",
  );
  row.category ||= null;
  if (!row.category && !row.pending) row.pending = "category";
  check(
    [
      null,
      "category",
      "purpose",
      "evidence",
      "refund",
      "allocation",
      "year",
      "counterparty",
    ].includes(row.pending),
    "invalid_pending",
  );
  if (row.category === "회비수입") {
    check(row.kind === "수입" && row.amount > 0 && year(row.duesYear), "dues_year_needed");
  } else check(row.duesYear == null, "unexpected_year");
  if (row.refundOf !== null) {
    fields(row.refundOf, ["transactionId", "line"]);
    check(
      uuid(row.refundOf.transactionId) &&
        Number.isInteger(row.refundOf.line) &&
        row.refundOf.line > 0 &&
        row.kind === "지출" &&
        row.amount > 0,
      "refund_target",
    );
  }
  check(
    row.kind !== "지출" || row.amount < 0 || row.refundOf || row.pending === "refund",
    "refund_pair_needed",
  );
  row.evidence = files(row.evidence);
  return row;
}

// Accept only explicit lines for a split. Omitted fields on an existing line
// are preserved. A shorter replacement cannot silently drop a prior split.
export function journal(item, patch, old) {
  fields(patch, ["entries", "evidence", "allocations", "unallocatedYear", "office"]);
  const prior = old?.entries ?? [];
  const lines = patch.entries ?? prior;
  check(Array.isArray(lines) && lines.length && lines.length >= prior.length, "incomplete_split");
  const entries = lines.map((l, i) => normalizeLine(l, i, prior[i]));
  const total = entries.reduce((s, l) => s + BigInt(l.amount), 0n);
  check(total === BigInt(item.amount), "split_total");
  const office = patch.office ??
    old?.office ?? { content: item.description || null, memo: item.bankMemo || null };
  fields(office, ["content", "memo"]);
  if (patch.office)
    check(
      old?.legacy && Object.hasOwn(office, "content") && Object.hasOwn(office, "memo"),
      "immutable_bank_text",
    );
  check(
    [office.content, office.memo].every((s) => s === null || text(s)),
    "invalid_office_text",
  );
  return { entries, office, evidence: files(patch.evidence ?? old?.evidence ?? []) };
}

export function dues(entries, patch, prior) {
  const fees = entries.filter((e) => e.category === "회비수입");
  if (!fees.length) {
    check(
      !prior && patch.allocations === undefined && patch.unallocatedYear == null,
      "receipt_review",
    );
    return null;
  }
  const expected = new Map();
  let total = 0;
  for (const fee of fees) {
    check(!["category", "year", "allocation"].includes(fee.pending), "unconfirmed_dues");
    expected.set(fee.duesYear, (expected.get(fee.duesYear) ?? 0) + fee.amount);
    total += fee.amount;
  }
  check(total <= 2147483647, "dues_total");
  const explicit = patch.allocations !== undefined || patch.unallocatedYear !== undefined;
  const unallocatedYear = explicit
    ? (patch.unallocatedYear ?? null)
    : (prior?.unallocatedYear ?? null);
  const allocations = explicit ? (patch.allocations ?? []) : prior?.allocations;
  check(Array.isArray(allocations), "allocation_required");
  if (unallocatedYear !== null) {
    check(
      !allocations.length && expected.size === 1 && expected.has(unallocatedYear),
      "invalid_unallocated",
    );
  } else {
    check(allocations.length > 0, "empty_allocation");
    for (const a of allocations) {
      fields(a, ["userId", "year", "amount", "allocationKey"]);
      check(
        uuid(a.userId) &&
          year(a.year) &&
          won(a.amount) &&
          a.amount > 0 &&
          (!a.allocationKey || uuid(a.allocationKey)) &&
          expected.has(a.year),
        "invalid_allocation",
      );
      expected.set(a.year, expected.get(a.year) - a.amount);
    }
    check(
      [...expected.values()].every((n) => n === 0),
      "allocation_total",
    );
  }
  return { amount: total, allocations, unallocatedYear };
}

function classified(row, b, known) {
  if (b?.entries) {
    const { at: _, amount: __, balance: ___, reference: ____, ...patch } = b;
    return patch;
  }
  const possibleRefund =
    row.amount > 0 &&
    !b?.category &&
    /환급|환불|승인취소|결제취소|출금취소/.test(
      [row.description, row.bankMemo, b?.memo]
        .map((v) => String(v ?? "").replace(/\s/g, ""))
        .join(" "),
    );
  if (b?.refundOf || b?.pending === "refund" || possibleRefund) {
    check(
      row.amount > 0 &&
        !b?.uuid &&
        !b?.duesYear &&
        !b?.unallocatedYear &&
        b?.category !== "회비수입",
      "refund_input",
    );
    return {
      entries: [
        {
          kind: "지출",
          amount: row.amount,
          category: b?.category ?? null,
          content: b?.content ?? null,
          memo: b?.memo ?? null,
          refundOf: b?.refundOf ?? null,
          pending: b?.refundOf ? null : "refund",
          evidence: b?.evidence ?? [],
        },
      ],
    };
  }
  const kind = row.amount > 0 ? "수입" : "지출";
  const manual = b?.category === "회비수입";
  const hint = evidence(row, b);
  const candidate = !b && kind === "수입" && !hint.ambiguous ? known.get(hint.description) : null;
  if (manual || candidate) {
    const id = b?.uuid || candidate?.id;
    const unallocated = b?.unallocatedYear;
    check(
      row.amount > 0 && (id == null || uuid(id)) && !(id && unallocated != null),
      "dues_confirmation",
    );
    const uncertain =
      hint.ambiguous ||
      (b?.duesYear != null && b.duesYear !== hint.duesYear) ||
      (unallocated != null && unallocated !== hint.duesYear);
    if (uncertain || (!id && unallocated == null)) {
      return {
        entries: [
          {
            kind,
            amount: row.amount,
            pending: uncertain ? "year" : "allocation",
            content: b?.content ?? null,
            memo: b?.memo ?? null,
            evidence: b?.evidence ?? [],
          },
        ],
      };
    }
    return {
      entries: [
        {
          kind,
          amount: row.amount,
          category: "회비수입",
          content: b?.content ?? candidate?.label ?? null,
          duesYear: hint.duesYear,
          memo: hint.duesYear + "년도 회비",
          evidence: b?.evidence ?? [],
        },
      ],
      ...(id
        ? { allocations: [{ userId: id, year: hint.duesYear, amount: row.amount }] }
        : { unallocatedYear: unallocated }),
    };
  }
  check(!b?.uuid && !b?.duesYear && !b?.unallocatedYear, "unexpected_member");
  return {
    entries: [
      {
        kind,
        amount: row.amount,
        category: b?.category ?? null,
        content: b?.content ?? null,
        memo: b?.memo ?? null,
        pending: b?.pending ?? (b?.category ? null : hint.ambiguous ? "year" : "category"),
        evidence: b?.evidence ?? [],
      },
    ],
  };
}

export function parseRequest(input) {
  fields(input, [
    "requestId",
    "channel",
    "actor",
    "reason",
    "operation",
    "inquiry",
    "classifications",
    "correction",
    "lookup",
    "settlement",
  ]);
  const {
    requestId,
    channel,
    actor,
    reason,
    operation,
    inquiry,
    classifications = [],
    correction,
  } = input;
  check(
    uuid(requestId) && ["manual", "scheduled"].includes(channel) && code(actor) && code(reason),
    "invalid_request",
  );
  if (operation === "settlement") {
    fields(input, ["requestId", "channel", "actor", "reason", "operation", "settlement"]);
    check(channel === "manual" && input.settlement, "manual_settlement_only");
    return { settlement: input.settlement };
  }
  check(input.settlement === undefined, "unexpected_settlement");
  if (operation === "locate") {
    check(
      channel === "manual" && !correction && !inquiry && !classifications.length,
      "manual_lookup_only",
    );
    fields(input.lookup, ["bank", "point"]);
    const { bank } = input.lookup;
    check(["기업", "토스", "카카오"].includes(bank), "bank");
    return { bank, lookup: point(input.lookup.point) };
  }
  check(input.lookup === undefined, "unexpected_lookup");
  if (operation === "correct") {
    check(channel === "manual" && !inquiry && !classifications.length, "manual_correction_only");
    fields(correction, ["bank", "transactionId", "patch", "revision"]);
    check(
      uuid(correction.transactionId) && won(correction.revision) && correction.revision >= 0,
      "invalid_revision",
    );
    check(["기업", "토스", "카카오"].includes(correction.bank), "bank");
    return { bank: correction.bank, correction };
  }
  check(
    operation === "post" &&
      !correction &&
      inquiry?.complete === true &&
      inquiry.throughCheckpoint === true &&
      (!inquiry.issues || inquiry.issues.length === 0) &&
      Array.isArray(inquiry.transactions) &&
      inquiry.transactions.length &&
      Array.isArray(classifications),
    "incomplete_inquiry",
  );
  const { account: bank, from, to } = inquiry;
  check(
    ["기업", "토스", "카카오"].includes(bank) &&
      (channel !== "scheduled" || (bank === "기업" && !classifications.length)),
    "bank",
  );
  const anchor = point(inquiry.checkpoint);
  check(
    from === anchor.at.slice(0, 10) &&
      /^\d{4}-\d\d-\d\d$/.test(to) &&
      from <= to &&
      Number.isFinite(Date.parse(to)) &&
      new Date(to).toISOString().slice(0, 10) === to,
    "window",
  );
  const seen = new Set(),
    refs = new Set();
  let previous;
  const rows = inquiry.transactions.map((r) => {
    check(
      won(r.credit) &&
        won(r.debit) &&
        r.credit >= 0 &&
        r.debit >= 0 &&
        r.credit > 0 !== r.debit > 0,
      "direction",
    );
    const row = point({ ...r, amount: r.credit - r.debit });
    check(
      !seen.has(key(row)) && (!row.reference || !refs.has(row.reference)),
      "ambiguous_bank_key",
    );
    if (row.reference) refs.add(row.reference);
    seen.add(key(row));
    check(
      row.at.slice(0, 10) <= to &&
        (previous
          ? previous.at <= row.at &&
            BigInt(previous.balance) + BigInt(row.amount) === BigInt(row.balance)
          : key(row) === key(anchor) && row.reference === anchor.reference),
      "bank_gap",
    );
    previous = row;
    check(text(r.description ?? "") && text(r.bankMemo ?? ""), "bank_text");
    return { ...row, description: r.description ?? "", bankMemo: r.bankMemo ?? "" };
  });
  check(
    key(previous) === key(point(inquiry.last)) &&
      (inquiry.count === undefined || inquiry.count === rows.length) &&
      (inquiry.currentBalance == null || previous.balance === inquiry.currentBalance),
    "end_mismatch",
  );
  const manual = new Map();
  for (const b of classifications) {
    const k = key(point(b));
    check(
      k !== key(anchor) &&
        seen.has(k) &&
        !manual.has(k) &&
        (b.reference == null || b.reference === rows.find((r) => key(r) === k).reference),
      "classification_key",
    );
    if (!b.entries)
      fields(b, [
        "at",
        "amount",
        "balance",
        "reference",
        "refundOf",
        "unallocatedYear",
        "content",
        "memo",
        "category",
        "uuid",
        "duesYear",
        "evidence",
        "pending",
      ]);
    manual.set(k, b);
  }
  return { bank, rows, manual, classified };
}
