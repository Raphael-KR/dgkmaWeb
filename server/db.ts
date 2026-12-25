import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "@shared/schema";
import { logDatabaseFailure } from "./lib/safe-logging";

// Replit 내장 PostgreSQL 우선 사용 (PG* 환경변수가 있으면 그것을 사용)
function buildConnectionString(): string {
  const { PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE, DATABASE_URL } = process.env;
  if (PGHOST && PGUSER && PGDATABASE) {
    const port = PGPORT || "5432";
    const pwd = PGPASSWORD ? `:${encodeURIComponent(PGPASSWORD)}` : "";
    return `postgresql://${encodeURIComponent(PGUSER)}${pwd}@${PGHOST}:${port}/${PGDATABASE}`;
  }
  if (DATABASE_URL) return DATABASE_URL;
  throw new Error("DATABASE_URL must be set or PG* environment variables provided.");
}

const connectionString = buildConnectionString();
const isLocalDb = /(@|\/\/)(localhost|127\.0\.0\.1|helium)/i.test(connectionString);

console.log(`Connecting to PostgreSQL database (${isLocalDb ? "local/replit" : "remote"})...`);

export const pool = new Pool({
  connectionString,
  ssl: isLocalDb ? false : { rejectUnauthorized: false },
});

// pg-pool handles idle clients and discards connections that are no longer usable.
// While checked out, the caller owns release and transaction rollback.
pool.on("error", (error) => logDatabaseFailure("idle", error));
const onClientError = (error: Error) => logDatabaseFailure("checked-out", error);
pool.on("acquire", (client) => client.on("error", onClientError));
pool.on("release", (_error, client) => client.removeListener("error", onClientError));

export const db = drizzle(pool, { schema });
