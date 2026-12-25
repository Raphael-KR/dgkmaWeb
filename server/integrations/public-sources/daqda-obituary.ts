import type { Document, Element } from "domhandler";
import type { NoticeFacts, ObituaryAccountStatus } from "@shared/contracts/notices";
import type { CollectionContext } from "./collection-context";
import { meaningfulText, textFields } from "./collection-fields";
import { extractPublicHtmlText, loadPublicHtml } from "./public-page-text";
import type { PublicPageResult } from "./public-page-fetcher";
import { htmlAttribute, htmlText, removeHtmlNode, selectHtml } from "../html-dom";

type Selection =
  | { accountStatus: "matched"; obituaryAccount: NoticeFacts["accounts"][number] }
  | { accountStatus: Exclude<ObituaryAccountStatus, "matched"> };

export function isDaqdaPage(url: URL) {
  return url.hostname.toLowerCase().replace(/\.$/, "") === "chumo.daqda.kr";
}

function pageId(url: URL) {
  if (
    !isDaqdaPage(url) ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !/^\/(?:default\.aspx)?$/i.test(url.pathname) ||
    url.searchParams.getAll("u").length !== 1
  )
    return;
  const id = url.searchParams.get("u");
  return id && /^[a-z0-9_-]{1,100}$/i.test(id) ? id : undefined;
}

// Parse only the four literal arguments used by a public selection link. Never run page JS.
const viewBank =
  /^\s*(?:return\s+)?viewBank\s*\(\s*(['"])\d{1,20}\1\s*,\s*(['"])([0-9][0-9 -]{6,29}[0-9])\2\s*,\s*(['"])([가-힣a-zA-Z ]{2,60})\4\s*,\s*(['"])([가-힣a-zA-Z0-9 .&()-]{1,50})\6\s*\)\s*;?\s*$/;
const normalized = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ");
const confirm = { accountStatus: "needs_confirmation" } as const;
const unsupported = { accountStatus: "unsupported" } as const;

function section(document: Document, heading: RegExp): Element[] {
  return selectHtml(".memoryInfo", document).filter((element) => {
    const title = element.children.find(
      (child): child is Element => child.type === "tag" && /^h[1-6]$/i.test(child.name),
    );
    return title ? heading.test(htmlText(title).replace(/\s/g, "")) : false;
  });
}

function selectAccount(document: Document, target?: string): Selection {
  const panels = section(document, /^마음전하실곳$/);
  const rosters = section(document, /^상주(?:정보|명단|안내)?$/);
  if (panels.length !== 1 || rosters.length !== 1) return unsupported;
  const panel = panels[0];
  const names = selectHtml(".pWrap .info", rosters[0]).flatMap((row) =>
    normalized(htmlText(row))
      .split(/[\s,·ㆍ/、]+/)
      .filter(Boolean),
  );
  const name = normalized(target ?? "");
  if (!names.length) return unsupported;
  if (!name || names.filter((n) => n === name).length !== 1) return confirm;

  const links = selectHtml(".addBankBox .selectList a", panel);
  const absent =
    /^마음전하실곳(?:등록된|등록하신)?(?:부의|조의)?계좌(?:번호|정보)?(?:가|는)?(?:등록되지않았습니다|없습니다|미등록)[.!]?$/.test(
      htmlText(panel).replace(/\s/g, ""),
    );
  if (!links.length) {
    return absent && !selectHtml("a,button,[onclick]", panel).length
      ? { accountStatus: "unregistered" }
      : unsupported;
  }

  const selected = links.filter((element) => normalized(htmlText(element)) === name);
  if (selected.length !== 1 || absent) return confirm;
  if (htmlAttribute(selected[0], "name") !== "sendBankInfo") return unsupported;
  const args = viewBank.exec(htmlAttribute(selected[0], "onclick") ?? "");
  if (!args) return unsupported;
  const [, , , number, , owner, , rawBank] = args;
  const holder = normalized(owner);
  const bank = normalized(rawBank);
  if (holder !== name || !bank || !/^\d{8,20}$/.test(number.replace(/[ -]/g, ""))) return confirm;
  const ownerCount = links.filter(
    (element) =>
      normalized(viewBank.exec(htmlAttribute(element, "onclick") ?? "")?.[5] ?? "") === name,
  ).length;
  if (ownerCount !== 1) return confirm;
  return {
    accountStatus: "matched",
    obituaryAccount: { role: "member", label: "", bank, number, holder },
  };
}

export async function collectDaqdaObituary(
  run: CollectionContext,
  target?: string,
  fetchPage?: (url: string, signal?: AbortSignal) => Promise<PublicPageResult>,
) {
  run.stages.push("daqda-public-obituary");
  const id = pageId(new URL(run.url));
  if (!id) return { ...run.result("static-html", "", []), ...unsupported };
  const page = fetchPage
    ? await fetchPage(run.url, run.budget.signal)
    : await run.budget.read(run.url);
  const finalUrl = "finalUrl" in page ? page.finalUrl : page.url;
  if (pageId(new URL(finalUrl)) !== id || page.contentType !== "text/html") {
    throw new Error("daqda_source_changed");
  }
  const document = loadPublicHtml(page.body.toString("utf8"));
  for (const element of selectHtml(
    "script,style,template,noscript,[hidden],[aria-hidden=true]",
    document,
  ))
    removeHtmlNode(element);
  run.stages.push("daqda-mourner-account");
  const selection = selectAccount(document, target);
  // Keep the entire account selector out of the model and stored source evidence.
  for (const element of section(document, /마음전하실곳|계좌/)) removeHtmlNode(element);
  for (const element of selectHtml(".addBankBox,[name=sendBankInfo]", document))
    removeHtmlNode(element);
  const text = extractPublicHtmlText(document);
  if (!meaningfulText(text, "obituary")) throw new Error("daqda_notice_unavailable");
  const evidence = textFields(text, run.url, "html");
  return { ...run.result("static-html", text, evidence), ...selection };
}
