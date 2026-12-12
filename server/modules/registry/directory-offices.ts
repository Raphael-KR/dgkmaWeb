type Office = { term: number; position: string; subtitle: string | null };
export interface DirectoryOffices {
  currentTerm: number | null;
  roles: ReadonlySet<string>;
  members: ReadonlyMap<string, readonly Office[]>;
}

const termTitle = /^(?:제\s*)?(\d+)(?:\s*[~～–-]\s*(\d+))?\s*대\s*(.+)$/;
export const officeRoleName = (title: string) => title.split("(")[0].replace(/\s+/g, "");

function supplementaryPosition(value: string | null, offices: DirectoryOffices) {
  const saved = value?.trim();
  if (!saved) return null;
  const match = termTitle.exec(saved);
  const role = match?.[3] ?? saved;
  if (role === "명예회장" || /^(?:부?기장|고문)$/.test(role)) return saved;
  if (!match) return offices.roles.has(officeRoleName(role)) ? null : saved;
  const start = Number(match[1]);
  const end = Number(match[2] ?? start);
  if (offices.currentTerm === null || end < offices.currentTerm) return saved;
  if (start >= offices.currentTerm) return null;
  const last = offices.currentTerm - 1;
  return `${start === last ? start : `${start}~${last}`}대 ${role}`;
}

export function directoryPosition(id: string, saved: string | null, offices: DirectoryOffices) {
  const records = offices.members.get(id) ?? [];
  const labels = new Set<string>();
  for (const item of records.filter((row) => row.term === offices.currentTerm)) {
    labels.add(`${item.term}대 ${item.position}`);
    if (item.subtitle) labels.add(item.subtitle);
  }
  const supplement = supplementaryPosition(saved, offices);
  const range = supplement && termTitle.exec(supplement);
  for (const item of records.filter((row) => row.term !== offices.currentTerm)) {
    if (
      range &&
      range[3] === item.position &&
      item.term >= Number(range[1]) &&
      item.term <= Number(range[2] ?? range[1])
    )
      continue;
    labels.add(`${item.term}대 ${item.position}`);
  }
  if (
    supplement &&
    !Array.from(labels).some((label) => label.replace(/^\d+기\s+/, "") === supplement)
  ) {
    labels.add(supplement);
  }
  return Array.from(labels).join(" · ") || null;
}

export function directoryOfficeFlags(
  id: string,
  saved: string | null,
  activeRoles: readonly string[],
  offices: DirectoryOffices,
) {
  const records = offices.members.get(id) ?? [];
  const title = saved?.trim() ?? "";
  const range = termTitle.exec(title);
  const role = range?.[3] ?? title;
  const honorary =
    role === "명예회장" ||
    activeRoles.includes("명예회장") ||
    records.some((row) => row.term === offices.currentTerm && row.position === "명예회장");
  return {
    honorary,
    current: records.some((row) => row.term === offices.currentTerm),
    former:
      records.some((row) => offices.currentTerm !== null && row.term < offices.currentTerm) ||
      Boolean(
        range &&
        offices.currentTerm !== null &&
        Number(range[1]) < offices.currentTerm &&
        (honorary || offices.roles.has(officeRoleName(role))),
      ),
  };
}
