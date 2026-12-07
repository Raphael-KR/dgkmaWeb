import { ChevronRight, Edit, Settings, UserRound, UserRoundX } from "lucide-react";
import type { ClientUser } from "@shared/contracts";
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
import { ProfileEditDialog } from "./profile-edit-dialog";
import { RegistrationDetailsDialog } from "./registration-details-dialog";

export function AccountManagementDialog({ user }: { user: ClientUser }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" className="w-full justify-start" data-testid="button-open-settings">
          <Settings className="mr-3" size={20} aria-hidden="true" />
          계정 관리
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>계정 관리</DialogTitle>
        </DialogHeader>

        <div className="space-y-1">
          <ProfileEditDialog user={user}>
            <Button
              variant="ghost"
              className="w-full justify-start"
              data-testid="button-edit-profile"
            >
              <Edit aria-hidden="true" />
              프로필 수정
              <ChevronRight className="ml-auto text-muted-foreground" aria-hidden="true" />
            </Button>
          </ProfileEditDialog>
          <RegistrationDetailsDialog>
            <Button variant="ghost" className="w-full justify-start">
              <UserRound aria-hidden="true" />
              회원 기본정보 확인·수정
              <ChevronRight className="ml-auto text-muted-foreground" aria-hidden="true" />
            </Button>
          </RegistrationDetailsDialog>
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
        </div>
      </DialogContent>
    </Dialog>
  );
}
