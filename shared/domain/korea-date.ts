const KOREA_UTC_OFFSET_MS = 9 * 60 * 60 * 1000;

export function koreaCalendarDay(date: Date = new Date()): string {
  return new Date(date.getTime() + KOREA_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

export function koreaCalendarYear(date: Date = new Date()): number {
  return new Date(date.getTime() + KOREA_UTC_OFFSET_MS).getUTCFullYear();
}

/** Format a calendar date at its recorded precision (YYYY, YYYY-MM or YYYY-MM-DD). */
export function formatKoreanCalendarDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  return [`${year}년`, month ? `${month}월` : undefined, day ? `${day}일` : undefined]
    .filter(Boolean)
    .join(" ");
}
