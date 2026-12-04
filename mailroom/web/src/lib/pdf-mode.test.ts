import assert from "node:assert/strict";
import test from "node:test";
import type * as PdfModeModule from "./pdf-mode";

const { shouldUseNativePdfEmbed } = (await import(
  new URL("./pdf-mode.ts", import.meta.url).href
)) as typeof PdfModeModule;

test("uses native browser PDF embed on desktop browsers with built-in PDF support", () => {
  assert.equal(
    shouldUseNativePdfEmbed({ pdfViewerEnabled: true, isForceTouch: false, isCoarsePointer: false }),
    true,
  );
});

test("uses stock pdfjs viewer fallback when mobile, force-touch, or native PDF viewer is disabled", () => {
  assert.equal(
    shouldUseNativePdfEmbed({ pdfViewerEnabled: true, isForceTouch: true, isCoarsePointer: false }),
    false,
  );
  assert.equal(
    shouldUseNativePdfEmbed({ pdfViewerEnabled: true, isForceTouch: false, isCoarsePointer: true }),
    false,
  );
  assert.equal(
    shouldUseNativePdfEmbed({ pdfViewerEnabled: false, isForceTouch: false, isCoarsePointer: false }),
    false,
  );
});
