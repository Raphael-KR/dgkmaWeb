import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ChevronDown, Receipt } from "lucide-react";
import type { PaymentSummary } from "@shared/contracts";
import { koreaCalendarDay } from "@shared/domain/korea-date";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { QueryError } from "@/components/query-error";
import { LedgerReviewTime } from "@/components/ledger-review-label";
import { apiRequest } from "@/lib/queryClient";

const won = new Intl.NumberFormat("ko-KR");

function YearPayments({ year, payments }: { year: number; payments: PaymentSummary[] }) {
  const [expanded, setExpanded] = useState(false);
  const total = payments.reduce((sum, payment) => sum + payment.amount, 0);
  const listId = `member-payments-${year}`;
  const action = expanded ? "납부내역 닫기" : "납부내역 열기";

  return (
    <section className="overflow-hidden rounded-lg border">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 bg-muted p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <h3 className="text-sm font-medium">{year}년도 회비 납부 총액</h3>
        <p className="whitespace-nowrap text-right font-bold tabular-nums">{won.format(total)}원</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="col-span-2 justify-self-end sm:col-span-1"
          aria-label={`${year}년도 ${action}`}
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((open) => !open)}
        >
          {action}
          <ChevronDown aria-hidden="true" className={expanded ? "rotate-180" : undefined} />
        </Button>
      </div>
      <ul id={listId} hidden={!expanded} className="divide-y border-t px-3">
        {payments.map((payment) => {
          const day =
            payment.receivedOn ??
            (payment.createdAt && koreaCalendarDay(new Date(payment.createdAt)));
          return (
            <li
              key={payment.id}
              className="flex items-baseline justify-between gap-3 py-2 text-sm tabular-nums"
            >
              {day ? (
                <time dateTime={day} title={payment.receivedOn ? "입금일" : "등록일"}>
                  {day.replaceAll("-", ". ")}.
                </time>
              ) : (
                <span>날짜 기록 없음</span>
              )}
              <span className="whitespace-nowrap">{won.format(payment.amount)}원</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function PaymentHistory({ payments }: { payments: PaymentSummary[] }) {
  const byYear = new Map<number, PaymentSummary[]>();
  for (const payment of payments) {
    if (payment.type !== "연회비" || payment.status !== "completed") continue;
    const group = byYear.get(payment.year);
    if (group) group.push(payment);
    else byYear.set(payment.year, [payment]);
  }
  const years = Array.from(byYear).sort(([a], [b]) => b - a);

  return (
    <div className="space-y-3">
      {years.length ? (
        years.map(([year, rows]) => <YearPayments key={year} year={year} payments={rows} />)
      ) : (
        <p className="py-3 text-center text-sm text-muted-foreground">납부 내역이 없습니다.</p>
      )}
      <Button asChild variant="kakao" size="sm" className="w-full">
        <Link href="/about/dues" data-testid="button-dues-guide">
          <Receipt aria-hidden="true" /> 회비 납부 안내 보기
        </Link>
      </Button>
    </div>
  );
}

export function PaymentSection({
  ledgerVerifiedThrough,
  payments,
}: {
  ledgerVerifiedThrough?: string | null;
  payments?: PaymentSummary[];
}) {
  const { data, isError, isFetching, refetch } = useQuery<PaymentSummary[]>({
    queryKey: ["/api/payments/me"],
    queryFn: async ({ signal }) => {
      const response = await apiRequest("GET", "/api/payments/me", undefined, { signal });
      return response.json();
    },
    staleTime: 0,
    enabled: payments === undefined,
  });

  return (
    <Card
      id="payment-section"
      className="site-scroll-target min-w-0 shadow-sm md:col-start-2 md:row-span-2 md:row-start-2"
    >
      <CardHeader>
        <CardTitle className="text-lg">회비 관리</CardTitle>
        {ledgerVerifiedThrough !== undefined && (
          <p className="text-sm text-muted-foreground">
            최종 정산 일시:{" "}
            {ledgerVerifiedThrough ? (
              <LedgerReviewTime through={ledgerVerifiedThrough} />
            ) : (
              "기록 없음"
            )}
          </p>
        )}
      </CardHeader>
      <CardContent>
        {payments ? (
          <PaymentHistory payments={payments} />
        ) : isError ? (
          <QueryError
            message="회비 납부 내역을 불러오지 못했습니다."
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        ) : data ? (
          <PaymentHistory payments={data} />
        ) : (
          <div className="flex justify-center py-4">
            <LoadingSpinner />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
