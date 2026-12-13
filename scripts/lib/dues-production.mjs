import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import pg from "pg";
import { readAnnualMembership } from "../../server/modules/dues/annual-membership.ts";
import {
  hasLedgerReviewTime,
  lastVerifiedDeposit,
  readLedgerReview,
  recordVerifiedLedgerReview,
} from "../../server/modules/dues/ledger-review.ts";
import { koreaCalendarDay } from "../../shared/domain/korea-date.ts";
import { developmentClient } from "./dues-db-preview.mjs";
import { assessProductionWindow, recheckCandidates } from "./rights-ledger-members.mjs";
import {
  readState,
  classify,
  eligible,
  applyChanges,
  reconcileMembers,
} from "./dues-sync-development.mjs";

class PromotionError extends Error {}
function requireMatch(condition, message) {
  if (!condition) throw new PromotionError(message);
}

async function open(client, target, write, role) {
  await client.connect();
  await client.query(
    write
      ? "BEGIN ISOLATION LEVEL READ COMMITTED"
      : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
  );
  const {
    rows: [row],
  } = await client.query(
    "SELECT current_database() AS name,current_user AS actor,current_setting('transaction_read_only') AS readonly",
  );
  requireMatch(
    row.name === target && row.readonly === (write ? "off" : "on") && (!role || row.actor === role),
    "대상 DB 또는 읽기·쓰기 모드를 확인하세요.",
  );
}

async function protections(db) {
  const sql = `SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) AS trigger,
    pg_get_functiondef(p.oid) AS routine
    FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE c.relnamespace='public'::regnamespace AND (c.relname,t.tgname) IN
    (('users','clear_withdrawn_dues_evidence'),('dues_member_roles','dues_role_period'))
    ORDER BY c.relname`;
  return (await db.query(sql)).rows;
}

async function evidence(db) {
  const {
    rows: [result],
  } = await db.query(`SELECT
    (SELECT coalesce(jsonb_agg(to_jsonb(r)-'id' ORDER BY year,role,version),'[]') FROM public.dues_rates r) AS rates,
    (SELECT coalesce(jsonb_agg(CASE WHEN to_jsonb(r)->>'data_through_time' IS NULL
      THEN to_jsonb(r)-'id'-'data_through_time' ELSE to_jsonb(r)-'id' END
      ORDER BY year,reviewed_on,kind,member_id),'[]')
      FROM public.dues_source_reviews r WHERE r.kind IN ('ledger','roles','relink')
      OR EXISTS (SELECT 1 FROM public.dues_member_roles mr
        WHERE mr.review_id=r.id AND mr.role='명예회원')) AS reviews,
    (SELECT coalesce(jsonb_agg((to_jsonb(r)-'id'-'review_id') || jsonb_build_object(
      'reviewed_on',v.reviewed_on,'review_kind',v.kind,'review_member',v.member_id)
      ORDER BY r.year,r.member_id,r.role,r.observed_on),'[]')
      FROM public.dues_member_roles r JOIN public.dues_source_reviews v ON v.id=r.review_id
      WHERE r.role='명예회원') AS roles`);
  return result;
}

async function installEvidence(db, source) {
  const reviewTimeColumn = (await hasLedgerReviewTime(db)) ? ",data_through_time" : "";
  requireMatch(
    reviewTimeColumn || !source.reviews.some((review) => review.data_through_time != null),
    "입금 시각이 있는 검산 근거를 이전하려면 운영 검산 시각 컬럼을 먼저 적용하세요.",
  );
  await db.query(
    `INSERT INTO public.dues_rates(year,role,version,effective_on,monthly,annual,source)
    SELECT year,role,version,effective_on,monthly,annual,source FROM jsonb_populate_recordset(NULL::public.dues_rates,$1)`,
    [JSON.stringify(source.rates)],
  );
  await db.query(
    `INSERT INTO public.dues_source_reviews(year,reviewed_on,data_through,kind,member_id,confirmed,source${reviewTimeColumn})
    SELECT year,reviewed_on,data_through,kind,member_id,confirmed,source${reviewTimeColumn} FROM jsonb_populate_recordset(NULL::public.dues_source_reviews,$1)`,
    [JSON.stringify(source.reviews)],
  );
  await db.query(
    `INSERT INTO public.dues_member_roles(member_id,year,role,observed_on,term_from,term_to,review_id)
    SELECT r.member_id,r.year,r.role,r.observed_on,r.term_from,r.term_to,v.id FROM jsonb_to_recordset($1) AS
    r(member_id uuid,year int,role text,observed_on date,term_from date,term_to date,reviewed_on date,review_kind text,review_member uuid)
    JOIN public.dues_source_reviews v ON v.year=r.year AND v.reviewed_on=r.reviewed_on AND v.kind=r.review_kind
      AND v.member_id IS NOT DISTINCT FROM r.review_member`,
    [JSON.stringify(source.roles)],
  );
  requireMatch(
    isDeepStrictEqual(source, await evidence(db)),
    "운영에 등록한 판정 근거의 재검산 차이",
  );
}

async function compareMembers(dev, prod, day, initial) {
  const development = await readAnnualMembership(dev, null, day);
  const production = initial
    ? await readAnnualMembership(prod, null, day)
    : await readAnnualMembership(prod, null, day, day, [], "onboarding");
  const byId = new Map(production.map((row) => [row.id, row]));
  let differences = 0;
  const tiers = {};
  for (const { id, status, assessment, paymentCount } of development) {
    const other = byId.get(id);
    if (
      !other ||
      paymentCount !== other.paymentCount ||
      assessment.rate?.role !== other.assessment.rate?.role ||
      assessment.rate?.monthly !== other.assessment.rate?.monthly ||
      assessment.rate?.annual !== other.assessment.rate?.annual ||
      status.eligible !== other.status.eligible ||
      status.tier !== other.status.tier ||
      status.paidAmount !== other.status.paidAmount ||
      status.isPaid !== other.status.isPaid
    )
      differences++;
    if (other) {
      tiers[other.status.tier] = (tiers[other.status.tier] ?? 0) + 1;
      byId.delete(id);
    }
  }
  differences += byId.size;
  if (initial)
    requireMatch(
      development.length > 0 && differences === 0,
      "동일 기준일 개발·운영 회원별 납부·요율·등급 차이 " + differences + "건",
    );
  return {
    day,
    members: development.length,
    productionMembers: production.length,
    differences,
    tiers,
  };
}

function expectedProductionTotals(verifiedTotals, receipts, target) {
  const totals = structuredClone(verifiedTotals);
  for (const receipt of receipts) {
    const stored = target.byId.get(receipt.receiptKey);
    if (!stored) continue;
    for (const allocation of receipt.allocations) {
      // A production withdrawal can precede a development withdrawal. Accounting totals
      // still include the allocation, while the production member no longer owns it.
      if (!allocation.userId || stored.payments.get(allocation.allocationKey)?.userId !== null)
        continue;
      const member = allocation.userId + "/" + allocation.year;
      const detached = "detached/" + allocation.year;
      requireMatch(totals[member]?.count > 0, "연결 해제한 납부의 기존 귀속을 확인하세요.");
      totals[member].count--;
      totals[member].amount -= allocation.amount;
      if (!totals[member].count) delete totals[member];
      totals[detached] ??= { count: 0, amount: 0 };
      totals[detached].count++;
      totals[detached].amount += allocation.amount;
    }
  }
  return totals;
}

function validateCorrections(changes, state) {
  for (const receipt of changes.corrected) {
    const old = state.byId.get(receipt.receiptKey);
    requireMatch(
      old.receivedOn === receipt.receivedOn && old.bankAmount === receipt.bankAmount,
      "운영 원거래의 입금일·은행 금액이 개발 검산본과 다릅니다.",
    );
    const allocations = new Map(receipt.allocations.map((a) => [a.allocationKey, a]));
    for (const payment of old.payments.values()) {
      const next = allocations.get(payment.allocationKey);
      requireMatch(
        payment.userId !== null &&
          (!payment.attached ||
            (next &&
              next.userId === payment.userId &&
              next.year === payment.year &&
              next.amount === payment.amount)),
        "운영에서 연결을 해제했거나 별도 증빙이 있는 배분의 정정을 확인하세요.",
      );
    }
  }
}

export async function runProduction(mode, input) {
  requireMatch(
    ["preview", "structure", "apply", "verify", "rights"].includes(mode),
    "운영 회비 실행 모드를 확인하세요.",
  );
  const write = mode === "apply" || mode === "structure";
  const dev = mode === "rights" ? null : developmentClient();
  const maintenance = input.initial || mode === "structure";
  requireMatch(
    !(input.window || input.compareRights || mode === "rights") ||
      (!maintenance && (mode === "verify" || mode === "rights")),
    "안내 판정은 운영 조회 연결로만 수행합니다.",
  );
  const role = maintenance ? undefined : write ? "dgkma_dues" : "dgkma_read";
  const connectionString = maintenance
    ? process.env.PROD_DATABASE_URL
    : write
      ? process.env.PROD_DUES_DATABASE_URL
      : process.env.PROD_DATABASE_READONLY_URL;
  requireMatch(Boolean(connectionString), "Replit 운영 DB Secret을 확인하세요.");
  const prod = new pg.Client({
    connectionString,
    application_name: "dues-ledger-promotion",
    connectionTimeoutMillis: 15000,
    statement_timeout: 90000,
    options: write ? "-c lock_timeout=8s" : "-c default_transaction_read_only=on",
  });
  try {
    if (dev) await open(dev, "heliumdb", false);
    await open(prod, "neondb", write, role);
    if (mode === "rights") {
      const target = await readState(prod);
      const through = await readLedgerReview(prod);
      requireMatch(
        through && through === lastVerifiedDeposit([...target.byId.values()]),
        "운영 원장 검산 시각 확인 필요",
      );
      const currentRights = await recheckCandidates(prod, input.members, target);
      await prod.query("COMMIT");
      return { currentRights, through };
    }
    const devState = await readState(dev);
    requireMatch(
      input.devVersion && devState.version === input.devVersion,
      "검산 후 개발 원장이 변경됐습니다. 다시 검산하세요.",
    );
    const required = await protections(dev);
    requireMatch(
      required.length === 2 && required.every((t) => t.tgenabled === "O"),
      "개발 회비 보호 트리거를 확인하세요.",
    );
    let installed = await protections(prod);
    if (mode === "structure") {
      requireMatch(input.initial, "최초 전환에서만 보호 구조를 설치할 수 있습니다.");
      if (!installed.length) {
        await prod.query(
          await readFile(new URL("./annual-dues-triggers.sql", import.meta.url), "utf8"),
        );
        installed = await protections(prod);
      }
    }
    const protectedTarget = isDeepStrictEqual(required, installed);
    requireMatch(
      protectedTarget || (mode === "preview" && input.initial && !installed.length),
      "운영 보호 함수·트리거가 개발 정의와 다릅니다.",
    );
    if (mode === "structure") {
      await prod.query("COMMIT");
      return { triggers: installed.length };
    }

    if (write) {
      // Same order as withdrawal: lock the live roster before dues evidence and receipts.
      // Read committed gives the first read after waiting a fresh snapshot.
      await prod.query(
        maintenance
          ? "LOCK TABLE public.users,public.dues_source_reviews,public.dues_member_roles,public.dues_rates,public.dues_receipts,public.payments IN SHARE ROW EXCLUSIVE MODE"
          : "SELECT public.lock_dues_promotion()",
      );
    }
    let referenceCounts;
    if (input.initial) {
      const source = await evidence(dev),
        target = await evidence(prod);
      requireMatch(
        source.rates.some((rate) => rate.role === "일반회원") &&
          source.reviews.some((review) => review.kind === "ledger" && review.confirmed),
        "개발 일반회원 요율과 원장 검산 근거를 확인하세요.",
      );
      const identical = isDeepStrictEqual(source, target);
      const empty = Object.values(target).every((rows) => !rows.length);
      requireMatch(
        identical || (empty && mode !== "verify"),
        "운영의 기존 판정 근거와 개발 자료가 다릅니다.",
      );
      const subjects = [
        ...new Set([...source.reviews, ...source.roles].map((r) => r.member_id).filter(Boolean)),
      ];
      const matched = await prod.query(
        "SELECT id FROM public.users WHERE id=ANY($1::uuid[]) AND alumni_status IS DISTINCT FROM '동문회 탈퇴자' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(membership_history) e WHERE e->>'type'='탈퇴원 접수')",
        [subjects],
      );
      requireMatch(
        matched.rowCount === subjects.length,
        "직책·회비 근거에 연결된 운영 동문과 탈퇴 이력을 확인하세요.",
      );
      if (write && !identical) await installEvidence(prod, source);
      referenceCounts = Object.fromEntries(
        Object.entries(source).map(([key, rows]) => [key, rows.length]),
      );
    }

    const target = await readState(prod);
    const receipts = [...devState.byId.values()].map((r) => ({
      ...r,
      receiptKey: r.id,
      allocations: [...r.payments.values()],
    }));
    const changes = classify(target, receipts);
    validateCorrections(changes, target);
    await eligible(prod, changes, target);
    const changed = [...changes.added, ...changes.corrected];
    // An old receipt must not reconnect a withdrawn member, even if a later admission is recorded.
    const linked = changed.flatMap((r) =>
      r.allocations
        .filter(
          (a) =>
            a.userId &&
            target.byId.get(r.receiptKey)?.payments.get(a.allocationKey)?.userId !== a.userId,
        )
        .map((a) => ({ id: a.userId, paid: r.receivedOn })),
    );
    if (linked.length) {
      const past = await prod.query(
        `SELECT 1 FROM jsonb_to_recordset($1) a(id uuid,paid date)
        JOIN public.users u ON u.id=a.id WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(u.membership_history) e
          WHERE e->>'type'='탈퇴원 접수' AND ((e->>'at')::timestamptz AT TIME ZONE 'Asia/Seoul')::date>=a.paid)
        LIMIT 1`,
        [JSON.stringify(linked)],
      );
      requireMatch(!past.rowCount, "탈퇴 이전 입금의 재연결에는 별도의 사무국 확인이 필요합니다.");
    }
    if (mode === "verify")
      requireMatch(!changed.length, "운영 원입금 차이 " + changed.length + "건");
    if (write) await applyChanges(prod, changes);
    const reconciliation = await reconcileMembers(
      prod,
      expectedProductionTotals(input.totals, receipts, target),
    );
    let membership;
    const reviewTimeInstalled = await hasLedgerReviewTime(prod);
    if (mode !== "preview") {
      requireMatch(
        !reconciliation.mismatches,
        "운영 회원·귀속연도별 납부액·횟수 불일치 " + reconciliation.mismatches + "건",
      );
      if (write) {
        const remaining = classify(await readState(prod), receipts);
        requireMatch(
          !remaining.added.length && !remaining.corrected.length,
          "반영 후 운영 원입금 차이가 있습니다.",
        );
        if (reviewTimeInstalled) {
          const through = lastVerifiedDeposit(receipts);
          requireMatch(
            (await readLedgerReview(dev)) === through,
            "개발의 검산 기록과 실제 입금 범위가 다릅니다.",
          );
          await recordVerifiedLedgerReview(prod, through);
        }
      }
      if (input.initial || input.compareRights)
        membership = await compareMembers(dev, prod, koreaCalendarDay(), input.initial);
    }
    const recordedThrough = await readLedgerReview(prod);
    let assessment;
    if (input.window) {
      requireMatch(
        recordedThrough && recordedThrough === lastVerifiedDeposit(receipts),
        "운영 원장 검산 시각이 일치하지 않아 안내를 보류합니다.",
      );
      // A missing read grant must hold invitations without losing the verified
      // settlement or falling back to development history.
      await prod.query("SAVEPOINT onboarding_rights");
      try {
        assessment = await assessProductionWindow(prod, input.window, target);
      } catch (error) {
        await prod.query("ROLLBACK TO SAVEPOINT onboarding_rights");
        assessment = {
          blocked: /^[0-9A-Z]{5}$/.test(error.code ?? "") ? error.code : "unverified",
        };
      }
      await prod.query("RELEASE SAVEPOINT onboarding_rights");
    }
    await prod.query("COMMIT");
    return {
      mode,
      receipts: receipts.length,
      allocations: receipts.reduce((n, r) => n + r.allocations.length, 0),
      added: changes.added.length,
      corrected: changes.corrected.length,
      memberYearDifferences: reconciliation.mismatches,
      recordedThrough,
      reviewTimeInstalled,
      protectedTarget,
      referenceCounts,
      membership,
      assessment,
    };
  } catch (error) {
    await prod.query("ROLLBACK").catch(() => {});
    if (error instanceof PromotionError) throw error;
    throw new PromotionError(
      "운영 회비 대조 실패 (" +
        (/^[0-9A-Z]{5}$/.test(error.code ?? "") ? error.code : "입력·DB 확인") +
        ").",
    );
  } finally {
    if (dev) await dev.end().catch(() => {});
    await prod.end().catch(() => {});
  }
}
