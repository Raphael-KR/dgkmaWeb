import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import {
  accountFields,
  accountOperations,
  accountSources,
  type AccountHistoryPage,
} from "@shared/contracts/account-management";
import { Button } from "@/components/ui/button";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { QueryError } from "@/components/query-error";
import { apiRequest } from "@/lib/queryClient";

const dateTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  dateStyle: "medium",
  timeStyle: "medium",
});

export function AccountHistory({ endpoint }: { endpoint: string }) {
  const [open, setOpen] = useState(false);
  const result = useInfiniteQuery({
    queryKey: [endpoint],
    enabled: open,
    gcTime: 0,
    staleTime: 0,
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam, signal }): Promise<AccountHistoryPage> => {
      const url = pageParam ? `${endpoint}?before=${pageParam}` : endpoint;
      return (await apiRequest("GET", url, undefined, { signal })).json();
    },
    getNextPageParam: (page) => page.next ?? undefined,
  });
  const entries = result.data?.pages.flatMap((page) => page.entries);
  return (
    <div>
      <Button
        type="button"
        variant="ghost"
        aria-expanded={open}
        className="w-full justify-start"
        onClick={() => setOpen(!open)}
      >
        <History aria-hidden="true" /> 수정 이력 {open ? "닫기" : "보기"}
      </Button>
      {open && (
        <div className="mt-2 space-y-2" aria-label="계정 수정 이력">
          {result.isError && (
            <QueryError
              message="수정 이력을 불러오지 못했습니다."
              retrying={result.isFetching}
              onRetry={() =>
                void (result.isFetchNextPageError ? result.fetchNextPage() : result.refetch())
              }
            />
          )}
          {result.isPending ? (
            <LoadingSpinner size="small" />
          ) : entries?.length ? (
            <ul className="divide-y">
              {entries.map((entry) => (
                <li key={entry.id} className="py-2 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>
                      {entry.actorKind === "self"
                        ? "본인"
                        : entry.actorKind === "system"
                          ? "시스템"
                          : `관리자${entry.actorName ? " · " + entry.actorName : ""}`}
                    </strong>
                    <time dateTime={entry.changedAt}>
                      {dateTime.format(new Date(entry.changedAt))}
                    </time>
                  </div>
                  <p className="break-words">
                    {accountOperations[entry.operation]} ·{" "}
                    {entry.fields
                      .map((field) =>
                        Object.hasOwn(accountFields, field) ? accountFields[field] : field,
                      )
                      .join(" · ")}
                  </p>
                  {entry.source && (
                    <p className="mt-1 break-words text-xs text-muted-foreground">
                      {accountSources[entry.source]}
                      {entry.reason && ` · ${entry.reason}`}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            !result.isError && (
              <p className="text-sm text-muted-foreground">기록된 수정 이력이 없습니다.</p>
            )
          )}
          {result.hasNextPage && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={result.isFetchingNextPage}
              onClick={() => void result.fetchNextPage()}
            >
              이전 이력 더 보기
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
