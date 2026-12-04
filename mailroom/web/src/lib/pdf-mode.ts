/**
 * Decide whether the PDF viewer should use the browser's built-in native PDF display
 * (`<iframe src={...}>`) or fall back to Mozilla's stock `pdfjs-dist` `PDFViewer`.
 *
 * Desktop browsers (including hybrid touchscreen PCs with hover-capable pointers)
 * expose an inline native PDF plugin (`pdfViewerEnabled`) with hardware-accelerated
 * scrolling, native zoom, find, and zero JS render loop.
 * Mobile coarse-only touch browsers (and `.force-touch` preview mode) often download
 * `<iframe src=".pdf">` instead of rendering inline, so they use stock `pdfjs-dist` `PDFViewer`.
 */

export interface PdfModeEnv {
  pdfViewerEnabled: boolean;
  isForceTouch: boolean;
  isCoarsePointer: boolean;
}

export function shouldUseNativePdfEmbed(env: PdfModeEnv): boolean {
  return env.pdfViewerEnabled && !env.isForceTouch && !env.isCoarsePointer;
}

/** True when a modal file pop-up is open and background board/bus timers should pause. */
export function shouldPauseBackgroundWork(viewing: unknown): boolean {
  return viewing !== null && viewing !== undefined;
}
