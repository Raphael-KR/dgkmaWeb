import type { Express, Request } from "express";
import { PUBLIC_PAGES, getPublicPageMetadata, getRouteMetadata } from "@shared/public-pages";

import {
  SITE_NAME,
  SITE_HOME_CANONICAL_URL,
  SITE_KEYWORDS as DEFAULT_KEYWORDS,
  SITE_IMAGE as DEFAULT_IMAGE,
  siteTitle,
  siteCanonicalUrl,
} from "@shared/site";

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getOrigin(req: Request) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const protocol = req.protocol || "https";
  return `${protocol}://${req.get("host")}`;
}

function upsertMetaTag(html: string, selector: string, tag: string) {
  const [attr, rawKey] = selector.split("=") as ["name" | "property", string];
  const key = rawKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const attrPattern = `<meta\\s+[^>]*${attr}=["']${key}["'][^>]*>`;
  const regex = new RegExp(attrPattern, "i");

  if (regex.test(html)) {
    return html.replace(regex, tag);
  }

  return html.replace("</head>", `    ${tag}\n  </head>`);
}

function upsertLinkTag(html: string, rel: string, tag: string) {
  const regex = new RegExp(`<link\\s+[^>]*rel=["']${rel}["'][^>]*>`, "i");
  if (regex.test(html)) return html.replace(regex, tag);
  return html.replace("</head>", `    ${tag}\n  </head>`);
}

export async function injectSeo(req: Request, html: string) {
  const meta = getRouteMetadata(req.originalUrl || req.url);
  const origin = getOrigin(req);
  const title = siteTitle(meta.title);
  const description = meta.description;
  const url = siteCanonicalUrl(meta.path, origin);
  const image = `${origin}${DEFAULT_IMAGE}`;
  const robots = meta.noIndex ? "noindex, nofollow" : "index, follow";

  let nextHtml = html.replace(/<title>.*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  nextHtml = upsertLinkTag(
    nextHtml,
    "canonical",
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
  );

  const tags: Array<[string, string]> = [
    ["name=description", `<meta name="description" content="${escapeHtml(description)}" />`],
    ["name=keywords", `<meta name="keywords" content="${escapeHtml(DEFAULT_KEYWORDS)}" />`],
    ["name=robots", `<meta name="robots" content="${robots}" />`],
    [
      "property=og:site_name",
      `<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />`,
    ],
    ["property=og:title", `<meta property="og:title" content="${escapeHtml(title)}" />`],
    [
      "property=og:description",
      `<meta property="og:description" content="${escapeHtml(description)}" />`,
    ],
    ["property=og:type", `<meta property="og:type" content="website" />`],
    ["property=og:url", `<meta property="og:url" content="${escapeHtml(url)}" />`],
    ["property=og:image", `<meta property="og:image" content="${escapeHtml(image)}" />`],
    ["property=og:locale", `<meta property="og:locale" content="ko_KR" />`],
    ["name=twitter:card", `<meta name="twitter:card" content="summary_large_image" />`],
    ["name=twitter:title", `<meta name="twitter:title" content="${escapeHtml(title)}" />`],
    [
      "name=twitter:description",
      `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    ],
    ["name=twitter:image", `<meta name="twitter:image" content="${escapeHtml(image)}" />`],
  ];

  for (const [selector, tag] of tags) {
    nextHtml = upsertMetaTag(nextHtml, selector, tag);
  }

  return nextHtml;
}

// Public metadata comes only from fixed page definitions; it never reads posts or sessions.
export function registerPublicMetadataRoutes(app: Express): void {
  app.get("/sitemap.xml", (_req, res) => {
    const origin = new URL(SITE_HOME_CANONICAL_URL).origin;
    const urls = new Set(
      Object.keys(PUBLIC_PAGES)
        .filter((path) => !getPublicPageMetadata(path)?.noIndex)
        .map((path) => siteCanonicalUrl(path, origin)),
    );
    const entries = Array.from(urls)
      .map((url) => `  <url><loc>${escapeHtml(url)}</loc></url>`)
      .join("\n");
    res
      .type("application/xml")
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`,
      );
  });
  app.get("/robots.txt", (_req, res) => {
    res.type("text/plain").send(`User-agent: *
Allow: /
Disallow: /admin
Disallow: /profile
Disallow: /directory
Disallow: /about/heritage/albums
Disallow: /b
Disallow: /p/
Disallow: /post/
Disallow: /o
Disallow: /events
Disallow: /events/
Disallow: /search
Disallow: /auth/
Disallow: /kakao-callback

Sitemap: ${new URL("sitemap.xml", SITE_HOME_CANONICAL_URL).href}
`);
  });
}
