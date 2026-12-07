import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Receipt } from "lucide-react";
import type { PaymentSummary } from "@shared/contracts";
import { koreaCalendarYear } from "@shared/domain/korea-date";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { Separator } from "@/components/ui/separator";
import { QueryError } from "@/components/query-error";
import { LedgerReviewLabel } from "@/components/ledger-review-label";
import { apiRequest } from "@/lib/queryClient";
import { formatKoreanDate } from "@/lib/utils";

const PREVIEW_COUNT = 3;
const statusLabels = new Map([
  ["completed", "납부"],
  ["pending", "대기"],
  ["failed", "실패"],
]);

function PaymentHistory({ payments }: { payments: PaymentSummary[] }) {
  const [expanded, setExpanded] = useState(false);
  const year = koreaCalendarYear();
  const annualPaid = payments.reduce(
    (total, payment) =>
      payment.year === year && payment.type === "연회비" && payment.status === "completed"
        ? total + payment.amount
        : total,
    0,
  );
  const visiblePayments = expanded ? payments : payments.slice(0, PREVIEW_COUNT);

  return (
    <>
      <div className="dues-payment-row flex-wrap gap-2 bg-muted">
        <p className="text-sm font-medium">{year}년 귀속 연회비 납부액</p>
        <p className="font-bold tabular-nums">{annualPaid.toLocaleString("ko-KR")}원</p>
      </div>
      <Button asChild variant="kakao" size="sm" className="mt-3 w-full">
        <Link href="/about/dues" data-testid="button-dues-guide">
          <Receipt aria-hidden="true" /> 회비 납부 안내 보기
        </Link>
      </Button>
      <Separator className="my-4" />
      <h3 className="mb-3 text-sm font-medium">납부 내역</h3>
      {payments.length === 0 ? (
        <p className="py-3 text-center text-sm text-muted-foreground">납부 내역이 없습니다.</p>
      ) : (
        <ul id="member-payment-list" className="space-y-2">
          {visiblePayments.map((payment) => (
            <li
              key={payment.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm"
            >
              <div>
                <p className="font-medium">
                  {payment.year}년 귀속 · {payment.type}
                </p>
                <p className="text-xs text-muted-foreground">
                  {payment.receivedOn
                    ? `입금일 ${formatKoreanDate(payment.receivedOn)}`
                    : `등록일 ${formatKoreanDate(payment.createdAt)}`}
                </p>
              </div>
              <div className="text-right">
                <p className="font-bold tabular-nums">{payment.amount.toLocaleString("ko-KR")}원</p>
                <Badge variant={payment.status === "completed" ? "default" : "secondary"}>
                  {statusLabels.get(payment.status ?? "") ?? "상태 미확인"}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
      {payments.length > PREVIEW_COUNT && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="mt-2 w-full"
          aria-expanded={expanded}
          aria-controls="member-payment-list"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? `최근 ${PREVIEW_COUNT}건만 보기` : `전체 ${payments.length}건 보기`}
        </Button>
      )}
    </>
  );
}

export function PaymentSection({
  ledgerVerifiedThrough,
}: {
  ledgerVerifiedThrough?: string | null;
}) {
  const { data, isError, isFetching, refetch } = useQuery<PaymentSummary[]>({
    queryKey: ["/api/payments/me"],
    queryFn: async ({ signal }) => {
      const response = await apiRequest("GET", "/api/payments/me", undefined, { signal });
      return response.json();
    },
    staleTime: 0,
  });

  return (
    <Card
      id="payment-section"
      className="site-scroll-target min-w-0 shadow-sm md:col-start-2 md:row-span-2 md:row-start-2"
    >
      <CardHeader>
        <CardTitle className="text-lg">회비 관리</CardTitle>
        {ledgerVerifiedThrough !== undefined && (
          <LedgerReviewLabel through={ledgerVerifiedThrough} />
        )}
      </CardHeader>
      <CardContent>
        {isError ? (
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
