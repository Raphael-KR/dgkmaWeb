import { useRef, useState } from "react";
import { useLocation } from "wouter";
import {
  NOTICE_LABELS,
  NOTICE_TYPES,
  type DirectNoticeInput,
  type DirectNoticePreview,
  type NoticeType,
} from "@shared/contracts/notices";
import {
  NOTICE_SOURCE_TEXT_MAX_LENGTH,
  POST_TITLE_MAX_LENGTH,
} from "@shared/contracts/content-limits";
import type { PostDocument } from "@shared/contracts/post-document";
import { postDocumentMarkdown } from "@shared/editor/post-document";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PostBody } from "@/components/post-body";
import { useUnsavedChangesWarning } from "@/hooks/use-unsaved-changes-warning";
import { refreshPosts } from "@/lib/post-management";
import { requestNoticeDraft } from "./notice-draft-api";

export type DirectSeed = {
  title: string;
  content: PostDocument;
  target: NonNullable<DirectNoticeInput["target"]>;
};

export function DirectNoticeForm({
  type,
  seed,
  onAssist,
}: {
  type: NoticeType;
  seed?: DirectSeed;
  onAssist: () => void;
}) {
  const [, navigate] = useLocation();
  const [title, setTitle] = useState(seed?.title ?? "");
  const [body, setBody] = useState(() => (seed ? postDocumentMarkdown(seed.content) : ""));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<DirectNoticePreview>();
  const [confirmed, setConfirmed] = useState(false);
  const lock = useRef(false);
  const editing = seed?.target.kind === "published";
  const label = NOTICE_LABELS[type];
  useUnsavedChangesWarning(dirty);
  const change = () => {
    setDirty(true);
    setPreview(undefined);
    setConfirmed(false);
    setError("");
  };
  const leave = (action: () => void) => {
    if (
      !lock.current &&
      (!dirty || window.confirm("직접 입력한 문안은 저장되지 않습니다. 이 화면을 나갈까요?"))
    )
      action();
  };
  const submit = async (final: boolean) => {
    if (lock.current || (final && (!preview || !confirmed))) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (final && preview) {
        const result = await requestNoticeDraft<{ id: number }>("POST", "/direct/commit", {
          previewToken: preview.previewToken,
        });
        setDirty(false);
        void refreshPosts();
        navigate(`/p/${result.id}`);
      } else {
        setPreview(undefined);
        setConfirmed(false);
        const input: DirectNoticeInput = {
          eventType: type,
          title,
          body,
          format: seed ? "markdown" : "text",
          target: seed?.target,
        };
        setPreview(await requestNoticeDraft<DirectNoticePreview>("POST", "/direct/preview", input));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "처리 결과를 확인해 주세요.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => leave(() => navigate(editing ? `/p/${seed?.target.id}` : "/b"))}
        >
          {editing ? "← 게시글" : "← 게시판"}
        </Button>
        {!editing && (
          <div className="flex gap-2" aria-label="경조사 유형">
            {NOTICE_TYPES.map((value) => (
              <Button
                key={value}
                disabled={busy}
                aria-pressed={type === value}
                variant={type === value ? "default" : "outline"}
                onClick={() => {
                  if (type !== value) leave(() => navigate(`/b/write/${value}`));
                }}
              >
                {NOTICE_LABELS[value]}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">
          {label} {editing ? "직접 수정" : "직접 작성"}
        </h2>
        <Button variant="outline" disabled={busy} onClick={() => leave(onAssist)}>
          {editing ? "AI로 정정하기" : seed ? "AI 초안으로 돌아가기" : "AI로 초안 작성"}
        </Button>
      </div>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <section className="member-panel min-w-0 space-y-5">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {seed
              ? editing
                ? "제목과 본문을 수정하고 미리보기에서 확인해 주세요."
                : "게시하면 선택한 AI 초안이 이 문안으로 게시됩니다."
              : "완성된 문안을 그대로 붙여넣으세요. 학번은 필요하지 않습니다. 기존 AI 초안은 유지됩니다."}{" "}
            직접 편집한 내용은 자동 저장되지 않습니다.
          </p>
          <label className="block space-y-2">
            <span className="font-medium">제목</span>
            <Input
              disabled={busy}
              maxLength={POST_TITLE_MAX_LENGTH}
              value={title}
              onChange={(e) => {
                change();
                setTitle(e.target.value);
              }}
              placeholder={`[${label}] 제목을 입력해 주세요`}
            />
          </label>
          <label className="block space-y-2">
            <span className="font-medium">본문{seed ? " (마크다운)" : ""}</span>
            <Textarea
              className="min-h-64"
              rows={12}
              value={body}
              disabled={busy}
              maxLength={NOTICE_SOURCE_TEXT_MAX_LENGTH}
              onChange={(e) => {
                change();
                setBody(e.target.value);
              }}
              placeholder="회원에게 공개할 내용만 입력해 주세요."
            />
          </label>
          <Button
            disabled={busy || !title.trim() || !body.trim()}
            onClick={() => void submit(false)}
          >
            {busy ? "처리 중…" : "미리보기"}
          </Button>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </section>
        <section className="member-panel min-w-0 space-y-5">
          <h3 className="border-b pb-4 text-lg font-semibold">
            {editing ? "수정" : "게시"} 미리보기
          </h3>
          {preview ? (
            <>
              <h4 className="break-words text-xl font-bold">{preview.title}</h4>
              <PostBody content={preview.content} />
              <label className="flex items-start gap-2 border-t pt-5 text-sm">
                <input
                  className="mt-1"
                  type="checkbox"
                  disabled={busy}
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                제목과 본문, 연락처·계좌의 공개 범위를 확인했습니다.
              </label>
              <Button
                className="w-full md:w-auto"
                disabled={busy || !confirmed}
                onClick={() => void submit(true)}
              >
                {editing ? "확인한 내용으로 수정" : "확인한 내용 게시"}
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              미리보기를 누르면 회원에게 보일 문안을 확인할 수 있습니다.
            </p>
          )}
        </section>
      </div>
    </>
  );
}
