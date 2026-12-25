import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import { registerPublicMetadataRoutes } from "../seo";
import { serveStatic } from "../vite";

test("작업 폴더와 없는 서버 파일은 404, 실제 파일·화면·API는 각 응답 형식을 유지한다", async (t) => {
  const app = express();
  registerPublicMetadataRoutes(app);
  serveStatic(app, "client");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;

  for (const path of [
    "/attached_assets",
    "/attached_assets/public-home/symbol-logo.svg",
    "/attached%5Fassets/",
    "/.env",
    "/.git/config",
    "/.aws/credentials",
    "/backup.sql",
    "/wp-login.php",
    "/env",
    "/wp-content/",
    "/actuator/",
    "/backup.bak",
    "/backup.yml",
    "/backup.json",
    "/backup.txt",
    "/assets/missing.js",
  ]) {
    const response = await fetch(url + path);
    assert.equal(response.status, 404, path);
    assert.equal(await response.text(), "Not found", path);
  }
  for (const path of ["/", "/profile", "/p/7560", "/search?q=backup.sql"]) {
    const response = await fetch(url + path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", /^text\/html/);
    await response.body?.cancel();
  }
  const api = await fetch(url + "/api/missing.json");
  assert.equal(api.status, 404);
  assert.match(api.headers.get("content-type") ?? "", /^application\/json/);
  const image = await fetch(url + "/public/og-image.svg");
  assert.equal(image.status, 200);
  assert.match(image.headers.get("content-type") ?? "", /^image\/svg/);
  const robots = await fetch(url + "/robots.txt");
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /^User-agent:/);
});
