import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import session from "express-session";
import type { Payment } from "@shared/schema";
import { ANNUAL_DUES } from "@shared/schema";
import { koreaCalendarDay, koreaCalendarYear } from "@shared/domain/korea-date";
import { registerRoutes } from "../../routes";
import { DatabaseStorage, storage } from "../../storage";
import { pool } from "../../db";
import { evaluateMember } from "./annual-membership";

type MembershipTestServer = Awaited<ReturnType<typeof startMembershipTestServer>>;

async function startMembershipTestServer() {
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "membership-test-session-secret",
      resave: false,
      saveUninitialized: false,
    }),
  );
  app.post("/__test/session/:userId", (req, res) => {
    req.session.userId = req.params.userId;
    res.json({ ok: true });
  });

  const server = await registerRoutes(app, {
    getUserForAdmin: async () => ({ isAdmin: false }),
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new TypeError("테스트 서버의 TCP 주소를 확인할 수 없습니다.");
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

async function createMembershipSession(
  server: MembershipTestServer,
  userId: string,
): Promise<string> {
  const response = await fetch(`${server.baseUrl}/__test/session/${userId}`, { method: "POST" });
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie);
  return cookie;
}

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 1,
    userId: "00000000-0000-4000-8000-000000000077",
    amount: ANNUAL_DUES,
    year: koreaCalendarYear(),
    type: "연회비",
    status: "completed",
    receiptUrl: "https://private.example/receipt",
    createdAt: new Date("2026-06-15T03:00:00.000Z"),
    ...overrides,
  };
}

test("production and development use the same member's ledger assessment", async (t) => {
  const deployment = process.env.REPLIT_DEPLOYMENT;
  t.after(() => {
    if (deployment === undefined) delete process.env.REPLIT_DEPLOYMENT;
    else process.env.REPLIT_DEPLOYMENT = deployment;
  });
  const evidence = ledgerEvidence(koreaCalendarDay());
  evidence.payments[0].amount = ANNUAL_DUES - 1;
  const expected = evaluateMember(evidence).status;
  const query = t.mock.method(pool, "query", async () => ({ rows: [evidence] }));
  const subject = new DatabaseStorage();
  for (const env of ["0", "1"]) {
    process.env.REPLIT_DEPLOYMENT = env;
    assert.deepEqual(await subject.getMembershipStatus(evidence.id), expected);
  }
  assert.equal(query.mock.callCount(), 2);
});

test("member payment history requires a session and reads only its own allocations", async (t) => {
  const stored = payment();
  assert.ok(stored.userId);
  const requested: string[] = [];
  t.mock.method(storage, "getMemberPaymentHistory", async (userId: string) => {
    requested.push(userId);
    return [];
  });
  const server = await startMembershipTestServer();
  try {
    const anonymous = await fetch(`${server.baseUrl}/api/payments/me`);
    assert.equal(anonymous.status, 401);
    assert.deepEqual(requested, []);

    const cookie = await createMembershipSession(server, stored.userId);
    const own = await fetch(`${server.baseUrl}/api/payments/me`, { headers: { Cookie: cookie } });
    assert.equal(own.status, 200);
    assert.equal(own.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await own.json(), []);
    assert.deepEqual(requested, [stored.userId]);
  } finally {
    await server.close();
  }
});

test("anonymous membership status request returns 401 without storage call", async (t) => {
  let storageCalls = 0;
  t.mock.method(storage, "getMembershipStatus", async () => {
    storageCalls += 1;
    throw new Error("익명 요청은 storage를 호출하면 안 됩니다.");
  });
  const server = await startMembershipTestServer();

  try {
    const response = await fetch(`${server.baseUrl}/api/membership/status`);

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "로그인이 필요합니다" });
    assert.equal(storageCalls, 0);
  } finally {
    await server.close();
  }
});

test("authenticated membership status uses only the session user id", async (t) => {
  const sessionUserId = "00000000-0000-4000-8000-000000000077";
  const requestedUserIds: string[] = [];
  t.mock.method(storage, "getMembershipStatus", async (userId: string) => {
    requestedUserIds.push(userId);
    return {
      year: koreaCalendarYear(),
      on: "2026-11-21",
      tier: "일반회원",
      eligible: false,
      reason: "insufficient-payment",
      dataThrough: "2026-11-20",
      lastPaidOn: null,
      isPaid: false,
      paidAmount: 0,
      annualDues: ANNUAL_DUES,
      currentYearPayment: null,
    };
  });
  const server = await startMembershipTestServer();

  try {
    const cookie = await createMembershipSession(server, sessionUserId);
    const response = await fetch(`${server.baseUrl}/api/membership/status?userId=999`, {
      headers: { Cookie: cookie },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(requestedUserIds, [sessionUserId]);
  } finally {
    await server.close();
  }
});

test("membership status errors return the fixed response", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(storage, "getMembershipStatus", async () => {
    throw new Error("private payment detail");
  });
  const server = await startMembershipTestServer();

  try {
    const cookie = await createMembershipSession(server, "00000000-0000-4000-8000-000000000077");
    const response = await fetch(`${server.baseUrl}/api/membership/status`, {
      headers: { Cookie: cookie },
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { message: "회원 등급 조회에 실패했습니다" });
  } finally {
    await server.close();
  }
});

function ledgerEvidence(asOf = "2026-11-21", paymentsThrough = asOf) {
  const original = payment();
  return {
    id: original.userId!,
    asOf,
    paymentsThrough,
    status: "미가입",
    graduation: null,
    joined: null,
    history: [],
    opening: true,
    openingComplete: true,
    roleReview: 1,
    ledgerReview: 1,
    through: "2026-11-20",
    relinkedOn: null,
    rates: [{ id: 1, role: "일반회원" as const, monthly: 2_000, annual: ANNUAL_DUES }],
    roles: [],
    payments: [
      {
        paidOn: "2026-06-15",
        amount: original.amount,
        createdAt: original.createdAt!.toISOString(),
      },
    ],
  };
}

test("monthly and annual qualification reflect the same member allocation independently", () => {
  const e = ledgerEvidence();
  const status = evaluateMember(e).status;
  assert.equal(status.eligible, true);
  assert.equal(status.isPaid, true);
  assert.deepEqual(status.currentYearPayment, { createdAt: e.payments[0].createdAt });
  e.payments[0].amount = ANNUAL_DUES - 1;
  const monthly = evaluateMember(e).status;
  assert.equal(monthly.eligible, true);
  assert.equal(monthly.isPaid, false);
  assert.equal(monthly.reason, "monthly-paid");
});

test("zero payments and missing evidence are distinct", () => {
  const e = { ...ledgerEvidence(), payments: [] };
  const confirmed = evaluateMember(e).status;
  assert.equal(confirmed.paidAmount, 0);
  assert.equal(confirmed.tier, "일반회원");
  const missing = evaluateMember({ ...e, ledgerReview: null }).status;
  assert.equal(missing.eligible, null);
  assert.equal(missing.tier, "등급 확인 필요");
  assert.equal(missing.paidAmount, null);
  const outside = evaluateMember({ ...ledgerEvidence(), opening: false, roleReview: null }).status;
  assert.equal(outside.reason, "membership-unknown");
  assert.equal(outside.eligible, null);
  assert.equal(outside.paidAmount, ANNUAL_DUES);
});

test("dues deadline uses posted instalments through the 10th and the full current month from the 11th", () => {
  const current = ledgerEvidence("2026-12-10");
  const previous = ledgerEvidence("2026-11-30", current.asOf);
  const monthly = current.rates[0].monthly;
  const payments = [{ ...current.payments[0], amount: 11 * monthly, paidOn: current.asOf }];
  const assessed = (day: string) =>
    evaluateMember(
      { ...current, asOf: day, paymentsThrough: day, payments },
      { ...previous, paymentsThrough: day, payments },
    ).status;
  assert.equal(assessed("2026-12-10").reason, "grace-period");
  assert.equal(assessed("2026-12-11").reason, "insufficient-payment");
  payments.push({ ...payments[0], amount: monthly, paidOn: "2026-12-12" });
  assert.equal(assessed("2026-12-11").eligible, false);
  assert.equal(assessed("2026-12-12").reason, "monthly-paid");
  payments[1].paidOn = "2026-12-10";
  assert.equal(assessed("2026-12-10").reason, "monthly-paid");
  assert.equal(assessed("2026-12-11").eligible, true);
});

test("a readmission starts a new period and can use reconnected payments of the same dues year", () => {
  const current = ledgerEvidence("2026-12-10");
  const previous = ledgerEvidence("2026-11-30", current.asOf);
  const history = [
    { type: "탈퇴원 접수", on: "2026-12-01" },
    { type: "가입 확정", on: current.asOf },
  ];
  current.payments[0].amount = previous.payments[0].amount = current.rates[0].monthly * 11;
  const rejoined = { ...current, history, relinkedOn: current.asOf };
  assert.equal(
    evaluateMember(rejoined, { ...previous, history }).status.reason,
    "insufficient-payment",
  );
  rejoined.payments[0].amount += current.rates[0].monthly;
  assert.equal(evaluateMember(rejoined, { ...previous, history }).status.reason, "monthly-paid");
});

test("year-boundary grace uses December dues without adding them to new-year payments", () => {
  const e = {
    ...ledgerEvidence("2027-01-10"),
    roleReview: null,
    ledgerReview: null,
    payments: [],
    rates: [],
  };
  const december = ledgerEvidence("2026-12-31");
  const grace = evaluateMember(e, december).status;
  assert.equal(grace.reason, "grace-period");
  assert.equal(grace.eligible, true);
  assert.equal(grace.isPaid, false);
  assert.equal(grace.paidAmount, null);
  assert.equal(evaluateMember({ ...e, asOf: "2027-01-11" }, december).status.eligible, null);
  const january = { ...ledgerEvidence("2027-01-10"), payments: [] };
  assert.equal(evaluateMember(january, december).status.paidAmount, 0);
  assert.equal(
    evaluateMember({ ...january, asOf: "2027-01-11" }, december).status.reason,
    "insufficient-payment",
  );
});
