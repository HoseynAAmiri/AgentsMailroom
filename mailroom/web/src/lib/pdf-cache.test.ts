import assert from "node:assert/strict";
import test from "node:test";
import type * as PdfCacheModule from "./pdf-cache";

const { PdfPageCache, isRenderCurrent, shouldTriggerPdfRender } = (await import(
  new URL("./pdf-cache.ts", import.meta.url).href
)) as typeof PdfCacheModule;

function fakeEntry(id: number, zoom = 1, width = 800, pxW = 100, pxH = 100) {
  return {
    bitmap: { id },
    zoom,
    width,
    pixelWidth: pxW,
    pixelHeight: pxH,
    aspect: 1.414,
  };
}

test("LRU evicts oldest unprotected entry when maxEntries is exceeded", () => {
  const evicted: number[] = [];
  const cache = new PdfPageCache<{ id: number }>({
    maxEntries: 3,
    maxPixels: 1_000_000,
    onEvict: (page) => evicted.push(page),
  });

  cache.set(1, fakeEntry(1));
  cache.set(2, fakeEntry(2));
  cache.set(3, fakeEntry(3));
  // Promote page 1 via get() so page 2 is now oldest.
  assert.equal(cache.get(1)?.bitmap.id, 1);

  cache.set(4, fakeEntry(4));
  assert.equal(cache.size, 3);
  assert.deepEqual(evicted, [2]);
  assert.equal(cache.peek(2), undefined);
  assert.ok(cache.peek(1));
  assert.ok(cache.peek(3));
  assert.ok(cache.peek(4));
});

test("LRU evicts non-protected pages before near-viewport protected pages", () => {
  const evicted: number[] = [];
  const cache = new PdfPageCache<{ id: number }>({
    maxEntries: 2,
    maxPixels: 1_000_000,
    onEvict: (page) => evicted.push(page),
  });

  cache.set(1, fakeEntry(1));
  cache.set(2, fakeEntry(2));
  // Page 1 is oldest, but protected because it is near-viewport; page 2 is unprotected.
  cache.set(3, fakeEntry(3), new Set([1, 3]));

  assert.equal(cache.size, 2);
  assert.deepEqual(evicted, [2]);
  assert.ok(cache.peek(1));
  assert.ok(cache.peek(3));
});

test("pixel budget evicts oldest entries cleanly and updates pixel accounting", () => {
  const evicted: number[] = [];
  const cache = new PdfPageCache<{ id: number }>({
    maxEntries: 10,
    maxPixels: 250,
    onEvict: (page) => evicted.push(page),
  });

  cache.set(1, fakeEntry(1, 1, 800, 10, 10)); // 100 px
  cache.set(2, fakeEntry(2, 1, 800, 10, 10)); // 200 px
  cache.set(3, fakeEntry(3, 1, 800, 10, 10)); // 300 px -> evicts page 1 -> 200 px

  assert.deepEqual(evicted, [1]);
  assert.equal(cache.pixels, 200);
  cache.clear();
  assert.equal(cache.size, 0);
  assert.equal(cache.pixels, 0);
  assert.deepEqual(evicted, [1, 2, 3]);
});

test("isRenderCurrent handles small float jitter", () => {
  assert.ok(isRenderCurrent({ zoom: 1.5, width: 800 }, 1.5004, 800.2));
  assert.ok(!isRenderCurrent({ zoom: 1.5, width: 800 }, 1.75, 800));
  assert.ok(!isRenderCurrent({ zoom: 1.5, width: 800 }, 1.5, 820));
});

test("shouldTriggerPdfRender virtualizes far pages, hits cache on scrollback, and zoom re-renders only visible pages", () => {
  // Far off-screen never renders regardless of cache state.
  assert.equal(
    shouldTriggerPdfRender({ isNear: false, isVisible: false, cached: undefined, settledZoom: 1, width: 800 }),
    false,
  );

  // Near-viewport uncached page renders on first appearance.
  assert.equal(
    shouldTriggerPdfRender({ isNear: true, isVisible: true, cached: undefined, settledZoom: 1, width: 800 }),
    true,
  );
  assert.equal(
    shouldTriggerPdfRender({ isNear: true, isVisible: false, cached: undefined, settledZoom: 1, width: 800 }),
    true,
  );

  // Scrolling back into view when cache already matches settledZoom is an instant cache hit (no pdf.js render).
  assert.equal(
    shouldTriggerPdfRender({ isNear: true, isVisible: true, cached: { zoom: 1, width: 800 }, settledZoom: 1, width: 800 }),
    false,
  );

  // After zoom settles, ONLY visible pages re-render; near-but-offscreen pages wait until scrolled into view.
  assert.equal(
    shouldTriggerPdfRender({ isNear: true, isVisible: true, cached: { zoom: 1, width: 800 }, settledZoom: 2, width: 800 }),
    true,
  );
  assert.equal(
    shouldTriggerPdfRender({ isNear: true, isVisible: false, cached: { zoom: 1, width: 800 }, settledZoom: 2, width: 800 }),
    false,
  );
});
