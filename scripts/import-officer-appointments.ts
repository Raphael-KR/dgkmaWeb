import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { eq, getTableColumns, sql } from "drizzle-orm";
import archivedOfficers from "../shared/heritage/officers.json";
import archivedPresidents from "../shared/heritage/presidents.json";
import type { Officer, OfficerTerm } from "../shared/heritage/types";
import { db, pool } from "../server/db";
import {
  alumniNameAliases,
  officerAppointments,
  officerMemberHistory,
  officerPresidents,
  officerTermRoster,
  users,
} from "../server/db/schema";
import { graduationClassLabel } from "../server/lib/member-labels";
import { normalizeNameForComparison } from "../server/modules/registry/alumni-match";
import { readDevelopmentOfficerBindings } from "./lib/import-officer-bindings";
import { inRoster, rosterName } from "../server/modules/registry/roster";

class ImportFailure extends Error {}
function requireMatch(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ImportFailure(message);
}
type Appointment = Omit<typeof officerAppointments.$inferSelect, "id">;
type Candidate = { id: string; generation: string | null; admissionDate: string | null };

function archiveRows() {
  const terms: OfficerTerm[] = archivedOfficers.terms;
  const rows: Appointment[] = [];
  const presidentTerms = new Set<number>();
  for (const president of archivedPresidents) {
    const term = president.term;
    requireMatch(!presidentTerms.has(term), `중복된 회장 대수 ${term}`);
    presidentTerms.add(term);
    let order = 0;
    let chairs = 0;
    const archive = terms.find((t) => t.term === term);
    const groups = archive?.groups ?? [
      {
        id: "leaders",
        title: "회장단",
        members: [{ title: "회장", name: president.name } as Officer],
      },
    ];
    for (const group of groups) {
      if (term === 18 && group.id === "former-presidents") {
        const previousPresidents = new Set(
          archivedPresidents
            .filter((president) => president.term < term)
            .map((president) => president.name),
        );
        requireMatch(
          group.members.length === 14 &&
            new Set(group.members.map((person) => person.name)).size === 14 &&
            group.members.every(
              ({ name, title, ...details }) =>
                title === "전임회장" &&
                previousPresidents.has(name) &&
                Object.keys(details).length === 0,
            ),
          "제18대 전임회장단이 제외하기로 한 14개 중복 표기와 다릅니다.",
        );
        order += group.members.length; // Keep the original order numbers of subsequent records.
        continue;
      }
      const holdsOffice = !group.id.startsWith("former-") && group.id !== "representatives";
      for (let index = 0; index < group.members.length; index++) {
        const person = group.members[index];
        const chair = holdsOffice && person.title === "회장";
        const refs = archive ? [`officers.json#${term}/${group.id}/${index + 1}`] : [];
        if (chair) {
          chairs++;
          requireMatch(
            person.name === president.name &&
              (person.graduationClass === undefined ||
                person.graduationClass === president.graduationClass) &&
              (person.admissionYear === undefined ||
                person.admissionYear === president.admissionYear),
            `제${term}대 회장 자료 불일치`,
          );
          refs.push(`presidents.json#${term}`);
        }
        rows.push({
          term,
          memberId: null,
          recordedName: person.name,
          position: person.title,
          startYear: chair ? president.startYear : null,
          endYear: chair ? president.endYear : null,
          duesFrom: null,
          duesThrough: null,
          sourceRefs: refs,
          groupKey: group.id,
          groupTitle: group.title,
          displayOrder: ++order,
          holdsOffice,
          isCurrentTerm: chair && term === archivedOfficers.currentTerm,
          subtitle: person.subtitle ?? null,
          photo: person.photo ?? null,
          admissionYear: (chair ? president.admissionYear : person.admissionYear) ?? null,
          graduationClass: (chair ? president.graduationClass : person.graduationClass) ?? null,
          documentIds: (chair && president.documentIds) || [],
        });
      }
    }
    requireMatch(chairs === 1, `제${term}대 회장 대조 실패`);
  }
  requireMatch(
    new Set(terms.map((t) => t.term)).size === terms.length &&
      terms.every((t) => presidentTerms.has(t.term)),
    "임원 대수 대조 실패",
  );
  return rows.sort((a, b) => a.term - b.term || a.displayOrder - b.displayOrder);
}

function linkMembers(
  rows: Appointment[],
  candidates: Map<string, Map<string, Candidate>>,
  confirmed: Map<string, string>,
) {
  const used = new Set<string>();
  for (const row of rows) {
    if (!row.holdsOffice) continue;
    const name = normalizeNameForComparison(row.recordedName);
    const id = row.term === archivedOfficers.currentTerm ? confirmed.get(name) : undefined;
    const subtitleClass = row.subtitle?.match(/^(\d+)기(?:\s|$)/)?.[1];
    const cohort = row.graduationClass ?? (subtitleClass ? Number(subtitleClass) : null);
    const matches = Array.from(candidates.get(name)?.values() ?? []).filter(
      (person) =>
        (!id || person.id === id) &&
        (!cohort || graduationClassLabel(person.generation) === `${cohort}기`) &&
        (!row.admissionYear || person.admissionDate?.slice(0, 4) === String(row.admissionYear)),
    );
    if (matches.length === 1) row.memberId = matches[0].id;
    if (id && row.memberId === id) used.add(name);
  }
  requireMatch(used.size === confirmed.size, "사무국 확인 UUID 대조 실패");
  const active = rows.filter((r) => r.term === archivedOfficers.currentTerm && r.holdsOffice);
  requireMatch(
    active.every((r) => r.memberId),
    "현 대수의 기존 UUID 연결 대조 실패",
  );
}

async function run() {
  const args = process.argv.slice(2);
  const apply = args.length === 2 && args[0] === "--apply" && /^[0-9a-f]{64}$/.test(args[1]);
  requireMatch(
    !args.length || apply,
    "사용법: import-officer-appointments.ts [--apply <미리보기 지문>]",
  );
  requireMatch(
    process.env.REPLIT_DEPLOYMENT !== "1" && process.env.PGDATABASE === "heliumdb",
    "개발 DB가 아닙니다.",
  );
  await db.transaction(
    async (tx) => {
      const target = await tx.execute(sql`SELECT current_database() AS name`);
      requireMatch(target.rows[0]?.name === "heliumdb", "개발 DB 연결 대조 실패");
      if (apply) {
        await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
        await tx.execute(sql`LOCK TABLE public.officer_appointments IN SHARE ROW EXCLUSIVE MODE`);
        await tx.execute(sql`LOCK TABLE public.users, public.alumni_name_aliases IN SHARE MODE`);
      }
      const rows = archiveRows();
      const names = await tx
        .select({
          id: users.id,
          name: rosterName,
          generation: users.generation,
          admissionDate: users.admissionDate,
          alias: alumniNameAliases.name,
        })
        .from(users)
        .leftJoin(alumniNameAliases, eq(alumniNameAliases.userId, users.id))
        .where(inRoster);
      const candidates = new Map<string, Map<string, Candidate>>();
      for (const person of names) {
        for (const label of [person.name, person.alias]) {
          if (!label) continue;
          const key = normalizeNameForComparison(label);
          const entries = candidates.get(key) ?? new Map<string, Candidate>();
          entries.set(person.id, person);
          candidates.set(key, entries);
        }
      }
      linkMembers(
        rows,
        candidates,
        await readDevelopmentOfficerBindings(archivedOfficers.currentTerm),
      );
      const digest = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
      const { id: _id, ...columns } = getTableColumns(officerAppointments);
      const stored = () =>
        tx
          .select(columns)
          .from(officerAppointments)
          .orderBy(officerAppointments.term, officerAppointments.displayOrder);
      let existing = await stored();
      const before = existing.length;
      if (apply) {
        requireMatch(args[1] === digest, "미리보기 이후 이관 자료 또는 UUID 연결이 달라졌습니다.");
        if (!before) {
          await tx.insert(officerAppointments).values(rows);
          existing = await stored();
        }
      }
      const linked = rows.filter((r) => r.holdsOffice && r.memberId);
      const offices = rows.filter((r) => r.holdsOffice);
      if (existing.length) {
        requireMatch(
          isDeepStrictEqual(existing, rows),
          "기존 재임표와 최초 이관 입력이 다릅니다. 기존 기록을 보존합니다.",
        );
        const publicRows = await tx
          .select({
            term: officerTermRoster.term,
            order: officerTermRoster.displayOrder,
            name: officerTermRoster.recordedName,
            position: officerTermRoster.position,
          })
          .from(officerTermRoster)
          .orderBy(officerTermRoster.term, officerTermRoster.displayOrder);
        requireMatch(
          isDeepStrictEqual(
            publicRows,
            rows.map((r) => ({
              term: r.term,
              order: r.displayOrder,
              name: r.recordedName,
              position: r.position,
            })),
          ),
          "공개 대수별 명단 불일치",
        );
        const presidents = await tx
          .select({
            term: officerPresidents.term,
            name: officerPresidents.recordedName,
            startYear: officerPresidents.startYear,
            endYear: officerPresidents.endYear,
          })
          .from(officerPresidents)
          .orderBy(officerPresidents.term);
        requireMatch(
          isDeepStrictEqual(
            presidents,
            archivedPresidents.map(({ term, name, startYear, endYear }) => ({
              term,
              name,
              startYear,
              endYear,
            })),
          ),
          "회장 명단 또는 재임 기간 불일치",
        );
        const members = await tx
          .select({
            id: officerMemberHistory.memberId,
            term: officerMemberHistory.term,
            order: officerMemberHistory.displayOrder,
            position: officerMemberHistory.position,
          })
          .from(officerMemberHistory)
          .orderBy(officerMemberHistory.term, officerMemberHistory.displayOrder);
        requireMatch(
          isDeepStrictEqual(
            members,
            linked.map((r) => ({
              id: r.memberId,
              term: r.term,
              order: r.displayOrder,
              position: r.position,
            })),
          ),
          "동문별 재임 또는 UUID 불일치",
        );
      }
      console.log(
        JSON.stringify({
          database: "heliumdb",
          mode: apply ? "apply" : "preview",
          before,
          records: rows.length,
          terms: archivedPresidents.length,
          offices: offices.length,
          reference: rows.length - offices.length,
          linked: linked.length,
          unlinked: offices.length - linked.length,
          current: linked.filter((r) => r.term === archivedOfficers.currentTerm).length,
          verified: existing.length,
          digest,
        }),
      );
    },
    { isolationLevel: "repeatable read", accessMode: apply ? "read write" : "read only" },
  );
}

void run()
  .catch((error: unknown) => {
    console.error(
      error instanceof ImportFailure
        ? error.message
        : `임원 이관 실패 (${error instanceof Error ? error.name : "unknown"})`,
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
