# Extreme Glow Response Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bound far-zoom node halos, prevent short 2D links from becoming diamond-shaped, and keep 3D straight-link glow width even through depth changes.

**Architecture:** Add a shared node-halo zoom response capped at 2x, applying it in both renderers while keeping 2D and 3D culling conservative for the maximum halo. Limit 2D link spread to 10% of its drawable path length, and sample straight 3D glow ribbons at 17 points so perspective-facing widths are updated through the path.

**Tech Stack:** TypeScript, Three.js, Canvas 2D, Vitest.

**Spec:** [2026-12-09-extreme-glow-response-design.md](../specs/2026-12-09-extreme-glow-response-design.md)

## Global Constraints

- In both renderers, smoothly increase selected-node glow spread as the view zooms out, capped at 2x the current spread.
- Limit 2D selected-link spread relative to its projected drawable length, using the first supplied screenshot as the maximum acceptable silhouette.
- Keep projected 3D link-glow spread consistent along depth-varying straight links, including their middle sections.
- Preserve node bodies, expansion glow, normal-zoom link appearance, and public configuration.
- Do not add a new public tuning option or a persistent debug mode.

## Review Focus

- Reference and close zoom must not enlarge node halos; verify response is 1x at reference and never exceeds 2x in the renderer tests.
- Non-default node sizes must keep their normalized halo/body ratio while the far-zoom multiplier is applied; cover both renderers.
- Very short and zero-length 2D links must keep finite geometry and must not exceed the path-relative spread cap; test the rendered low-zoom link.
- A 3D straight link with endpoints at different camera depths must retain even projected width at endpoints and interior samples; test at far zoom.
- The maximum 3D node halo must remain inside frustum-culling bounds; test culling at the 2x spread.

---

### Task 1: Bound far-zoom node halos

**Files:**

- Modify: `web-components/canvas/src/canvas-utils.ts`
- Modify: `web-components/canvas/src/three-d-glow-utils.ts`
- Modify: `web-components/canvas/src/canvas.ts`
- Modify: `web-components/canvas/src/canvas-3d.ts`
- Test: `web-components/canvas/tests/canvas-rendering.test.ts`
- Test: `web-components/canvas/tests/canvas-dimension.test.ts`
- Test: `web-components/canvas/tests/canvas-viewport-culling.test.ts`

**Interfaces:**

- Produce `getSelectedNodeGlowZoomResponse(zoomRatio: number, exponent: number): number` in `canvas-utils.ts`; clamp its result to `[1, 2]`.
- Produce `getThreeDPixelsPerWorldUnit(camera: THREE.Camera, worldPoint: THREE.Vector3, viewportHeight: number, viewPoint: THREE.Vector3): number` in `three-d-glow-utils.ts`; reuse it in the existing 3D link-spread helper.
- In 2D, pass `selectedGlowSpread * response` to `getSelectedNodeOutlineRadius`, where `zoomRatio = SELECTED_LINK_GLOW_REFERENCE_ZOOM / globalScale` and the existing 2D exponent is used.
- In 3D, update the selected halo in its `onBeforeRender` callback using local camera pixel density, `zoomRatio = THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT / pixelsPerWorldUnit`, and the existing 3D exponent.
- In both renderers' culling, use `getSelectedNodeOutlineRadius(node.size, selectedGlowSpread * 2, selectedGlowOpacity)` as the selected-halo bound.

- [ ] **Step 1: Add failing 2D node-halo zoom coverage** in `canvas-rendering.test.ts`; assert reference response 1x, far-zoom response 2x, close response 1x, and unchanged node-body size for both default and doubled node sizes.
- [ ] **Step 2: Run the focused 2D node-halo test and confirm it fails** because node spread currently does not respond to zoom.

Run: `npm --prefix web-components/canvas test -- tests/canvas-rendering.test.ts -t "selected-node halo far-zoom cap"`
Expected: FAIL because the far-zoom halo does not grow to 2x.

- [ ] **Step 3: Add failing 3D node-halo coverage** in `canvas-dimension.test.ts`; invoke the selected glow’s render callback with perspective cameras at reference, far, and close views, and assert the 1x/2x/1x spread response, unchanged body size, and stable normalized spread for a non-default node size.
- [ ] **Step 4: Add failing culling coverage** in `canvas-viewport-culling.test.ts` asserting selected nodes whose maximum 2x halo intersects the view are not culled in either renderer.
- [ ] **Step 5: Implement the bounded response helper, shared pixel-density helper, renderer updates, and maximum culling bound.** Leave expansion glow sizing unchanged.
- [ ] **Step 6: Run focused 2D/3D halo and culling tests and confirm they pass.**

Run: `npm --prefix web-components/canvas test -- tests/canvas-rendering.test.ts tests/canvas-dimension.test.ts tests/canvas-viewport-culling.test.ts -t "selected-node halo far-zoom cap|selected 3D node halo|selected node halo culling"`
Expected: PASS with no change to node bodies or expansion glow.

- [ ] **Step 7: Commit the node-halo implementation and tests.**

### Task 2: Limit 2D link glow by path length

**Files:**

- Modify: `web-components/canvas/src/canvas.ts`
- Modify: `web-components/canvas/README.md`
- Test: `web-components/canvas/tests/canvas-rendering.test.ts`

**Interfaces:**

- Keep the existing zoom response helper and `getTwoDSelectedLinkGlowSpread`; add the visible drawable path length as an input to the spread calculation.
- Cap the effective 2D spread at `0.1 * drawablePathLength` in graph units. This is equivalent to a maximum spread diameter of 20% of the projected path length.
- Apply the same capped spread to the shaft and arrow; keep the 3D configured link spread unchanged.

- [ ] **Step 1: Add a failing rendered 2D regression** in `canvas-rendering.test.ts` for a short link at far zoom; measure the outer halo and assert its spread is at most 10% of the drawable path length while the first screenshot’s wider, ordinary link remains unchanged.
- [ ] **Step 2: Run the focused test and confirm it fails** because the current response cap does not account for path length.

Run: `npm --prefix web-components/canvas test -- tests/canvas-rendering.test.ts -t "limits low-zoom 2D selected-link glow relative to drawable length"`
Expected: FAIL because a short path receives the same screen-space spread as a long path.

- [ ] **Step 3: Implement drawable-path length measurement and the 10% spread cap** for both selected-link shaft and arrow glow.
- [ ] **Step 4: Update the Canvas README** to describe the 2D path-relative bound and the separate node far-zoom cap; retain the existing 3D link response description.
- [ ] **Step 5: Run the low-zoom cap, curved-link, arrow, and normal-zoom selected-link tests.**

Run: `npm --prefix web-components/canvas test -- tests/canvas-rendering.test.ts -t "selected-link|link glow|arrow"`
Expected: PASS; short links stay rounded rather than diamond-shaped, and ordinary link glow is unchanged.

- [ ] **Step 6: Commit the 2D link cap, documentation, and tests.**

### Task 3: Preserve 3D straight-link glow through depth

**Files:**

- Modify: `web-components/canvas/src/link-shaft.ts`
- Test: `web-components/canvas/tests/link-shaft.test.ts`

**Interfaces:**

- Keep camera-specific spread correction in `updateRibbonPositions`.
- Sample straight shaft glow paths at 17 points instead of two; keep curved paths at 31 points and preserve arrow sampling.

- [ ] **Step 1: Add a failing 3D regression** in `link-shaft.test.ts` for a straight link angled through different camera depths at far zoom; assert projected halo spread at the near end, middle, and far end differs by no more than 5%.
- [ ] **Step 2: Run the focused test and confirm it fails** with the existing two-vertex straight ribbon.

Run: `npm --prefix web-components/canvas test -- tests/link-shaft.test.ts -t "depth-varying straight link"`
Expected: FAIL because the projected middle width narrows relative to endpoint width.

- [ ] **Step 3: Use 17 samples for straight shaft glow geometry** in both path updates and solid glow construction. Do not change link-body geometry, caps, or the arrow.
- [ ] **Step 4: Run the depth-varying regression, existing perspective/orthographic spread tests, and camera-plane finiteness test.**

Run: `npm --prefix web-components/canvas test -- tests/link-shaft.test.ts -t "depth-varying straight link|projected shaft and arrow spread|camera plane"`
Expected: PASS with even interior width and unchanged geometry reuse.

- [ ] **Step 5: Commit the 3D ribbon sampling and tests.**

### Task 4: Verify and update PR #45

**Files:**

- No additional source files.

- [ ] **Step 1: Run the complete Canvas test suite.**

Run: `npm --prefix web-components/canvas test`
Expected: all Canvas tests pass.

- [ ] **Step 2: Run typecheck, lint, build, and whitespace validation.**

Run: `npm --prefix web-components/canvas run typecheck && npm --prefix web-components/canvas run lint && npm --prefix web-components/canvas run build && git diff --check origin/main...HEAD`
Expected: all commands exit 0.

- [ ] **Step 3: Push the tested commits to PR #45 and report its CI state.** Do not merge the PR or publish a release.
