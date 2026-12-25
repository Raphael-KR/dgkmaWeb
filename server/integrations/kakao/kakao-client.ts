import {
  registrationTermsSchema,
  type RegistrationTerms,
} from "@shared/contracts/member-registration";
import type { KakaoOAuthConfig } from "./kakao-oauth-config";

type LoginStage = "token" | "user" | "terms";

const transportCodes = {
  ENOTFOUND: "dns",
  EAI_AGAIN: "dns",
  EAI_FAIL: "dns",
  UND_ERR_CONNECT_TIMEOUT: "connect_timeout",
  ECONNREFUSED: "connection_refused",
  ECONNRESET: "connection_reset",
  EPIPE: "connection_reset",
  UND_ERR_SOCKET: "socket_closed",
  ENETUNREACH: "unreachable",
  EHOSTUNREACH: "unreachable",
  ETIMEDOUT: "timeout",
  UND_ERR_HEADERS_TIMEOUT: "headers_timeout",
  UND_ERR_BODY_TIMEOUT: "body_timeout",
  ABORT_ERR: "aborted",
  TimeoutError: "timeout",
  AbortError: "aborted",
  ERR_TLS_CERT_ALTNAME_INVALID: "tls",
  CERT_HAS_EXPIRED: "tls",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "tls",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "tls",
} as const;

// Node fetch wraps socket errors in TypeError. Never copy arbitrary names or messages.
function transportCauses(value: unknown, depth = 0): string[] {
  if (!value || typeof value !== "object" || depth > 4) return [];
  const detail = value as { code?: unknown; cause?: unknown };
  const key = detail.code;
  if (typeof key === "string" && Object.hasOwn(transportCodes, key)) return [key];
  if (value instanceof DOMException && ["TimeoutError", "AbortError"].includes(value.name)) {
    return [value.name];
  }
  if (value instanceof AggregateError) {
    return value.errors.slice(0, 8).flatMap((child) => transportCauses(child, depth + 1));
  }
  return transportCauses(detail.cause, depth + 1);
}

export class KakaoApiUnavailable extends Error {}

/** Measure through body consumption. Nothing from the request, body or exception is serialized. */
export async function readKakaoResponse(stage: LoginStage, send: () => Promise<Response>) {
  const started = performance.now();
  let response: Response | undefined;
  let outcome = "request_failed";
  let causes: string[] = [];
  try {
    response = await send();
    const data = await response.json();
    outcome = response.ok ? "ok" : "http_error";
    return { response, data };
  } catch (failure) {
    causes = Array.from(new Set(transportCauses(failure)));
    const first = causes[0];
    if (first) {
      outcome = transportCodes[first as keyof typeof transportCodes];
    } else if (response) {
      outcome = failure instanceof SyntaxError ? "invalid_json" : "body_failed";
    }
    throw new KakaoApiUnavailable();
  } finally {
    try {
      const record = JSON.stringify({
        event: "kakao_login_api",
        stage,
        elapsedMs: Math.round(performance.now() - started),
        httpStatus: response?.status ?? null,
        outcome,
        causes,
        privateDataOmitted: true,
      });
      if (outcome === "ok") console.info(record);
      else console.error(record);
    } catch {
      // A logging failure must not alter the result of the authorization request.
    }
  }
}

// Keep transport separate from identity/session policy. Responses are deliberately
// returned unread: the caller retains the historical JSON/status/error ordering.
export function requestKakaoToken(
  params: URLSearchParams,
  kakaoFetch: typeof fetch,
): Promise<Response> {
  return kakaoFetch("https://kauth.kakao.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });
}

export async function readAgreedKakaoTerms(
  accessToken: string,
  kakaoId: string,
  tags: NonNullable<KakaoOAuthConfig["registrationTerms"]>,
  kakaoFetch: typeof fetch,
): Promise<RegistrationTerms | undefined> {
  const url = new URL("https://kapi.kakao.com/v2/user/service_terms");
  url.searchParams.set("tags", Object.values(tags).join(","));
  const { response, data } = await readKakaoResponse("terms", () =>
    kakaoFetch(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(5000),
    }),
  );
  if (!response.ok) throw new KakaoApiUnavailable();
  if (String(data?.id) !== kakaoId || !Array.isArray(data.service_terms)) return;
  const evidence = Object.fromEntries(
    Object.entries(tags).map(([key, tag]) => {
      const matches = data.service_terms.filter(
        (entry: { tag?: string } | null) => entry?.tag === tag,
      );
      const row = matches.length === 1 && matches[0];
      return [
        key,
        row?.required === true ? { tag, agreed: row.agreed, agreedAt: row.agreed_at } : null,
      ];
    }),
  );
  const verified = registrationTermsSchema.safeParse(evidence);
  return verified.success ? verified.data : undefined;
}

export function requestKakaoUser(accessToken: string, kakaoFetch: typeof fetch): Promise<Response> {
  return kakaoFetch("https://kapi.kakao.com/v2/user/me?secure_resource=true", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}
