import type { NoticeData, NoticeFacts, NoticeFieldSource } from "@shared/contracts/notices";
import type { FieldEvidence } from "../../integrations/public-sources/collection-contract";
import type { EventSourceReadResult } from "./event-source-reader";
import { normalizeMemberName } from "./event-member-policy";
import { normalizeCelebrationFacts } from "./celebration-normalization";

function comparable(text: string): string {
  return text.normalize("NFKC").replace(new RegExp("[^\\p{L}\\p{N}]", "gu"), "").toLowerCase();
}

function comparableValues(value: NoticeFacts[keyof NoticeFacts]): string[] {
  if (typeof value === "string") return [comparable(value)];
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return [comparable(item)];
    return Object.values(item)
      .filter((part): part is string => typeof part === "string")
      .map(comparable);
  });
}

function matchesEvidence(field: string, values: string[], evidence: FieldEvidence): boolean {
  return (
    values.length > 0 &&
    values.every(
      (value) =>
        value.length > 0 &&
        (evidence.field === field || (evidence.field === "sourceText" && value.length >= 4)) &&
        comparable(evidence.value).includes(value),
    )
  );
}

// Store source references without duplicating personal source text. Unmatched facts stay explicit.
function noticeFieldSources(
  facts: NoticeFacts,
  input: string,
  evidence: FieldEvidence[] = [],
): NonNullable<NoticeData["fieldSources"]> {
  const userText = comparable(input.replace(/https?:\/\/\S+/g, ""));
  const result: NonNullable<NoticeData["fieldSources"]> = {};
  for (const [key, value] of Object.entries(facts)) {
    if (
      value === null ||
      value === false ||
      (Array.isArray(value) && !value.length) ||
      key === "questions"
    )
      continue;
    const field = key as keyof NoticeFacts;
    const values = comparableValues(value);
    if (values.length && values.every((part) => part.length > 0 && userText.includes(part))) {
      result[field] = [{ kind: "user", locator: "author-input" }];
      continue;
    }
    const matches = evidence.filter((item) => matchesEvidence(key, values, item));
    const references: NoticeFieldSource[] = matches
      .slice(0, 8)
      .map(({ kind, url, locator, collectedAt }) => ({ kind, url, locator, collectedAt }));
    result[field] = references.length ? references : [{ kind: "unresolved" }];
  }
  return result;
}

// Matched bank details stay out of model input. Apply them once, after extraction,
// using the same rules for a new draft and an existing post's correction.
export function sourcedNoticeFacts(
  type: NoticeData["eventType"],
  extracted: NoticeFacts,
  input: string,
  read: EventSourceReadResult,
) {
  const source = type === "obituary" && read.sources.find((item) => item.accountStatus);
  const facts = normalizeCelebrationFacts(type, extracted);
  if (!source) return { facts, fieldSources: noticeFieldSources(facts, input, read.evidence) };

  const account = read.obituaryAccount;
  const omit =
    /계좌(?:번호)?(?:를|는|은)?\s*(?:제외|생략|삭제|빼|비공개|미표시|넣지|표시하지|게시하지)/.test(
      input,
    );
  const resolved: NoticeFacts = { ...facts, accounts: [], questions: [...facts.questions] };
  if (!omit) {
    if (source.status === "fetched" && source.accountStatus === "matched" && account) {
      const different = facts.accounts.some(
        (a) =>
          a.number &&
          input.includes(a.number) &&
          (a.number !== account.number || a.holder !== account.holder || a.bank !== account.bank),
      );
      if (
        different ||
        (facts.memberName &&
          normalizeMemberName(facts.memberName) !== normalizeMemberName(account.holder))
      ) {
        resolved.questions.push(
          "지정한 상주와 안내할 계좌 정보가 다릅니다. 대상과 계좌를 확인해 주세요.",
        );
      } else {
        resolved.accounts = [account];
      }
    } else if (source.accountStatus === "needs_confirmation") {
      resolved.questions.push(
        "원부고 링크 한 건과 ‘대상 상주: 성명’을 확인하거나 ‘계좌 생략’을 지정해 주세요.",
      );
    } else if (source.accountStatus !== "unregistered" || facts.accounts.length) {
      resolved.questions.push("원부고의 계좌 정보를 다시 확인하거나 ‘계좌 생략’을 지정해 주세요.");
    }
  }
  const fieldSources = noticeFieldSources(resolved, input, read.evidence);
  if (resolved.accounts.length) {
    fieldSources.accounts = [
      {
        kind: "html",
        url: source.url,
        locator: "daqda:sendBankInfo",
        collectedAt: new Date().toISOString(),
      },
    ];
  }
  return { facts: resolved, fieldSources };
}
