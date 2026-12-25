import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import { Client, type PoolClient } from "pg";
import { handleRequestError } from "../middleware/request-error";
import { developmentDbConfig, getDevelopmentDbPool } from "./development-db-target";

test(
  "개발 DB 전용 연결이 대기 중 또는 트랜잭션 도중 끊겨도 다음 요청이 성공한다",
  {
    skip:
      process.env.RUN_DB_DISCONNECT_TESTS !== "1" || process.env.RUN_DEVELOPMENT_DB_TESTS !== "1",
    timeout: 20000,
  },
  async (t) => {
    const control = new Client(developmentDbConfig());
    const pool = await getDevelopmentDbPool();
    t.after(() => pool.end());
    await control.connect();
    t.after(() => control.end());
    assert.equal((await control.query("SELECT current_database() AS db")).rows[0].db, "heliumdb");

    // Only a backend acquired here, still in the same database and session, can be closed.
    async function disconnect(client: PoolClient, idle: boolean) {
      const target = await client.query(
        "SELECT pid, backend_start::text AS started FROM pg_stat_activity WHERE pid = pg_backend_pid()",
      );
      const { pid, started } = target.rows[0];
      const ended = new Promise<void>((resolve) => client.once("end", resolve));
      if (idle) client.release();
      const result = await control.query(
        `SELECT pg_terminate_backend(pid) AS closed FROM pg_stat_activity
         WHERE pid = $1 AND backend_start = $2::timestamptz AND pid <> pg_backend_pid()
         AND datname = 'heliumdb' AND usename = current_user AND backend_type = 'client backend'`,
        [pid, started],
      );
      assert.equal(result.rows[0]?.closed, true);
      await ended;
    }

    const app = express();
    let interrupted = 0;
    app.get("/", async (_req, res, next) => {
      try {
        const result = await pool.query("SELECT 1 AS value");
        res.json(result.rows[0].value);
      } catch (error) {
        next(error);
      }
    });
    app.get("/transaction", async (_req, res, next) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN READ ONLY");
        await disconnect(client, false);
        interrupted++;
        await client.query("SELECT 1");
        res.sendStatus(200);
      } catch (error) {
        next(error);
      } finally {
        client.release();
      }
    });
    app.use(handleRequestError);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => {
      server.close();
    });
    await once(server, "listening");
    const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const verifyRequest = async () => {
      const response = await fetch(url);
      assert.equal(response.status, 200);
      assert.equal(await response.json(), 1);
    };

    const first = await pool.connect();
    const listeners = first.listenerCount("error");
    first.release();
    await verifyRequest();
    const reused = await pool.connect();
    assert.equal(reused.listenerCount("error"), listeners);
    await disconnect(reused, true);
    await verifyRequest();
    const response = await fetch(url + "/transaction");
    assert.equal(interrupted, 1);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { message: "Internal Server Error" });
    await verifyRequest();
  },
);
