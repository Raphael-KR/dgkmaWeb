import { Link } from "wouter";
import {
  useOfficerCatalog,
  OfficerCatalogStatus,
  presidentPeriod,
} from "./heritage/officer-catalog";
import { Card, CardContent } from "@/components/ui/card";
import { HeritagePage } from "./heritage/heritage-page";
import { personDetails, RecordLinks } from "./heritage/record-details";

export default function AboutPresidents() {
  const { data, isError } = useOfficerCatalog();
  return (
    <HeritagePage section="presidents" recordsReady={!!data}>
      {!data && <OfficerCatalogStatus error={isError} />}
      <ol className="public-card-grid">
        {data?.presidents.map((president) => (
          <li
            key={president.term}
            id={`president-${president.term}`}
            className="heritage-year-group"
          >
            <Card className="h-full">
              <CardContent className="p-5">
                <p className="heritage-meta">
                  제{president.term}대{president.term === data.currentTerm ? " · 현 회장" : ""}
                </p>
                <h2 className="public-card-title mt-1">{president.name}</h2>
                <p className="heritage-meta mt-2">{personDetails(president)}</p>
                {presidentPeriod(president) && (
                  <p className="mt-3 text-sm">{presidentPeriod(president)}</p>
                )}
                <RecordLinks documentIds={president.documentIds} />
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>
      <Link href="/about/executives" className="heritage-text-link mt-6 inline-block">
        현재 임원 명단 보기
      </Link>
    </HeritagePage>
  );
}
