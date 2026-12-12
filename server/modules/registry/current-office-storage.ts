import { desc, eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { officerMemberHistory as history, officerTermRoster as roster } from "../../db/schema";
import { officeRoleName, type DirectoryOffices } from "./directory-offices";

export function readDirectoryOffices(memberIds?: string[]): Promise<DirectoryOffices> {
  return db.transaction(
    async (tx) => {
      const roles = await tx
        .selectDistinct({ term: roster.currentTerm, position: roster.position })
        .from(roster)
        .where(eq(roster.holdsOffice, true));
      const records = await tx
        .select()
        .from(history)
        .where(memberIds && inArray(history.memberId, memberIds))
        .orderBy(desc(history.term), history.displayOrder);
      const members = new Map<string, typeof records>();
      for (const record of records) {
        const entries = members.get(record.memberId) ?? [];
        entries.push(record);
        members.set(record.memberId, entries);
      }
      return {
        currentTerm: roles[0]?.term ?? null,
        roles: new Set(roles.map((r) => officeRoleName(r.position))),
        members,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
