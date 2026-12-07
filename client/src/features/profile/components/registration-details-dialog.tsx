import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { MemberDetailsForm } from "@/features/auth/components/member-details-form";

export function RegistrationDetailsDialog() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          회원 기본정보 확인·수정
        </Button>
      </DialogTrigger>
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
