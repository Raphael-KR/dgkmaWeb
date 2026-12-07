import { accountChangeHistory, users } from "@shared/schema";
import type { AccountHistoryPage } from "@shared/contracts/account-management";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { db } from "../../db";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function identifyAccountEditor(tx: Transaction, actorId: string, kind: "self" | "admin") {
  return tx.execute(sql`select set_config('dgkma.account_actor', ${actorId}, true),
    set_config('dgkma.account_actor_kind', ${kind}, true)`);
}

export async function getAccountHistory(
  memberId: string,
  before?: number,
): Promise<AccountHistoryPage> {
  const limit = 30;
  const h = accountChangeHistory;
  const rows = await db
    .select({
      id: h.id,
      actorKind: h.actorKind,
      changedAt: h.changedAt,
      fields: h.fields,
      actorName: sql<
        string | null
      >`case when ${h.actorKind}='admin' then coalesce(${users.alumniName},${users.name}) end`,
    })
    .from(h)
    .leftJoin(users, eq(h.actorId, users.id))
    .where(and(eq(h.memberId, memberId), before ? lt(h.id, before) : undefined))
    .orderBy(desc(h.id))
    .limit(limit + 1);
  const entries = rows
    .slice(0, limit)
    .map((row) => ({ ...row, changedAt: row.changedAt.toISOString() }));
  return { entries, next: rows.length > limit ? entries[entries.length - 1].id : null };
}
