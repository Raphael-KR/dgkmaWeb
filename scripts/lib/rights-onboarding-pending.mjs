import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { home, readJson, verifiedRight, writeJson } from "./rights-onboarding-files.mjs";

export function pendingWindows(review) {
  if (
    review?.schema !== "dgkma.rights-handoff/1" ||
    !review.source?.trim() ||
    !review.members?.length
  )
    throw new Error("인계한 미처리 명단의 출처와 대상을 확인하세요.");
  const days = new Map(),
    members = new Set();
  for (const m of review.members) {
    if (
      !m.id ||
      members.has(m.id) ||
      !m.name ||
      !Number.isInteger(m.generation) ||
      !m.binding?.accountId ||
      !m.binding?.friendId ||
      !m.binding?.evidence ||
      !m.entry ||
      !Number.isSafeInteger(m.entry.row) ||
      !Number.isSafeInteger(m.entry.bankRow) ||
      !Number.isSafeInteger(m.entry.amount) ||
      m.entry.amount <= 0 ||
      !Number.isSafeInteger(m.entry.balance) ||
      !Array.isArray(m.entry.feeRows) ||
      !m.entry.feeRows.length ||
      !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(m.entry.at)
    )
      throw new Error("인계 명단의 동문 UUID·친구 연결·두 장부 행·거래일시·금액을 확인하세요.");
    members.add(m.id);
    const day = m.entry.at.slice(0, 10);
    const window = days.get(day) ?? {
      queriedAt: day + "T23:59:59+09:00",
      entries: [],
      unclassified: [],
    };
    if (!window.entries.some((e) => e.row === m.entry.row)) window.entries.push(m.entry);
    days.set(day, window);
  }
  return [...days.values()];
}

export async function recordPending(review, results, status) {
  const verified = results.flatMap((r) => r.members),
    held = [],
    accepted = [];
  for (const p of review.members) {
    const matches = verified.filter(
      (m) =>
        m.id === p.id &&
        m.name === p.name &&
        Number(m.generation) === p.generation &&
        m.fees.some((f) => f.parentRow === p.entry.row && p.entry.feeRows.includes(f.row)),
    );
    if (
      matches.length !== 1 ||
      matches[0].before.tier !== "일반회원" ||
      matches[0].after.tier !== "권리회원" ||
      !["annual-paid", "monthly-paid"].includes(matches[0].after.reason)
    ) {
      held.push({
        name: p.name,
        row: p.entry.row,
        reason: "원거래·UUID·납부일의 등급 전환 대조 필요",
      });
      continue;
    }
    const member = matches[0];
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
    const current = status?.find(
      (s) => s.id === member.id && s.assessmentOn === member.assessmentOn,
    );
    if (!verifiedRight(member, status, today)) {
      held.push({
        name: p.name,
        row: p.entry.row,
        reason: "운영 권리회원 자격·전년도 납부 확인 필요",
      });
      continue;
    }
    const record = {
      member,
      paymentAt: p.entry.at,
      source: review.source,
      binding: p.binding,
      current,
    };
    const path = join(home, "pending", String(member.year), member.id + ".json");
    await writeJson(path, record);
    accepted.push({ id: member.id, row: p.entry.row, bankRow: p.entry.bankRow });
  }
  return { accepted, held };
}

export async function pendingFor(year) {
  const dir = join(home, "pending", year);
  let files;
  try {
    files = await readdir(dir);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
  return await Promise.all(
    files
      .filter((f) => /^[0-9a-f-]+\.json$/.test(f))
      .sort()
      .map((f) => readJson(join(dir, f))),
  );
}
