import { mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Pool } from "pg";
import { z } from "zod";
import {
  memberDetailsVersionFor,
  matchesRegistrationTerms,
  registrationTermsSchema,
  registrationTermTags,
} from "../shared/contracts/member-registration";
import { koreaCalendarDay } from "../shared/domain/korea-date";
import { normalizePhoneForComparison } from "../server/lib/phone-normalization";
import { readAnnualMembership } from "../server/modules/dues/annual-membership";

const day = z.string().date();
const minimumRosterSize = 100;
type AccountRecord = {
  id: string;
  name: string;
  phone: string | null;
  webApproved: boolean;
  applicationOn: string | null;
  approvedOn: string | null;
  approvalMethod: string | null;
  birthDate: string | null;
  address: string | null;
  confirmedOn: string | null;
  consentVersion: string | null;
  serviceTerms: unknown;
};

class RosterError extends Error {}

const membershipEvidence = new Map([
  ["graduated", "기존 명부 졸업 기록"],
  ["approved", "가입 확정 이력"],
  ["readmitted", "재입회 승인 이력"],
]);
const evidenceLabels = new Map([
  ["automatic", "입회 신청·자동 대조"],
  ["administrator", "입회 신청·관리자 승인"],
]);

function csvCell(value: string | number | null) {
  const text = String(value ?? "");
  const protectedValue = /^\s*[=+\-@]/.test(text) ? "'" + text : text;
  return '"' + protectedValue.replaceAll('"', '""') + '"';
}

async function privateCsv(path: string, rows: (string | number | null)[][]) {
  const folder = resolve("local-backups/member-registration");
  const backupRoot = dirname(folder);
  const output = resolve(path);
  if (dirname(output) !== folder || !basename(output).endsWith(".csv"))
    throw new RosterError(
      "저장 경로를 local-backups/member-registration 아래의 새 CSV로 지정해 주세요.",
    );
  await mkdir(backupRoot, { mode: 0o700, recursive: true });
  if ((await realpath(backupRoot)) !== backupRoot)
    throw new RosterError("로컬 백업 경로를 확인해 주세요.");
  await mkdir(folder, { mode: 0o700, recursive: true });
  if ((await realpath(folder)) !== folder || ((await stat(folder)).mode & 0o077) !== 0)
    throw new RosterError("저장 폴더는 접근 권한 0700인 비공개 폴더여야 합니다.");
  const csv = "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  await writeFile(output, csv, { flag: "wx", mode: 0o600 });
}

async function run() {
  const { values } = parseArgs({
    options: {
      on: { type: "string" },
      production: { type: "boolean" },
      help: { type: "boolean" },
      output: { type: "string" },
      "review-output": { type: "string" },
    },
  });
  if (values.help) {
    console.log(
      "node --import tsx scripts/registration-roster.ts [--on YYYY-MM-DD] [--production] [--review-output NAME.csv | --output NAME.csv]",
    );
    console.log(
      "CSV를 저장하려면 local-backups/member-registration/ 아래의 새 파일 경로를 지정하세요.",
    );
    return;
  }
  const today = koreaCalendarDay();
  const date = values.on ?? today;
  if (
    !day.safeParse(date).success ||
    date < "0001-01-01" ||
    date > today ||
    (values.output && values["review-output"])
  )
    throw new RosterError("기준일과 한 가지 출력 경로를 확인해 주세요.");
  const expected = values.production ? "neondb" : "heliumdb";
  const tags = registrationTermTags(
    process.env[
      values.production ? "KAKAO_PROD_REGISTRATION_TERMS" : "KAKAO_DEV_REGISTRATION_TERMS"
    ],
  );
  const productionUrl = values.production ? process.env.PROD_DATABASE_READONLY_URL : undefined;
  if (
    (values.production && !productionUrl) ||
    (!values.production &&
      (process.env.PGDATABASE !== expected || !process.env.PGHOST || !process.env.PGUSER))
  )
    throw new RosterError("Replit의 지정된 개발 연결 또는 운영 읽기 전용 연결이 필요합니다.");

  const pool = new Pool(productionUrl ? { connectionString: productionUrl } : {});
  try {
    const client = await pool.connect();
    let accounts: AccountRecord[];
    let eligibility: Awaited<ReturnType<typeof readAnnualMembership>>;
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const {
        rows: [identity],
      } = await client.query(
        "SELECT current_database() AS name, current_setting('transaction_read_only') AS read_only",
      );
      if (identity.name !== expected || identity.read_only !== "on")
        throw new RosterError("읽기 전용 대상 DB가 예상과 다릅니다.");
      ({ rows: accounts } = await client.query<AccountRecord>(
        `
        SELECT u.id, u.name, u.phone_number AS phone,
          coalesce((
            SELECT event->>'type' = '가입 확정'
            FROM jsonb_array_elements(u.membership_history) WITH ORDINALITY AS h(event, ordinal)
            WHERE event->>'type' IN ('가입 확정','승인 취소','탈퇴원 접수','사망 기록')
              AND ((event->>'at')::timestamptz AT TIME ZONE 'Asia/Seoul')::date <= $1::date
            ORDER BY (event->>'at')::timestamptz DESC, ordinal DESC LIMIT 1
          ), u.is_verified IS TRUE AND u.kakao_id IS NOT NULL AND
            (coalesce((u.joined_at AT TIME ZONE 'Asia/Seoul')::date <= $1::date, $1::date = $2::date))) AS "webApproved",
          to_char((u.admission_record->>'submittedAt')::timestamptz AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS "applicationOn",
          to_char((u.admission_record->>'confirmedAt')::timestamptz AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS "approvedOn",
          u.admission_record->>'method' AS "approvalMethod",
          to_char(u.birth_date,'YYYY-MM-DD') AS "birthDate",
          u.residence_address AS address,
          to_char(u.member_details_confirmed_at AT TIME ZONE 'Asia/Seoul','YYYY-MM-DD') AS "confirmedOn",
          u.member_details_version AS "consentVersion", u.admission_record->'serviceTerms' AS "serviceTerms"
        FROM public.users u
      `,
        [date, today],
      ));
      eligibility = await readAnnualMembership(
        client,
        accounts.map((record) => record.id),
        date,
      );
    } finally {
      try {
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
    }

    const byId = new Map(accounts.map((record) => [record.id, record]));
    if (
      eligibility.length !== byId.size ||
      new Set(eligibility.map(({ id }) => id)).size !== byId.size
    )
      throw new RosterError("명부와 회비 판정의 UUID를 대조할 수 없습니다.");
    const roster: {
      id: string;
      name: string;
      birthDate: string;
      address: string;
      phone: string;
      admittedOn: string;
    }[] = [];
    const reviewRows: string[][] = [];
    let votingEligible = 0;
    let needsApproval = 0;
    let eligibilityUnknown = 0;
    let webApproved = 0;
    let detailsAndConsentsComplete = 0;
    for (const { id, assessment } of eligibility) {
      const person = byId.get(id);
      if (!person) throw new RosterError("명부와 회비 판정의 UUID가 일치하지 않습니다.");
      if (person.webApproved) webApproved++;
      const terms = registrationTermsSchema.safeParse(person.serviceTerms).data;
      const hasTerms =
        matchesRegistrationTerms(terms, tags) &&
        Object.values(terms).every((term) => koreaCalendarDay(new Date(term.agreedAt)) <= date);
      const dialNumber = person.phone?.replace(/[\s()-]/g, "") ?? "";
      const overseasNumber = /^\+(?!82)[1-9]\d{6,14}$/.test(dialNumber);
      const phone = overseasNumber ? dialNumber : normalizePhoneForComparison(dialNumber);
      const missing: string[] = [];
      if (!person.name.trim()) missing.push("성명");
      const domesticMobile = /^\+?\d+$/.test(dialNumber) && /^01[016789]\d{7,8}$/.test(phone);
      if ((!domesticMobile && !overseasNumber) || /^0100000\d{4}$/.test(phone))
        missing.push("연락처");
      if (!person.birthDate || !day.safeParse(person.birthDate).success || person.birthDate > date)
        missing.push("생년월일");
      if (!person.address?.trim()) missing.push("현재 주소");
      if (
        !person.confirmedOn ||
        person.confirmedOn > date ||
        !terms ||
        person.consentVersion !== memberDetailsVersionFor(terms)
      )
        missing.push("본인 확인");
      if (!hasTerms) missing.push("기준일의 회칙·수집이용·서울시 제공 동의");
      if (!missing.length) detailsAndConsentsComplete++;

      if (assessment.eligible === null) {
        eligibilityUnknown++;
        reviewRows.push([id, person.name, "의결권 확인 필요", assessment.reason]);
        continue;
      }
      if (!assessment.eligible) continue;
      const admittedOn = assessment.membership.currentPeriodStart;
      const actualApplication =
        person.applicationOn &&
        person.approvedOn &&
        person.applicationOn <= person.approvedOn &&
        person.approvedOn <= date;
      const admissionProof = actualApplication
        ? evidenceLabels.get(person.approvalMethod ?? "")
        : membershipEvidence.get(assessment.membership.reason);
      if (!admissionProof) {
        needsApproval++;
        reviewRows.push([id, person.name, "입회 근거 확인 필요", assessment.membership.reason]);
        continue;
      }
      votingEligible++;
      if (!admittedOn || !day.safeParse(admittedOn).success || admittedOn > date)
        missing.push("정확한 입회일");
      if (missing.length || !admittedOn || !person.birthDate || !person.address) {
        reviewRows.push([id, person.name, "등록 명부 보완 필요", missing.join("·")]);
      } else {
        roster.push({
          id,
          name: person.name,
          birthDate: person.birthDate,
          address: person.address,
          phone,
          admittedOn,
        });
        reviewRows.push([id, person.name, "제출 자료 확인", admissionProof]);
      }
    }

    roster.sort((a, b) => a.name.localeCompare(b.name, "ko") || a.id.localeCompare(b.id));
    const extra = Math.max(votingEligible - minimumRosterSize, 0);
    if (values["review-output"]) {
      await privateCsv(values["review-output"], [
        ["기준일", "동문 UUID", "성명", "검토 상태", "근거"],
        ...reviewRows.map((row) => [date, ...row]),
      ]);
    }
    if (values.output && roster.length >= minimumRosterSize) {
      await privateCsv(values.output, [
        ["연번", "성명", "생년월일", "주소", "가입일자", "연락처"],
        ...roster
          .slice(0, minimumRosterSize)
          .map((row, index) => [
            index + 1,
            row.name,
            row.birthDate,
            row.address,
            row.admittedOn,
            row.phone,
          ]),
        ...(extra ? [["", `상기 외 ${extra}인`]] : []),
      ]);
    }
    console.log(
      JSON.stringify({
        database: expected,
        on: date,
        webApproved,
        detailsAndConsentsComplete,
        votingEligible,
        eligibilityUnknown,
        needsApproval,
        registrationReady: roster.length,
        detailsMissing: votingEligible - roster.length,
        neededForRoster: Math.max(minimumRosterSize - roster.length, 0),
        extra,
      }),
    );
    if (values.output && roster.length < minimumRosterSize) process.exitCode = 2;
  } finally {
    await pool.end();
  }
}

void run().catch((error: unknown) => {
  if (error instanceof RosterError) console.error(error.message);
  else
    console.error("등록 명부 처리 실패", {
      errorType: error instanceof Error ? error.name : "UnknownError",
    });
  process.exitCode = 1;
});
