/**
 * Decide whether the PDF viewer should use the browser's built-in native PDF display
 * (`<iframe src={...}>`) or fall back to Mozilla's stock `pdfjs-dist` `PDFViewer`.
 *
 * Desktop Chromium/Firefox/Safari expose an inline native PDF plugin (`pdfViewerEnabled`)
 * with hardware-accelerated scrolling, native zoom, find, and zero JS render loop.
 * Coarse-pointer mobile browsers (and `.force-touch` preview mode) often download `<iframe src=".pdf">`
 * instead of rendering inline, so they use stock `pdfjs-dist` `PDFViewer`.
 */

export interface PdfModeEnv {
  pdfViewerEnabled: boolean;
  isForceTouch: boolean;
  isCoarsePointer: boolean;
}

export function shouldUseNativePdfEmbed(env: PdfModeEnv): boolean {
  return env.pdfViewerEnabled && !env.isForceTouch && !env.isCoarsePointer;
}
