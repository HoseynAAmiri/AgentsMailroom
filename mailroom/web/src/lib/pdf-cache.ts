/**
 * Pure cache & render-decision helpers for the PDF viewer.
 * Keeping LRU eviction and zoom staleness logic pure lets node --test verify
 * virtualization invariants without requiring a DOM or pdf.js worker.
 */

export interface PdfCacheEntry<T> {
  bitmap: T;
  zoom: number;
  width: number;
  pixelWidth: number;
  pixelHeight: number;
  aspect: number;
}

export interface PdfCacheOptions<T> {
  maxEntries?: number;
  maxPixels?: number;
  onEvict?: (page: number, entry: PdfCacheEntry<T>) => void;
}

const DEFAULT_MAX_ENTRIES = 24;
const DEFAULT_MAX_PIXELS = 64_000_000;

/**
 * Per-document LRU cache of rendered PDF page bitmaps.
 * Entries currently marked near-viewport can be protected from eviction when inserting new pages.
 */
export class PdfPageCache<T> {
  private readonly maxEntries: number;
  private readonly maxPixels: number;
  private readonly onEvict?: (page: number, entry: PdfCacheEntry<T>) => void;
  private readonly map = new Map<number, PdfCacheEntry<T>>();
  private totalPixels = 0;

  constructor(options: PdfCacheOptions<T> = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.maxPixels = Math.max(1, options.maxPixels ?? DEFAULT_MAX_PIXELS);
    this.onEvict = options.onEvict;
  }

  get size(): number {
    return this.map.size;
  }

  get pixels(): number {
    return this.totalPixels;
  }

  /** Read without updating LRU recency. */
  peek(page: number): PdfCacheEntry<T> | undefined {
    return this.map.get(page);
  }

  /** Read and promote page to most-recently-used. */
  get(page: number): PdfCacheEntry<T> | undefined {
    const entry = this.map.get(page);
    if (!entry) return undefined;
    this.map.delete(page);
    this.map.set(page, entry);
    return entry;
  }

  /**
   * Insert or replace a page entry, evicting oldest entries until budgets hold.
   * Prefers evicting pages not in `protectedPages` first so currently near-viewport pages stay warm.
   */
  set(page: number, entry: PdfCacheEntry<T>, protectedPages?: ReadonlySet<number>): void {
    const prev = this.map.get(page);
    if (prev) {
      this.map.delete(page);
      this.totalPixels -= entryPixels(prev);
      if (prev.bitmap !== entry.bitmap) {
        this.onEvict?.(page, prev);
      }
    }

    this.map.set(page, entry);
    this.totalPixels += entryPixels(entry);
    this.evictOverBudget(page, protectedPages);
  }

  /** Remove all cached entries and notify `onEvict` for each. */
  clear(): void {
    for (const [page, entry] of this.map) {
      this.onEvict?.(page, entry);
    }
    this.map.clear();
    this.totalPixels = 0;
  }

  private evictOverBudget(justInsertedPage: number, protectedPages?: ReadonlySet<number>): void {
    const overBudget = () => this.map.size > this.maxEntries || this.totalPixels > this.maxPixels;
    if (!overBudget()) return;

    // Pass 1: evict LRU pages that are neither justInserted nor protected.
    for (const key of Array.from(this.map.keys())) {
      if (!overBudget()) return;
      if (key === justInsertedPage || protectedPages?.has(key)) continue;
      this.deleteEntry(key);
    }

    // Pass 2: if still over hard budget (excluding justInserted), evict oldest remaining entry.
    for (const key of Array.from(this.map.keys())) {
      if (!overBudget()) return;
      if (key === justInsertedPage) continue;
      this.deleteEntry(key);
    }
  }

  private deleteEntry(page: number): void {
    const entry = this.map.get(page);
    if (!entry) return;
    this.map.delete(page);
    this.totalPixels -= entryPixels(entry);
    this.onEvict?.(page, entry);
  }
}

function entryPixels<T>(entry: PdfCacheEntry<T>): number {
  return Math.max(0, entry.pixelWidth * entry.pixelHeight);
}

/** True when cached zoom and container width match the current target within sub-pixel tolerance. */
export function isRenderCurrent(
  cached: Pick<PdfCacheEntry<unknown>, "zoom" | "width">,
  targetZoom: number,
  targetWidth: number,
): boolean {
  return Math.abs(cached.zoom - targetZoom) <= 1e-3 && Math.abs(cached.width - targetWidth) <= 0.5;
}

export interface PdfRenderCheck {
  isNear: boolean;
  isVisible: boolean;
  cached: Pick<PdfCacheEntry<unknown>, "zoom" | "width"> | undefined;
  settledZoom: number;
  width: number;
}

/**
 * Decide whether a PDF page should invoke pdf.js rendering right now.
 * - Far off-screen (`!isNear`): never render.
 * - No cached bitmap yet (`!cached`): render when near viewport.
 * - Cached bitmap matches `(settledZoom, width)`: skip render (instant cached blit on scrollback).
 * - Cached bitmap is stale (zoom/width changed): re-render ONLY while `isVisible` so zooming
 *   redraws visible pages only and off-screen cached pages stay lazy until scrolled back into view.
 */
export function shouldTriggerPdfRender(opts: PdfRenderCheck): boolean {
  if (!opts.isNear) return false;
  if (!opts.cached) return true;
  if (isRenderCurrent(opts.cached, opts.settledZoom, opts.width)) return false;
  return opts.isVisible;
}
