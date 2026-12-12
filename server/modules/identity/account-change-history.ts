import { accountChangeHistory, users } from "@shared/schema";
import { memberAccountFields, type AccountHistoryPage } from "@shared/contracts/account-management";
import { and, arrayOverlaps, desc, eq, lt, sql } from "drizzle-orm";
import { db } from "../../db";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Editor =
  | { kind: "self"; id: string; source: "profile" }
  | { kind: "admin"; id: string; source: "admin" | "review" }
  | { kind: "system"; source: "kakao" | "registration" | "cli" };

// Always overwrite all four settings in the writer's transaction, never on the pooled session.
export function identifyAccountEditor(tx: Transaction, editor: Editor, reason: string) {
  const actor = editor.kind === "system" ? "" : editor.id;
  return tx.execute(sql`select set_config('dgkma.account_actor', ${actor}, true),
    set_config('dgkma.account_actor_kind', ${editor.kind}, true),
    set_config('dgkma.account_source', ${editor.source}, true),
    set_config('dgkma.account_reason', ${reason}, true)`);
}

const memberKeys = Object.keys(memberAccountFields);
export async function getAccountHistory(
  memberId: string,
  audience: "self" | "admin",
  before?: number,
): Promise<AccountHistoryPage> {
  const limit = 30;
  const h = accountChangeHistory;
  const admin = audience === "admin";
  const rows = await db
    .select({
      id: h.id,
      actorKind: h.actorKind,
      changedAt: h.changedAt,
      operation: h.operation,
      fields: h.fields,
      ...(admin && { source: h.source, reason: h.reason }),
      actorName: sql<
        string | null
      >`case when ${h.actorKind}='admin' then coalesce(${users.alumniName},${users.name}) end`,
    })
    .from(h)
    .leftJoin(users, eq(h.actorId, users.id))
    .where(
      and(
        eq(h.memberId, memberId),
        before ? lt(h.id, before) : undefined,
        admin ? undefined : arrayOverlaps(h.fields, memberKeys),
      ),
    )
    .orderBy(desc(h.id))
    .limit(limit + 1);
  const entries = rows.slice(0, limit).map((row) => ({
    ...row,
    fields: admin
      ? row.fields
      : row.fields.filter((key) => Object.hasOwn(memberAccountFields, key)),
    changedAt: row.changedAt.toISOString(),
  }));
  return { entries, next: rows.length > limit ? entries[entries.length - 1].id : null };
}
