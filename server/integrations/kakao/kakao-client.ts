import {
  registrationTermsSchema,
  type RegistrationTerms,
} from "@shared/contracts/member-registration";
import type { KakaoOAuthConfig } from "./kakao-oauth-config";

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
  const response = await kakaoFetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("kakao_service_terms_unavailable");
  const data = await response.json();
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

export async function readDefaultKakaoAddress(
  accessToken: string,
  kakaoId: string,
  kakaoFetch: typeof fetch,
): Promise<string | undefined> {
  try {
    const response = await kakaoFetch("https://kapi.kakao.com/v2/user/shipping_address", {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return;
    const data = await response.json();
    const address = data?.shipping_address;
    if (
      String(data?.user_id) !== kakaoId ||
      data.shipping_address_needs_agreement === true ||
      address?.is_default !== true ||
      typeof address.base_address !== "string" ||
      !address.base_address.trim()
    )
      return;
    const detail = typeof address.detail_address === "string" ? address.detail_address.trim() : "";
    const value = [address.base_address.trim(), detail].filter(Boolean).join(" ");
    return value.length <= 300 ? value : undefined;
  } catch {
    return undefined;
  }
}

export function requestKakaoUser(accessToken: string, kakaoFetch: typeof fetch): Promise<Response> {
  return kakaoFetch("https://kapi.kakao.com/v2/user/me?secure_resource=true", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}
