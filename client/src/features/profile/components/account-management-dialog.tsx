import { useRef, useState } from "react";
import { ChevronRight, Settings, UserRoundX } from "lucide-react";
import { MemberDetailsForm } from "@/features/auth/components/member-details-form";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { AccountHistory } from "./account-history";
import { ManagedAccountForm } from "./managed-account-form";
import { OWN_HISTORY_ENDPOINT, type ManagedAccount } from "@shared/contracts/account-management";
import { ADMIN_DIRECTORY_ENDPOINT } from "@shared/contracts/directory";
import { useQueryClient } from "@tanstack/react-query";

export function AccountManagementDialog({
  managed,
}: {
  managed?: { endpoint: string; target: ManagedAccount };
}) {
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const queries = useQueryClient();
  const historyUrl = managed ? `${managed.endpoint}/history` : OWN_HISTORY_ENDPOINT;
  function saved() {
    setOpen(false);
    void queries.invalidateQueries({ queryKey: [historyUrl] });
    if (managed) {
      void queries.invalidateQueries({ queryKey: [managed.endpoint] });
      void queries.invalidateQueries({ queryKey: [ADMIN_DIRECTORY_ENDPOINT] });
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" className="w-full justify-start" data-testid="button-open-settings">
          <Settings className="mr-3" size={20} aria-hidden="true" />
          계정 관리
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          title.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1} className="outline-none">
            {managed ? `${managed.target.account.name} 계정 관리` : "계정 관리"}
          </DialogTitle>
        </DialogHeader>

        {open &&
          (managed ? (
            <ManagedAccountForm
              endpoint={managed.endpoint}
              target={managed.target}
              onSaved={saved}
            />
          ) : (
            <MemberDetailsForm editProfile onSaved={saved} />
          ))}
        <Separator />
        {open && <AccountHistory endpoint={historyUrl} />}
        {!managed && (
          <>
            <Separator />
            <DeleteAccountDialog>
              <Button
                variant="ghost"
                className="w-full justify-start text-red-600 hover:bg-red-50 hover:text-red-700"
                data-testid="button-settings-delete-account"
              >
                <UserRoundX aria-hidden="true" />
                회원 탈퇴
                <ChevronRight className="ml-auto text-red-400" aria-hidden="true" />
              </Button>
            </DeleteAccountDialog>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
