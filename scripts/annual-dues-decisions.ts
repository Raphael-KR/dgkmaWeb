import { parseArgs } from "node:util";
import { z } from "zod";
import { pool } from "../server/db";
import { koreaCalendarDay } from "../shared/domain/korea-date";

const ledgerSource = "회비수입 원장·연도별 및 회원별 피벗 대조";
const day = z.string().date();

async function run() {
  const { values } = parseArgs({
    options: {
      "ledger-through": { type: "string" },
      on: { type: "string" },
      apply: { type: "boolean" },
    },
  });
  if (!values["ledger-through"]) throw new Error("--ledger-through로 원장 검산일을 지정하세요.");
  const today = koreaCalendarDay();
  const on = day.parse(values.on ?? today);
  const through = day.parse(values["ledger-through"]);
  const year = Number(through.slice(0, 4));
  if (on > today || through > on) throw new Error("원장 검산일과 대조일을 확인하세요.");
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
    await c.query(
      values.apply
        ? "BEGIN ISOLATION LEVEL SERIALIZABLE"
        : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const {
      rows: [db],
    } = await c.query("SELECT current_database() AS db");
    if (db.db !== "heliumdb") throw new Error("개발 DB 이름 불일치");
    if (values.apply) await c.query("SELECT pg_advisory_xact_lock(627031126)");
    const {
      rows: [receipt],
    } = await c.query(
      "SELECT to_char(max(received_on),'YYYY-MM-DD') AS last FROM public.dues_receipts",
    );
    if (receipt.last > through) throw new Error("원장 확인 범위가 개발 입금 범위와 다릅니다.");
    const {
      rows: [review],
    } = await c.query(
      `SELECT (data_through=$3::date AND confirmed AND source=$4) AS matches
       FROM public.dues_source_reviews
       WHERE year=$1 AND reviewed_on=$2 AND kind='ledger' AND member_id IS NULL`,
      [year, on, through, ledgerSource],
    );
    if (review && !review.matches)
      throw new Error("기존 자료 확인 기록과 입력의 날짜 또는 출처가 다릅니다.");
    if (values.apply && !review) {
      await c.query(
        `INSERT INTO public.dues_source_reviews(year,reviewed_on,data_through,kind,member_id,confirmed,source)
         VALUES ($1,$2,$3,'ledger',NULL,true,$4)`,
        [year, on, through, ledgerSource],
      );
    }
    await c.query(values.apply ? "COMMIT" : "ROLLBACK");
    console.log(JSON.stringify({ reviewedOn: on, through }));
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
