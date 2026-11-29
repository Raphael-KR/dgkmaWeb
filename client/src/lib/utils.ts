import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const koreanDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul" });

export function formatKoreanDate(value: string | null): string {
  return value ? koreanDate.format(new Date(value)) : "기록 없음";
}
