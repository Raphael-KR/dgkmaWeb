import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  accountingLedgerPath,
  ledgerPageSize,
  type LedgerMonths,
  type LedgerPage,
  type LedgerTransaction,
} from "@shared/contracts/accounting-ledger";

const won = (value: number) => value.toLocaleString("ko-KR") + "원";
const fields: Record<string, string> = {
  amount: "금액",
  category: "분류",
  dues_year: "귀속연도",
  entry_kind: "수입·지출 구분",
  evidence_file_ids: "증빙",
};

async function readLedger<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, cache: "no-store", credentials: "same-origin" });
  if (!response.ok) throw new Error("장부 열람 실패");
  return response.json();
}

function Note({ row }: { row: Pick<LedgerTransaction, "description" | "memo" | "evidence"> }) {
  return (
    <>
      {row.description && <p className="whitespace-pre-wrap">{row.description}</p>}
      {row.memo && <p className="whitespace-pre-wrap text-muted-foreground">메모 · {row.memo}</p>}
      {row.evidence.map((id, index) => (
        <a
          key={id}
          className="mr-3 inline-block py-1 text-primary underline"
          target="_blank"
          href={"https://drive.google.com/open?id=" + encodeURIComponent(id)}
          rel="noopener noreferrer"
        >
          증빙 {index + 1}
        </a>
      ))}
    </>
  );
}

function Transaction({ row }: { row: LedgerTransaction }) {
  return (
    <details className="group py-3 text-sm [overflow-wrap:anywhere]">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-xs text-muted-foreground">
            {row.date} {row.time} · {row.bank}
          </span>
          <span className="line-clamp-2 font-medium">
            {row.description ?? row.entries[0]?.description ?? "거래 상세"}
          </span>
        </span>
        <span className="shrink-0 text-right tabular-nums">
          <span className="block font-semibold">
            {row.amount > 0 ? "+" : ""}
            {won(row.amount)}
          </span>
          <span className="text-xs text-muted-foreground">잔액 {won(row.balance)}</span>
        </span>
        <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="mt-2 space-y-2 rounded-lg bg-muted/50 p-3">
        <Note row={row} />
        {row.entries.map((entry) => (
          <div key={entry.line} className="border-t pt-2 first:border-t-0">
            <div className="flex flex-wrap justify-between gap-1 font-medium">
              <span>
                {entry.kind} · {entry.category ?? "미분류"}
                {entry.duesYear && " · " + entry.duesYear + "년 귀속"}
              </span>
              <span>{won(entry.amount)}</span>
            </div>
            <Note row={entry} />
          </div>
        ))}
        {row.changes.length > 0 && (
          <div className="border-t pt-2 text-xs">
            <p className="font-medium">변경 이력</p>
            {row.changes.map((change, i) => (
              <p className="mt-1" key={i}>
                {change.at} · {change.line ? "분개 " + change.line : "거래"} ·{" "}
                {change.fields.map((field) => fields[field]).join(", ")} · {change.reason}
              </p>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}

const privateQuery = { gcTime: 0, staleTime: 0, refetchOnWindowFocus: true, retry: false } as const;

function LedgerBody({ months }: { months: string[] }) {
  const dialogId = useId();
  const [month, setMonth] = useState(months[0]);
  const [page, setPage] = useState(1);
  const query = useQuery({
    ...privateQuery,
    queryKey: [accountingLedgerPath, dialogId, month, page],
    queryFn: ({ signal }) =>
      readLedger<LedgerPage>(accountingLedgerPath + "?month=" + month + "&page=" + page, signal),
  });
  const data = query.isError || query.isFetching ? undefined : query.data;
  const pages = data ? Math.ceil(data.total / ledgerPageSize) : 0;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <select
          aria-label="거래 월"
          value={month}
          className="rounded-md border bg-background px-3 py-2 text-sm"
          onChange={(e) => {
            setMonth(e.target.value);
            setPage(1);
          }}
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {m.slice(0, 4)}년 {Number(m.slice(5))}월
            </option>
          ))}
        </select>
        <span aria-live="polite" className="text-sm text-muted-foreground">
          {data && "거래 " + data.total.toLocaleString("ko-KR") + "건"}
        </span>
      </div>
      <div
        key={month + ":" + page}
        className="min-h-0 divide-y overflow-y-auto overscroll-contain pr-1"
      >
        {query.isError ? (
          <p role="alert">장부를 열 수 없습니다. 열람 권한과 로그인 상태를 확인해 주세요.</p>
        ) : !data ? (
          <p role="status">장부를 불러오는 중입니다.</p>
        ) : (
          data.transactions.map((row, i) => <Transaction key={i} row={row} />)
        )}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between border-t pt-3 text-sm">
          <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
            이전
          </Button>
          <span>
            {page} / {pages}
          </span>
          <Button variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            다음
          </Button>
        </div>
      )}
    </>
  );
}

export function AccountingLedgerDialog() {
  const triggerId = useId();
  const [open, setOpen] = useState(false);
  const access = useQuery({
    ...privateQuery,
    queryKey: [accountingLedgerPath, triggerId],
    queryFn: ({ signal }) => readLedger<LedgerMonths>(accountingLedgerPath, signal),
  });
  if (access.isError || !access.data?.months.length) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" className="w-full justify-start">
          <BookOpen className="mr-3" size={20} />
          일반회계 장부
        </Button>
      </DialogTrigger>
      <DialogContent className="flex h-[min(88dvh,48rem)] w-[94vw] max-w-2xl flex-col gap-3 p-4 sm:p-6">
        <DialogHeader className="shrink-0 text-left">
          <DialogTitle>일반회계 장부</DialogTitle>
          <DialogDescription>
            거래를 누르면 내용과 메모, 분개, 증빙 및 변경 이력을 볼 수 있습니다.
          </DialogDescription>
        </DialogHeader>
        {open && <LedgerBody months={access.data.months} />}
      </DialogContent>
    </Dialog>
  );
}
