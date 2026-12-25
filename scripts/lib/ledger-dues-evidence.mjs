// Bank and journal year hints are shared by the sheet and database planners.
const label = (s) =>
  String(s ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, "");
export function evidence(row, explicit) {
  const year = Number(row.at.slice(0, 4));
  const token =
    /(?<!\d)(?:(?:20)?\d{2}년도?|전년도?|작년|지난해|내년|다음해|차년도?|금년도?|올해)분?/g;
  const text = [row.description, row.bankMemo, explicit?.memo].map(label);
  const hints = new Set();
  const indicatedYear = (v) => {
    if (/^(전년|작년|지난해)/.test(v)) return year - 1;
    if (/^(내년|다음해|차년)/.test(v)) return year + 1;
    if (/^(금년|올해)/.test(v)) return year;
    const n = Number.parseInt(v, 10);
    return n < 100 ? 2000 + n : n;
  };
  for (const value of text) {
    for (const hint of value.match(token) ?? []) hints.add(indicatedYear(hint));
  }
  const ambiguous =
    hints.size > 1 ||
    (!hints.size &&
      text.some((v) => /선납|미납|소급|이월|전년|차년|\d{2}분|(?<!\d)20\d{2}(?!\d)/.test(v))) ||
    (explicit?.memo && !hints.size && text[2] !== "회비");
  const duesYear = hints.size ? [...hints][0] : year;
  const description = text[0].replace(token, "").replace(/선납/g, "");
  return { ambiguous, duesYear, description };
}
