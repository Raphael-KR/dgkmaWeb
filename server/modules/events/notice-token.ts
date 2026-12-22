import { createHmac, timingSafeEqual } from "node:crypto";
import type { NoticeData, DirectNoticeInput } from "@shared/contracts/notices";
import { NoticeGenerationError } from "./notice-extraction";

type DirectToken = {
  version: 2;
  expiresAt: number;
  input: DirectNoticeInput;
  requestId: string;
  documentHash: string;
};

type EditToken = {
  version: 1;
  postId: number;
  revision: number;
  expiresAt: number;
  sourceText: string;
  eventData: NoticeData;
  renderedHash: string;
};

function signature(encoded: string, userId: string) {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new NoticeGenerationError("경조사 서명 설정을 확인해 주세요.", 503);
  return createHmac("sha256", secret).update(`dgkma:notice-edit:v1:${userId}:${encoded}`).digest();
}

export function signToken(userId: string, payload: EditToken | DirectToken) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const token = `${encoded}.${signature(encoded, userId).toString("base64url")}`;
  if (token.length > 250_000) throw new NoticeGenerationError("문안을 줄여 다시 작성해 주세요.");
  return token;
}

export function verifyToken<V extends 1 | 2>(
  token: string,
  userId: string,
  version: V,
): Extract<EditToken | DirectToken, { version: V }> {
  const [encoded, mac, extra] = token.split(".");
  const invalid = () =>
    new NoticeGenerationError("미리보기가 만료되었거나 변경되었습니다. 다시 작성해 주세요.", 409);
  if (!encoded || !mac || extra !== undefined) throw invalid();
  const expected = signature(encoded, userId);
  const received = Buffer.from(mac, "base64url");
  if (
    received.length !== expected.length ||
    received.toString("base64url") !== mac ||
    !timingSafeEqual(received, expected)
  )
    throw invalid();
  const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as
    EditToken | DirectToken;
  if (payload.version !== version || payload.expiresAt <= Date.now()) throw invalid();
  return payload as Extract<EditToken | DirectToken, { version: V }>;
}

export function checkNoticeSigning(userId: string) {
  signature("", userId);
}
