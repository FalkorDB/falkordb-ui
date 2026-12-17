# 2D-to-3D Glow Size Calibration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Increase the apparent 2D glow size to approach the unchanged 3D glow at the example's default view and 1.43x zoom.

**Architecture:** Keep the existing 2D single-shadow rendering path and adjust only the shared screen-space blur calibration in `canvas-utils.ts`. Derive the new calibration from rendered 2D and 3D halo extents at the reference zoom; preserve zoom proportionality.

**Tech Stack:** TypeScript, Vitest with jsdom, Canvas example.

**Spec:** `docs/superpowers/specs/2026-12-02-2d-3d-glow-size-calibration-design.md`

## Global Constraints

- Keep the 3D glow settings and shader unchanged.
- Keep each 2D glow as one `shadowBlur`; change only its calibration.
- Treat parity as a reference-view target: 3D glow size remains perspective-dependent, while 2D blur is screen-space.

## Review Focus

- 2D blur stays proportional when zoom is 0.5, 1, or 1.43 — pin each zoom in the conversion test.
- Zero spread or opacity still draws no glow — retain existing selected-node and selected-link regression tests.
- Node, link shaft, and arrow continue to use the same calibration — retain existing node and link rendering assertions.
- The 3D glow remains unchanged — inspect the final task diff and compare the example at the reference view.
- The single-shadow rendering path remains intact — retain the test that rejects concentric node glow rings.

---

### Task 1: Calibrate 2D Glow Size

**Files:**

- Modify: `web-components/canvas/src/canvas-utils.ts`
- Test: `web-components/canvas/tests/canvas-rendering.test.ts`

**Interfaces:**

- Consumes: `get2DGlowBlur(legacySpread: number, zoom: number): number`
- Produces: the same helper and signature, using the measured calibration factor instead of `0.87`

- [ ] **Step 1: Measure the current rendered halo extents**

Use the running example with the same selected node and glow settings in 2D
and 3D at the default 1.43x zoom. Record the visible halo widths in screen
pixels and calculate the 2D calibration as:

`new calibration = 0.87 * (3D halo width / current 2D halo width)`

Expected: a numeric calibration that brings the 2D halo close to the 3D halo
at the reference view; do not change 3D values to force a match.

No before/after pixel measurements were recorded for this task, so the
calibration cannot be described as visually measured.

- [ ] **Step 2: Update the conversion test with the measured calibration**

In `describe("2D glow blur conversion")`, assert the measured calibration
against zoom values `0.5`, `1`, and `1.43`; retain the existing linear zoom
relationship. Update the existing node, link, and expansion assertions that
currently encode `0.87` to use the measured value.

- [x] **Step 3: Run the focused test and verify it fails**

Run: `npm --prefix web-components/canvas test -- tests/canvas-rendering.test.ts`

Expected: FAIL because the implementation still uses the old `0.87` factor.

- [ ] **Step 4: Apply the measured calibration**

In `web-components/canvas/src/canvas-utils.ts`, replace
`TWO_D_GLOW_BLUR_CALIBRATION = 0.87` with the measured calibration from Step 1.
Do not modify the 3D shader, geometry, or configuration.

- [ ] **Step 5: Run Canvas verification**

Run:

- `npm --prefix web-components/canvas test -- tests/canvas-rendering.test.ts`
- `npm --prefix web-components/canvas run typecheck`
- `npm --prefix web-components/canvas run lint`
- `npm --prefix web-components/canvas run build`

Expected: all commands pass; the example's 2D halo is closer in apparent size
to 3D at 1.43x, while 2D remains one shadow and 3D remains unchanged.

Verification note: automated checks passed. The browser served the current
worktree, but the live cross-dimension comparison could not be confirmed:
switching to 3D triggered aborted `esm.sh` module requests, and the resulting
browser capture was not reliable evidence of the rendered halo size. Keep the
measurement and calibration steps unchecked until rendered pixel extents are
recorded.

- [ ] **Step 6: Commit the task files**

```bash
git add docs/superpowers/specs/2026-12-02-2d-3d-glow-size-calibration-design.md \
  docs/superpowers/plans/2026-12-02-2d-3d-glow-size-calibration.md \
  web-components/canvas/src/canvas-utils.ts \
  web-components/canvas/tests/canvas-rendering.test.ts
git commit -m "fix(canvas): calibrate 2D glow size against 3D"
```
