import assert from "node:assert/strict";
import test from "node:test";
import {
  KakaoApiUnavailable,
  readKakaoResponse,
  requestKakaoToken,
  requestKakaoUser,
} from "./kakao-client";

function networkFailure(code: string) {
  const cause = Object.assign(new Error("private socket details"), { code });
  return new TypeError("private URL", { cause });
}

test("Kakao login measures each call once and emits only approved fields", async (t) => {
  const logs: string[] = [];
  const capture = (...args: unknown[]) => logs.push(args.map(String).join(" "));
  t.mock.method(console, "info", capture);
  t.mock.method(console, "error", capture);
  const failures = [
    [networkFailure("ENOTFOUND"), "dns", ["ENOTFOUND"]],
    [networkFailure("EAI_AGAIN"), "dns", ["EAI_AGAIN"]],
    [networkFailure("UND_ERR_CONNECT_TIMEOUT"), "connect_timeout", ["UND_ERR_CONNECT_TIMEOUT"]],
    [networkFailure("ECONNREFUSED"), "connection_refused", ["ECONNREFUSED"]],
    [networkFailure("UND_ERR_HEADERS_TIMEOUT"), "headers_timeout", ["UND_ERR_HEADERS_TIMEOUT"]],
    [new DOMException("private", "TimeoutError"), "timeout", ["TimeoutError"]],
    [networkFailure("private-code"), "request_failed", []],
    [
      new TypeError("private", {
        cause: new AggregateError([
          networkFailure("ETIMEDOUT"),
          networkFailure("ENETUNREACH"),
          networkFailure("ETIMEDOUT"),
        ]),
      }),
      "timeout",
      ["ETIMEDOUT", "ENETUNREACH"],
    ],
  ] as const;
  function check(
    stage: string,
    outcome: string,
    httpStatus: number | null,
    causes: readonly string[],
  ) {
    assert.equal(logs.length, 1);
    const { elapsedMs, ...fields } = JSON.parse(logs.shift()!);
    assert.ok(Number.isInteger(elapsedMs) && elapsedMs >= 0);
    assert.deepEqual(fields, {
      event: "kakao_login_api",
      stage,
      outcome,
      httpStatus,
      causes,
      privateDataOmitted: true,
    });
  }
  for (const [failure, outcome, causes] of failures) {
    await assert.rejects(
      readKakaoResponse("token", async () => {
        throw failure;
      }),
      KakaoApiUnavailable,
    );
    check("token", outcome, null, causes);
  }
  const body = new ReadableStream({
    start(controller) {
      controller.error(networkFailure("ECONNRESET"));
    },
  });
  await assert.rejects(
    readKakaoResponse("user", async () => new Response(body)),
    KakaoApiUnavailable,
  );
  check("user", "connection_reset", 200, ["ECONNRESET"]);
  await assert.rejects(
    readKakaoResponse("terms", async () => new Response("private response")),
    KakaoApiUnavailable,
  );
  check("terms", "invalid_json", 200, []);
  const { data } = await readKakaoResponse("token", async () =>
    Response.json({ access_token: "private" }),
  );
  assert.equal(data.access_token, "private");
  check("token", "ok", 200, []);
  await readKakaoResponse("user", async () => Response.json({ error: "private" }, { status: 400 }));
  check("user", "http_error", 400, []);
});

test("a diagnostic sink failure cannot fail a successful login exchange", async (t) => {
  t.mock.method(console, "info", () => {
    throw new Error("logging unavailable");
  });
  const result = await readKakaoResponse("terms", async () => Response.json({}));
  assert.equal(result.response.status, 200);
});

test("Kakao transport preserves endpoint, headers, body, and unread response", async () => {
  const response = new Response("not-json", { status: 503 });
  const requests: Array<{ url: unknown; init: RequestInit | undefined }> = [];
  const kakaoFetch: typeof fetch = async (url, init) => {
    requests.push({ url, init });
    return response;
  };
  const params = new URLSearchParams({ code: "test-only-code", grant_type: "authorization_code" });
  assert.equal(await requestKakaoToken(params, kakaoFetch), response);
  assert.equal(await requestKakaoUser("test-only-token", kakaoFetch), response);
  assert.equal(response.bodyUsed, false);
  assert.deepEqual(requests, [
    {
      url: "https://kauth.kakao.com/oauth/token",
      init: {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
      },
    },
    {
      url: "https://kapi.kakao.com/v2/user/me?secure_resource=true",
      init: { headers: { Authorization: "Bearer test-only-token" } },
    },
  ]);
});
