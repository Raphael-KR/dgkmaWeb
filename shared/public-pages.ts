import { PUBLIC_HOME_DESCRIPTION, SITE_NAME } from "./site";
import { HERITAGE_PAGES, type HeritagePagePath } from "./heritage/navigation";

type PublicPageMetadata = { title: string; description: string; noIndex?: boolean };
const home = { title: SITE_NAME, description: PUBLIC_HOME_DESCRIPTION };
const heritagePages = Object.fromEntries(
  Object.values(HERITAGE_PAGES).map(({ path, title, description }) => [
    path,
    { title, description, noIndex: path === HERITAGE_PAGES.albums.path },
  ]),
) as Record<HeritagePagePath, PublicPageMetadata>;

// Shared by client navigation metadata, initial HTML and the public sitemap.
export const PUBLIC_PAGES = {
  "/": home,
  "/about": home,
  "/about/intro": {
    title: "동문회 소개",
    description: `${SITE_NAME}의 설립 목적과 회원 구성, 주요 사업, 조직 및 임원을 소개합니다.`,
  },
  "/about/executives": {
    title: "임원 명단",
    description: `${SITE_NAME} 현 임원 명단입니다.`,
  },
  ...heritagePages,
  "/about/bylaws": {
    title: "동문회 회칙",
    description: `${SITE_NAME} 회칙 전문 — 회원, 임원, 총회·이사회, 재정, 경조, 기부금 등 전체 조항을 확인하세요.`,
  },
  "/about/bylaws/regulations": {
    title: "회원관리 및 회계 규정",
    description: `${SITE_NAME} 회원관리 및 회계 규정 전문과 직책별 회비 기준을 확인하세요.`,
  },
  "/about/join": {
    title: "회원가입 안내",
    description:
      "동국대학교 한의과대학 졸업생을 위한 동문회 가입 절차와 자격 안내. 카카오 로그인으로 간편하게 시작하세요.",
  },
  "/about/dues": {
    title: "2026년 회비 안내",
    description: `2026년 ${SITE_NAME} 회비 금액과 납부 계좌, 권리회원 혜택을 안내합니다.`,
  },
  "/about/condolence": {
    title: "회원 경조사 지원 안내(문자/화환/근조기)",
    description: `${SITE_NAME} 권리회원의 경조사 문자·화환·근조기 신청 절차와 비용을 안내합니다.`,
  },
  "/terms": {
    title: "이용약관",
    description: `${SITE_NAME} 홈페이지 이용약관을 안내합니다.`,
  },
  "/privacy": {
    title: "개인정보처리방침",
    description: `${SITE_NAME} 개인정보 수집 및 이용 방침을 안내합니다.`,
  },
} satisfies Record<string, PublicPageMetadata>;

export type PublicPagePath = keyof typeof PUBLIC_PAGES;

export function getPublicPageMetadata(path: string): PublicPageMetadata | undefined {
  return Object.hasOwn(PUBLIC_PAGES, path) ? PUBLIC_PAGES[path as PublicPagePath] : undefined;
}

const MEMBER_PAGES: Record<string, PublicPageMetadata> = {
  "/admin": { title: "관리자", description: `${SITE_NAME} 관리자 전용 메뉴입니다.` },
  "/directory": {
    title: "동문 명부",
    description: "동국대학교 한의과대학 동문 연락처와 활동 정보를 확인합니다.",
  },
  "/profile": { title: "내 정보", description: `${SITE_NAME} 회원 정보를 확인하고 관리합니다.` },
  "/b": { title: "회원 게시판", description: "로그인한 회원만 게시글을 확인할 수 있습니다." },
  "/search": { title: "통합검색", description: "로그인한 회원만 검색할 수 있습니다." },
  "/onboarding/region": {
    title: "회원 신상정보 확인",
    description: "본인의 생년월일과 현재 주소를 확인합니다.",
  },
  "/onboarding/application": {
    title: "동문회 입회 신청",
    description: `${SITE_NAME} 입회 신청 화면입니다.`,
  },
  [HERITAGE_PAGES.albums.path]: PUBLIC_PAGES[HERITAGE_PAGES.albums.path],
};

// Only fixed paths may reach canonical and og:url, including on member detail pages.
export function getRouteMetadata(url: string): PublicPageMetadata & { path: string } {
  const path = url.split(/[?#]/, 1)[0].replace(/\/+$/, "").toLowerCase() || "/";
  const page = getPublicPageMetadata(path);
  if (page) return { ...page, path };
  if (path === "/login") {
    return { path, title: "로그인", description: `${SITE_NAME} 회원 전용 서비스에 로그인합니다.` };
  }
  if (path === "/kakao-callback") {
    return {
      path,
      title: "카카오 로그인 처리",
      description: `${SITE_NAME} 카카오 로그인을 처리하고 있습니다.`,
    };
  }

  const section = /^\/(?:post|p|o|events)(?:\/|$)/.test(path)
    ? "/b"
    : Object.keys(MEMBER_PAGES).find((base) => path === base || path.startsWith(`${base}/`));
  if (section) return { ...MEMBER_PAGES[section], path: section, noIndex: true };
  return {
    path: "/",
    title: "페이지를 찾을 수 없습니다",
    description: `요청하신 ${SITE_NAME} 페이지를 찾을 수 없습니다.`,
    noIndex: true,
  };
}
