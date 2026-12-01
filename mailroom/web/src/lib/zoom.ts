/**
 * Zoom helpers for the file viewer.
 *
 * The viewer keeps `zoom` relative to "fit" (zoom 1 = the page or image fits the viewer).
 * `fitRatio` is the size at fit divided by the actual size (100 % = one CSS pixel per
 * image pixel, or the PDF page at 96 dpi). The percentage shown to the user is the
 * actual size: `zoom * fitRatio * 100`.
 */

/** Presets offered in the zoom menu, in percent of actual size. */
export const ZOOM_MENU_PRESETS = [50, 75, 100, 125, 150, 200] as const;

/** Stops used by the minus and plus buttons and the -/+ keys, in percent of actual size. */
export const ZOOM_STEPS = [10, 25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500, 800] as const;

/** Percent of actual size shown for a fit-relative zoom. */
export function zoomPercent(zoom: number, fitRatio: number): number {
  return Math.round(zoom * fitRatio * 100);
}

/** Fit-relative zoom that shows `percent` of actual size. */
export function zoomForPercent(percent: number, fitRatio: number): number {
  const r = fitRatio > 0 && Number.isFinite(fitRatio) ? fitRatio : 1;
  return percent / 100 / r;
}

/**
 * Next stop in `ZOOM_STEPS` above (dir = 1) or below (dir = -1) the current percent.
 * A value between two stops goes to the nearer stop in that direction, so one click
 * always lands on a round number. Past the ends the value stays at the end stop.
 */
export function steppedPercent(current: number, dir: 1 | -1): number {
  const eps = 0.5;
  if (dir > 0) {
    for (const s of ZOOM_STEPS) if (s > current + eps) return s;
    return ZOOM_STEPS[ZOOM_STEPS.length - 1];
  }
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) if (ZOOM_STEPS[i] < current - eps) return ZOOM_STEPS[i];
  return ZOOM_STEPS[0];
}

/** True when the fit-relative zoom is (within rounding) the fit state. */
export function isFitZoom(zoom: number): boolean {
  return Math.abs(zoom - 1) < 0.005;
}
