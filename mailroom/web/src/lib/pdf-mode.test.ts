import assert from "node:assert/strict";
import test from "node:test";
import type * as PdfModeModule from "./pdf-mode";

const { shouldPauseBackgroundWork, shouldUseNativePdfEmbed } = (await import(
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

test("pauses background loops only while a file modal is open", () => {
  assert.equal(shouldPauseBackgroundWork(null), false);
  assert.equal(shouldPauseBackgroundWork(undefined), false);
  assert.equal(shouldPauseBackgroundWork({ href: "/repo/a.pdf", path: "a.pdf" }), true);
});
