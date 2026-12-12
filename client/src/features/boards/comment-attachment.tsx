import { useState } from "react";
import { PhotoViewer, type ViewerPhoto } from "@/components/photo-viewer";
import { Download } from "lucide-react";
import {
  formatUploadSize,
  isUploadImageContentType,
  type UploadedFile,
} from "@shared/contracts/uploads";

export function CommentAttachments({ files }: { files: UploadedFile[] }) {
  const [index, setIndex] = useState<number | null>(null);
  const images = files.filter((file) => isUploadImageContentType(file.contentType));
  const photos: ViewerPhoto[] = images.map((file) => ({ src: file.objectPath, alt: file.name }));
  return (
    <>
      {files.map((file, i) => (
        <CommentAttachment
          key={file.objectPath + "-" + i}
          file={file}
          onOpen={() => setIndex(images.indexOf(file))}
        />
      ))}
      <PhotoViewer photos={photos} index={index} title="댓글 사진" onClose={() => setIndex(null)} />
    </>
  );
}

function CommentAttachment({ file, onOpen }: { file: UploadedFile; onOpen: () => void }) {
  const image = isUploadImageContentType(file.contentType) && (
    <img
      src={file.objectPath}
      alt={file.name}
      loading="lazy"
      className="max-h-64 max-w-full rounded-md object-contain"
    />
  );
  return (
    <div className="mt-2 max-w-full space-y-1">
      {file.contentType === "video/mp4" && (
        <video
          controls
          playsInline
          preload="metadata"
          className="max-h-80 max-w-full rounded-md"
          aria-label={file.name}
          src={file.objectPath}
        />
      )}
      {image && (
        <button
          type="button"
          className="block max-w-full cursor-zoom-in"
          aria-label={`${file.name} 크게 보기`}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            onOpen();
          }}
        >
          {image}
        </button>
      )}
      <a
        href={file.objectPath}
        download
        className="inline-flex max-w-full items-center gap-2 text-sm text-community-foreground underline underline-offset-2 [overflow-wrap:anywhere]"
      >
        <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {file.name} ({formatUploadSize(file.size)})
        </span>
      </a>
    </div>
  );
}
