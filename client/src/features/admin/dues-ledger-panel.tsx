import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ADMIN_DUES_LEDGER_PATH, type DuesLedgerReport } from "@shared/contracts/admin-dues-ledger";
import { QueryError } from "@/components/query-error";
import { LedgerReviewLabel } from "@/components/ledger-review-label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingSpinner } from "@/components/ui/loading-spinner";

const won = new Intl.NumberFormat("ko-KR");

function paymentSummary(amount: number, count: number): string {
  return `${won.format(amount)}원 (${count.toLocaleString("ko-KR")}건)`;
}

function LedgerTable({
  caption,
  columns,
  children,
  totals,
}: {
  caption: string;
  columns: string[];
  children: ReactNode;
  totals?: string[];
}) {
  return (
    <div className="max-h-96 overflow-auto rounded-md border">
      <table className="w-full whitespace-nowrap text-right text-sm tabular-nums [&_td]:p-2 [&_th]:p-2 [&_th:first-child]:text-left">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-muted text-muted-foreground">
          <tr>
            {columns.map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
        {totals && (
          <tfoot className="border-t font-medium">
            <tr>
              <th scope="row">회원 합계</th>
              {totals.map((total, index) => (
                <td key={columns[index + 1]}>{total}</td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

export function DuesLedgerPanel() {
  const query = useQuery<DuesLedgerReport>({
    queryKey: [ADMIN_DUES_LEDGER_PATH],
    staleTime: 0,
    gcTime: 0,
  });
  if (query.isError) {
    return (
      <QueryError
        message="회비수입 집계를 불러오지 못했습니다."
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    );
  }
  if (query.isPending) {
    return (
      <div role="status" className="flex items-center justify-center gap-3 py-6">
        <LoadingSpinner size="small" />
        <span>회비수입을 불러오는 중입니다.</span>
      </div>
    );
  }
  const report = query.data;
  if (report.status === "awaiting_schema" || report.years.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>회비수입</CardTitle>
          {report.status === "ready" && (
            <LedgerReviewLabel through={report.ledgerVerifiedThrough} />
          )}
        </CardHeader>
        <CardContent>
          {report.status === "awaiting_schema"
            ? "회비수입원장 DB 적용 대기 중입니다."
            : "이관된 회비수입이 0건입니다."}
        </CardContent>
      </Card>
    );
  }

  const totalAmount = report.years.reduce((sum, year) => sum + year.amount, 0);
  const memberAmount = report.members.reduce((sum, member) => sum + member.total, 0);
  const memberPayments = report.members.reduce((sum, member) => sum + member.count, 0);
  const hasUnlinked = report.years.some((year) => year.count !== year.memberPaymentCount);
  return (
    <div className="min-w-0 space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>연도별 회비 납부 내역</CardTitle>
          <p className="text-sm font-medium tabular-nums">전체 회비 {won.format(totalAmount)}원</p>
          <LedgerReviewLabel through={report.ledgerVerifiedThrough} />
        </CardHeader>
        <CardContent className="space-y-3">
          {report.years.map(({ year, amount, count, payers, payerCount }, index) => (
            <details key={year} open={index === 0}>
              <summary className="cursor-pointer py-2 font-medium tabular-nums">
                {year}년 · {count.toLocaleString("ko-KR")}건 · {won.format(amount)}원{" "}
                <span className="inline-block text-sm font-normal text-muted-foreground">
                  납부자 {payerCount.toLocaleString("ko-KR")}명
                </span>
              </summary>
              <LedgerTable
                caption={`${year}년도 납부자별 집계`}
                columns={["납부자", "건수", "납부액(원)"]}
              >
                {payers.map((payer) => (
                  <tr
                    key={`${payer.kind}-${payer.label}`}
                    className={payer.kind !== "member" ? "bg-muted/50 font-medium" : undefined}
                  >
                    <th
                      scope="row"
                      className={payer.kind === "member" ? "font-normal" : "font-medium"}
                    >
                      {payer.label}
                    </th>
                    <td>{payer.count.toLocaleString("ko-KR")}</td>
                    <td>{won.format(payer.amount)}</td>
                  </tr>
                ))}
              </LedgerTable>
            </details>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>회원별 연간 회비 납부 내역</CardTitle>
          {hasUnlinked && (
            <p className="text-sm text-muted-foreground">
              성명불상과 회원 연결 해제 금액은 전체 회비에만 포함하며 납부자 수와 회원 합계에서
              제외합니다.
            </p>
          )}
        </CardHeader>
        <CardContent>
          <LedgerTable
            caption="회원별·귀속연도별 납부액과 납부 횟수"
            columns={[
              "명부 성명 · 졸업기수",
              ...report.years.map(({ year }) => `${year}년`),
              "합계",
            ]}
            totals={[
              ...report.years.map(({ memberAmount, memberPaymentCount }) =>
                paymentSummary(memberAmount, memberPaymentCount),
              ),
              paymentSummary(memberAmount, memberPayments),
            ]}
          >
            {report.members.length === 0 && (
              <tr>
                <td colSpan={report.years.length + 2} className="text-center text-muted-foreground">
                  회원에게 배분된 회비가 없습니다.
                </td>
              </tr>
            )}
            {report.members.map((member, index) => (
              <tr key={index}>
                <th scope="row" className="font-normal">
                  {member.label}
                  <span className="ml-2 text-muted-foreground">
                    {member.generation || "기수 미등록"}
                  </span>
                </th>
                {report.years.map(({ year }) => (
                  <td key={year}>
                    {paymentSummary(member.amounts[year] ?? 0, member.counts[year] ?? 0)}
                  </td>
                ))}
                <td>{paymentSummary(member.total, member.count)}</td>
              </tr>
            ))}
          </LedgerTable>
        </CardContent>
      </Card>
    </div>
  );
}
