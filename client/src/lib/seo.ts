import { useEffect } from "react";
import { getPublicPageMetadata, getRouteMetadata, type PublicPagePath } from "@shared/public-pages";

import {
  SITE_NAME,
  SITE_KEYWORDS as DEFAULT_KEYWORDS,
  SITE_IMAGE as DEFAULT_IMAGE,
  siteTitle,
  siteCanonicalUrl,
} from "@shared/site";

function setMeta(attr: "name" | "property", key: string, content: string) {
  if (!content) return;
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function setLink(rel: string, href: string) {
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement("link");
    el.setAttribute("rel", rel);
    document.head.appendChild(el);
  }
  el.setAttribute("href", href);
}

function applySeo(path: string) {
  if (typeof document === "undefined") return;

  const opts = getRouteMetadata(path);
  const fullTitle = siteTitle(opts.title);
  const description = opts.description;
  const origin = typeof window !== "undefined" && window.location ? window.location.origin : "";
  const url = siteCanonicalUrl(opts.path, origin);
  const image = `${origin}${DEFAULT_IMAGE}`;

  document.title = fullTitle;
  setMeta("name", "description", description);
  setMeta("name", "keywords", DEFAULT_KEYWORDS);
  setMeta("name", "robots", opts.noIndex ? "noindex, nofollow" : "index, follow");
  setLink("canonical", url);

  setMeta("property", "og:site_name", SITE_NAME);
  setMeta("property", "og:title", fullTitle);
  setMeta("property", "og:description", description);
  setMeta("property", "og:type", "website");
  setMeta("property", "og:url", url);
  setMeta("property", "og:image", image);
  setMeta("property", "og:locale", "ko_KR");

  setMeta("name", "twitter:card", "summary_large_image");
  setMeta("name", "twitter:title", fullTitle);
  setMeta("name", "twitter:description", description);
  setMeta("name", "twitter:image", image);
}

// Runs outside the auth gate so denied and loading screens are covered as well.
export function useRouteSeo(path: string) {
  useEffect(() => {
    const page = getPublicPageMetadata(path);
    if (!page || page.noIndex) applySeo(path);
  }, [path]);
}

export function usePublicPageSeo(path: PublicPagePath) {
  useEffect(() => {
    applySeo(path);
  }, [path]);
}
