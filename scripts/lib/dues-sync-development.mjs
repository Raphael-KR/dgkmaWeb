import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { developmentClient, sameReceipt } from "./dues-db-preview.mjs";
import { bankKey, memberIdentity, uniqueRosterId } from "./dues-sync-plan.mjs";
import { readDuesSheets } from "./dues-sheets.mjs";
import {
  hasLedgerReviewTime,
  lastVerifiedDeposit,
  readLedgerReview,
  recordVerifiedLedgerReview,
} from "../../server/modules/dues/ledger-review.ts";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

async function readRoster(client, names) {
  const { rows } = await client.query(
    "SELECT id,alumni_name AS name,generation,department,alumni_status AS state " +
      "FROM public.users WHERE alumni_name=ANY($1::text[])",
    [names],
  );
  return rows;
}

export async function readState(client) {
  const { rows: receipts } = await client.query(
    "SELECT id, to_char(received_on,'YYYY-MM-DD') AS \"receivedOn\", " +
      'bank_amount AS "bankAmount", amount, unallocated_year AS "unallocatedYear", source_rows AS "sourceRows" ' +
      "FROM public.dues_receipts ORDER BY id",
  );
  const { rows: payments } = await client.query(
    'SELECT dues_receipt_id AS "receiptKey", dues_allocation_key AS "allocationKey", ' +
      'user_id AS "userId", year, amount, type, status, receipt_url IS NOT NULL AS "attached" FROM public.payments ' +
      "WHERE dues_receipt_id IS NOT NULL ORDER BY dues_receipt_id, dues_allocation_key",
  );
  const byId = new Map(receipts.map((r) => [r.id, { ...r, payments: new Map() }]));
  for (const p of payments) byId.get(p.receiptKey).payments.set(p.allocationKey, p);
  return {
    byId,
    version: hash([receipts, payments]),
    detached: payments.filter((p) => !p.userId).map((p) => p.allocationKey),
  };
}

function anchor(old) {
  const clock = new Set(old.sourceRows.map(bankKey));
  const balances = [...new Set(old.sourceRows.map((r) => r.balance).filter((v) => v !== null))];
  return {
    id: old.id,
    key: clock.size === 1 ? clock.values().next().value : null,
    gross: old.bankAmount,
    balances,
  };
}

export function classify(state, receipts) {
  const keys = new Set(receipts.map((r) => r.receiptKey));
  if (!keys.size || keys.size !== receipts.length) throw new Error("빈 원장 또는 중복 원입금");
  for (const old of state.byId.values()) {
    if (!keys.has(old.id))
      throw new Error(
        "기존 원입금 누락. 거래일 " + old.receivedOn + ", 은행 금액 " + old.bankAmount + "원",
      );
  }
  const added = [],
    corrected = [];
  for (const r of receipts) {
    const old = state.byId.get(r.receiptKey);
    if (!old) added.push(r);
    else if (!sameReceipt(r, old, old.payments)) corrected.push(r);
  }
  return { added, corrected };
}

function confirmBank(changes, state, bank, proofs) {
  const bankByKey = new Map(bank.map((e) => [e.key, e]));
  const tuple = (v) => v.map((p) => JSON.stringify(p)).sort();
  for (const r of [...changes.added, ...changes.corrected]) {
    const key = bankKey(r.sourceRows[0]),
      entry = bankByKey.get(key),
      old = state.byId.get(r.receiptKey);
    const location = " (" + r.receivedOn + ", " + r.bankAmount + "원)";
    const parts = r.sourceRows.map((s) => [s.label, s.year, s.amount]);
    if (
      !proofs[r.receiptKey]?.length ||
      !entry ||
      entry.gross !== r.bankAmount ||
      !r.sourceRows.every(
        (s) => bankKey(s) === key && (s.balance === null || s.balance === entry.balance),
      ) ||
      !isDeepStrictEqual(tuple(entry.parts), tuple(parts))
    )
      throw new Error("연도 장부 원입금·분개 대조 필요" + location);
    if (!old) continue;
    const was = anchor(old);
    if (
      was.key !== key ||
      was.gross !== entry.gross ||
      was.balances.some((v) => v !== entry.balance)
    )
      throw new Error("기존 DB 원거래와 은행 근거가 다릅니다" + location);
    const next = new Map(r.allocations.map((a) => [a.allocationKey, a]));
    for (const p of old.payments.values()) {
      const n = next.get(p.allocationKey);
      if (
        !p.userId ||
        p.type !== "연회비" ||
        p.status !== "ledger_staged" ||
        (p.attached && (!n || n.userId !== p.userId || n.year !== p.year || n.amount !== p.amount))
      )
        throw new Error("연결 해제 또는 개별 증빙을 보존할 정정 검토 필요" + location);
    }
  }
}

export async function eligible(client, changes, state) {
  const allocations = [...changes.added, ...changes.corrected].flatMap((r) =>
    r.allocations.filter((a) => {
      const p = state.byId.get(r.receiptKey)?.payments.get(a.allocationKey);
      return !p || p.userId !== a.userId || p.year !== a.year || p.amount !== a.amount;
    }),
  );
  if (!allocations.length) return;
  const ids = [...new Set(allocations.map((a) => a.userId))];
  const { rows } = await client.query(
    "SELECT id FROM public.users WHERE id=ANY($1::uuid[]) AND " +
      "coalesce(alumni_status,'') NOT IN ('동문회 탈퇴자','사망')",
    [ids],
  );
  if (rows.length !== ids.length) throw new Error("배분 대상의 동문 ID·상태를 재확인하세요.");
  const { rows: legacy } = await client.query(
    "SELECT user_id AS id, year FROM public.payments " +
      "WHERE dues_receipt_id IS NULL AND user_id=ANY($1::uuid[]) AND status='completed' AND type='연회비'",
    [ids],
  );
  const periods = new Set(allocations.map((a) => a.userId + "/" + a.year));
  if (legacy.some((p) => periods.has(p.id + "/" + p.year)))
    throw new Error("수동 납부와 중복될 회원·연도가 있습니다.");
}

export async function applyChanges(client, changes) {
  const receipts = [...changes.added, ...changes.corrected];
  if (!receipts.length) return;
  const records = receipts.map((r) => ({
    id: r.receiptKey,
    received_on: r.receivedOn,
    bank_amount: r.bankAmount,
    amount: r.amount,
    unallocated_year: r.unallocatedYear,
    source_rows: r.sourceRows,
  }));
  const allocations = receipts.flatMap((r) =>
    r.allocations.map((a) => ({
      receipt: r.receiptKey,
      allocation: a.allocationKey,
      member: a.userId,
      year: a.year,
      amount: a.amount,
    })),
  );
  await client.query(
    `INSERT INTO public.dues_receipts(id,received_on,bank_amount,amount,unallocated_year,source_rows)
     SELECT id,received_on,bank_amount,amount,unallocated_year,source_rows
     FROM jsonb_populate_recordset(NULL::public.dues_receipts,$1::jsonb)
     ON CONFLICT(id) DO UPDATE SET amount=excluded.amount,
       unallocated_year=excluded.unallocated_year,source_rows=excluded.source_rows`,
    [JSON.stringify(records)],
  );
  if (changes.corrected.length) {
    await client.query(
      `DELETE FROM public.payments p WHERE p.dues_receipt_id=ANY($1::uuid[])
       AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS a(receipt uuid,allocation uuid)
         WHERE a.receipt=p.dues_receipt_id AND a.allocation=p.dues_allocation_key)`,
      [changes.corrected.map((r) => r.receiptKey), JSON.stringify(allocations)],
    );
  }
  await client.query(
    `INSERT INTO public.payments(dues_receipt_id,dues_allocation_key,user_id,year,amount,type,status)
     SELECT receipt,allocation,member,year,amount,'연회비','ledger_staged' FROM jsonb_to_recordset($1::jsonb)
       AS a(receipt uuid,allocation uuid,member uuid,year integer,amount integer)
     ON CONFLICT(dues_receipt_id,dues_allocation_key) DO UPDATE SET
       user_id=excluded.user_id,year=excluded.year,amount=excluded.amount
     WHERE (payments.user_id,payments.year,payments.amount) IS DISTINCT FROM
       (excluded.user_id,excluded.year,excluded.amount)`,
    [JSON.stringify(allocations)],
  );
}

export async function reconcileMembers(client, wanted) {
  // Mirror member payment history, including separately entered completed annual dues.
  const { rows } = await client.query(
    "WITH entries(member,year,amount) AS (" +
      "SELECT coalesce(user_id::text,'detached'),year,amount FROM public.payments WHERE type='연회비' " +
      "AND (dues_receipt_id IS NOT NULL OR status='completed') UNION ALL " +
      "SELECT 'unallocated',unallocated_year,amount FROM public.dues_receipts WHERE unallocated_year IS NOT NULL) " +
      "SELECT member,year,count(*)::int AS count,sum(amount) AS amount FROM entries GROUP BY member,year",
  );
  const actual = new Map(
    rows.map((r) => [r.member + "/" + r.year, { count: r.count, amount: Number(r.amount) }]),
  );
  const keys = new Set([...Object.keys(wanted), ...actual.keys()]);
  let mismatches = 0;
  const years = new Map();
  for (const key of keys) {
    const value = actual.get(key);
    if (!isDeepStrictEqual(wanted[key], value)) mismatches++;
    if (!value) continue;
    const [member, y] = key.split("/");
    const year = Number(y),
      bucket = ["detached", "unallocated"].includes(member) ? member : "members";
    if (!years.has(year))
      years.set(year, {
        year,
        memberCount: 0,
        members: { count: 0, amount: 0 },
        unallocated: { count: 0, amount: 0 },
        detached: { count: 0, amount: 0 },
      });
    const b = years.get(year);
    if (bucket === "members") b.memberCount++;
    b[bucket].count += value.count;
    b[bucket].amount += value.amount;
  }
  return { mismatches, years: [...years.values()].sort((a, b) => a.year - b.year) };
}

export async function runWorker(mode, input) {
  if (!["snapshot", "preview", "apply", "record-review", "verify"].includes(mode))
    throw new Error("개발 DB 실행 모드를 확인하세요.");
  const { grid, bank, unidentified } = await readDuesSheets(true);
  const sourceVersion = hash([grid.map((r) => [r.slice(0, 14), r.slice(16, 26)]), bank]);
  if (mode !== "snapshot" && sourceVersion !== input.sourceVersion)
    throw new Error("대조 도중 구글 장부가 바뀌었습니다. 현재 원장으로 다시 실행하세요.");
  const applyReceipts = mode === "apply";
  const write = applyReceipts || mode === "record-review";
  const client = developmentClient({ write });
  try {
    await client.connect();
    await client.query(write ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const target = (await client.query("SELECT current_database() AS db,current_user AS role"))
      .rows[0];
    if (target.db !== "heliumdb" || target.role !== process.env.PGUSER)
      throw new Error("Replit 개발 DB 확인 실패");
    if (applyReceipts) {
      // Same lock order as the original import and withdrawal paths.
      if (Object.keys(input.inferred).length)
        await client.query("LOCK TABLE public.users IN SHARE ROW EXCLUSIVE MODE");
      const ids = [...new Set(input.receipts.flatMap((r) => r.allocations.map((a) => a.userId)))];
      await client.query(
        "SELECT id FROM public.users WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",
        [ids],
      );
      await client.query(
        "LOCK TABLE public.dues_receipts,public.payments IN SHARE ROW EXCLUSIVE MODE",
      );
    } else if (mode === "record-review") {
      await client.query("LOCK TABLE public.dues_receipts,public.payments IN SHARE MODE");
    }
    const state = await readState(client);
    if (mode === "snapshot") {
      const names = [...new Set(grid.map((r) => memberIdentity(r[4])?.name).filter(Boolean))];
      const roster = await readRoster(client, names);
      await client.query("COMMIT");
      return {
        grid,
        bank,
        sourceVersion,
        dbVersion: state.version,
        anchors: [...state.byId.values()].map(anchor),
        detached: state.detached,
        roster,
      };
    }
    if (mode !== "verify" && input.dbVersion !== state.version)
      throw new Error("대조 후 개발 DB가 바뀌었습니다. 다시 실행하세요.");
    const inferred = Object.entries(input.inferred);
    if (inferred.length) {
      const roster = await readRoster(
        client,
        inferred.map(([label]) => memberIdentity(label).name),
      );
      for (const [label, id] of inferred) {
        const identity = memberIdentity(label);
        if (
          uniqueRosterId(
            identity,
            roster.filter((r) => r.name === identity.name),
          ) !== id
        )
          throw new Error("새로 연결한 회원의 명부 기수·이름이 달라졌습니다. 다시 대조하세요.");
      }
    }
    const changes = classify(state, input.receipts);
    confirmBank(changes, state, bank, input.proofs);
    await eligible(client, changes, state);
    if (applyReceipts) await applyChanges(client, changes);
    const added = changes.added.length,
      corrected = changes.corrected.length;
    const members = await reconcileMembers(client, input.totals);
    if (mode !== "preview") {
      const pending =
        applyReceipts && (added || corrected)
          ? classify(await readState(client), input.receipts)
          : changes;
      if (pending.added.length || pending.corrected.length || members.mismatches)
        throw new Error(
          "재검산 차이: 원입금 " +
            (pending.added.length + pending.corrected.length) +
            "건, 회원·연도 " +
            members.mismatches +
            "건",
        );
    }
    const checkedThrough =
      mode === "preview" && (added || corrected || members.mismatches)
        ? null
        : lastVerifiedDeposit(input.receipts);
    const reviewTimeInstalled = await hasLedgerReviewTime(client);
    if (mode === "record-review" && !reviewTimeInstalled)
      throw new Error("개발 DB의 원장 검산 시각 컬럼을 먼저 적용하세요.");
    if (write && reviewTimeInstalled && checkedThrough)
      await recordVerifiedLedgerReview(client, checkedThrough);
    const recordedThrough = await readLedgerReview(client);
    let onboarding, currentRights;
    if (mode === "verify" && input.checkCurrent?.ids?.length) {
      const memberChecks = await import("./rights-ledger-members.mjs");
      currentRights = await memberChecks.currentRights(
        client,
        input.checkCurrent.ids,
        input.checkCurrent.on,
      );
    }
    if (mode === "verify" && input.onboarding) {
      const { assessedBatch } = await import("./rights-ledger-members.mjs");
      onboarding = await assessedBatch(client, input.onboarding, bank, input.receipts);
      if (currentRights?.length) onboarding.currentRights = currentRights;
      const candidates = new Set(
        [...onboarding.members, ...(currentRights ?? [])].map((m) => m.id),
      );
      const priorYear = Number(input.onboarding.queriedAt.slice(0, 4)) - 1;
      onboarding.priorYearPayers = [
        ...new Set(
          input.receipts.flatMap((r) =>
            r.allocations
              .filter((a) => a.year === priorYear && a.amount > 0 && candidates.has(a.userId))
              .map((a) => a.userId),
          ),
        ),
      ].sort();
    }
    let pendingResults;
    if (mode === "verify" && input.pendingWindows) {
      const { assessedBatch } = await import("./rights-ledger-members.mjs");
      pendingResults = [];
      for (const window of input.pendingWindows)
        pendingResults.push(await assessedBatch(client, window, bank, input.receipts));
    }
    await client.query("COMMIT");
    return {
      added,
      corrected,
      checkedThrough,
      recordedThrough,
      reviewTimeInstalled,
      onboarding,
      pendingResults,
      currentRights,
      changedRows: [...changes.added, ...changes.corrected].map((r) => input.proofs[r.receiptKey]),
      receipts: input.receipts.length,
      unidentified,
      dbVersion: state.version,
      ...members,
    };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}
