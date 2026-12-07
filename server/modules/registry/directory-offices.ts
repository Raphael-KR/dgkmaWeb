import {
  currentOfficerTerm,
  currentOfficers,
  officerTerms,
  presidents,
} from "@shared/heritage/content";
import type { HeritagePerson } from "@shared/heritage/types";
import { graduationClassLabel } from "../../lib/member-labels";
import { normalizeNameForComparison, uniqueAlumniMatch } from "./alumni-match";

type RosterPerson = {
  id: string;
  name: string;
  generation: string | null;
  admissionDate: string | null;
};
type Alias = { userId: string; name: string };

function rosterLookup(rows: RosterPerson[], aliases: Alias[]) {
  const byName = new Map<string, Set<RosterPerson>>();
  const byId = new Map(rows.map((row) => [row.id, row]));
  function indexName(name: string, person: RosterPerson) {
    const key = normalizeNameForComparison(name);
    const people = byName.get(key) ?? new Set();
    people.add(person);
    byName.set(key, people);
  }
  byId.forEach((person) => indexName(person.name, person));
  for (const { name, userId } of aliases) {
    const person = byId.get(userId);
    if (person) indexName(name, person);
  }
  return (person: HeritagePerson & { subtitle?: string }, confirmedId?: string) => {
    const listedCohort = person.subtitle?.match(/^(\d+)기(?:\s|$)/)?.[1];
    const cohort = person.graduationClass ?? (listedCohort ? Number(listedCohort) : undefined);
    const candidates = Array.from(byName.get(normalizeNameForComparison(person.name)) ?? []);
    return uniqueAlumniMatch(
      candidates.filter(
        (row) =>
          (!confirmedId || row.id === confirmedId) &&
          (!cohort || graduationClassLabel(row.generation) === `${cohort}기`) &&
          (!person.admissionYear ||
            row.admissionDate?.slice(0, 4) === String(person.admissionYear)),
      ),
    )?.id;
  };
}

function holdsOffice(group: { id: string }) {
  return !group.id.startsWith("former-") && group.id !== "representatives";
}

export const incumbentOfficers =
  currentOfficers?.groups.filter(holdsOffice).flatMap((group) => group.members) ?? [];
export type CurrentOfficeLabels = ReadonlyMap<string, readonly string[]>;

export function currentOfficeLabels(
  rows: RosterPerson[],
  aliases: Alias[],
  confirmedIds: ReadonlyMap<string, string>,
): CurrentOfficeLabels {
  const find = rosterLookup(rows, aliases);
  const labels = new Map<string, string[]>();
  for (const officer of incumbentOfficers) {
    const id = find(officer, confirmedIds.get(normalizeNameForComparison(officer.name)));
    if (!id) continue;
    const titles = labels.get(id) ?? [];
    for (const label of [`${currentOfficerTerm}대 ${officer.title}`, officer.subtitle]) {
      if (label && !titles.includes(label)) titles.push(label);
    }
    labels.set(id, titles);
  }
  return labels;
}

const termTitle = /^(?:제\s*)?(\d+)(?:\s*[~～–-]\s*(\d+))?\s*대\s*(.+)$/;
const roleName = (title: string) => title.split("(")[0].replace(/\s+/g, "");
const executiveRoles = new Set(
  officerTerms.flatMap(({ groups }) =>
    groups
      .filter(holdsOffice)
      .flatMap(({ members }) => members.map(({ title }) => roleName(title))),
  ),
);

function supplementaryPosition(value: string | null) {
  const saved = value?.trim();
  if (!saved) return null;
  const match = termTitle.exec(saved);
  const role = match?.[3] ?? saved;
  if (role === "명예회장" || /^(?:부?기장|고문)$/.test(role)) return saved;
  if (!match) return executiveRoles.has(roleName(role)) ? null : saved;
  const start = Number(match[1]);
  const end = Number(match[2] ?? start);
  if (end < currentOfficerTerm) return saved;
  if (start >= currentOfficerTerm) return null;
  const last = currentOfficerTerm - 1;
  return `${start === last ? start : `${start}~${last}`}대 ${role}`;
}

export function directoryPosition(id: string, saved: string | null, current: CurrentOfficeLabels) {
  const labels = current.get(id) ?? [];
  const supplement = supplementaryPosition(saved);
  if (
    supplement &&
    !labels.some((label) => label.replace(/^\d+기\s+/, "") === supplement || label === supplement)
  )
    return [...labels, supplement].join(" · ");
  return labels.join(" · ") || null;
}

export function directoryOfficeHistory(
  rows: (RosterPerson & { position: string | null })[],
  aliases: Alias[],
  activeRoles: ReadonlyMap<string, readonly string[]>,
) {
  const find = rosterLookup(rows, aliases);
  const history = new Map<string, { former: boolean; honorary: boolean }>();
  for (const row of rows) {
    const title = row.position?.trim() ?? "";
    const match = termTitle.exec(title);
    const role = match?.[3] ?? title;
    const honorary = role === "명예회장" || activeRoles.get(row.id)?.includes("명예회장") === true;
    history.set(row.id, {
      former: Boolean(
        match &&
        Number(match[1]) < currentOfficerTerm &&
        (honorary || executiveRoles.has(roleName(role))),
      ),
      honorary,
    });
  }
  function markFormer(person: HeritagePerson) {
    const id = find(person);
    const entry = id && history.get(id);
    if (entry) entry.former = true;
  }
  for (const president of presidents) {
    if (president.term < currentOfficerTerm) markFormer(president);
  }
  for (const { term, groups } of officerTerms) {
    if (term >= currentOfficerTerm) continue;
    for (const group of groups.filter(holdsOffice)) {
      for (const member of group.members) markFormer(member);
    }
  }
  return history;
}
