# Angle-Independent 3D Link Glow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make selected 3D link glow wrap radially around the existing link and arrow from every camera angle, without changing the arrow shape or 2D rendering.

**Architecture:** Replace the camera-facing ribbon in `LinkShaft` with a 24-segment radial shell around each sampled path. Store the shell's radial normals and core-radius ratios, then shade them with the node-style silhouette falloff in `glow-material.ts`. Use parallel-transport frames on curved paths and independent frames for dashed segments. Derive the spread cap from reference-scaled 3D path length so along-link views do not collapse it.

**Tech Stack:** TypeScript, Three.js, Vitest, existing Canvas example.

**Spec:** `docs/superpowers/specs/2026-12-15-angle-independent-3d-link-glow-design.md`

## Global Constraints

- Keep the existing 3D arrow shape.
- Preserve node-over-link occlusion and existing link render layers.
- Do not change 2D rendering or node glow.
- Preserve existing glow color, opacity, 10% reference-length spread limit, link endpoints, and arrow dimensions.
- Cover solid and dashed links, including curved paths.

## Review Focus

- Camera parallel to the link: radial coverage remains non-degenerate; test orthographic along-link view in `preserves selected-link glow spread when the camera looks along the link`.
- Camera rotation: shell geometry stays fixed as the camera rotates; replace camera-plane assertions with an equal-zoom face-on/side-on/along-link comparison.
- Foreshortened path: the spread limit stays at or below 10% of reference-scaled 3D path length when projected length approaches zero; assert this in the along-link spread test.
- Curved path frame transport: neighboring cross-sections do not flip; test `wraps curved and dashed link glow around each radial cross-section`.
- Dashed segment boundaries: every dash has radial coverage without connecting across gaps; retain the two-component assertion in `wraps curved and dashed link glow around each radial cross-section`.
- Target node overlap: glow remains depth-tested and under node bodies; retain the render-layer integration assertion in `canvas-dimension.test.ts`.

---

### Task 1: Replace the camera-facing link halo with radial geometry

**Files:**

- Modify: `web-components/canvas/src/link-shaft.ts`
- Modify: `web-components/canvas/src/glow-material.ts`
- Test: `web-components/canvas/tests/link-shaft.test.ts`
- Test: `web-components/canvas/tests/canvas-dimension.test.ts`

**Interfaces:**

- Consumes: `LinkShaft.update(...)`, current `RibbonPath` endpoint/radius data, and existing glow material.
- Produces: private radial glow geometry generation in `LinkShaft`; no public API changes.

- [x] **Step 1: Finish radial-shell regression coverage**

The four new radial-shell regressions are already present in `link-shaft.test.ts`. Update them only as needed for the shell representation. Keep assertions that cover all circumferential sectors on the shaft and arrow, view-independent non-zero spread, curved and dashed coverage, and exactly two disconnected components for two dash segments. Replace tests whose expected behavior is a camera-facing plane (including the old camera-plane and camera-facing spread assertions) with equal-zoom camera-angle independence checks. Keep endpoint and render-order assertions.

- [x] **Step 2: Run the focused tests and verify they fail for the current ribbon**

Run from `web-components/canvas`: `npm test -- tests/link-shaft.test.ts tests/canvas-dimension.test.ts`

Expected: radial-shell regressions fail against the current camera-facing ribbon; unaffected endpoint and ordering assertions pass.

- [x] **Step 3: Implement radial geometry in `LinkShaft`**

Generate a 24-segment circumferential shell at each path sample with radii from the existing core radius to core-radius-plus-spread. Store radial normals and per-vertex core-radius ratios. Update `createLinkGlowMaterial` to use the node-style facing/silhouette falloff against those normals, preserving glow color, opacity, depth testing, and core masking. Parallel-transport the circumferential frame along each continuous curved path and initialize it independently for every dashed segment. Keep cap extension tangent-aligned and preserve endpoints, dash gaps, and `renderOrder`. Remove camera direction from shell orientation. Keep the 10% reference-length cap, but derive it from sampled 3D path length; camera distance may still adjust world-space spread.

- [x] **Step 4: Run focused tests and verify they pass**

Run from `web-components/canvas`: `npm test -- tests/link-shaft.test.ts tests/canvas-dimension.test.ts`

Expected: all assertions pass, including radial normals and coverage, angle-independent spread, curves, dashes, endpoint placement, and link-glow-before-node ordering.

- [x] **Step 5: Validate the two-node, one-link example at multiple camera angles**

The Canvas example's remote 3D imports failed with `ERR_ABORTED`, so a temporary local WebGL harness instantiated `LinkShaft` with a two-node link at side-on and near-along views. The radial shell, arrow tip, and target-node occlusion rendered; the exact along-link case remains covered by the geometry regression test.

- [x] **Step 6: Run package verification**

Run from `web-components/canvas`:

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

Expected: all tests pass, typecheck/lint exit successfully, and the package builds.

- [x] **Step 7: Commit the implementation**

```bash
git add web-components/canvas/src/link-shaft.ts \
  web-components/canvas/src/glow-material.ts \
  web-components/canvas/tests/link-shaft.test.ts \
  web-components/canvas/tests/canvas-dimension.test.ts \
  docs/superpowers/specs/2026-12-15-angle-independent-3d-link-glow-design.md \
  docs/superpowers/plans/2026-12-15-angle-independent-3d-link-glow.md
git commit -m "fix(canvas): wrap 3d link glow around all sides"
```
