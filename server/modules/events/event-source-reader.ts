import type {
  NoticeFacts,
  NoticeSource,
  NoticeType,
  ObituaryAccountStatus,
} from "@shared/contracts/notices";
import {
  assertSafeSourceUrl,
  EventSourcePolicyError,
  extractEventSourceUrls,
} from "./event-source-policy";
import {
  fetchPublicPage,
  type PublicPageResult,
} from "../../integrations/public-sources/public-page-fetcher";
import { extractPublicPageText } from "../../integrations/public-sources/public-page-text";
import {
  isGipoomPublicObituaryUrl,
  readGipoomNotice,
} from "../../integrations/public-sources/gipoom-public-api";
import { parseObituaryEventSource } from "./obituary-parser";
import { isDaqdaPage } from "../../integrations/public-sources/daqda-obituary";
import {
  collectPublicNotice,
  CollectionUnavailableError,
} from "../../integrations/public-sources/notice-collector";
import type {
  CollectionResult,
  FieldEvidence,
  RuleStore,
} from "../../integrations/public-sources/collection-contract";

const SOURCE_MESSAGES = {
  fetched: "링크 내용을 불러왔습니다.",
  unavailable: "링크가 종료되었거나 공개되지 않아 입력한 문자만 분석했습니다.",
  blocked: "안전하지 않은 주소는 읽지 않았습니다.",
} as const;

const ACCOUNT_MESSAGES: Record<ObituaryAccountStatus, string> = {
  matched: "지정한 상주와 예금주가 일치합니다. 게시할 계좌를 확인해 주세요.",
  needs_confirmation:
    "상주와 예금주를 하나로 확인하지 못했습니다. 원부고 한 건과 대상 상주 한 명을 지정해 주세요.",
  unregistered: "원부고에 계좌가 등록되지 않았다고 표시되어 있습니다.",
  unsupported: "이 부고의 계좌 표시 형식은 아직 지원하지 않습니다.",
  failed: "부고를 정상적으로 읽지 못해 계좌 등록 여부를 확인하지 못했습니다.",
};

export type EventSourceStatus = NoticeSource & {
  method?: "provider-api" | CollectionResult["method"];
  diagnostics?: CollectionResult["diagnostics"];
};

export type EventSourceReadResult = {
  combinedText: string;
  structuredObituary?: NoticeFacts;
  obituaryAccount?: CollectionResult["obituaryAccount"];
  urls: string[];
  sources: EventSourceStatus[];
  evidence?: FieldEvidence[];
};

export type EventSourceReaderDependencies = {
  targetMourner?: string;
  fetchPage?: (url: string, signal?: AbortSignal) => Promise<PublicPageResult>;
  readProviderSource?: (url: string, signal?: AbortSignal) => Promise<string | undefined>;
  extractText?: (page: PublicPageResult) => string;
  ruleStore?: RuleStore;
};

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new Error("경조사 원문 분석이 중단되었습니다");
  error.name = "AbortError";
  throw error;
}

function normalizeSourceText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[\t\f\v ]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function withoutSourceUrls(input: string, urls: string[]): string {
  let text = input;
  for (const url of urls) text = text.split(url).join(" ");
  return normalizeSourceText(text);
}

// Only the author's target can select an account. The page and the model cannot nominate one.
function requestedMourner(text: string, supplied?: string) {
  const names = new Set<string>();
  if (supplied !== undefined) names.add(supplied.trim().normalize("NFC"));
  for (const raw of text.normalize("NFC").split("\n")) {
    const line = raw.replace(/^추가 답변·정정:\s*/, "");
    const explicit = /^(?:대상\s*상주|대상\s*동문|상주)\s*[:：]\s*(.+)$/.exec(line);
    const subject =
      /^(?:(?:\d{2}|\d{4})\s*학번\s*)?([가-힣]{2,5})(?:\s+(?:교수님?|동문|권리회원|회원|명예회장님?))?(?:\s+(?:부친|모친|빙부|빙모|시부|시모|자녀)상)?[.]?$/.exec(
        line,
      );
    if (explicit) names.add(explicit[1].trim());
    else if (subject && (text === line || line !== subject[1])) names.add(subject[1]);
  }
  return names.size === 1 ? Array.from(names)[0] : undefined;
}

function hasUnavailableSourceEvidence(text: string): boolean {
  return /(?:삭제|종료)된\s*(?:부고|게시물)|존재하지\s*않는\s*(?:부고|게시물)|다음\s*항목에\s*오류가\s*있습니다|Warning:\s*(?:include|require)(?:_once)?\(|failed to open stream|Failed opening\s+['"]?\/[^\s]+/.test(
    text,
  );
}

function hasCompleteObituaryEvidence(text: string): boolean {
  return parseObituaryEventSource(text).missingFields.length === 0;
}

export async function readEventSources(
  input: string,
  dependencies: EventSourceReaderDependencies = {},
  signal?: AbortSignal,
  noticeType: NoticeType = "obituary",
): Promise<EventSourceReadResult> {
  throwIfAborted(signal);
  const urls = extractEventSourceUrls(input);
  const fetchPage =
    dependencies.fetchPage ?? ((url, requestSignal) => fetchPublicPage(url, {}, requestSignal));
  const extractText = dependencies.extractText ?? extractPublicPageText;
  const textParts = [withoutSourceUrls(input, urls)].filter(Boolean);
  const sources: EventSourceStatus[] = [];
  const evidence: FieldEvidence[] = [];
  let structuredObituary: NoticeFacts | undefined;
  let obituaryAccount: EventSourceReadResult["obituaryAccount"];
  const targetMourner =
    noticeType === "obituary" && urls.length === 1
      ? requestedMourner(textParts[0] ?? "", dependencies.targetMourner)
      : undefined;

  for (const url of urls) {
    throwIfAborted(signal);
    let accountStatus: ObituaryAccountStatus | undefined;
    try {
      const pageUrl = assertSafeSourceUrl(url);
      const daqda = noticeType === "obituary" && isDaqdaPage(pageUrl);
      if (daqda) accountStatus = "failed";
      let extracted = "";
      let method: EventSourceStatus["method"];
      let diagnostics: CollectionResult["diagnostics"] | undefined;
      try {
        if (
          noticeType === "obituary" &&
          !dependencies.readProviderSource &&
          isGipoomPublicObituaryUrl(url)
        ) {
          const provider = await readGipoomNotice(url, signal);
          extracted = normalizeSourceText(provider.text);
          structuredObituary = provider.facts;
          const collectedAt = new Date().toISOString();
          for (const [field, value] of Object.entries(provider.facts)) {
            if (typeof value === "string" && value)
              evidence.push({
                field,
                value,
                url,
                locator: "provider:" + field,
                kind: "api",
                collectedAt,
              });
          }
        } else if (!daqda)
          extracted = normalizeSourceText(
            (await dependencies.readProviderSource?.(url, signal)) ?? "",
          );
        if (extracted) method = "provider-api";
      } catch {
        throwIfAborted(signal);
        // A provider adapter is an optimization; the existing page readers remain the fallback.
      }
      if (!extracted) {
        if (
          daqda &&
          (dependencies.extractText || dependencies.readProviderSource) &&
          !dependencies.fetchPage
        ) {
          throw new Error("daqda_page_required");
        }
        if (
          !daqda &&
          (dependencies.fetchPage || dependencies.extractText || dependencies.readProviderSource)
        ) {
          // Keep injected readers free of database/browser side effects.
          const page = await fetchPage(url, signal);
          extracted = normalizeSourceText(extractText(page));
          if (extracted) method = "static-html";
        } else {
          const store =
            daqda || dependencies.targetMourner !== undefined
              ? undefined
              : (dependencies.ruleStore ??
                (await import("./collection-rule-store")).collectionRuleStore);
          const collected = await collectPublicNotice(url, store, signal, noticeType, {
            targetMourner,
            fetchPage: dependencies.fetchPage,
          });
          accountStatus = collected.accountStatus;
          obituaryAccount = collected.obituaryAccount;
          extracted = normalizeSourceText(collected.text);
          method = collected.method;
          diagnostics = collected.diagnostics;
          evidence.push(...collected.evidence);
          evidence.push({
            field: "sourceText",
            value: extracted,
            url,
            locator: "collected-text",
            kind:
              method === "ocr"
                ? "ocr"
                : method === "browser"
                  ? "rendered"
                  : method === "static-html"
                    ? "html"
                    : "api",
            collectedAt: new Date().toISOString(),
          });
        }
      }
      if (hasUnavailableSourceEvidence(extracted)) throw new Error("unavailable public source");
      if (
        noticeType === "obituary" &&
        isGipoomPublicObituaryUrl(url) &&
        !structuredObituary &&
        !hasCompleteObituaryEvidence(extracted)
      ) {
        throw new Error("incomplete public obituary source");
      }
      if (!extracted) throw new Error("empty public page");
      textParts.push(extracted);
      sources.push({
        url,
        status: "fetched",
        method,
        diagnostics,
        accountStatus,
        message: accountStatus ? ACCOUNT_MESSAGES[accountStatus] : SOURCE_MESSAGES.fetched,
      });
    } catch (error) {
      throwIfAborted(signal);
      const blocked = error instanceof EventSourcePolicyError;
      if (accountStatus && accountStatus !== "unsupported") accountStatus = "failed";
      sources.push({
        url,
        status: blocked ? "blocked" : "unavailable",
        accountStatus,
        message: blocked
          ? SOURCE_MESSAGES.blocked
          : accountStatus
            ? ACCOUNT_MESSAGES[accountStatus]
            : SOURCE_MESSAGES.unavailable,
        diagnostics: error instanceof CollectionUnavailableError ? error.diagnostics : undefined,
      });
    }
  }

  return {
    combinedText: textParts.join("\n"),
    obituaryAccount:
      sources.length === 1 &&
      sources[0].accountStatus === "matched" &&
      sources[0].status === "fetched"
        ? obituaryAccount
        : undefined,
    structuredObituary:
      urls.length === 1 && sources[0]?.status === "fetched" ? structuredObituary : undefined,
    urls,
    sources,
    evidence,
  };
}
