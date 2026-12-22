import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { publicInfoPath, publicInfoSchema } from "@shared/contracts/public-info";
import { koreaCalendarDay } from "@shared/domain/korea-date";
import { baseFamilyScope, originalPublicInfo } from "@shared/public-info-source";

// The deployed bundle keeps the published edition. Only the development server
// has access to the separately verified development tables.
const preview = import.meta.env.DEV;

export function usePublicInfo() {
  const [day, setDay] = useState(() => koreaCalendarDay());
  useEffect(() => {
    const update = () => setDay(koreaCalendarDay());
    const midnight = Date.parse(`${day}T00:00:00+09:00`) + 86_400_000;
    const timer = window.setTimeout(update, Math.max(0, midnight - Date.now()) + 50);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [day]);
  const query = useQuery({
    queryKey: [publicInfoPath, day],
    enabled: preview,
    queryFn: async ({ signal }) => {
      const response = await fetch(publicInfoPath, {
        signal,
        credentials: "omit",
        cache: "no-store",
      });
      if (!response.ok) throw new Error("공개 안내 조회 실패");
      const info = publicInfoSchema.parse(await response.json());
      if (info.asOf !== day) throw new Error("공개 안내 기준일 불일치");
      return info;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
  const info = preview ? (query.isError ? undefined : query.data) : originalPublicInfo(day);
  const familyScope = info?.support ? baseFamilyScope : null;
  return { info, familyScope, year: day.slice(0, 4), loading: preview && query.isPending };
}
