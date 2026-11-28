# @modernrelay/orbit-engine-cosmos

Cosmos engine adapter for Orbit.

## Tested engine range

This adapter is developed and probed against exactly **`@cosmos.gl/graph@3.6.1`**
(exact pin, no range). In the repository, `pnpm cosmos:pin-check` verifies that
the adapter and `apps/spike` declare the same exact version. Any pin bump must
update both manifests, pass that check and `pnpm probe:node`, then be exercised
locally with the headful `pnpm probe` suite on a real GPU before the new version
is considered supported. The 3.5.1 → 3.6.1 bump passed all three Node probes
and all eleven headful probe tests on 2026-11-28. The 3.4.0 → 3.5.0 bump
passed all three Node probes
and all ten headful GPU probe tests on 2026-10-07. The earlier 3.3.0 → 3.4.0
bump introduced upstream on-demand rendering and made the quiescence probe pass.

Node.js **22 or newer** is required. Cosmos 3.6.1 declares its four Luma 9.3
packages as peers; the adapter supplies `@luma.gl/core`, `@luma.gl/engine`,
`@luma.gl/shadertools` and `@luma.gl/webgl` as dependencies in that compatible
minor line. Luma 9.4 is outside those peer ranges; all four packages stay on
the latest compatible 9.3.6 release.

Cosmos 3.6 removes the simulation's `spaceSize` boundary: positions may now
extend beyond that square, and `fitView` frames the live points. The legacy
option still determines the origin and Orbit's seed ring; non-default values
produce an upstream deprecation warning. Repulsion sampling adapts to the
layout and collision no longer fades with alpha by default, so force layouts
can settle differently. See the [upstream 3.6 release notes](https://github.com/cosmosgl/graph/releases/tag/v3.6.0).

## Capability profile

Node-verifiable facts (measured by `pnpm probe:node`, re-checked in CI):

| Capability | Value | Basis |
| --- | --- | --- |
| `rangeUpdates` | `[]` | The adapter uses full-array setters for its atomic `EngineCommit` buffer channels. Cosmos 3.5 also exposes sparse live-position writes (`setPointPosition`, `setPointPositionsByIndices`) and a per-index pin toggle (`setPinnedPoint`); these are not wired as Orbit range channels. The Node probe inventories both surfaces. |
| `postDrawFrames` | `false` | The `config.d.ts` callback inventory has no draw/render-phase hook — only simulation (`onSimulationTick/Start/End/Pause/Unpause`), transition, zoom, drag and pointer callbacks. Post-draw work must be scheduled externally. Since v0.13 this is a REAL `EngineCapabilities` field, not just prose. |
| `idleFrames` | `'stops'` | cosmos ≥3.4 on-demand rendering idle-stops the engine loop, and the adapter's gated activity clock stops with it — measured 0 idle frames and 0 rAF registrations per 750 ms at rest by the quiescence probe below. |
| `node-import-safe` | `true` | `await import('@cosmos.gl/graph')` succeeds in plain Node (module scope guards `typeof window`), so SSR and test imports never crash. |

GPU-probed capabilities (re-measured 2026-11-28 on Cosmos 3.6.1, Apple M5 Pro,
ANGLE Metal, headful Chromium 159.0.8154.6). These are semantic checks; the single-run
readback timings are diagnostic, not a qualified performance comparison:

| Capability | Result | Finding |
| --- | --- | --- |
| `atomic-commit` | ✅ pass | Multi-channel commit (positions+colors+links) applied mid-simulation shows zero mixed frames — a monotonic A→B switch one frame after commit. Visibly atomic commits are real. |
| `point-picking` | ✅ pass | `onPointClick` delivers the exact index at `spaceToScreenPosition` coords; misses report `undefined`. |
| `link-picking` | ✅ pass | Native `onLinkClick`/`onLinkMouseOver` deliver correct link indices; ~4 px perpendicular tolerance on a 2 px link. **Flipped:** the adapter now reports `capabilities.linkPicking: true` and wires `onLinkClick`/`onLinkMouseOver`/`onLinkMouseOut` to the host events, backed by the headful probe. |
| `nan-tombstones` | ✅ pass | NaN'd points escape hit-testing, incident links vanish, `fitView` ignores tombstoned slots. |
| `native-pinning` | ✅ pass | `setPinnedPoints` excludes points from force integration; `[]`/repeat calls are idempotent. |
| `tracked-positions` | ✅ semantics; ⚠️ timing diagnostic | Packing order and last-call-replaces semantics pass. The diagnostic run exceeded the probe's synchronous readback budget; no new performance claim is made without repeated, variance-qualified runs. Orbit now uses the asynchronous full-position snapshot API for its bounded shared overlay cache; this does not change the synchronous tracked-map probe result. |
| `position-snapshots` | ✅ pass | Synchronous and asynchronous `Float32Array` reads preserve NaN tombstones and remain independent across caller mutations, subsequent reads and roster replacement. |
| `region-selection` | ✅ pass | A center-mode polygon excludes a node whose footprint alone overlaps; rectangle culling includes it both before and after restoring `touch` mode. |
| `quiescence` | ✅ pass | On-demand rendering: 0 idle frames AND 0 rAF registrations per 750 ms at rest. Picking remains live at rest, drag release renders its final frame, and a `render()` + same-tick capture reads valid pixels (the stale-wake micro-cases). |
| `context-loss` | ⚠️ fail (by design) | `lost`/`restored` events surface, but no combination of buffer/config replay revives rendering after `restoreContext()` — only a full `Graph` destroy + re-create recovers. This validates the adapter's recreate-on-restore protocol: `CosmosEngine` rebuilds the Graph in the same container and the core replays the scene. |

## Interaction surface

The `fitView({ maxZoom })` clamp uses the same position snapshot as native
Cosmos fitting: destination positions during a position transition, live GPU
positions otherwise. This uses the exact-pin 3.6.1 runtime helper
`getFitViewPositions` (private in its TypeScript declaration), with shrinking
and expanding transitions covered by the demo's real-engine regression suite.

Coordinate-space facts verified against the exact-pin dist (see the
`CosmosEngine.ts` module header for the exact evidence):

- `pointsInPolygon(screenPolygon)` — cosmos' `findPointsInPolygon` takes
  **screen** coordinates (0 to canvas width/height per its d.ts), so the
  host's screen polygon passes through without conversion.
  Orbit preserves center-based polygon selection by temporarily selecting
  Cosmos' `center` mode for that synchronous query, then restoring its prior
  mode, including on failure. Rectangle queries used for label culling keep
  footprint overlap and never change config. An explicit
  `initialConfig.pointSelectionMode` applies to both query shapes. Cosmos 3.6
  uses actual circle/square footprints in `touch` mode, so a rectangle corner
  that intersects only a circle's bounding box no longer includes that point.
- `onDragEnd(index, x, y)` reports **space** coordinates: cosmos' drag shader
  pins the dragged point to the mouse's space position every frame, so
  `screenToSpacePosition([event.x, event.y])` at drag end is the point's exact
  final position (O(1), no GPU readback).
- Native dragging is on by default (`CosmosEngineOptions.enableDrag`
  overrides); setting any `onLink*` callback is what enables cosmos' native
  link hit-testing.
- `setPinnedIndices` maps to `setPinnedPoints` (full-set replace; `null`/`[]`
  unpin all). Re-applying pins after context-loss recovery is core-owned.

`getPositions()` uses Cosmos' `getPointPositionsArray()` without an
output buffer, which returns a fresh `Float32Array` snapshot. This removes
the intermediate boxed `number[]` and conversion back to `Float32Array`.
Callers may overlay pinned coordinates without changing subsequent reads;
later reads and roster updates leave earlier snapshots intact, and NaN
tombstones remain NaN. The `position-snapshots` GPU probe checks that ownership
contract against the real engine. Event-time reads remain synchronous.

`getPositionsAsync()` uses Cosmos 3.6.1's `getPointPositionsAsync()` without
an output buffer and discards copies from a retired Graph or lost context.
Core shares these snapshots between labels and the minimap. Scenes of at most
10,000 nodes use async copies at most 10 Hz with labels enabled (2 Hz for an
overview-only consumer), with one copy in flight while the simulation runs.
Larger scenes retain the existing 2 Hz synchronous read path: repeated local
L-tier profiling found the async staging/copy path added frame-time overhead,
even at 2 Hz. The node threshold is a conservative readback budget, not a
claim that the async path is faster on every smaller graph or GPU.
Core checks the mount session, scene,
desired/applied render revision, pins and position generation before admission;
settle/drag/pause snapshots supersede older copies. Engines without the async
method retain the bounded 2 Hz synchronous fallback. No sampling loop runs at
rest, and no additional rAF scheduler is introduced. This is a cadence bound,
not a measured frame-rate improvement; full readback still transfers O(n)
positions and the CPU minimap raster remains O(n).

The [2026-10-24 L-tier comparison](./benchmarks/position-cache-2026-10-24.json)
records Cosmos 3.5.1 with three headful runs per variant on Apple M5 Pro /
Chromium 156; it is historical evidence, not a 3.6.1 performance claim. The
final policy measured 42.11 ms frame p95 (1.0% CV), versus 41.81 ms on the
previous commit; **both fail the existing 33 ms budget**. Async full-buffer
reads at 10 Hz measured 56.56 ms, so that policy was rejected for large scenes.
The final run recorded zero idle rAF registrations in all three parked windows.

## Overlay & toolbar surface

| Capability | Behavior | Basis / degradation |
| --- | --- | --- |
| `onFrame` GATED activity clock | The adapter owns the single `requestAnimationFrame` loop, GATED to match cosmos ≥3.4's on-demand rendering: it free-runs only under a held run reason (sim hot, drag gesture, cosmos transition) and otherwise burns a one-shot tick budget that every visual write re-arms (commits, highlight/focus/pin setters, camera moves, hover; animated camera moves self-sustain via per-step `onZoom` bursts). Every reason release grants ONE trailing tick (the final GPU write lands after the current draw pass). Stopped on context loss/`destroy()`, re-armed on recovery; the callback is skipped while `document.hidden`. **At rest: zero rAF registrations** (`idleFrames: 'stops'`). | **Documented degradation:** cosmos still exposes no draw/render-phase hook (`postDrawFrames: false`), so this is an *activity* clock, not a post-draw hook — DOM overlays may lag the canvas by one frame. Reported once at mount via `engine:overlay-activity-clock`; `showFPSMonitor` via the config escape hatch keeps cosmos rendering and is diagnosed once (`engine:fps-monitor-defeats-quiescence`). |
| `onContextMenu` | cosmos' unified `onContextMenu(index \| undefined, pos, event)` config callback → host `onContextMenu(index \| null, [containerX, containerY])` (container-relative CSS px from the event's `clientX/Y`). Covers desktop right-click and touch long-press (cosmos synthesizes the latter). The native event is `preventDefault`-ed only when the host registered `onContextMenu` (Orbit's core always does — it owns the typed `contextMenu` event). | Only the unified callback is wired: the per-target `onPointContextMenu`/`onLinkContextMenu`/`onBackgroundContextMenu` callbacks fire *additionally* for the same gesture and would double-report. A context menu over a link arrives with `index === undefined` and is reported as background. |
| `pointsInRect(screenRect)` | `[x0, y0, x1, y1]` → cosmos `findPointsInRect([[left, top], [right, bottom]])` (corners normalized to min/max so any opposite-corner pair works). Lifecycle-guarded: `[]` pre-mount / while lost / after destroy. | Same **screen** coordinate space as `findPointsInPolygon` (0 to canvas width/height per the exact-pin d.ts; Cosmos also normalizes reversed corners) — no conversion. |
| `captureScreenshot()` | Resolves a PNG `Blob` of the current frame, or `null` when unsupported, not ready, lost, or on any capture failure. | The same-tick capture method (`apps/spike/src/instrument.ts`): cosmos renders with a non-preserved drawing buffer, so the WebGL canvas is only readable via a synchronous `drawImage` onto an offscreen 2D canvas inside the same rAF tick. Under on-demand rendering an idle scene draws nothing (blank buffer), so the adapter first calls `graph.render()` — a visual mutator that schedules the frame the capture rAF then samples. |

## Styling channels

Facts verified against the exact-pin 3.6.1 dist typings (`config.d.ts` / `index.d.ts`):

| Capability | Value | Mechanism / basis |
| --- | --- | --- |
| `edgeArrows` | `true` | Commit `config.linkArrows` maps to cosmos' `linkDefaultArrows` config key (config.d.ts, default `false`) via `setConfigPartial` — instanced arrowheads toggle atomically within the commit's single `render()`. No per-link `setLinkArrows(boolean[])` buffer is used (Orbit's toggle is scene-wide). |
| `pointImages` | `true` | cosmos 3.6.1 exposes `setImageData(ImageData[])` + `setPointImageIndices(Float32Array)` (index.d.ts). The adapter maintains a slot→`ImageData` mirror of the atlas: commit upserts transcode each `ImageBitmap` through an offscreen 2D canvas (`drawImage` + `getImageData`), `removeSlots` blanks entries with a 1×1 transparent `ImageData` (slot indices stay stable), and any atlas change re-uploads the FULL array (cosmos has no partial image update — consistent with `rangeUpdates: []`). The mirror is CPU-side, so it survives context loss; post-restore atlas commits re-upload everything to the fresh graph. **Degradation:** where no 2D context exists (jsdom without its optional canvas backend), the image channel no-ops — never throws — and reports the `engine:image-channel-unavailable` warning diagnostic exactly once. |
| `renderLinks` toggle | config-only | cosmos 3.6.1 has a first-class `renderLinks: boolean` config key (config.d.ts, default `true`), so commit `config.renderLinks` is a pure `setConfigPartial` toggle — **zero buffer setters**, no `linkOpacity` workaround, no link-buffer rebuild. |
| Theme default colors | config-only | Commit `config.defaultPointColor`/`config.defaultLinkColor` map to cosmos' `pointDefaultColor`/`linkDefaultColor` config keys (CSS color strings accepted natively). |

While pre-mount, context-lost, or terminally failed, resources fold into the
pending-commit per-channel merge like every other channel: image upserts union
per slot (latest bitmap wins; a later remove drops an earlier pending upsert of
the same slot), and the latest `pointImageIndex` replaces wholesale.

## Cluster force

| Capability | Value | Mechanism / basis |
| --- | --- | --- |
| `clusterForce` | `true` | **Dist investigation (3.6.1, the exact pin):** `dist/index.d.ts` exposes `setPointClusters((number \| undefined)[])`, `setClusterPositions((number \| undefined)[])`, `setPointClusterStrength(Float32Array)` and `getClusterPositions()`; `dist/config.d.ts` exposes the `simulationCluster` coefficient (default `0.1`); `dist/modules/Clusters/index.d.ts` is the GPU module implementing it (centermass FBO + force application pass). The capability is therefore declared honestly, not faked. **Evidence class: Node-verifiable (dist typing scan), like `rangeUpdates`/`postDrawFrames` — the API surface is present and wired, but the visible force behavior still requires a headful probe (see the GPU evidence policy below).** |

Contract mapping applied inside the single atomic commit (staged after the
roster, before the one `render()`):

- `config.cluster.pointClusters` (`Float32Array`, **NaN = unclustered**) →
  `setPointClusters`, converting NaN to cosmos' documented `undefined`
  ("does not belong to any cluster and will not be affected by cluster
  forces").
- `config.cluster.centers` (`[x0,y0,x1,y1,…]`) → `setClusterPositions`; a
  non-finite entry becomes `undefined`, which cosmos documents as "position
  not defined → use centermass positioning instead".
- `config.cluster.strength` → the **scene-wide** `simulationCluster` config
  key via `setConfigPartial`, not the per-point `setPointClusterStrength`
  buffer (Orbit's strength is scene-wide by contract; the per-point buffer is
  available for a future per-node strength channel).
- `config.cluster: null` (the D2 explicit clear) → an all-`undefined`
  membership array of the **current roster length** plus empty cluster
  positions, so the mapping length never lags the roster (I2).

## Camera surface

| Capability | Behavior | Basis / formula |
| --- | --- | --- |
| `setViewport({x, y, zoom})` — **real pan** | Centers space point `(x, y)` at exactly the requested (or current) zoom in one call; a follow-up `getViewport()` returns the same `{x, y, zoom}` (modulo cosmos' d3 `scaleExtent` clamp). A missing `x` or `y` is filled from the current viewport; zoom-only calls keep the `setZoomLevel` path (d3 `scaleTo` preserves the center). Instant unless `durationMs` is given. | The adapter retains `setZoomTransformByPointPositions(positions, duration, scale, padding)`, which gives an exact center+zoom when `scale` is explicit — verified originally in the 3.4.0 dist (`zoomInstance.getTransform`): `store.scaleX/scaleY` are linear slope-±1 space→screen maps, a single-point bbox is widened ±0.5 *symmetrically* (center preserved), and an explicit `scale` bypasses the fit math and `padding` entirely, yielding `translate(w/2 − scaleX(x)·k, h/2 − scaleY(y)·k).scale(k)` with `k = scale`. The adapter calls `setZoomTransformByPointPositions(Float32Array.of(x, y), durationMs ?? 0, zoom ?? getZoomLevel())`. |
| viewport restore | Context-loss recovery now restores the full camera: the core replays the last stored `{x, y, zoom}` through `setViewport` after the scene commit, and the pan lands (previously only `zoom` was honored). | Supersedes the earlier zoom-only restore behavior. |

## GPU evidence policy

GPU probe records are produced locally by running the probe suite headful on a
real GPU (`pnpm probe`, which sets `PROBE_HEADFUL=1`; set `PROBE_GPU` to
describe the hardware). CI verifies the exact dependency pins with
`pnpm cosmos:pin-check` and re-runs the Node-safe probes
(`pnpm probe:node`); it never produces GPU evidence. Results rendered through
SwiftShader or any other software rasterizer are not accepted as GPU evidence.
Headless runs are permitted solely as a harness smoke test and their records
must not be committed.
