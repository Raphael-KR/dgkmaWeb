import { db } from "../../db";
import { officerPresidents, officerTermRoster } from "../../db/schema";
import type { HeritagePerson, OfficerCatalog, OfficerTerm } from "@shared/heritage/types";

function publicPerson(row: {
  recordedName: string;
  admissionYear: number | null;
  graduationClass: number | null;
}): HeritagePerson {
  return {
    name: row.recordedName,
    ...(row.admissionYear && { admissionYear: row.admissionYear }),
    ...(row.graduationClass && { graduationClass: row.graduationClass }),
  };
}

export function readOfficerCatalog(): Promise<OfficerCatalog> {
  return db.transaction(
    async (tx) => {
      const rows = await tx
        .select()
        .from(officerTermRoster)
        .orderBy(officerTermRoster.term, officerTermRoster.displayOrder);
      const chairs = await tx
        .select()
        .from(officerPresidents)
        .orderBy(officerPresidents.term, officerPresidents.displayOrder);
      if (!rows.length || !chairs.some((row) => row.isCurrentTerm))
        throw new Error("Official officer term is missing");

      const terms = new Map<number, OfficerTerm>();
      for (const row of rows) {
        let term = terms.get(row.term);
        if (!term) {
          term = { term: row.term, groups: [] };
          terms.set(row.term, term);
        }
        let group = term.groups.find((g) => g.id === row.groupKey);
        if (!group) {
          group = { id: row.groupKey, title: row.groupTitle, members: [] };
          term.groups.push(group);
        }
        group.members.push({
          ...publicPerson(row),
          title: row.position,
          ...(row.subtitle && { subtitle: row.subtitle }),
          ...(row.photo && { photo: row.photo }),
        });
      }
      return {
        currentTerm: rows[0].currentTerm,
        terms: Array.from(terms.values()),
        presidents: chairs.map((row) => ({
          ...publicPerson(row),
          term: row.term,
          startYear: row.startYear,
          endYear: row.endYear,
          ...(row.documentIds.length && { documentIds: row.documentIds }),
        })),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
