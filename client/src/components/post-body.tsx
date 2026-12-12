import { importedPostDisplay } from "@/lib/imported-post-display";
import { useMemo, useState } from "react";
import type { JSONContent } from "@tiptap/core";
import { PhotoViewer, type ViewerPhoto } from "@/components/photo-viewer";
import { renderToReactElement } from "@tiptap/static-renderer/pm/react";
import { postExtensions, normalizePostDocument } from "@shared/editor/post-document";
import { postDocumentText, type PostDocument } from "@shared/contracts/post-document";
import { cn } from "@/lib/utils";
import "./post-content.css";

function collectPhotos(document: PostDocument, imageUrls: string[]) {
  const photos: ViewerPhoto[] = [];
  const indices = new Map<string, number>();
  function add(src: string, alt?: string) {
    if (indices.has(src)) return;
    indices.set(src, photos.length);
    photos.push({ src, alt: alt || `게시글 사진 ${photos.length + 1}` });
  }
  function visit(node: JSONContent) {
    if (node.type === "image" && node.attrs) add(node.attrs.src, node.attrs.alt);
    node.content?.forEach(visit);
  }
  visit(document);
  const inlineCount = photos.length;
  imageUrls.forEach((src) => add(src));
  return { photos, indices, inlineCount };
}

export function PostBody({
  content,
  className,
  imported = false,
  gallery,
}: {
  content: PostDocument;
  className?: string;
  imported?: boolean;
  gallery?: { imageUrls: string[] | null };
}) {
  const [index, setIndex] = useState<number | null>(null);
  const imageUrls = gallery?.imageUrls;
  const { body, photos, inlineCount } = useMemo(() => {
    const document = normalizePostDocument(importedPostDisplay(content, imported));
    const { photos, indices, inlineCount } = collectPhotos(document, imageUrls ?? []);
    const body = renderToReactElement({
      extensions: postExtensions,
      content: document,
      options:
        imageUrls === undefined
          ? undefined
          : {
              nodeMapping: {
                image: ({ node }) => {
                  const { src, alt, title, width, height } = node.attrs;
                  const position = indices.get(src);
                  if (position === undefined) return <img src={src} alt={alt} />;
                  return (
                    <button
                      type="button"
                      className="block max-w-full cursor-zoom-in"
                      aria-label={`게시글 사진 ${position + 1} 크게 보기`}
                      onClick={(event) => {
                        event.currentTarget.focus({ preventScroll: true });
                        setIndex(position);
                      }}
                    >
                      <img
                        src={src}
                        alt={alt || photos[position].alt}
                        title={title}
                        width={width}
                        height={height}
                      />
                    </button>
                  );
                },
              },
            },
    });
    return { body, photos, inlineCount };
  }, [content, imported, imageUrls]);
  return (
    <>
      <div className={cn("post-body site-reading-width text-sm text-gray-800", className)}>
        {body}
      </div>
      {photos.length > inlineCount && (
        <div className="mt-6 grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3">
          {photos.slice(inlineCount).map((photo, i) => (
            <button
              key={photo.src}
              type="button"
              className="block min-w-0 cursor-zoom-in"
              aria-label={`게시글 사진 ${inlineCount + i + 1} 크게 보기`}
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                setIndex(inlineCount + i);
              }}
            >
              <img
                src={photo.src}
                alt={photo.alt}
                loading="lazy"
                className="h-40 w-full rounded-md border border-gray-200 object-cover md:h-48"
              />
            </button>
          ))}
        </div>
      )}
      {gallery && (
        <PhotoViewer
          photos={photos}
          index={index}
          title="게시글 사진"
          onClose={() => setIndex(null)}
        />
      )}
    </>
  );
}

export function PostExcerpt({
  content,
  className,
  imported = false,
}: {
  content: PostDocument;
  className?: string;
  imported?: boolean;
}) {
  return (
    <div className={className}>{postDocumentText(importedPostDisplay(content, imported))}</div>
  );
}
