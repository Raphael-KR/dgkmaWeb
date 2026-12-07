import { and, eq, inArray, or } from "drizzle-orm";
import { db } from "../../db";
import { alumniNameAliases, users } from "../../db/schema";
import { normalizeNameForComparison } from "./alumni-match";
import { currentOfficeLabels, incumbentOfficers } from "./directory-offices";
import { readOfficerIdentityBindings } from "./officer-identity-config";
import { inRoster, normalizedRosterName, rosterName } from "./roster";

const names = Array.from(
  new Set(incumbentOfficers.map(({ name }) => normalizeNameForComparison(name))),
);

// Resolve against the whole roster before applying any viewer scope or search filter.
export async function readCurrentOfficeLabels() {
  const people = db
    .select({
      id: users.id,
      name: rosterName,
      generation: users.generation,
      admissionDate: users.admissionDate,
      alias: alumniNameAliases.normalizedName,
    })
    .from(users)
    .leftJoin(alumniNameAliases, eq(alumniNameAliases.userId, users.id))
    .where(
      and(
        inRoster,
        or(inArray(normalizedRosterName, names), inArray(alumniNameAliases.normalizedName, names)),
      ),
    );
  const [rows, confirmedIds] = await Promise.all([people, readOfficerIdentityBindings()]);
  return currentOfficeLabels(
    rows,
    rows.flatMap(({ id, alias }) => (alias ? [{ userId: id, name: alias }] : [])),
    confirmedIds,
  );
}
