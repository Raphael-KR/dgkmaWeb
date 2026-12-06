import { registrationTermTags } from "@shared/contracts/member-registration";

export type KakaoOAuthEnvironment = "development" | "production";

export type KakaoOAuthConfig = Readonly<{
  environment: KakaoOAuthEnvironment;
  restApiKey: string;
  clientSecret: string;
  redirectUri: string;
  birthDateScopeEnabled?: boolean;
  shippingAddressEnabled?: boolean;
  registrationTerms?: { bylaws: string; privacy: string; seoulRoster: string };
}>;

export class KakaoOAuthConfigurationError extends Error {
  constructor(public readonly missingVariables: readonly string[]) {
    super(`Missing or invalid Kakao OAuth variables: ${missingVariables.join(", ")}`);
    this.name = "KakaoOAuthConfigurationError";
  }
}

const KAKAO_BASE_SCOPE = "name,profile_image,account_email,birthday,phone_number";
const KAKAO_PRODUCTION_SCOPE = `${KAKAO_BASE_SCOPE},plusfriends`;
const DGKMA_DEV_DOMAIN =
  /^dc5e5541-525b-4ad6-b914-2d2db70cb4a9-[a-z0-9-]+(?:\.[a-z0-9-]+)*\.replit\.dev$/;
const KAKAO_REDIRECT_URIS = {
  development:
    "https://dc5e5541-525b-4ad6-b914-2d2db70cb4a9-00-9l7ud0m7ov7g.sisko.replit.dev/kakao-callback",
  production: "https://dgkma.org/kakao-callback",
} as const;

export function resolveKakaoRegistrationTerms(env: NodeJS.ProcessEnv = process.env) {
  const key =
    env.REPLIT_DEPLOYMENT === "1"
      ? "KAKAO_PROD_REGISTRATION_TERMS"
      : "KAKAO_DEV_REGISTRATION_TERMS";
  const setting = env[key]?.trim();
  const tags = registrationTermTags(setting);
  if (setting && !tags) throw new KakaoOAuthConfigurationError([key]);
  return tags;
}

export function resolveKakaoOAuthConfig(env: NodeJS.ProcessEnv = process.env): KakaoOAuthConfig {
  const environment: KakaoOAuthEnvironment =
    env.REPLIT_DEPLOYMENT === "1" ? "production" : "development";
  const prefix = environment === "production" ? "KAKAO_PROD" : "KAKAO_DEV";
  const names = {
    restApiKey: `${prefix}_REST_API_KEY`,
    clientSecret: `${prefix}_CLIENT_SECRET`,
    redirectUri: `${prefix}_REDIRECT_URI`,
  } as const;
  const values = {
    restApiKey: env[names.restApiKey]?.trim() ?? "",
    clientSecret: env[names.clientSecret]?.trim() ?? "",
    redirectUri: env[names.redirectUri]?.trim() ?? "",
  };
  const missingVariables: string[] = Object.entries(names)
    .filter(([key]) => !values[key as keyof typeof values])
    .map(([, variableName]) => variableName);

  const devDomain = env.REPLIT_DEV_DOMAIN;
  const redirectMatches =
    environment === "development" && devDomain !== undefined
      ? DGKMA_DEV_DOMAIN.test(devDomain) &&
        values.redirectUri === `https://${devDomain}/kakao-callback`
      : values.redirectUri === KAKAO_REDIRECT_URIS[environment];
  if (values.redirectUri && !redirectMatches) {
    missingVariables.push(names.redirectUri);
  }

  if (missingVariables.length > 0) {
    throw new KakaoOAuthConfigurationError(missingVariables);
  }
  const tags = resolveKakaoRegistrationTerms(env);

  return Object.freeze({
    environment,
    ...values,
    ...(env[`${prefix}_BIRTH_DATE_SCOPE_ENABLED`] === "1" && { birthDateScopeEnabled: true }),
    ...(env[`${prefix}_SHIPPING_ADDRESS_ENABLED`] === "1" && { shippingAddressEnabled: true }),
    ...(tags && { registrationTerms: tags }),
  });
}

export function buildKakaoAuthorizeUrl(config: KakaoOAuthConfig, state: string): string {
  const scope = config.environment === "production" ? KAKAO_PRODUCTION_SCOPE : KAKAO_BASE_SCOPE;
  const params = new URLSearchParams({
    client_id: config.restApiKey,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: config.birthDateScopeEnabled ? `${scope},birthyear` : scope,
    state,
  });
  if (config.registrationTerms)
    params.set("service_terms", Object.values(config.registrationTerms).join(","));
  // Normal signup uses the app's configured required and optional account items.
  // Do not turn an optional shipping address into an incremental consent requirement.
  if (config.shippingAddressEnabled) params.delete("scope");
  return `https://kauth.kakao.com/oauth/authorize?${params.toString()}`;
}

export function buildKakaoTokenBody(config: KakaoOAuthConfig, code: string): URLSearchParams {
  return new URLSearchParams({
    grant_type: "authorization_code",
    client_id: config.restApiKey,
    redirect_uri: config.redirectUri,
    code,
    client_secret: config.clientSecret,
  });
}
