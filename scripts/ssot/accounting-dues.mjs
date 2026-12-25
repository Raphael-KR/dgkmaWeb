import pg from "pg";
import { developmentClient } from "../lib/dues-db-preview.mjs";

export async function readReceipts(client, labels = true) {
  const { rows } = await client.query(
    `
    SELECT r.id, r.received_on::text AS day,r.bank_amount AS gross,r.amount,r.unallocated_year AS unallocated,
      (SELECT jsonb_agg(jsonb_build_object('at',s->'occurredAt','bank',s->'account','balance',s->'balance',
             'amount',s->'amount','year',s->'year','id',s->'allocationKey','label',CASE WHEN $1::boolean THEN s->'label' END) ORDER BY ord)
         FROM jsonb_array_elements(r.source_rows) WITH ORDINALITY facts(s,ord)) AS facts,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',p.dues_allocation_key,'uid',p.user_id,
             'year',p.year,'amount',p.amount) ORDER BY p.dues_allocation_key)
         FROM public.payments p WHERE p.dues_receipt_id=r.id),'[]') AS payments
    FROM public.dues_receipts r ORDER BY r.id`,
    [labels],
  );
  return rows;
}

// Compare the same immutable receipt IDs and allocation keys in each database.
// The production query omits labels. No individual IDs or values leave this module.
const key = (...fields) => JSON.stringify(fields);
const total = () => ({ count: 0, amount: 0 });
function add(group, amount) {
  group.count++;
  group.amount += amount;
}
function summarize(receipts) {
  const parents = new Map(),
    splits = new Map(),
    members = new Map(),
    unallocated = new Map();
  const totals = {
    receipts: receipts.length,
    gross: 0,
    dues: 0,
    allocated: total(),
    unallocated: total(),
    detached: 0,
    memberYears: 0,
    members: 0,
    through: null,
    years: {},
  };
  const distinct = new Set();
  const forYear = (y) => (totals.years[y] ??= { allocated: total(), unallocated: total() });
  let inconsistent = 0;
  for (const r of receipts) {
    const source = r.facts.map((f) => key(f.id, f.at, f.balance, f.bank, f.year, f.amount)).sort();
    parents.set(r.id, key(r.day, r.gross, r.amount, source));
    for (const fact of r.facts) if (fact.at > (totals.through ?? "")) totals.through = fact.at;
    totals.gross += r.gross;
    totals.dues += r.amount;
    let amount = 0;
    if (r.unallocated != null) {
      unallocated.set(r.id, key(r.unallocated, r.amount));
      add(totals.unallocated, r.amount);
      add(forYear(r.unallocated).unallocated, r.amount);
      amount = r.amount;
      if (r.payments.length) inconsistent++;
    }
    for (const p of r.payments) {
      const id = key(r.id, p.id);
      if (!p.id || splits.has(id)) inconsistent++;
      splits.set(id, key(p.uid, p.year, p.amount));
      add(totals.allocated, p.amount);
      add(forYear(p.year).allocated, p.amount);
      amount += p.amount;
      if (!p.uid) {
        totals.detached++;
        continue;
      }
      distinct.add(p.uid);
      const member = key(p.uid, p.year);
      if (!members.has(member)) members.set(member, total());
      add(members.get(member), p.amount);
    }
    if (amount !== r.amount) inconsistent++;
  }
  totals.memberYears = members.size;
  totals.members = distinct.size;
  return { parents, splits, members, unallocated, totals, inconsistent };
}
function differences(a, b) {
  let changes = 0;
  for (const [id, entry] of a)
    if (!b.has(id) || JSON.stringify(entry) !== JSON.stringify(b.get(id))) changes++;
  for (const id of b.keys()) if (!a.has(id)) changes++;
  return changes;
}

export async function compareProduction(receipts) {
  developmentClient(); // same Replit workspace guard as the importer
  const connectionString = process.env.PROD_DATABASE_READONLY_URL;
  if (!connectionString) throw new Error("readonly connection");
  const client = new pg.Client({
    connectionString,
    application_name: "accounting-receipt-comparison",
    connectionTimeoutMillis: 15000,
    statement_timeout: 90000,
    options: "-c default_transaction_read_only=on",
  });
  try {
    await client.connect();
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const {
      rows: [t],
    } = await client.query(
      "SELECT current_database() AS db,current_user AS actor,current_setting('transaction_read_only') AS ro",
    );
    if (t.db !== "neondb" || t.actor !== "dgkma_read" || t.ro !== "on")
      throw new Error("readonly target");
    const dev = summarize(receipts);
    const prod = summarize(await readReceipts(client, false));
    const diff = {
      receipts: differences(dev.parents, prod.parents),
      allocations: differences(dev.splits, prod.splits),
      unallocated: differences(dev.unallocated, prod.unallocated),
      memberYears: differences(dev.members, prod.members),
      inconsistent: dev.inconsistent + prod.inconsistent,
    };
    return {
      database: t.db,
      readOnly: true,
      development: dev.totals,
      production: prod.totals,
      diff,
      matches: Object.values(diff).every((n) => n === 0),
    };
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
}
