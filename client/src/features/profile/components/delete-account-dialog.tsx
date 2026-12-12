import { type ReactElement, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/features/auth";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";

export function DeleteAccountDialog({ children }: { children: ReactElement }) {
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const { setUser } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const isConfirmed = confirmation === "탈퇴";

  const mutation = useMutation({
    mutationFn: async () => {
      const response = await fetch("/api/users/me", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ confirmation }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "회원 탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요",
        );
      }
    },
    onSuccess: () => {
      setOpen(false);
      setConfirmation("");
      setUser(null);
      queryClient.clear();
      setLocation("/");
      toast({ title: "회원 탈퇴가 완료되었습니다" });
    },
    onError: (error) => {
      toast({
        title: "회원 탈퇴 실패",
        description:
          error instanceof Error
            ? error.message
            : "회원 탈퇴 처리에 실패했습니다. 잠시 후 다시 시도해주세요",
        variant: "destructive",
      });
    },
  });

  const handleOpenChange = (nextOpen: boolean) => {
    if (mutation.isPending) return;
    if (!nextOpen) setConfirmation("");
    setOpen(nextOpen);
  };

  return (
    <AlertDialog open={open} onOpenChange={handleOpenChange}>
      <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>동문회에서 탈퇴하시겠습니까?</AlertDialogTitle>
          <AlertDialogDescription className="space-y-2">
            <span className="block">
              홈페이지에서 탈퇴하면 동문회에서도 탈퇴합니다. 탈퇴 즉시 회원 전용 서비스를 이용할 수
              없으며 회원 명부와 검색 결과에서 제외됩니다.
            </span>
            <span className="block">
              카카오 연결을 해제하고 가입 프로필, 생년월일, 주소와 미발행 초안을 삭제합니다.
            </span>
            <span className="block">
              재가입 자격 확인과 본인상 안내를 위해 동문 식별번호, 성명, 입학·졸업일과 명부에 등록된
              휴대전화번호, 탈퇴 관련 기록은 비공개로 보관합니다.
            </span>
            <span className="block">
              발행한 글·댓글과 납부 기록은 계정 연결을 끊고 보존합니다. 본문에 직접 적은 정보는
              그대로 남습니다.
            </span>
            <span className="block">계속하려면 아래에 탈퇴를 입력해주세요.</span>
          </AlertDialogDescription>
        </AlertDialogHeader>

        <Input
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          placeholder="탈퇴"
          aria-label="회원 탈퇴 확인 문구"
          autoComplete="off"
          disabled={mutation.isPending}
          data-testid="input-delete-account-confirmation"
        />

        <AlertDialogFooter>
          <AlertDialogCancel disabled={mutation.isPending}>취소</AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant="destructive"
              disabled={!isConfirmed || mutation.isPending}
              onClick={(event) => {
                event.preventDefault();
                mutation.mutate();
              }}
              data-testid="button-confirm-delete-account"
            >
              {mutation.isPending ? "처리 중..." : "회원 탈퇴"}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
