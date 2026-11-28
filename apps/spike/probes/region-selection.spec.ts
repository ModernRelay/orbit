/** Pin the Cosmos 3.6 selection-mode seam used to preserve Orbit's earlier behavior. */
import { test, expect } from '@playwright/test';
import { openWorkbench } from './util';
import { recordProbe } from './record';

test('region-selection: center polygon queries preserve footprint rectangle culling', async ({ page }) => {
  await openWorkbench(page);
  const result = await page.evaluate(async () => {
    const s = window.__spike;
    await s.init({
      enableSimulation: false, fitViewOnInit: false, rescalePositions: false,
      scalePointsOnZoom: false, pointDefaultSize: 30,
    });
    const g = s.graph;
    if (!g) throw new Error('graph missing');
    g.setPointPositions(Float32Array.of(100, 100), true);
    g.render(0, 0);
    g.setZoomTransformByPointPositions(Float32Array.of(100, 100), 0, 1);
    await s.sampleNextFrame([]);
    const [x, y] = s.spaceToScreen(0);
    // A small strip crossing the point's footprint, entirely beside its center.
    const corners: [[number, number], [number, number]] = [[x + 2, y - 2], [x + 4, y + 2]];
    const polygon: [number, number][] = [corners[0], [x + 4, y - 2], corners[1], [x + 2, y + 2]];
    const before = g.findPointsInRect(corners);
    const previousMode = g.config.pointSelectionMode;
    let selected: number[];
    try {
      g.setConfigPartial({ pointSelectionMode: 'center' });
      selected = g.findPointsInPolygon(polygon);
    } finally {
      g.setConfigPartial({ pointSelectionMode: previousMode });
    }
    return {
      defaultMode: previousMode, selected,
      rectangleBefore: before, rectangleAfter: g.findPointsInRect(corners),
      touchPolygon: g.findPointsInPolygon(polygon),
    };
  });
  const expected = {
    defaultMode: 'touch', selected: [], rectangleBefore: [0], rectangleAfter: [0], touchPolygon: [0],
  };
  recordProbe({
    capability: 'region-selection',
    expected: 'Center-mode polygon selection excludes a boundary-only footprint; rectangle culling retains it before and after restoring touch mode.',
    observed: result,
    pass: JSON.stringify(result) === JSON.stringify(expected),
  });
  expect(result).toEqual(expected);
});
