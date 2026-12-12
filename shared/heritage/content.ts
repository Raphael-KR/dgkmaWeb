import timelineData from "./timeline.json";
import awardsData from "./awards.json";
import documentsData from "./documents.json";
import type { Award, HeritageDocument, HistoryEntry } from "./types";

export const timeline: HistoryEntry[] = timelineData;
// JSON string literals widen on import; the heritage content checker validates kind values.
export const awards: Award[] = awardsData as Award[];
export const documents: HeritageDocument[] = documentsData;

export { formatKoreanCalendarDate as formatHeritageDate } from "../domain/korea-date";

export function heritageYear(date: string) {
  return Number(date.slice(0, 4));
}

export function groupHeritageByYear<T extends { date: string }>(entries: T[]) {
  const groups = new Map<number, T[]>();
  for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    const year = heritageYear(entry.date);
    groups.set(year, [...(groups.get(year) ?? []), entry]);
  }
  return Array.from(groups.entries()).sort(([a], [b]) => a - b);
}
