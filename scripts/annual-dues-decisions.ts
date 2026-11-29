import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { PoolClient } from "pg";
import { z } from "zod";
import { pool } from "../server/db";
import { readAnnualMembership } from "../server/modules/dues/annual-membership";
import { schedule2026 } from "../server/modules/dues/annual-eligibility";
import { CONFIRMATION_DATE } from "../server/modules/dues/association-membership-period";
import { koreaCalendarDay } from "../shared/domain/korea-date";

const source = "사무국 2026-11-21 확정본 및 연중 최고 직책 대조";
const ledgerSource = "회비수입 원장·연도별 및 회원별 피벗 대조";
const day = z.string().date();
const roles = z.enum([
  "일반회원",
  "이사",
  "감사",
  "총회의장",
  "부회장",
  "수석부회장",
  "회장",
  "명예회장",
]);
const opening = z
  .array(
    z.object({
      id: z.string().uuid(),
      role: roles,
      officeRole: roles,
      officeStatus: z.enum(["완납", "일부 납부", "미납"]),
      amount: z.number().int().nonnegative(),
      count: z.number().int().nonnegative(),
      eligible: z.boolean(),
    }),
  )
  .length(223);
type Member = Awaited<ReturnType<typeof readAnnualMembership>>[number];

async function review(
  c: PoolClient,
  year: number,
  on: string,
  through: string,
  kind: string,
  member: string | null,
  reference: string,
) {
  await c.query(
    `INSERT INTO public.dues_source_reviews(year,reviewed_on,data_through,kind,member_id,confirmed,source)
    VALUES ($1,$2,$3,$4,$5,true,$6) ON CONFLICT DO NOTHING`,
    [year, on, through, kind, member, reference],
  );
  const {
    rows: [row],
  } = await c.query(
    `SELECT id FROM public.dues_source_reviews WHERE year=$1 AND reviewed_on=$2 AND data_through=$3
    AND kind=$4 AND member_id IS NOT DISTINCT FROM $5::uuid AND confirmed AND source=$6`,
    [year, on, through, kind, member, reference],
  );
  if (!row) throw new Error("기존 자료 확인 기록과 입력의 날짜 또는 출처가 다릅니다.");
  return Number(row.id);
}

async function saveDecision(
  c: PoolClient,
  m: Member,
  kind: "opening" | "month-end",
  correction?: string,
) {
  const { status } = m;
  if (status.eligible === null || !m.ledgerReview) return false;
  const {
    rows: [previous],
  } = await c.query(
    `SELECT id,version,eligible,reason,paid,payment_count,rate_id,member_review_id,ledger_review_id
    FROM public.dues_decisions WHERE member_id=$1 AND as_of=$2 AND kind=$3 AND is_current FOR UPDATE`,
    [m.id, status.on, kind],
  );
  if (
    previous &&
    previous.eligible === status.eligible &&
    previous.reason === status.reason &&
    previous.paid === status.paidAmount &&
    previous.payment_count === m.paymentCount &&
    previous.rate_id === m.rateId &&
    previous.member_review_id === m.memberReview &&
    previous.ledger_review_id === m.ledgerReview
  )
    return true;
  if (previous && !correction)
    throw new Error("기존 확정값과 차이가 있습니다. 정정 사유를 지정해야 새 버전을 남깁니다.");
  if (previous)
    await c.query("UPDATE public.dues_decisions SET is_current=false WHERE id=$1", [previous.id]);
  await c.query(
    `INSERT INTO public.dues_decisions(member_id,as_of,kind,eligible,reason,paid,payment_count,rate_id,member_review_id,ledger_review_id,version,previous_id,correction_reason)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      m.id,
      status.on,
      kind,
      status.eligible,
      status.reason,
      status.paidAmount,
      m.paymentCount,
      m.rateId,
      m.memberReview,
      m.ledgerReview,
      (previous?.version ?? 0) + 1,
      previous?.id ?? null,
      previous ? correction : null,
    ],
  );
  return true;
}

async function seedOpening(c: PoolClient) {
  const entries = opening.parse(JSON.parse(readFileSync(0, "utf8")));
  const byId = new Map(entries.map((e) => [e.id, e]));
  if (byId.size !== entries.length) throw new Error("확정본에 중복된 동문 ID가 있습니다.");
  const { rows: stored } = await c.query(
    `SELECT d.member_id AS id,d.eligible,d.paid,d.payment_count,
       ARRAY(SELECT r.role FROM public.dues_member_roles r WHERE r.review_id=d.member_review_id) AS roles
     FROM public.dues_decisions d WHERE d.as_of=$1 AND d.kind='opening' AND d.is_current`,
    [CONFIRMATION_DATE],
  );
  if (stored.length) {
    if (
      stored.length !== entries.length ||
      stored.some((v) => {
        const e = byId.get(v.id);
        if (!e) return true;
        const expectedRoles = new Set([e.role, e.officeRole]);
        return (
          e.amount !== v.paid ||
          e.count !== v.payment_count ||
          e.eligible !== v.eligible ||
          v.roles.length !== expectedRoles.size ||
          !Array.from(expectedRoles).every((role) => v.roles.includes(role))
        );
      })
    )
      throw new Error("저장된 기준일 명단·직책·납부·자격과 확정본이 다릅니다.");
    console.log(JSON.stringify({ opening: stored.length, existing: true }));
    return;
  }
  for (const [role, rate] of Object.entries(schedule2026.rates)) {
    await c.query(
      `INSERT INTO public.dues_rates(year,role,version,effective_on,monthly,annual,source)
      VALUES(2026,$1,1,'2026-01-01',$2,$3,'2026년도 사무국 요율표 및 회원관리·회계 규정 별표 1')`,
      [role, rate.monthly, rate.annual],
    );
  }
  await review(c, 2026, CONFIRMATION_DATE, CONFIRMATION_DATE, "opening", null, source);
  await review(c, 2026, CONFIRMATION_DATE, "2026-11-20", "ledger", null, ledgerSource);
  for (const e of entries) {
    const reviewed = await review(
      c,
      2026,
      CONFIRMATION_DATE,
      CONFIRMATION_DATE,
      "opening",
      e.id,
      source,
    );
    for (const role of new Set([e.role, e.officeRole]))
      await c.query(
        `INSERT INTO public.dues_member_roles(member_id,year,role,observed_on,review_id)
      VALUES($1,2026,$2,$3,$4)`,
        [e.id, role, CONFIRMATION_DATE, reviewed],
      );
  }
  const results = await readAnnualMembership(c, [...byId.keys()], CONFIRMATION_DATE);
  const compared: Record<string, { 충족: number; 미충족: number }> = {};
  let different = 0;
  for (const m of results) {
    const e = byId.get(m.id)!;
    if (
      m.status.eligible !== e.eligible ||
      m.status.paidAmount !== e.amount ||
      m.paymentCount !== e.count
    )
      different++;
    const bucket = (compared[e.officeStatus] ??= { 충족: 0, 미충족: 0 });
    if (m.status.eligible === true) bucket.충족++;
    else bucket.미충족++;
  }
  console.log(JSON.stringify({ opening: results.length, different, compared }));
  if (different || results.length !== entries.length)
    throw new Error("기준일 명단과 개발 판정 대조가 일치하지 않습니다.");
  for (const m of results) await saveDecision(c, m, "opening");
}

async function run() {
  const { values } = parseArgs({
    options: {
      opening: { type: "boolean" },
      "month-end": { type: "string" },
      "ledger-through": { type: "string" },
      on: { type: "string" },
      apply: { type: "boolean" },
      correction: { type: "string" },
    },
  });
  if ([values.opening, values["ledger-through"], values["month-end"]].filter(Boolean).length !== 1)
    throw new Error("기준일, 원장 검산일 또는 월말 중 하나를 지정하세요.");
  if (
    process.env.REPL_ID !== "dc5e5541-525b-4ad6-b914-2d2db70cb4a9" ||
    process.env.REPLIT_DEPLOYMENT === "1" ||
    process.env.PGDATABASE !== "heliumdb" ||
    !process.env.PGHOST ||
    !process.env.PGUSER
  )
    throw new Error("Replit 개발 PG 연결이 필요합니다.");
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
    const {
      rows: [db],
    } = await c.query("SELECT current_database() AS db");
    if (db.db !== "heliumdb") throw new Error("개발 DB 이름 불일치");
    await c.query("SELECT pg_advisory_xact_lock(627031126)");
    const today = koreaCalendarDay(),
      on = day.parse(values.on ?? today);
    if (on > today) throw new Error("미래의 대조일은 확정할 수 없습니다.");
    if (values.opening) await seedOpening(c);
    else if (values["ledger-through"]) {
      const through = day.parse(values["ledger-through"]);
      const {
        rows: [r],
      } = await c.query(
        "SELECT to_char(max(received_on),'YYYY-MM-DD') as last FROM public.dues_receipts",
      );
      if (through > on || r.last > through)
        throw new Error("원장 확인 범위가 개발 입금 범위와 다릅니다.");
      await review(c, Number(through.slice(0, 4)), on, through, "ledger", null, ledgerSource);
      console.log(JSON.stringify({ reviewedOn: on, through }));
    } else {
      const end = day.parse(values["month-end"]);
      const next = new Date(end + "T00:00:00Z");
      next.setUTCDate(next.getUTCDate() + 1);
      if (end >= today || next.getUTCDate() !== 1)
        throw new Error("종료된 한국 월말 날짜가 필요합니다.");
      // A month may only close after reconciliation through its final day.
      const {
        rows: [coverage],
      } = await c.query(
        `SELECT id FROM public.dues_source_reviews WHERE kind='ledger' AND confirmed
        AND year=$1 AND data_through >= $2 AND reviewed_on <= $3 ORDER BY reviewed_on DESC LIMIT 1`,
        [Number(end.slice(0, 4)), end, on],
      );
      if (!coverage) throw new Error("월말까지 원장 검산이 필요합니다.");
      const { rows: scope } =
        await c.query(`SELECT id FROM public.users WHERE joined_at IS NOT NULL OR is_verified OR membership_history <> '[]'::jsonb
        UNION SELECT member_id FROM public.dues_source_reviews WHERE member_id IS NOT NULL`);
      const result = await readAnnualMembership(
        c,
        scope.map((s) => s.id),
        end,
        on,
      );
      let confirmed = 0,
        unknown = 0;
      for (const m of result) {
        if (await saveDecision(c, m, "month-end", values.correction?.trim())) confirmed++;
        else unknown++;
      }
      console.log(JSON.stringify({ end, confirmed, unknown }));
    }
    await c.query(values.apply ? "COMMIT" : "ROLLBACK");
    console.log(values.apply ? "개발 확정값 반영" : "미리보기 완료");
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
}
run()
  .catch((err) => {
    console.error(
      err instanceof Error && !("code" in err) ? err.message : "개발 판정 자료 처리 실패",
      err?.code ?? "",
    );
    process.exitCode = 1;
  })
  .finally(() => pool.end());
