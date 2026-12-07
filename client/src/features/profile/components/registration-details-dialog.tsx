import { type ReactElement, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { MemberDetailsForm } from "@/features/auth/components/member-details-form";

export function RegistrationDetailsDialog({ children }: { children: ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>회원 기본정보</DialogTitle>
          <DialogDescription>주소를 변경하면 소속 지부도 함께 바뀝니다.</DialogDescription>
        </DialogHeader>
        {open && <MemberDetailsForm onSaved={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}
