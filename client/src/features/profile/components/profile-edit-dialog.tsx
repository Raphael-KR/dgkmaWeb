import { useEffect, useState, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/features/auth";
import { PROFILE_AFFILIATION_MAX_LENGTH, REGION_OPTIONS, type ClientUser } from "@shared/contracts";

type FormValues = {
  activityRegion: string;
  affiliation: string;
};

function toFormValues(user: ClientUser): FormValues {
  return {
    activityRegion: user.activityRegion ?? "",
    affiliation: user.affiliation ?? "",
  };
}

export function ProfileEditDialog({
  children,
  user,
}: {
  children: ReactElement;
  user: ClientUser;
}) {
  const [open, setOpen] = useState(false);
  const { setUser } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const form = useForm<FormValues>({ defaultValues: toFormValues(user) });
  const { reset } = form;

  useEffect(() => {
    if (open) reset(toFormValues(user));
  }, [open, user, reset]);

  const mutation = useMutation({
    mutationFn: async (values: FormValues) => {
      const payload = {
        ...(values.activityRegion ? { activityRegion: values.activityRegion } : {}),
        affiliation: values.affiliation.trim() || null,
      };
      const res = await apiRequest("PATCH", "/api/users/me", payload);
      const data = await res.json();
      return data.user as ClientUser;
    },
    onSuccess: (updated) => {
      if (updated.activityRegion !== user.activityRegion) {
        // 이전 열람 범위의 목록·검색 데이터를 재사용하지 않는다.
        queryClient.removeQueries({ queryKey: ["/api/alumni"] });
      }
      setUser(updated);
      queryClient.invalidateQueries({ queryKey: ["/api/membership/status"] });
      toast({ title: "프로필이 저장되었습니다" });
      setOpen(false);
    },
    onError: (e) => {
      toast({
        title: "저장 실패",
        description: e instanceof Error ? e.message : "다시 시도해주세요.",
        variant: "destructive",
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>프로필 수정</DialogTitle>
          <DialogDescription>활동지역과 소속·직함을 수정할 수 있습니다.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <FormField
              control={form.control}
              name="activityRegion"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>활동지역</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger data-testid="select-activity-region">
                        <SelectValue placeholder="지역을 선택하세요" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {REGION_OPTIONS.map((r) => (
                        <SelectItem key={r} value={r}>
                          {r}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="affiliation"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>소속·직함</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder="예: 동국한의원 대표원장"
                      maxLength={PROFILE_AFFILIATION_MAX_LENGTH}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                취소
              </Button>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-profile">
                {mutation.isPending ? "저장 중..." : "저장"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
