import type { AdminAlumniRecordDto } from "@shared/contracts";
import { cn } from "@/lib/utils";

const registryFields = [
  ["department", "학과"],
  ["generation", "기수"],
  ["name", "성명"],
  ["admissionDate", "입학일"],
  ["graduationDate", "졸업일"],
  ["mobile", "핸드폰"],
  ["group", "그룹"],
  ["status", "상태"],
  ["alumniPosition", "본회 직책"],
  ["regionalAssociationPosition", "지역 한의사회 직책"],
  ["memo", "메모"],
] as const;

export function AlumniRecordFields({
  record,
  includeIdentity = true,
  className,
}: {
  record: AdminAlumniRecordDto;
  includeIdentity?: boolean;
  className?: string;
}) {
  return (
    <dl className={cn("grid gap-3 sm:grid-cols-2", className)}>
      {registryFields
        .filter(([field]) => includeIdentity || (field !== "name" && field !== "mobile"))
        .map(([field, label]) => (
          <div key={field} className={field === "memo" ? "sm:col-span-2" : undefined}>
            <dt className="text-xs text-gray-500">{label}</dt>
            <dd className="whitespace-pre-wrap break-words">
              {record[field]?.trim() ? record[field] : "정보 없음"}
            </dd>
          </div>
        ))}
    </dl>
  );
}
