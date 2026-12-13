import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
} from "react";

type Point = { x: number; y: number };
type View = Point & { scale: number };
type PhotoPointer = PointerEvent<HTMLDivElement>;

const initial: View = { x: 0, y: 0, scale: 1 };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
const point = (e: PhotoPointer) => ({ x: e.clientX, y: e.clientY });
const tapSlop = 10;

function tapSide(x: number, { left, width }: DOMRect) {
  const offset = x - left;
  if (offset < 0 || offset > width) return 0;
  if (offset < width / 3) return -1;
  if (offset > (2 * width) / 3) return 1;
  return 0;
}

function measure(points: Map<number, Point>) {
  const [a, b = a] = Array.from(points.values());
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}

// Clamp using the painted object-fit: contain rectangle, excluding its letterbox.
function transform(surface: HTMLDivElement, view: View, from: Point, to: Point, scale: number) {
  const image = surface.querySelector<HTMLImageElement>(".photo-viewer__image");
  if (!image?.naturalWidth || !image.naturalHeight || scale <= 1) return initial;
  const { left, top, width, height } = surface.getBoundingClientRect();
  const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const dx = Math.max(0, (image.naturalWidth * fit * scale - width) / 2);
  const dy = Math.max(0, (image.naturalHeight * fit * scale - height) / 2);
  // Keep the same point on the image beneath the moving pinch midpoint.
  const offset = 1 - scale / view.scale;
  return {
    scale,
    x: clamp(view.x + to.x - from.x + (from.x - left - width / 2 - view.x) * offset, -dx, dx),
    y: clamp(view.y + to.y - from.y + (from.y - top - height / 2 - view.y) * offset, -dy, dy),
  };
}

export function usePhotoGestures(photoKey: string, move: (delta: -1 | 1, axis: "x" | "y") => void) {
  const [view, setView] = useState(initial);
  const points = useRef(new Map<number, Point>());
  const wheel = useRef({ last: 0, distance: 0, moved: false });
  const start = useRef<{
    center: ReturnType<typeof measure>;
    view: View;
    swipe: boolean;
    tapUntil?: number;
  } | null>(null);

  const reset = useCallback(() => {
    points.current.clear();
    start.current = null;
    setView(initial);
  }, []);

  useLayoutEffect(() => {
    reset();
    if (!photoKey) return;
    window.addEventListener("resize", reset);
    return () => window.removeEventListener("resize", reset);
  }, [photoKey, reset]);

  function onPointerDown(e: PhotoPointer) {
    const active = points.current;
    if (e.button !== 0 || active.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    active.set(e.pointerId, point(e));
    const swipe = active.size === 1 && view.scale === 1;
    start.current = {
      center: measure(active),
      view,
      swipe,
      tapUntil: swipe ? e.timeStamp + 400 : undefined,
    };
  }

  function onPointerMove(e: PhotoPointer) {
    const active = points.current;
    const gesture = start.current;
    if (!active.has(e.pointerId) || !gesture) return;
    active.set(e.pointerId, point(e));
    if (gesture.swipe) {
      // Returning to the starting point after a drag is not a tap.
      if (Math.hypot(e.clientX - gesture.center.x, e.clientY - gesture.center.y) > tapSlop)
        gesture.tapUntil = undefined;
      return;
    }
    const center = measure(active);
    const scale = clamp((gesture.view.scale * center.distance) / gesture.center.distance, 1, 5);
    setView(transform(e.currentTarget, gesture.view, gesture.center, center, scale));
  }

  function onPointerUp(e: PhotoPointer) {
    const active = points.current;
    const gesture = start.current;
    if (!active.delete(e.pointerId) || !gesture) return;
    // The finger remaining after a pinch may pan, but must never change photos.
    start.current = active.size ? { center: measure(active), view, swipe: false } : null;
    if (!gesture.swipe) return;
    const dx = e.clientX - gesture.center.x;
    const dy = e.clientY - gesture.center.y;
    if (gesture.tapUntil && e.timeStamp <= gesture.tapUntil && Math.hypot(dx, dy) <= tapSlop) {
      if (!window.matchMedia("(max-width: 767px), (pointer: coarse)").matches) return;
      const bounds = e.currentTarget.getBoundingClientRect();
      const side = tapSide(gesture.center.x, bounds);
      if (side && side === tapSide(e.clientX, bounds)) move(side, "x");
      return;
    }
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy) * 1.3) move(dx < 0 ? 1 : -1, "x");
    if (Math.abs(dy) >= 40 && Math.abs(dy) > Math.abs(dx) * 1.3) move(dy < 0 ? 1 : -1, "y");
  }

  function onWheel(e: WheelEvent<HTMLDivElement>) {
    // Keep the lock across photo changes until the trackpad's momentum has stopped.
    const burst = wheel.current;
    if (e.timeStamp - burst.last > 200) {
      burst.distance = 0;
      burst.moved = false;
    }
    burst.last = e.timeStamp;
    if (e.ctrlKey || e.metaKey || points.current.size || view.scale > 1) burst.moved = true;
    if (burst.moved || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? e.currentTarget.clientHeight : 1;
    burst.distance += e.deltaY * unit;
    if (Math.abs(burst.distance) < 40) return;
    burst.moved = true;
    move(burst.distance > 0 ? 1 : -1, "y");
  }

  function cancel(e: PhotoPointer) {
    if (points.current.has(e.pointerId)) reset();
  }

  return {
    surfaceProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onWheel,
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
    },
    imageStyle: { transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})` },
    zoomed: view.scale > 1,
    reset,
  };
}
