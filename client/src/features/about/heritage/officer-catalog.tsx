import { useQuery } from "@tanstack/react-query";
import { PUBLIC_OFFICER_CATALOG_PATH } from "@shared/heritage/navigation";
import type { OfficerCatalog, President } from "@shared/heritage/types";

export function useOfficerCatalog() {
  return useQuery<OfficerCatalog>({
    queryKey: [PUBLIC_OFFICER_CATALOG_PATH],
    queryFn: async ({ signal }) => {
      const response = await fetch(PUBLIC_OFFICER_CATALOG_PATH, { credentials: "omit", signal });
      if (!response.ok) throw new Error("임원 명단을 불러오지 못했습니다.");
      return response.json();
    },
    staleTime: 60_000,
  });
}

export function OfficerCatalogStatus({ error }: { error: boolean }) {
  return (
    <p role={error ? "alert" : "status"} className="heritage-meta">
      {error ? "임원 명단을 불러오지 못했습니다." : "임원 명단을 불러오는 중입니다."}
    </p>
  );
}

export function presidentPeriod({ startYear, endYear }: President) {
  if (startYear && endYear) return `${startYear}년 ~ ${endYear}년`;
  if (startYear) return `${startYear}년 취임`;
  if (endYear) return `${endYear}년 이임`;
  return null;
}
