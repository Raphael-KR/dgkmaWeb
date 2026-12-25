import type { Express, Request, Response } from "express";
import { randomBytes } from "node:crypto";
import {
  APPLICATION_VERSION,
  REGISTRATION_CONSENT_VERSION,
  currentRegistrationTerms,
  membershipApplicationSchema,
} from "@shared/contracts/member-registration";
import type { RouteContext } from "../../lib/route-context";
import { KakaoApiUnavailable } from "../../integrations/kakao/kakao-client";
import { getErrorType } from "../../lib/safe-logging";
import {
  KakaoOAuthConfigurationError,
  buildKakaoAuthorizeUrl,
} from "../../integrations/kakao/kakao-oauth-config";
import {
  hashKakaoOAuthSessionBinding,
  hashKakaoOAuthState,
  oauthStateHashesMatch,
} from "./kakao-oauth-state";
import { KakaoOAuthTerminatedError, type KakaoOAuthGeneration } from "./kakao-identity";
import { saveSession } from "./session";
import { readKakaoProfile } from "./kakao-profile";
import { InactiveAlumniError, RegistrationApprovalRequiredError } from "./registration-approval";
import { completeKakaoAuthorization } from "./kakao-login";

async function consumeKakaoLoginState(req: Request, res: Response, context: RouteContext) {
  const { state } = req.body;
  const { kakaoOAuthStateStore } = context;
  const expectedStateHash = req.session.kakaoOAuthStateHash;
  const oauthStartedAt = req.session.kakaoOAuthStartedAt;
  const stateExpiresAt = req.session.kakaoOAuthStateExpiresAt;
  const actualStateHash = typeof state === "string" ? hashKakaoOAuthState(state) : "";
  const stateMatches =
    typeof expectedStateHash === "string" &&
    oauthStateHashesMatch(expectedStateHash, actualStateHash);
  if (
    !stateMatches ||
    typeof oauthStartedAt !== "number" ||
    typeof stateExpiresAt !== "number" ||
    stateExpiresAt <= Date.now()
  ) {
    res.status(400).json({ message: "유효하지 않은 카카오 로그인 요청입니다" });
    return;
  }
  let stateConsumed: boolean;
  try {
    stateConsumed = await kakaoOAuthStateStore.consume({
      stateHash: actualStateHash,
      sessionBindingHash: hashKakaoOAuthSessionBinding(req.sessionID),
      startedAt: new Date(oauthStartedAt),
    });
  } catch (error) {
    console.error("[Kakao OAuth] atomic state consumption failed:", getErrorType(error));
    res.status(500).json({ message: "카카오 로그인 요청 처리에 실패했습니다" });
    return;
  }
  if (!stateConsumed) {
    res.status(400).json({ message: "유효하지 않은 카카오 로그인 요청입니다" });
    return;
  }
  const birthConsentRequested = req.session.kakaoOAuthBirthConsentRequested === true;
  delete req.session.kakaoOAuthBirthConsentRequested;
  delete req.session.kakaoOAuthStateHash;
  delete req.session.kakaoOAuthStartedAt;
  delete req.session.kakaoOAuthStateExpiresAt;
  try {
    await saveSession(req);
  } catch (error) {
    console.error("[Kakao OAuth] state consumption failed:", getErrorType(error));
    res.status(500).json({ message: "카카오 로그인 요청 처리에 실패했습니다" });
    return;
  }
  return { startedAt: oauthStartedAt, birthConsentRequested };
}

function applicationSession(req: Request) {
  const application = req.session.kakaoApplication;
  return !req.session.userId && application && application.expiresAt > Date.now()
    ? application
    : undefined;
}

async function kakaoAuthorizationError(req: Request, res: Response, error: unknown) {
  if (error instanceof KakaoApiUnavailable) {
    return res.status(503).json({
      message:
        "카카오 로그인 서버와 통신하지 못했습니다. 잠시 후 카카오 로그인을 다시 시작해 주세요.",
    });
  }
  if (error instanceof InactiveAlumniError || error instanceof KakaoOAuthTerminatedError) {
    delete req.session.userId;
    delete req.session.kakaoApplication;
    return error instanceof InactiveAlumniError
      ? res.status(403).json({ message: "회원 정보를 확인할 수 없습니다. 사무국에 문의해 주세요." })
      : res
          .status(409)
          .json({ message: "종료된 로그인 요청입니다. 카카오 로그인을 다시 시작해주세요" });
  }
  if (error instanceof RegistrationApprovalRequiredError) {
    delete req.session.userId;
    delete req.session.kakaoApplication;
    try {
      await saveSession(req);
    } catch (saveError) {
      console.error("Approval response session cleanup failed", {
        errorType: getErrorType(saveError),
      });
      return res
        .status(500)
        .json({ message: "로그인 상태를 정리하지 못했습니다. 다시 시도해 주세요." });
    }
    const rejected = error.status === "rejected";
    return res.status(202).json({
      message: rejected ? "가입 승인이 거부되었습니다" : "가입 승인 대기 중입니다",
      description: rejected
        ? "관리자의 재심사 후 다시 승인받아야 이용할 수 있습니다."
        : "관리자가 승인하면 이용할 수 있습니다.",
      requiresApproval: true,
    });
  }
  if (error instanceof KakaoOAuthConfigurationError) {
    const { missingVariables } = error;
    console.error("[Kakao OAuth] missing configuration:", missingVariables);
    return res.status(500).json({ message: "Kakao 앱 설정 오류" });
  }
  console.error("Kakao OAuth authorize error:", getErrorType(error));
  return res
    .status(500)
    .json({ message: "로그인을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요." });
}

export function registerKakaoAuthorizationRoutes(app: Express, context: RouteContext): void {
  const { getKakaoOAuthConfig, kakaoOAuthStateStore } = context;
  app.get("/api/auth/kakao/start", async (req, res) => {
    try {
      const config = getKakaoOAuthConfig();
      const state = randomBytes(32).toString("hex");
      const stateHash = hashKakaoOAuthState(state);
      const sessionBindingHash = hashKakaoOAuthSessionBinding(req.sessionID);
      const issued = await kakaoOAuthStateStore.issue({ stateHash, sessionBindingHash });
      delete req.session.kakaoApplication;
      req.session.kakaoOAuthStateHash = issued.stateHash;
      const birthConsentRequested =
        config.birthDateScopeEnabled === true && req.query.consent === "birth";
      req.session.kakaoOAuthBirthConsentRequested = birthConsentRequested;
      req.session.kakaoOAuthStartedAt = issued.startedAt.getTime();
      req.session.kakaoOAuthStateExpiresAt = issued.expiresAt.getTime();
      try {
        await saveSession(req);
      } catch (error) {
        delete req.session.kakaoOAuthStateHash;
        delete req.session.kakaoOAuthStartedAt;
        delete req.session.kakaoOAuthStateExpiresAt;
        try {
          await kakaoOAuthStateStore.consume({
            stateHash: issued.stateHash,
            sessionBindingHash: issued.sessionBindingHash,
            startedAt: issued.startedAt,
          });
        } catch (cleanupError) {
          console.error("[Kakao OAuth] state cleanup failed:", getErrorType(cleanupError));
        }
        throw error;
      }
      return res.redirect(buildKakaoAuthorizeUrl(config, state, birthConsentRequested));
    } catch (error) {
      delete req.session.kakaoOAuthStateHash;
      delete req.session.kakaoOAuthStartedAt;
      delete req.session.kakaoOAuthStateExpiresAt;
      if (error instanceof KakaoOAuthConfigurationError) {
        const { missingVariables } = error;
        console.error("[Kakao OAuth] missing configuration:", missingVariables);
        return res.status(500).json({ message: "Kakao 앱 설정 오류" });
      }
      console.error("[Kakao OAuth] authorization start failed:", getErrorType(error));
      return res
        .status(500)
        .json({ message: "로그인을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요." });
    }
  });

  app.post("/api/auth/kakao/authorize", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const { code } = req.body;
      if (typeof code !== "string" || code.length === 0) {
        return res.status(400).json({ message: "카카오 인가 코드가 필요합니다" });
      }
      const authorization = await consumeKakaoLoginState(req, res, context);
      if (!authorization) return;
      const identity = await readKakaoProfile(
        code,
        res,
        context,
        authorization.birthConsentRequested,
      );
      if (!identity) return;
      const { profile, suggestion } = identity;
      const oauthGeneration: KakaoOAuthGeneration = {
        kakaoId: profile.kakaoId,
        email: profile.email,
        startedAt: new Date(authorization.startedAt),
      };
      return await completeKakaoAuthorization(
        req,
        res,
        context,
        profile,
        oauthGeneration,
        undefined,
        suggestion,
      );
    } catch (error) {
      return kakaoAuthorizationError(req, res, error);
    }
  });

  app.get("/api/auth/kakao/application", (req, res) => {
    res.set("Cache-Control", "no-store");
    const session = applicationSession(req);
    if (!session) return res.status(401).json({ message: "카카오 본인 확인을 다시 해 주세요." });
    return res.json({
      name: session.profile.name,
      phoneNumber: session.profile.phoneNumber,
      needsDetails: session.needsDetails,
    });
  });

  app.post("/api/auth/kakao/application", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const session = applicationSession(req);
    if (!session) return res.status(401).json({ message: "카카오 본인 확인을 다시 해 주세요." });
    if (!req.is("application/json")) return res.sendStatus(415);
    const application = membershipApplicationSchema.safeParse(req.body);
    if (!application.success || Boolean(application.data.details) !== session.needsDetails)
      return res.status(400).json({ message: "양력 생년월일과 현재 주소를 확인해 주세요." });
    const { profile, startedAt } = session;
    try {
      const proof = currentRegistrationTerms(
        profile.serviceTerms,
        getKakaoOAuthConfig().registrationTerms,
      );
      if (!proof) {
        return res
          .status(403)
          .json({ message: "카카오에서 현재 가입 동의 항목을 다시 확인해 주세요." });
      }
      return await completeKakaoAuthorization(
        req,
        res,
        context,
        profile,
        { kakaoId: profile.kakaoId, email: profile.email, startedAt: new Date(startedAt) },
        {
          applicationVersion: APPLICATION_VERSION,
          consentVersion: REGISTRATION_CONSENT_VERSION,
          serviceTerms: proof,
          details: application.data.details,
        },
      );
    } catch (error) {
      return kakaoAuthorizationError(req, res, error);
    }
  });
}
