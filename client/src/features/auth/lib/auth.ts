import { trackEvent } from "@/lib/analytics";
import { rememberAuthReturnPath } from "./return-path";

export const KAKAO_LOGIN_START = "/api/auth/kakao/start";

export function kakaoLogin(returnTo?: string) {
  if (returnTo) rememberAuthReturnPath(returnTo);
  trackEvent("login_started", { provider: "kakao", has_return_path: Boolean(returnTo) });
  window.location.assign(KAKAO_LOGIN_START);
}
