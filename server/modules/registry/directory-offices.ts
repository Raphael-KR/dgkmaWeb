import { currentOfficerTerm, officerTerms, presidents } from "@shared/heritage/content";
import { graduationClassLabel } from "../../lib/member-labels";

type Entry = {
  id: string;
  name: string;
  generation: string | null;
  position: string | null;
  admissionDate: string | null;
};
type Office = { current: boolean; former: boolean; honorary: boolean };

export function directoryOffices(
  rows: Entry[],
  aliases: { userId: string; name: string }[],
  activeRoles: ReadonlyMap<string, readonly string[]>,
) {
  const office = new Map<string, Office>();
  const byName = new Map<string, Set<string>>();
  const byId = new Map(rows.map((row) => [row.id, row]));
  function indexName(name: string, id: string) {
    const key = name.replace(/\s+/g, "");
    const ids = byName.get(key) ?? new Set();
    ids.add(id);
    byName.set(key, ids);
  }
  for (const row of rows) {
    indexName(row.name, row.id);
    const title = row.position?.trim() ?? "";
    const match = /^(?:제\s*)?(\d+)(?:\s*[~～–-]\s*(\d+))?\s*대\s*(.+)$/.exec(title);
    const start = Number(match?.[1]);
    const end = Number(match?.[2] ?? start);
    const role = match?.[3] ?? title;
    const datedOffice =
      Boolean(match) &&
      /^(?:회장|총회의장|(?:수석)?부회장|감사|(?:이사|총무|재무|기획|학술|홍보)(?:이사)?)$/.test(
        role,
      );
    const honorary = role === "명예회장" || activeRoles.get(row.id)?.includes("명예회장") === true;
    office.set(row.id, {
      current: datedOffice && start <= currentOfficerTerm && end >= currentOfficerTerm,
      former: (datedOffice || honorary) && start < currentOfficerTerm,
      honorary,
    });
  }
  for (const alias of aliases) if (byId.has(alias.userId)) indexName(alias.name, alias.userId);

  function matchOffice(
    name: string,
    term: number,
    title: string,
    graduation?: number,
    admission?: number,
  ) {
    let ids = Array.from(byName.get(name.replace(/\s+/g, "")) ?? []).filter((id) => {
      const row = byId.get(id)!;
      return (
        (!graduation || graduationClassLabel(row.generation) === `${graduation}기`) &&
        (!admission || row.admissionDate?.slice(0, 4) === String(admission))
      );
    });
    if (ids.length > 1 && term === currentOfficerTerm) {
      const office = title.split("(")[0].trim();
      const role = office.endsWith("이사") ? "이사" : office;
      ids = ids.filter((id) => activeRoles.get(id)?.includes(role));
    }
    if (ids.length !== 1) return;
    const flags = office.get(ids[0])!;
    if (term === currentOfficerTerm) flags.current = true;
    if (term < currentOfficerTerm) flags.former = true;
  }
  for (const president of presidents)
    matchOffice(
      president.name,
      president.term,
      "회장",
      president.graduationClass,
      president.admissionYear,
    );
  for (const { term, groups } of officerTerms) {
    for (const group of groups) {
      if (group.id.startsWith("former-") || group.id === "representatives") continue;
      for (const member of group.members) {
        const cohort = member.subtitle?.match(/^(\d+)기\s/);
        matchOffice(
          member.name,
          term,
          member.title,
          member.graduationClass ?? (cohort ? Number(cohort[1]) : undefined),
          member.admissionYear,
        );
      }
    }
  }
  return office;
}
