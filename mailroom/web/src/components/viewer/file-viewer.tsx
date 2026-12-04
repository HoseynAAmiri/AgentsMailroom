"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, ChevronDown, Download, ExternalLink, File as FileIcon, Loader2, Maximize, Minus, Plus, WrapText, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ago, fullTime } from "@/lib/format";
import { attachmentDownloadHref, fileExtension, fileKind, type FileKind } from "@/lib/api";
import {
  clampZoom,
  computeElementScrollDelta,
  computeFractionalScrollTarget,
  computeImagePinchTransform,
} from "@/lib/pinch";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ZOOM_MENU_PRESETS, isFitZoom, steppedPercent, zoomForPercent, zoomPercent } from "@/lib/zoom";
import { PdfPageCache, shouldTriggerPdfRender } from "@/lib/pdf-cache";
import { useMailroom, type ViewedFile } from "@/components/mailroom/context";

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 16;
const clamp = (z: number) => clampZoom(z, MIN_ZOOM, MAX_ZOOM);

type PinchAnchor =
  | { kind: "element"; index: number; relX: number; relY: number }
  | { kind: "scroll"; fracX: number; fracY: number };

interface PendingPinchAnchor {
  anchor: PinchAnchor;
  clientX: number;
  clientY: number;
}

function capturePinchAnchor(
  el: HTMLElement,
  anchorSelector: string | undefined,
  clientX: number,
  clientY: number,
): PinchAnchor {
  if (anchorSelector) {
    const targets = Array.from(el.querySelectorAll<HTMLElement>(anchorSelector));
    if (targets.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < targets.length; i++) {
        const r = targets[i].getBoundingClientRect();
        const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
        if (dy < bestDist) {
          bestDist = dy;
          bestIdx = i;
        }
        if (dy === 0 && clientX >= r.left && clientX <= r.right) break;
      }
      const r = targets[bestIdx].getBoundingClientRect();
      return {
        kind: "element",
        index: bestIdx,
        relX: (clientX - r.left) / Math.max(1, r.width),
        relY: (clientY - r.top) / Math.max(1, r.height),
      };
    }
  }
  const box = el.getBoundingClientRect();
  return {
    kind: "scroll",
    fracX: (el.scrollLeft + (clientX - box.left)) / Math.max(1, el.scrollWidth),
    fracY: (el.scrollTop + (clientY - box.top)) / Math.max(1, el.scrollHeight),
  };
}

function applyPinchAnchor(
  el: HTMLElement,
  anchorSelector: string | undefined,
  pending: PendingPinchAnchor,
): void {
  const { anchor, clientX, clientY } = pending;
  if (anchor.kind === "element" && anchorSelector) {
    const targets = el.querySelectorAll<HTMLElement>(anchorSelector);
    const target = targets[anchor.index];
    if (target) {
      const r = target.getBoundingClientRect();
      const { dScrollLeft, dScrollTop } = computeElementScrollDelta({
        elemLeft: r.left,
        elemTop: r.top,
        elemWidth: r.width,
        elemHeight: r.height,
        relX: anchor.relX,
        relY: anchor.relY,
        targetClientX: clientX,
        targetClientY: clientY,
      });
      el.scrollLeft = Math.max(0, el.scrollLeft + dScrollLeft);
      el.scrollTop = Math.max(0, el.scrollTop + dScrollTop);
      return;
    }
  }
  if (anchor.kind === "scroll") {
    const box = el.getBoundingClientRect();
    const { scrollLeft, scrollTop } = computeFractionalScrollTarget({
      fracX: anchor.fracX,
      fracY: anchor.fracY,
      curScrollWidth: el.scrollWidth,
      curScrollHeight: el.scrollHeight,
      viewportRelX: clientX - box.left,
      viewportRelY: clientY - box.top,
    });
    el.scrollLeft = scrollLeft;
    el.scrollTop = scrollTop;
  }
}

/** Pinch (two fingers) and Ctrl/⌘ + wheel change `zoom` anchored at the gesture midpoint; one-finger scrolling stays native. */
function usePinchZoom(
  ref: RefObject<HTMLElement | null>,
  zoom: number,
  setZoom: (z: number) => void,
  anchorSelector?: string,
) {
  const zoomRef = useRef(zoom);
  const pendingAnchorRef = useRef<PendingPinchAnchor | null>(null);

  useLayoutEffect(() => {
    zoomRef.current = zoom;
    const el = ref.current;
    const pending = pendingAnchorRef.current;
    pendingAnchorRef.current = null;
    if (!el || !pending) return;
    applyPinchAnchor(el, anchorSelector, pending);
  }, [ref, zoom, anchorSelector]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let start: { d: number; z: number; anchor: PinchAnchor } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const mid = (t: TouchList) => ({
      x: (t[0].clientX + t[1].clientX) / 2,
      y: (t[0].clientY + t[1].clientY) / 2,
    });
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const m = mid(e.touches);
        start = {
          d: Math.max(10, dist(e.touches)),
          z: zoomRef.current,
          anchor: capturePinchAnchor(el, anchorSelector, m.x, m.y),
        };
      }
    };
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      const m = mid(e.touches);
      const nz = clamp((start.z * Math.max(10, dist(e.touches))) / start.d);
      const pending: PendingPinchAnchor = { anchor: start.anchor, clientX: m.x, clientY: m.y };
      if (Math.abs(nz - zoomRef.current) > 1e-6) {
        pendingAnchorRef.current = pending;
        zoomRef.current = nz;
        setZoom(nz);
      } else {
        applyPinchAnchor(el, anchorSelector, pending);
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) start = null;
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const nz = clamp(zoomRef.current * Math.exp(-e.deltaY * 0.0025));
      if (Math.abs(nz - zoomRef.current) <= 1e-6) return;
      pendingAnchorRef.current = {
        anchor: capturePinchAnchor(el, anchorSelector, e.clientX, e.clientY),
        clientX: e.clientX,
        clientY: e.clientY,
      };
      zoomRef.current = nz;
      setZoom(nz);
    };
    el.addEventListener("touchstart", onStart, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
      el.removeEventListener("wheel", onWheel);
    };
  }, [ref, setZoom, anchorSelector]);
}

// ---------------------------------------------------------------- image

/** Pan and zoom with mouse (wheel, drag, double-click) and touch (pinch, drag, double-tap). */
function ImageView({
  src,
  zoom,
  setZoom,
  fitKey,
  onFitRatio,
}: {
  src: string;
  zoom: number;
  setZoom: (z: number) => void;
  fitKey: number;
  onFitRatio: (r: number) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [panState, setPanState] = useState({ fitKey, x: 0, y: 0 });
  const pan = panState.fitKey === fitKey ? { x: panState.x, y: panState.y } : { x: 0, y: 0 };
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const state = useRef({ zoom, pan, fitKey });
  useEffect(() => {
    state.current = { zoom, pan, fitKey };
  });

  const zoomAt = useCallback(
    (next: number, cx: number, cy: number) => {
      const box = boxRef.current?.getBoundingClientRect();
      if (!box) return;
      const { zoom: z, pan: p, fitKey: fk } = state.current;
      const nz = clamp(next);
      // keep the point under the cursor/fingers fixed
      const ox = cx - box.left - box.width / 2;
      const oy = cy - box.top - box.height / 2;
      const k = nz / z;
      const nx = ox - (ox - p.x) * k;
      const ny = oy - (oy - p.y) * k;
      state.current = { zoom: nz, pan: { x: nx, y: ny }, fitKey: fk };
      setPanState({ fitKey: fk, x: nx, y: ny });
      setZoom(nz);
    },
    [setZoom],
  );

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; z: number; panX: number; panY: number; midX: number; midY: number } | null = null;
    let lastTap = 0;
    const onDown = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const cur = state.current;
        pinch = {
          d: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)),
          z: cur.zoom,
          panX: cur.pan.x,
          panY: cur.pan.y,
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
        };
      } else if (e.pointerType === "touch") {
        const now = Date.now();
        if (now - lastTap < 300) zoomAt(state.current.zoom > 1.01 ? 1 : 2.5, e.clientX, e.clientY);
        lastTap = now;
      }
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, cur);
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()];
        const box = el.getBoundingClientRect();
        const next = computeImagePinchTransform({
          startZoom: pinch.z,
          startPanX: pinch.panX,
          startPanY: pinch.panY,
          startMidX: pinch.midX,
          startMidY: pinch.midY,
          startDist: pinch.d,
          curMidX: (a.x + b.x) / 2,
          curMidY: (a.y + b.y) / 2,
          curDist: Math.hypot(a.x - b.x, a.y - b.y),
          boxLeft: box.left,
          boxTop: box.top,
          boxWidth: box.width,
          boxHeight: box.height,
          minZoom: MIN_ZOOM,
          maxZoom: MAX_ZOOM,
        });
        const fk = state.current.fitKey;
        state.current = { zoom: next.zoom, pan: { x: next.panX, y: next.panY }, fitKey: fk };
        setPanState({ fitKey: fk, x: next.panX, y: next.panY });
        setZoom(next.zoom);
      } else if (pointers.size === 1) {
        const fk = state.current.fitKey;
        const dx = cur.x - prev.x;
        const dy = cur.y - prev.y;
        const base = state.current.fitKey === fk ? state.current.pan : { x: 0, y: 0 };
        const nx = base.x + dx;
        const ny = base.y + dy;
        state.current = { zoom: state.current.zoom, pan: { x: nx, y: ny }, fitKey: fk };
        setPanState({ fitKey: fk, x: nx, y: ny });
      }
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(state.current.zoom * Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
    };
    const onDbl = (e: MouseEvent) => zoomAt(state.current.zoom > 1.01 ? 1 : 2.5, e.clientX, e.clientY);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("dblclick", onDbl);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("dblclick", onDbl);
    };
  }, [setZoom, zoomAt]);

  // fit ratio = width at fit (object-contain, never upscaled) / natural width; layout size ignores the CSS transform
  useEffect(() => {
    const box = boxRef.current;
    const img = imgRef.current;
    if (!box || !img || !loaded) return;
    const report = () => {
      if (img.naturalWidth > 0 && img.offsetWidth > 0) onFitRatio(img.offsetWidth / img.naturalWidth);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(box);
    return () => ro.disconnect();
  }, [loaded, onFitRatio]);

  return (
    <div ref={boxRef} className="relative h-full w-full cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing">
      {!loaded && !failed && <Centered><Loader2 className="size-6 animate-spin text-muted-foreground" /></Centered>}
      {failed && <Centered>Could not load the image.</Centered>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        ref={imgRef}
        src={src}
        alt=""
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setFailed(true)}
        className="absolute inset-0 m-auto max-h-full max-w-full object-contain"
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: "center", visibility: loaded ? "visible" : "hidden" }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- pdf

type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;

const PDF_MAX_PAGES = 200;
const PDF_NEAR_MARGIN = "600px 0px";

function setsEqual(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) {
    if (!b.has(v)) return false;
  }
  return true;
}

interface PdfPageProps {
  doc: PdfDoc;
  n: number;
  width: number;
  zoom: number;
  settledZoom: number;
  aspect: number;
  isNear: boolean;
  isVisible: boolean;
  cache: PdfPageCache<HTMLCanvasElement>;
  nearPagesRef: RefObject<Set<number>>;
  onAspect: (page: number, aspect: number) => void;
  onRenderComplete: () => void;
  registerEl: (page: number, el: HTMLCanvasElement | null) => void;
}

function PdfPage({
  doc,
  n,
  width,
  zoom,
  settledZoom,
  aspect,
  isNear,
  isVisible,
  cache,
  nearPagesRef,
  onAspect,
  onRenderComplete,
  registerEl,
}: PdfPageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastBlittedRef = useRef<HTMLCanvasElement | null>(null);
  const rendersRef = useRef(0);

  const setRef = useCallback(
    (el: HTMLCanvasElement | null) => {
      canvasRef.current = el;
      registerEl(n, el);
    },
    [n, registerEl],
  );

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;

    const blit = (source: HTMLCanvasElement, sourceZoom: number, stateLabel: "cached" | "rendered") => {
      if (lastBlittedRef.current === source && c.width === source.width && c.height === source.height) {
        c.dataset.pdfState = stateLabel;
        return;
      }
      c.width = source.width;
      c.height = source.height;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.drawImage(source, 0, 0);
      }
      lastBlittedRef.current = source;
      c.dataset.pdfState = stateLabel;
      c.dataset.pdfRenderZoom = String(sourceZoom);
    };

    if (!isNear) {
      if (c.width !== 0 || c.height !== 0) {
        c.width = 0;
        c.height = 0;
      }
      lastBlittedRef.current = null;
      c.dataset.pdfState = cache.peek(n) ? "cached" : "empty";
      return;
    }

    const cached = cache.get(n);
    if (cached) {
      blit(cached.bitmap, cached.zoom, "cached");
    }

    if (!shouldTriggerPdfRender({ isNear, isVisible, cached, settledZoom, width })) {
      return;
    }

    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    let dead = false;
    let offscreen: HTMLCanvasElement | null = null;

    void doc
      .getPage(n)
      .then((page) => {
        if (dead || !canvasRef.current) return;
        const base = page.getViewport({ scale: 1 });
        const pageAspect = base.height / base.width;
        onAspect(n, pageAspect);
        const dpr = Math.min(window.devicePixelRatio || 1, 3);
        const scale = Math.min((width * settledZoom * dpr) / base.width, 4096 / base.width);
        const vp = page.getViewport({ scale });
        offscreen = document.createElement("canvas");
        offscreen.width = Math.max(1, Math.floor(vp.width));
        offscreen.height = Math.max(1, Math.floor(vp.height));
        task = page.render({ canvas: offscreen, viewport: vp });
        return task.promise.then(() => {
          if (dead || !canvasRef.current || !offscreen) return;
          cache.set(
            n,
            {
              bitmap: offscreen,
              zoom: settledZoom,
              width,
              pixelWidth: offscreen.width,
              pixelHeight: offscreen.height,
              aspect: pageAspect,
            },
            nearPagesRef.current,
          );
          rendersRef.current += 1;
          canvasRef.current.dataset.pdfRenders = String(rendersRef.current);
          blit(offscreen, settledZoom, "rendered");
          offscreen = null;
          onRenderComplete();
        });
      })
      .catch(() => {
        if (offscreen) {
          offscreen.width = 0;
          offscreen.height = 0;
          offscreen = null;
        }
      });

    return () => {
      dead = true;
      task?.cancel();
      if (offscreen) {
        offscreen.width = 0;
        offscreen.height = 0;
        offscreen = null;
      }
    };
  }, [doc, n, width, settledZoom, isNear, isVisible, cache, nearPagesRef, onAspect, onRenderComplete]);

  const w = width * zoom;
  return (
    <canvas
      ref={setRef}
      data-pdf-page={n}
      data-pdf-near={isNear ? "true" : "false"}
      data-pdf-visible={isVisible ? "true" : "false"}
      data-pdf-renders="0"
      data-pdf-state="empty"
      className="mx-auto block bg-white shadow-md"
      style={{ width: w, height: w * aspect }}
    />
  );
}

function PdfView({ src, zoom, setZoom, onFitRatio }: { src: string; zoom: number; setZoom: (z: number) => void; onFitRatio: (r: number) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const [settledZoom, setSettledZoom] = useState(zoom);
  const [defaultAspect, setDefaultAspect] = useState(1.414);
  const [aspects, setAspects] = useState<Record<number, number>>({});
  const [nearPages, setNearPages] = useState<Set<number>>(() => new Set<number>());
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set<number>());

  const nearPagesRef = useRef(nearPages);
  const pageElsRef = useRef(new Map<number, HTMLCanvasElement>());
  const nearObsRef = useRef<IntersectionObserver | null>(null);
  const visObsRef = useRef<IntersectionObserver | null>(null);
  const totalRendersRef = useRef(0);
  const [cache] = useState(
    () =>
      new PdfPageCache<HTMLCanvasElement>({
        maxEntries: 24,
        maxPixels: 64_000_000,
        onEvict: (_page, entry) => {
          entry.bitmap.width = 0;
          entry.bitmap.height = 0;
        },
      }),
  );

  usePinchZoom(scrollRef, zoom, setZoom, "canvas");

  // Single debounced zoom settle across all pages; CSS sizing scales cached bitmaps smoothly during zoom.
  useEffect(() => {
    const t = setTimeout(() => setSettledZoom(zoom), 180);
    return () => clearTimeout(t);
  }, [zoom]);

  useEffect(() => {
    let dead = false;
    let loaded: PdfDoc | null = null;
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        loaded = await pdfjs.getDocument({ url: src }).promise;
        if (dead) void loaded.cleanup();
        else {
          totalRendersRef.current = 0;
          if (scrollRef.current) scrollRef.current.dataset.pdfRendersTotal = "0";
          setAspects({});
          setDefaultAspect(1.414);
          setDoc(loaded);
        }
      } catch (err) {
        if (!dead) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      dead = true;
      void loaded?.cleanup();
    };
  }, [src]);

  useEffect(() => {
    return () => {
      cache.clear();
    };
  }, [doc, cache]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // fit = the page fills the viewer width (minus the p-3 padding)
    const ro = new ResizeObserver(() => setWidth(Math.max(el.clientWidth - 24, 0)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // fit ratio = fitted page width / page width at actual size (PDF points at 96 dpi, as in desktop viewers)
  useEffect(() => {
    if (!doc || !width) return;
    let dead = false;
    void doc.getPage(1).then((page) => {
      if (dead) return;
      const base = page.getViewport({ scale: 1 });
      const firstAspect = base.height / base.width;
      if (Number.isFinite(firstAspect) && firstAspect > 0) {
        setDefaultAspect(firstAspect);
      }
      const natural = base.width * (96 / 72);
      if (natural > 0) onFitRatio(width / natural);
    });
    return () => {
      dead = true;
    };
  }, [doc, width, onFitRatio]);

  // Observe visible pages (rootMargin 0px) and near-viewport buffer pages (rootMargin 600px 0px).
  const hasContent = Boolean(doc && width);
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !hasContent) return;

    const nearTracked = new Set<number>();
    const visTracked = new Set<number>();

    const makeObserver = (margin: string, tracked: Set<number>, commit: (next: Set<number>) => void) =>
      new IntersectionObserver(
        (entries) => {
          let changed = false;
          for (const entry of entries) {
            const pageAttr = (entry.target as HTMLElement).dataset.pdfPage;
            const page = pageAttr ? Number(pageAttr) : 0;
            if (!page) continue;
            if (entry.isIntersecting) {
              if (!tracked.has(page)) {
                tracked.add(page);
                changed = true;
              }
            } else if (tracked.delete(page)) {
              changed = true;
            }
          }
          if (changed) commit(new Set(tracked));
        },
        { root, rootMargin: margin, threshold: 0 },
      );

    const nearObs = makeObserver(PDF_NEAR_MARGIN, nearTracked, (next) => {
      setNearPages((prev) => {
        if (setsEqual(prev, next)) return prev;
        nearPagesRef.current = next;
        return next;
      });
    });
    const visObs = makeObserver("0px", visTracked, (next) => {
      setVisiblePages((prev) => (setsEqual(prev, next) ? prev : next));
    });

    nearObsRef.current = nearObs;
    visObsRef.current = visObs;
    for (const el of pageElsRef.current.values()) {
      nearObs.observe(el);
      visObs.observe(el);
    }

    return () => {
      nearObs.disconnect();
      visObs.disconnect();
      nearObsRef.current = null;
      visObsRef.current = null;
    };
  }, [hasContent, doc]);

  const registerEl = useCallback((page: number, el: HTMLCanvasElement | null) => {
    const prev = pageElsRef.current.get(page);
    if (prev && prev !== el) {
      nearObsRef.current?.unobserve(prev);
      visObsRef.current?.unobserve(prev);
      pageElsRef.current.delete(page);
    }
    if (el) {
      pageElsRef.current.set(page, el);
      nearObsRef.current?.observe(el);
      visObsRef.current?.observe(el);
    }
  }, []);

  const onAspect = useCallback((page: number, aspect: number) => {
    setAspects((prev) => (prev[page] === aspect ? prev : { ...prev, [page]: aspect }));
  }, []);

  const onRenderComplete = useCallback(() => {
    totalRendersRef.current += 1;
    if (scrollRef.current) {
      scrollRef.current.dataset.pdfRendersTotal = String(totalRendersRef.current);
    }
  }, []);

  const pageCount = doc ? Math.min(doc.numPages, PDF_MAX_PAGES) : 0;

  return (
    <div
      ref={scrollRef}
      data-pdf-pages={pageCount}
      data-pdf-renders-total="0"
      className="h-full overflow-auto bg-muted/40 p-3 [touch-action:pan-x_pan-y]"
    >
      {error ? (
        <Centered>Could not open the PDF: {error}</Centered>
      ) : !doc || !width ? (
        <Centered><Loader2 className="size-6 animate-spin text-muted-foreground" /></Centered>
      ) : (
        <div className="flex w-max min-w-full flex-col items-center gap-3">
          {Array.from({ length: pageCount }, (_, i) => {
            const pageNum = i + 1;
            return (
              <PdfPage
                key={pageNum}
                doc={doc}
                n={pageNum}
                width={width}
                zoom={zoom}
                settledZoom={settledZoom}
                aspect={aspects[pageNum] ?? defaultAspect}
                isNear={nearPages.has(pageNum)}
                isVisible={visiblePages.has(pageNum)}
                cache={cache}
                nearPagesRef={nearPagesRef}
                onAspect={onAspect}
                onRenderComplete={onRenderComplete}
                registerEl={registerEl}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- text, markdown, json

const MAX_RENDER_CHARS = 1_500_000;

function prettyJson(text: string, jsonl: boolean): string {
  try {
    if (!jsonl) return JSON.stringify(JSON.parse(text), null, 2);
    return text
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.stringify(JSON.parse(l), null, 2))
      .join("\n\n");
  } catch {
    return text;
  }
}

/** A relative link in a markdown file, resolved next to that file (null for web links and anchors). */
function resolveLocal(link: string, fileHref: string, filePath: string): ViewedFile | null {
  if (/^([a-z]+:|#|\/)/i.test(link)) return null;
  const clean = link.split("#")[0].split("?")[0];
  if (!clean) return null;
  const join = (base: string) => {
    const out = base.split("/").slice(0, -1);
    for (const p of clean.split("/")) {
      if (p === "..") out.pop();
      else if (p && p !== ".") out.push(p);
    }
    return out.join("/");
  };
  return { href: join(fileHref), path: join(filePath) };
}

function BinaryFallbackView({ name, href, contentType }: { name: string; href: string; contentType?: string }) {
  const ext = fileExtension(name);
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-3 p-6 text-center">
      <FileIcon className="size-10 text-muted-foreground opacity-70" />
      <div className="space-y-1">
        <p className="text-sm font-medium">{name}</p>
        <p className="text-xs text-muted-foreground">
          Preview is not available in the browser for this format{ext ? ` (.${ext})` : ""}.
          {contentType ? ` (${contentType})` : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button size="sm" render={<a href={attachmentDownloadHref(href)} download={name} />} nativeButton={false}>
          <Download /> Download
        </Button>
        <Button size="sm" variant="outline" render={<a href={href} target="_blank" rel="noopener" />} nativeButton={false}>
          <ExternalLink /> Open in new tab
        </Button>
      </div>
    </div>
  );
}

function AudioView({ src }: { src: string }) {
  return (
    <div className="flex h-full min-h-40 items-center justify-center p-6">
      <audio controls src={src} className="w-full max-w-lg" />
    </div>
  );
}

function VideoView({ src }: { src: string }) {
  return (
    <div className="flex h-full min-h-40 items-center justify-center bg-black/80 p-4">
      <video controls src={src} className="max-h-full max-w-full rounded-md" />
    </div>
  );
}

function TextView({ src, path, kind, name, zoom, setZoom, wrap, raw }: { src: string; path: string; kind: FileKind; name: string; zoom: number; setZoom: (z: number) => void; wrap: boolean; raw: boolean }) {
  const { openFile } = useMailroom();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [loadState, setLoadState] = useState<{ src: string; text: string | null; binaryType: string | null; error: string | null }>({
    src: "",
    text: null,
    binaryType: null,
    error: null,
  });
  usePinchZoom(scrollRef, zoom, setZoom);

  useEffect(() => {
    let dead = false;
    fetch(src, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 404 ? "not found on machine A" : `HTTP ${r.status}`);
        const ctype = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const disp = (r.headers.get("content-disposition") || "").toLowerCase();
        if (disp.startsWith("attachment") && !ctype.startsWith("text/") && ctype !== "application/json") {
          return { binary: true as const, contentType: ctype || "application/octet-stream" };
        }
        return { binary: false as const, text: await r.text() };
      })
      .then((res) => {
        if (dead) return;
        if (res.binary) setLoadState({ src, text: null, binaryType: res.contentType, error: null });
        else setLoadState({ src, text: res.text, binaryType: null, error: null });
      })
      .catch((err) => !dead && setLoadState({ src, text: null, binaryType: null, error: err instanceof Error ? err.message : String(err) }));
    return () => {
      dead = true;
    };
  }, [src]);

  const active = loadState.src === src ? loadState : null;
  const text = active?.text ?? null;
  const binaryType = active?.binaryType ?? null;
  const error = active?.error ?? null;

  if (binaryType !== null) {
    return <BinaryFallbackView name={name} href={src} contentType={binaryType} />;
  }

  let body: ReactNode;
  if (error) body = <Centered>Could not open {name}: {error}</Centered>;
  else if (text === null) body = <Centered><Loader2 className="size-6 animate-spin text-muted-foreground" /></Centered>;
  else {
    const truncated = text.length > MAX_RENDER_CHARS;
    const t = truncated ? text.slice(0, MAX_RENDER_CHARS) : text;
    const shown = kind === "json" && !raw ? prettyJson(t, name.toLowerCase().endsWith(".jsonl")) : t;
    body = (
      <>
        {truncated && <p className="mb-3 rounded-md bg-amber-500/15 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">Large file: showing the first {MAX_RENDER_CHARS.toLocaleString()} characters. Open in a new tab for all of it.</p>}
        {kind === "markdown" && !raw ? (
          <div className="md-view mx-auto max-w-4xl">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ href, children }) => {
                  const local = href ? resolveLocal(href, src, path) : null;
                  return local ? (
                    <a href={local.href} onClick={(e) => (e.preventDefault(), openFile(local))}>
                      {children}
                    </a>
                  ) : (
                    <a href={href} target="_blank" rel="noopener">
                      {children}
                    </a>
                  );
                },
                // eslint-disable-next-line @next/next/no-img-element
                img: ({ src: s, alt }) => <img src={typeof s === "string" ? (resolveLocal(s, src, path)?.href ?? s) : undefined} alt={alt ?? ""} />,
                table: ({ children }) => (
                  <div className="md-table">
                    <table>{children}</table>
                  </div>
                ),
              }}
            >
              {shown}
            </ReactMarkdown>
          </div>
        ) : (
          <pre className={cn("font-mono text-[0.8rem] leading-relaxed", wrap ? "break-words whitespace-pre-wrap" : "w-max whitespace-pre")}>{shown}</pre>
        )}
      </>
    );
  }

  return (
    <div ref={scrollRef} className="h-full overflow-auto px-4 py-3 sm:px-6 [touch-action:pan-x_pan-y]" style={{ fontSize: `${zoom}rem` }}>
      {body}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full min-h-40 items-center justify-center p-6 text-center text-sm text-muted-foreground">{children}</div>;
}

// ---------------------------------------------------------------- dialog

/** Toolbar button size: 40 px on phones and touch screens, compact with a mouse on wider screens. */
const TOOL = "size-10 sm:size-8 touch:size-10";

function FileViewerBody({ viewing }: { viewing: ViewedFile }) {
  const [zoom, setZoom] = useState(1);
  const [fitKey, setFitKey] = useState(0);
  // size at fit / actual size, reported by the image and PDF views; text has no separate fit size
  const [fitRatio, setFitRatio] = useState(1);
  const [wrap, setWrap] = useState(true);
  const [raw, setRaw] = useState(false);

  const name = viewing.path.split("/").filter(Boolean).pop() || viewing.path;
  const kind = fileKind(name);
  const ratio = kind === "image" || kind === "pdf" ? fitRatio : 1;
  const percent = zoomPercent(zoom, ratio);
  const atFit = isFitZoom(zoom);
  const fitLabel = kind === "image" ? "Fit to screen" : "Fit to width";

  const onFitRatio = useCallback((r: number) => {
    if (Number.isFinite(r) && r > 0) setFitRatio((old) => (Math.abs(old - r) > 1e-4 ? r : old));
  }, []);

  // keep the latest values for the keyboard handler without re-binding it
  const live = useRef({ zoom, ratio, kind });
  useEffect(() => {
    live.current = { zoom, ratio, kind };
  });

  const setPercent = useCallback((p: number) => setZoom(clamp(zoomForPercent(p, live.current.ratio))), []);
  const step = useCallback(
    (dir: 1 | -1) => setPercent(steppedPercent(zoomPercent(live.current.zoom, live.current.ratio), dir)),
    [setPercent],
  );
  /** Fit: the page fills the viewer width (images: the whole image fits); also re-centres the image. */
  const fit = useCallback(() => {
    setZoom(1);
    setFitKey((n) => n + 1);
    if (live.current.kind !== "image" && live.current.kind !== "pdf") setWrap(true);
  }, []);
  /** Actual size: 100 % (one image pixel per CSS pixel; PDF at 96 dpi; text at the base font size). */
  const actual = useCallback(() => {
    setPercent(100);
    setFitKey((n) => n + 1);
  }, [setPercent]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "+" || e.key === "=") step(1);
      else if (e.key === "-") step(-1);
      else if (e.key === "0") fit();
      else if (e.key === "1") actual();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, fit, actual]);

  const zoomable = kind !== "binary" && kind !== "audio" && kind !== "video";

  return (
    <>
      {/* Phone: title and close on the first row, tools on a second row. Wider: one row. */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b px-2 py-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] sm:flex-nowrap sm:px-3">
        <div className="min-w-0 flex-1 px-1">
          <DialogPrimitive.Title className="truncate text-sm font-semibold">{name}</DialogPrimitive.Title>
          <p className="truncate font-mono text-[11px] text-muted-foreground" title={viewing.path}>
            {viewing.path}
          </p>
          {viewing.modified && <p className="text-[11px] text-muted-foreground sm:hidden" title={fullTime(viewing.modified)}>Updated {ago(viewing.modified)}</p>}
        </div>
        <div className="order-last flex w-full items-center justify-end gap-1 sm:order-none sm:w-auto" data-viewer-tools>
          {kind === "markdown" || kind === "json" ? (
            <Button variant="ghost" size="sm" onClick={() => setRaw((r) => !r)} className={cn("h-10 px-3 sm:h-8 touch:h-10", raw && "tool-active")}>
              Raw
            </Button>
          ) : null}
          {(kind === "text" || kind === "json" || (kind === "markdown" && raw)) && (
            <Button variant="ghost" size="icon" aria-label="Wrap lines" title="Wrap lines" aria-pressed={wrap} onClick={() => setWrap((w) => !w)} className={cn(TOOL, wrap && "tool-active")}>
              <WrapText />
            </Button>
          )}
          {zoomable && (
            <>
              <div className="flex items-center rounded-lg border" role="group" aria-label="Zoom">
                <Button variant="ghost" size="icon" aria-label="Zoom out" title="Zoom out (-)" onClick={() => step(-1)} className={TOOL}>
                  <Minus />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        aria-label={`Zoom ${percent}%. Choose a zoom level`}
                        title="Choose a zoom level"
                        data-zoom-percent={percent}
                        className="h-10 min-w-[4.25rem] gap-0.5 px-1.5 font-mono text-xs tabular-nums sm:h-8 touch:h-10"
                      >
                        {percent}%
                        <ChevronDown className="size-3 opacity-60" aria-hidden="true" />
                      </Button>
                    }
                  />
                  <DropdownMenuContent align="center" className="w-48">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel className="text-[11px]">Zoom</DropdownMenuLabel>
                      <DropdownMenuItem onClick={fit} className="min-h-10 sm:min-h-8 touch:min-h-10" data-zoom-option="fit">
                        <Maximize aria-hidden="true" />
                        <span className="flex-1">{fitLabel}</span>
                        {atFit ? <Check className="size-3.5" aria-hidden="true" /> : <DropdownMenuShortcut>0</DropdownMenuShortcut>}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={actual} className="min-h-10 sm:min-h-8 touch:min-h-10" data-zoom-option="actual">
                        <span className="w-4 text-center font-mono text-[10px]" aria-hidden="true">1:1</span>
                        <span className="flex-1">Actual size</span>
                        {percent === 100 ? <Check className="size-3.5" aria-hidden="true" /> : <DropdownMenuShortcut>1</DropdownMenuShortcut>}
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      {ZOOM_MENU_PRESETS.map((p) => (
                        <DropdownMenuItem key={p} onClick={() => setPercent(p)} className="min-h-10 font-mono tabular-nums sm:min-h-8 touch:min-h-10" data-zoom-option={p}>
                          <span className="flex-1 pl-5">{p}%</span>
                          {percent === p && <Check className="size-3.5" aria-hidden="true" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
                <Button variant="ghost" size="icon" aria-label="Zoom in" title="Zoom in (+)" onClick={() => step(1)} className={TOOL}>
                  <Plus />
                </Button>
              </div>
              <Button variant="ghost" size="icon" aria-label={fitLabel} title={`${fitLabel} (0)`} aria-pressed={atFit} onClick={fit} className={cn(TOOL, atFit && "tool-active")}>
                <Maximize />
              </Button>
            </>
          )}
          <Button variant="ghost" size="icon" aria-label="Open in new tab" title="Open in new tab" render={<a href={viewing.href} target="_blank" rel="noopener" />} nativeButton={false} className={TOOL}>
            <ExternalLink />
          </Button>
          <Button variant="ghost" size="icon" aria-label="Download" title="Download" render={<a href={attachmentDownloadHref(viewing.href)} download={name} />} nativeButton={false} className={cn(TOOL, "hidden sm:inline-flex")}>
            <Download />
          </Button>
        </div>
        <DialogPrimitive.Close render={<Button variant="ghost" size="icon" aria-label="Close" className={TOOL} />}>
          <X />
        </DialogPrimitive.Close>
      </div>
      <div className="min-h-0 flex-1 pb-[env(safe-area-inset-bottom)]">
        {kind === "image" ? (
          <ImageView src={viewing.href} zoom={zoom} setZoom={setZoom} fitKey={fitKey} onFitRatio={onFitRatio} />
        ) : kind === "pdf" ? (
          <PdfView src={viewing.href} zoom={zoom} setZoom={setZoom} onFitRatio={onFitRatio} />
        ) : kind === "audio" ? (
          <AudioView src={viewing.href} />
        ) : kind === "video" ? (
          <VideoView src={viewing.href} />
        ) : kind === "binary" ? (
          <BinaryFallbackView name={name} href={viewing.href} />
        ) : (
          <TextView src={viewing.href} path={viewing.path} kind={kind} name={name} zoom={zoom} setZoom={setZoom} wrap={wrap} raw={raw} />
        )}
      </div>
    </>
  );
}

export function FileViewer() {
  const { viewing, openFile } = useMailroom();
  const close = useCallback(() => openFile(null), [openFile]);

  return (
    <DialogPrimitive.Root open={!!viewing} onOpenChange={(o) => !o && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/50 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0" />
        <DialogPrimitive.Popup className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-popover text-popover-foreground outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 sm:inset-6 sm:rounded-xl sm:ring-1 sm:ring-foreground/10 lg:inset-x-[max(1.5rem,calc(50vw-36rem))]">
          {viewing && <FileViewerBody key={viewing.href} viewing={viewing} />}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
