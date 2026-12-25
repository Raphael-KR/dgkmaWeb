import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import express from "express";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  evaluate,
  openCdpSocket,
  sendCdp,
  waitFor as waitForCondition,
  waitForBrowserEndpoint,
} from "./lib/browser-cdp.mjs";
import { serveStatic } from "../server/vite.ts";

const projectRoot = process.cwd();
const viteBin = path.join(projectRoot, "node_modules", ".bin", "vite");
const chromiumBin = process.env.CHROMIUM_PATH || "/repl/tools/bin/chromium";
const tempRoot = mkdtempSync(path.join(tmpdir(), "route-recovery-browser-"));
const requestLog = [];
const browserResponses = [];
let activeBuildDir;
let activateBuild;

function buildSnapshot(label, destination) {
  const result = spawnSync(viteBin, ["build", "--manifest"], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: "production",
      ROUTE_RECOVERY_BROWSER_BUILD: label,
    },
    encoding: "utf8",
    stdio: "pipe",
  });
  if (result.status !== 0) {
    throw new Error(`Vite build ${label} failed:\n${result.stdout}\n${result.stderr}`);
  }
  const output = path.join(projectRoot, "dist", "public");
  assert.ok(existsSync(path.join(output, "index.html")), `build ${label} has an index`);
  cpSync(output, destination, { recursive: true });
}

function routeScripts(dir) {
  const manifest = JSON.parse(readFileSync(path.join(dir, ".vite/manifest.json"), "utf8"));
  const scripts = new Set();
  function visit(key) {
    const chunk = manifest[key];
    assert.ok(chunk, `missing manifest entry for ${key}`);
    if (chunk.isEntry || scripts.has(chunk.file)) return;
    scripts.add(chunk.file);
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  visit("src/features/about/executives.tsx");
  return [...scripts].map((file) => "/" + file);
}

function documentRequestCount() {
  return requestLog.filter(
    (entry) =>
      entry.status === 200 && (entry.pathname === "/" || entry.pathname === "/about/executives"),
  ).length;
}

async function startStaticServer() {
  const app = express();
  app.use((request, response, next) => {
    response.on("finish", () => {
      requestLog.push({
        pathname: request.originalUrl.split("?", 1)[0],
        status: response.statusCode,
        contentType: response.getHeader("content-type"),
        cacheControl: response.getHeader("cache-control"),
        buildDir: activeBuildDir,
      });
    });
    next();
  });
  serveStatic(app, path.join(tempRoot, "current-build"));
  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, port: server.address().port };
}

function recordNetworkEvent(message) {
  if (message.method === "Network.responseReceived") {
    browserResponses.push({
      url: message.params.response.url,
      status: message.params.response.status,
      mimeType: message.params.response.mimeType,
    });
  }
}

function waitFor(socket, expression, description) {
  const timeoutMs = 12_000;
  return waitForCondition(socket, expression, description, timeoutMs);
}

async function runBrowserRegression(port, newBuildDir) {
  const profileDir = path.join(tempRoot, "chromium-profile");
  const browser = spawn(
    chromiumBin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--disable-extensions",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let socket;
  try {
    const debugPort = await waitForBrowserEndpoint(
      profileDir,
      browser,
      "Chromium remote debugging endpoint did not start",
    );
    const targetResponse = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, {
      method: "PUT",
    });
    assert.equal(targetResponse.status, 200, "Chromium creates a clean browser tab");
    const target = await targetResponse.json();
    socket = await openCdpSocket(target.webSocketDebuggerUrl, {
      onEvent: recordNetworkEvent,
      formatCommandError: (method, params, error) =>
        `${method} ${JSON.stringify(params)}: ${error.message}`,
    });
    await sendCdp(socket, "Page.enable");
    await sendCdp(socket, "Runtime.enable");
    await sendCdp(socket, "Network.enable");
    await sendCdp(socket, "Page.navigate", { url: `http://127.0.0.1:${port}/` });

    await waitFor(
      socket,
      "document.querySelector('a[href=\"/about/executives\"]') && document.body.innerText.includes('홈페이지에 오신 것을 환영합니다')",
      "the old-build public home page",
    );
    assert.equal(await evaluate(socket, "window.__routeRecoveryBrowserBuild || null"), null);
    const originalDocumentRequests = documentRequestCount();
    assert.equal(originalDocumentRequests, 1, "the browser starts with the old build's HTML");
    assert.equal(
      requestLog.find((entry) => entry.pathname === "/" && entry.status === 200)?.cacheControl,
      "no-cache",
      "the browser must revalidate the HTML so a user-triggered reload gets the current release",
    );

    const fallbackResponses = await evaluate(
      socket,
      `Promise.all([
      fetch("/assets/__route-recovery-missing__.css"),
      fetch("/assets/__route-recovery-missing__.woff2"),
      fetch("/__route_recovery_fallback__"),
      fetch("/api/__route_recovery_missing__"),
    ]).then(async ([css, font, page, api]) => ({
      css: { status: css.status, contentType: css.headers.get("content-type") },
      font: { status: font.status, contentType: font.headers.get("content-type") },
      page: { status: page.status, contentType: page.headers.get("content-type") },
      api: {
        status: api.status,
        contentType: api.headers.get("content-type"),
        body: await api.json(),
      },
    }))`,
    );
    for (const [assetType, response] of Object.entries({
      CSS: fallbackResponses.css,
      font: fallbackResponses.font,
    })) {
      assert.equal(response.status, 404, `a missing ${assetType} returns 404`);
      assert.doesNotMatch(
        String(response.contentType),
        /text\/html/i,
        `a missing ${assetType} does not receive the SPA HTML fallback`,
      );
      assert.match(
        String(response.contentType),
        /^text\/plain(?:;|$)/i,
        `a missing ${assetType} receives a plain-text error`,
      );
    }
    assert.equal(
      fallbackResponses.page.status,
      200,
      "an unknown non-asset path still falls back to the SPA document",
    );
    assert.match(
      String(fallbackResponses.page.contentType),
      /^text\/html(?:;|$)/i,
      "an unknown non-asset path still receives HTML",
    );
    assert.equal(fallbackResponses.api.status, 404, "an unknown API path remains a 404");
    assert.match(
      String(fallbackResponses.api.contentType),
      /^application\/json(?:;|$)/i,
      "an unknown API path remains a JSON response",
    );
    assert.ok(fallbackResponses.api.body?.message, "the API 404 keeps its error message");
    for (const pathname of [
      "/assets/__route-recovery-missing__.css",
      "/assets/__route-recovery-missing__.woff2",
      "/__route_recovery_fallback__",
      "/api/__route_recovery_missing__",
    ]) {
      assert.ok(
        requestLog.some((entry) => entry.pathname === pathname),
        `the local production server handled ${pathname}`,
      );
    }

    // The executives route stays lazy until navigation; its build marker is set in vite.config.ts.
    // A second local build becomes current while the existing browser tab stays open.
    const newScripts = routeScripts(newBuildDir);
    const staleScripts = routeScripts(activeBuildDir).filter(
      (file) =>
        !existsSync(path.join(newBuildDir, file)) &&
        !requestLog.some((entry) => entry.pathname === file && entry.status === 200),
    );
    assert.ok(staleScripts.length > 0, "the replacement removes at least the old lazy route");
    activateBuild(newBuildDir);
    const routeLinkExists = await evaluate(
      socket,
      "Boolean(document.querySelector('a[href=\"/about/executives\"]'))",
    );
    assert.equal(routeLinkExists, true, "the delayed route is reached through the public link");
    await evaluate(socket, "document.querySelector('a[href=\"/about/executives\"]').click()");

    await waitFor(
      socket,
      "Boolean(document.querySelector('[role=\"alert\"]') && document.querySelector('[role=\"alert\"] button'))",
      "the route load error and explicit reload button",
    );
    assert.match(
      await evaluate(socket, "document.querySelector('[role=\"alert\"]').innerText"),
      /화면을 불러오지 못했습니다/,
    );
    assert.match(
      await evaluate(socket, "document.querySelector('[role=\"alert\"]').innerText"),
      /새로고침/,
    );
    const missingChunks = requestLog.filter(
      (entry) => entry.status === 404 && /\.js$/.test(entry.pathname),
    );
    assert.deepEqual(
      missingChunks.map((entry) => entry.pathname).sort(),
      staleScripts.sort(),
      "only replaced scripts of this route fail, exactly once each",
    );
    for (const chunk of missingChunks) {
      assert.match(String(chunk.contentType), /^text\/plain(?:;|$)/i);
      assert.equal(chunk.buildDir, activeBuildDir);
      const failure = browserResponses.find((entry) => entry.url.endsWith(chunk.pathname));
      assert.equal(failure?.status, 404, "Chromium receives the server's chunk 404");
      assert.equal(failure?.mimeType, "text/plain");
    }
    assert.equal(
      documentRequestCount(),
      originalDocumentRequests,
      "a chunk error does not trigger an automatic page reload",
    );

    // Give any accidental reload loop time to become visible before the user action.
    await delay(1_000);
    assert.equal(
      documentRequestCount(),
      originalDocumentRequests,
      "the error UI remains stable without repeatedly reloading",
    );
    assert.equal(await evaluate(socket, "window.__routeRecoveryBrowserBuild || null"), null);

    await evaluate(socket, "document.querySelector('[role=\"alert\"] button').click()");
    await waitFor(
      socket,
      "window.__routeRecoveryBrowserBuild === 'new' && document.querySelector('h1')?.innerText.includes('임원 명단')",
      "the latest lazy route after the user-triggered reload",
    );

    const documentRequestsAfterRecovery = documentRequestCount();
    assert.equal(
      documentRequestsAfterRecovery,
      originalDocumentRequests + 1,
      "exactly one new document is loaded after the explicit reload",
    );
    const latestDocument = requestLog.findLast(
      (entry) =>
        (entry.pathname === "/" || entry.pathname === "/about/executives") && entry.status === 200,
    );
    assert.equal(
      latestDocument?.buildDir,
      activeBuildDir,
      "the user-triggered reload receives HTML from the replacement build",
    );
    assert.equal(
      latestDocument?.cacheControl,
      "no-cache",
      "the replacement HTML is not reused without revalidation",
    );
    const newRouteChunks = requestLog.filter(
      (entry) =>
        entry.status === 200 && /\.js$/.test(entry.pathname) && entry.buildDir === activeBuildDir,
    );
    assert.ok(
      newScripts.length > 0 &&
        newScripts.every((file) => newRouteChunks.some((entry) => entry.pathname === file)),
      "the refreshed page loads the route and its dependencies from the latest build",
    );
    assert.equal(
      requestLog.filter(
        (entry) =>
          entry.status === 404 &&
          /\.(?:js|mjs|css|map|woff2?|ttf|otf|png|jpe?g|svg|avif|webp|gif|ico)$/i.test(
            entry.pathname,
          ),
      ).length,
      staleScripts.length + 2,
      "only the stale scripts, missing CSS and missing font requests fail",
    );

    console.log(
      "PASS old tab → deployment replacement → stale lazy chunk 404 → explicit reload → latest route; no reload loop",
    );

    const entryFailureBuildDir = path.join(tempRoot, "build-entry-failure");
    cpSync(newBuildDir, entryFailureBuildDir, { recursive: true });
    const entryFailureIndexPath = path.join(entryFailureBuildDir, "index.html");
    const entryFailureHtml = readFileSync(entryFailureIndexPath, "utf8");
    const entryScriptTag = entryFailureHtml.match(/<script\b[^>]*type="module"[^>]*>/)?.[0];
    assert.ok(entryScriptTag, "the production HTML has a module entry script");
    const missingEntryScriptTag = entryScriptTag.replace(
      /\bsrc="[^"]+"/,
      'src="/assets/__route-recovery-missing-entry__.js"',
    );
    assert.notEqual(
      missingEntryScriptTag,
      entryScriptTag,
      "the production entry script has a source to replace",
    );
    writeFileSync(
      entryFailureIndexPath,
      entryFailureHtml.replace(entryScriptTag, missingEntryScriptTag),
    );

    activateBuild(entryFailureBuildDir);
    const documentsBeforeEntryFailure = documentRequestCount();
    await sendCdp(socket, "Page.navigate", { url: `http://127.0.0.1:${port}/` });
    await waitFor(
      socket,
      "document.querySelector('#startup-recovery:not([hidden])') && document.querySelector('#root').hidden",
      "the HTML startup recovery after the module entry script fails",
    );
    assert.match(
      await evaluate(socket, "document.querySelector('#startup-recovery').innerText"),
      /화면을 불러오지 못했습니다/,
    );
    assert.match(
      await evaluate(socket, "document.querySelector('#startup-recovery').innerText"),
      /새로고침/,
    );
    const missingEntry = requestLog.find(
      (entry) => entry.pathname === "/assets/__route-recovery-missing-entry__.js",
    );
    assert.equal(missingEntry?.status, 404, "the module entry request receives a real 404");
    assert.equal(
      missingEntry?.buildDir,
      entryFailureBuildDir,
      "the current deployment handled the missing entry request",
    );
    assert.match(
      String(missingEntry?.contentType),
      /^text\/plain(?:;|$)/i,
      "the failed module entry does not receive the SPA HTML fallback",
    );
    const browserEntryFailure = browserResponses.find((entry) =>
      entry.url.endsWith("/assets/__route-recovery-missing-entry__.js"),
    );
    assert.equal(
      browserEntryFailure?.status,
      404,
      "Chromium receives the missing entry script's 404",
    );
    assert.equal(
      documentRequestCount(),
      documentsBeforeEntryFailure + 1,
      "the startup failure does not trigger an automatic page reload",
    );
    await delay(1_000);
    assert.equal(
      documentRequestCount(),
      documentsBeforeEntryFailure + 1,
      "the startup recovery remains stable without a reload loop",
    );
    assert.equal(
      await evaluate(socket, "window.__routeRecoveryBrowserBuild || null"),
      null,
      "React did not run while the entry script was missing",
    );

    activateBuild(newBuildDir);
    await evaluate(socket, "document.querySelector('#startup-recovery-reload').click()");
    await waitFor(
      socket,
      "document.querySelector('a[href=\"/about/executives\"]') && !document.querySelector('#root').hidden",
      "the app after the user-triggered startup recovery",
    );
    assert.equal(
      documentRequestCount(),
      documentsBeforeEntryFailure + 2,
      "the recovery button loads exactly one latest document",
    );
    const recoveredDocument = requestLog.findLast(
      (entry) =>
        (entry.pathname === "/" || entry.pathname === "/about/executives") && entry.status === 200,
    );
    assert.equal(
      recoveredDocument?.buildDir,
      activeBuildDir,
      "the recovery button receives HTML from the latest build",
    );
    await evaluate(socket, "document.querySelector('a[href=\"/about/executives\"]').click()");
    await waitFor(
      socket,
      "window.__routeRecoveryBrowserBuild === 'new' && document.querySelector('h1')?.innerText.includes('임원 명단')",
      "a route from the latest build after startup recovery",
    );
    console.log(
      "PASS missing module entry 404 → HTML recovery → explicit reload → latest page; no reload loop",
    );
  } finally {
    if (socket) socket.close();
    if (browser.exitCode === null) {
      browser.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => browser.once("exit", resolve)),
        delay(2_000).then(() => {
          if (browser.exitCode === null) browser.kill("SIGKILL");
        }),
      ]);
    }
  }
}

let staticServer;
try {
  const oldBuildDir = path.join(tempRoot, "build-old");
  const newBuildDir = path.join(tempRoot, "build-new");
  const currentBuildLink = path.join(tempRoot, "current-build");
  buildSnapshot("old", oldBuildDir);
  buildSnapshot("new", newBuildDir);
  symlinkSync(oldBuildDir, currentBuildLink, "dir");
  activeBuildDir = oldBuildDir;
  const local = await startStaticServer();
  staticServer = local.server;
  activateBuild = (buildDir) => {
    rmSync(currentBuildLink);
    symlinkSync(buildDir, currentBuildLink, "dir");
    activeBuildDir = buildDir;
  };
  await runBrowserRegression(local.port, newBuildDir);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (staticServer) await new Promise((resolve) => staticServer.close(resolve));
  rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 });
}
