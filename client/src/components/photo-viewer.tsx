import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, Minimize2, X } from "lucide-react";
import { usePhotoGestures } from "./use-photo-gestures";
import "./photo-viewer.css";

export type ViewerPhoto = { src: string; alt: string; caption?: string; credit?: string };

type Props = {
  title: string;
  photos: readonly ViewerPhoto[];
  index: number | null;
  onClose: () => void;
};

type Page = { current: number; previous: number };

export function PhotoViewer({ index, ...props }: Props) {
  return index === null ? null : <OpenViewer key={index} {...props} index={index} />;
}

// One history entry for the entire viewing session. Do not store private paths in history.
function useViewerHistory(onClose: () => void) {
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const marker = crypto.randomUUID?.() ?? String(performance.now());
    const url = location.href;
    const back = () => {
      if (history.state?.photoViewer !== marker) close.current();
    };
    history.pushState({ ...history.state, photoViewer: marker }, "", url);
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("popstate", back);
      if (location.href === url && history.state?.photoViewer === marker) history.back();
    };
  }, []);
}

function OpenViewer({ photos, title, index, onClose }: Props & { index: number }) {
  const [opener] = useState(() => document.activeElement);
  const [sources] = useState(() => photos.map((photo) => photo.src));
  const [{ current, previous }, setPage] = useState<Page>({
    current: index,
    previous: index,
  });
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const photo = photos[current];
  const changed = photos.length !== sources.length || photos.some((p, i) => p.src !== sources[i]);
  const move = useCallback(
    (step: -1 | 1, axis: "x" | "y" = "x") =>
      setPage((page) => {
        const next = page.current + step;
        if (next < 0 || next >= photos.length) return page;
        return { current: next, previous: axis === "y" ? page.current : next };
      }),
    [photos.length],
  );
  const { surfaceProps, imageStyle, zoomed, reset } = usePhotoGestures(String(current), move);
  useViewerHistory(onClose);
  useEffect(() => {
    if (!photo || changed) onClose();
  }, [photo, changed, onClose]);
  if (!photo || changed) return null;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="photo-viewer__backdrop" />
        <Dialog.Content
          className="photo-viewer"
          data-photo-index={current}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener instanceof HTMLElement && opener.isConnected)
              opener.focus({ preventScroll: true });
          }}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey || event.ctrlKey) return;
            const vertical = event.key === "ArrowUp" || event.key === "ArrowDown";
            if (!vertical && event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
            move(backward ? -1 : 1, vertical ? "y" : "x");
          }}
        >
          <header className="photo-viewer__header">
            <Dialog.Title className="photo-viewer__title">{title}</Dialog.Title>
            <span className="photo-viewer__count" aria-live="polite" aria-atomic="true">
              {current + 1} / {photos.length}
            </span>
            {zoomed && (
              <button type="button" onClick={reset} aria-label="사진 크기 초기화">
                <Minimize2 size={20} aria-hidden />
              </button>
            )}
            <Dialog.Close aria-label="사진 보기 닫기">
              <X size={26} aria-hidden />
            </Dialog.Close>
          </header>
          <div className="photo-viewer__stage">
            {photos.length > 1 && (
              <button
                type="button"
                className="photo-viewer__prev"
                aria-label="이전 사진"
                disabled={current === 0}
                onClick={() => move(-1)}
              >
                <ChevronLeft size={30} aria-hidden />
              </button>
            )}
            <div
              className="photo-viewer__surface"
              data-slide={current !== previous || undefined}
              data-backward={current < previous || undefined}
              {...surfaceProps}
            >
              {[current - 1, current, current + 1].map((i) => {
                const item = photos[i];
                if (!item) return null;
                const active = i === current;
                return (
                  <div
                    key={i}
                    className="photo-viewer__page"
                    hidden={!active && i !== previous}
                    aria-hidden={!active}
                  >
                    {failed.has(item.src) ? (
                      <p role="status">사진을 불러올 수 없습니다.</p>
                    ) : (
                      <img
                        draggable={false}
                        decoding="async"
                        className={active ? "photo-viewer__image" : undefined}
                        style={active ? imageStyle : undefined}
                        src={item.src}
                        alt={item.alt}
                        onError={() => setFailed((items) => new Set(items).add(item.src))}
                      />
                    )}
                  </div>
                );
              })}
            </div>
            {photos.length > 1 && (
              <button
                type="button"
                className="photo-viewer__next"
                aria-label="다음 사진"
                disabled={current === photos.length - 1}
                onClick={() => move(1)}
              >
                <ChevronRight size={30} aria-hidden />
              </button>
            )}
          </div>
          {(photo.caption || photo.credit) && (
            <div className="photo-viewer__caption" key={current}>
              {photo.caption && <p>{photo.caption}</p>}
              {photo.credit && <p className="photo-viewer__credit">사진 제공: {photo.credit}</p>}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
