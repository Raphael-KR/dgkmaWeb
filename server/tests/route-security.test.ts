import { ADMIN_STATISTICS_PATH } from "@shared/contracts/admin-statistics";
import { ADMIN_DUES_LEDGER_PATH } from "@shared/contracts/admin-dues-ledger";
import { ADMIN_DIRECTORY_ENDPOINT } from "@shared/contracts/directory";
import { OWN_HISTORY_ENDPOINT } from "@shared/contracts/account-management";
import { importedVideosPath } from "@shared/contracts/imported-videos";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import type { Category, Post, User } from "@shared/schema";
import type { AdminUserLookup } from "../middleware/auth";
import { registerRoutes } from "../routes";
import { storage } from "../storage";

async function startAuthorizationTestServer(getUserForAdmin: AdminUserLookup) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const userId = req.header("x-test-user-id");
    req.session = (userId ? { userId } : {}) as typeof req.session;
    next();
  });

  const server = await registerRoutes(app, {
    getUserForAdmin,
    registeredRosterCount: async () => 3,
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

test("every admin endpoint rejects anonymous and member sessions", async (t) => {
  const memberId = "00000000-0000-4000-8000-000000000002";
  let lookupCalls = 0;
  let storageAdminLookups = 0;
  let categoryWrites = 0;
  let paymentWrites = 0;
  t.mock.method(storage, "getUser", async () => {
    storageAdminLookups += 1;
    return { isAdmin: false } as User;
  });
  t.mock.method(storage, "createCategory", async () => {
    categoryWrites += 1;
    throw new Error("category writes must not run for unauthorized requests");
  });
  t.mock.method(storage, "createPayment", async () => {
    paymentWrites += 1;
    throw new Error("payment writes must not run for unauthorized requests");
  });
  const server = await startAuthorizationTestServer(async (userId) => {
    lookupCalls += 1;
    return { isAdmin: userId !== memberId };
  });

  try {
    const adminEndpoints = [
      { method: "GET", path: ADMIN_STATISTICS_PATH },
      { method: "GET", path: ADMIN_DUES_LEDGER_PATH },
      { method: "GET", path: ADMIN_DIRECTORY_ENDPOINT },
      { method: "GET", path: `${ADMIN_DIRECTORY_ENDPOINT}/${memberId}` },
      { method: "PATCH", path: `${ADMIN_DIRECTORY_ENDPOINT}/${memberId}`, body: "{}" },
      { method: "GET", path: `${ADMIN_DIRECTORY_ENDPOINT}/${memberId}/history` },
      { method: "GET", path: "/api/admin/pending-registrations" },
      { method: "PATCH", path: "/api/admin/pending-registrations/1", body: "{}" },
      { method: "DELETE", path: "/api/admin/pending-registrations/1" },
      { method: "POST", path: "/api/admin/members/1/cancel-approval", body: "{}" },
      { method: "GET", path: "/api/admin/roster-count" },
      { method: "GET", path: `/api/payments/user/${memberId}` },
      { method: "POST", path: "/api/posts/notices/direct/preview", body: "{}", legacyGuard: true },
      { method: "POST", path: "/api/posts/notices/direct/commit", body: "{}", legacyGuard: true },
      { method: "POST", path: "/api/categories", body: "{}", legacyGuard: true },
      { method: "POST", path: "/api/payments", body: "{}" },
    ];

    for (const endpoint of adminEndpoints) {
      const anonymous = await fetch(`${server.baseUrl}${endpoint.path}`, {
        method: endpoint.method,
        headers: endpoint.body ? { "content-type": "application/json" } : undefined,
        body: endpoint.body,
      });
      assert.equal(anonymous.status, 401, `${endpoint.method} ${endpoint.path}`);

      const member = await fetch(`${server.baseUrl}${endpoint.path}`, {
        method: endpoint.method,
        headers: {
          ...(endpoint.body ? { "content-type": "application/json" } : {}),
          "x-test-user-id": String(memberId),
        },
        body: endpoint.body,
      });
      assert.equal(member.status, 403, `${endpoint.method} ${endpoint.path}`);
    }

    assert.equal(paymentWrites, 0);
    assert.equal(categoryWrites, 0);
    assert.equal(
      storageAdminLookups,
      adminEndpoints.filter((endpoint) => endpoint.legacyGuard).length,
    );
    assert.equal(lookupCalls, adminEndpoints.filter((endpoint) => !endpoint.legacyGuard).length);
  } finally {
    await server.close();
  }
});

test("post, album and notice endpoints require a member session before storage access", async () => {
  const server = await startAuthorizationTestServer(async () => ({ isAdmin: false }));
  try {
    for (const [method, path] of [
      ["GET", "/api/posts"],
      ["GET", "/api/posts/search?q=notice"],
      ["GET", "/api/posts/1"],
      ["GET", "/api/posts/1/comments"],
      ["GET", importedVideosPath(1)],
      ["HEAD", importedVideosPath(1)],
      ["GET", "/api/heritage/albums"],
      ["GET", OWN_HISTORY_ENDPOINT],
      ["POST", "/api/posts/notices/drafts/obituary"],
      ["POST", "/api/posts/notices/1/generate"],
      ["POST", "/api/posts/notices/1/publish"],
    ]) {
      const response = await fetch(`${server.baseUrl}${path}`, { method });
      assert.equal(response.status, 401, path);
    }
  } finally {
    await server.close();
  }
});

test("post creation enforces the approved category policy before writing", async (t) => {
  const memberId = "00000000-0000-4000-8000-000000000002";
  const category = (id: number, name: string, isActive = true): Category => ({
    id,
    name,
    displayName: name,
    color: "#000000",
    badgeVariant: "secondary",
    isActive,
    sortOrder: id,
    createdAt: new Date("2026-07-11T00:00:00Z"),
    updatedAt: new Date("2026-07-11T00:00:00Z"),
  });
  const categories = new Map<number, Category>([
    [1, category(1, "notice")],
    [2, category(2, "all")],
    [3, category(3, "free", false)],
    [4, category(4, "market")],
    [5, category(5, "obituary")],
    [6, category(6, "celebration")],
  ]);
  const createdPosts: Parameters<typeof storage.createPost>[0][] = [];
  t.mock.method(storage, "getCategory", async (id: number) => categories.get(id));
  t.mock.method(storage, "createPost", async (...[data]: Parameters<typeof storage.createPost>) => {
    createdPosts.push(data);
    return {
      id: 1,
      title: data.title,
      content: data.content,
      categoryId: data.categoryId ?? null,
      authorId: data.authorId ?? null,
      authorName: null,
      authorAffiliation: null,
      importData: null,
      isPublished: data.isPublished ?? true,
      isHidden: false,
      imageUrls: data.imageUrls ?? null,
      eventData: null,
      sourceText: null,
      revision: 0,
      publishedAt: null,
      createdAt: new Date("2026-07-11T00:00:00Z"),
      updatedAt: new Date("2026-07-11T00:00:00Z"),
    } satisfies Post;
  });
  const server = await startAuthorizationTestServer(async () => ({ isAdmin: false }));

  try {
    const request = (body: Record<string, unknown>) =>
      fetch(`${server.baseUrl}/api/posts`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user-id": String(memberId),
        },
        body: JSON.stringify({
          title: "제목",
          content: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "내용" }] }],
          },
          ...body,
        }),
      });

    for (const body of [
      {},
      { categoryId: 999 },
      { categoryId: 2 },
      { categoryId: 3 },
      { categoryId: 5 },
      { categoryId: 6 },
    ]) {
      const response = await request(body);
      assert.equal(response.status, 400);
    }
    assert.equal(createdPosts.length, 0);

    const approved = await request({ categoryId: 1, authorId: 1 });
    assert.equal(approved.status, 201);
    assert.equal(createdPosts.length, 1);
    assert.equal(createdPosts[0].categoryId, 1);
    assert.equal(createdPosts[0].authorId, memberId);

    // Active regular categories come from the directory of categories, including new ones.
    const added = await request({ categoryId: 4 });
    assert.equal(added.status, 201);
    assert.equal(createdPosts.length, 2);
    assert.equal(createdPosts[1].categoryId, 4);
    assert.equal(createdPosts[1].authorId, memberId);
  } finally {
    await server.close();
  }
});
