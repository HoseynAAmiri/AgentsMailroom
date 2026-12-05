import assert from "node:assert/strict";
import test from "node:test";
import type * as PdfModeModule from "./pdf-mode";

const { loadPdfJsSequentially, shouldPauseBackgroundWork, shouldUseNativePdfEmbed } = (await import(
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

test("loadPdfJsSequentially awaits core before importing viewer and ensures pdfjsLib is set", async () => {
  const events: string[] = [];
  const fakeTarget: { pdfjsLib?: unknown } = {};
  const fakeCore = { AbortException: class {} };
  const fakeViewer = { PDFViewer: class {} };

  const [core, viewer] = await loadPdfJsSequentially(
    async () => {
      events.push("core:start");
      await new Promise((r) => setTimeout(r, 15));
      events.push("core:done");
      return fakeCore;
    },
    async () => {
      events.push("viewer:start");
      assert.equal(fakeTarget.pdfjsLib, fakeCore);
      return fakeViewer;
    },
    fakeTarget,
  );

  assert.deepEqual(events, ["core:start", "core:done", "viewer:start"]);
  assert.equal(core, fakeCore);
  assert.equal(viewer, fakeViewer);
});

test("loadPdfJsSequentially preserves an existing global pdfjsLib assigned by core module", async () => {
  const preAssigned = { AbortException: class {}, source: "core-side-effect" };
  const fakeTarget: { pdfjsLib?: unknown } = {};

  await loadPdfJsSequentially(
    async () => {
      fakeTarget.pdfjsLib = preAssigned;
      return { other: true };
    },
    async () => {
      assert.equal(fakeTarget.pdfjsLib, preAssigned);
      return {};
    },
    fakeTarget,
  );
});
