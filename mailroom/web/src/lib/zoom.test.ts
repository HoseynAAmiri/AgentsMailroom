import assert from "node:assert/strict";
import test from "node:test";
import type * as ZoomModule from "./zoom";

const { ZOOM_STEPS, isFitZoom, steppedPercent, zoomForPercent, zoomPercent } = (await import(
  new URL("./zoom.ts", import.meta.url).href
)) as typeof ZoomModule;

test("percent and fit-relative zoom are inverse", () => {
  for (const ratio of [0.09, 0.43, 1, 1.5]) {
    for (const p of [50, 75, 100, 125, 150, 200]) {
      assert.equal(zoomPercent(zoomForPercent(p, ratio), ratio), p);
    }
  }
  // fit shows the fit ratio as a percent of actual size
  assert.equal(zoomPercent(1, 0.43), 43);
  // a bad ratio falls back to 1
  assert.equal(zoomForPercent(150, 0), 1.5);
  assert.equal(zoomForPercent(150, Number.NaN), 1.5);
});

test("steps land on round stops", () => {
  assert.equal(steppedPercent(100, 1), 110);
  assert.equal(steppedPercent(100, -1), 90);
  assert.equal(steppedPercent(43, 1), 50);
  assert.equal(steppedPercent(43, -1), 33);
  assert.equal(steppedPercent(100.3, 1), 110);
  assert.equal(steppedPercent(99.7, -1), 90);
  assert.equal(steppedPercent(800, 1), 800);
  assert.equal(steppedPercent(10, -1), 10);
  assert.equal(steppedPercent(5, -1), ZOOM_STEPS[0]);
});

test("fit detection", () => {
  assert.ok(isFitZoom(1));
  assert.ok(isFitZoom(1.004));
  assert.ok(!isFitZoom(1.25));
});
