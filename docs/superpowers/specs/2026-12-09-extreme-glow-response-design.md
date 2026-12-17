# Extreme Glow Response

## Intent

Keep selected node halos visible when zoomed far out without letting them
expand without limit, prevent short 2D links from becoming diamond-shaped, and
keep 3D link glow width even through the middle of depth-varying straight links.

## Goals and non-goals

- In both renderers, smoothly increase selected-node glow spread as the view
  zooms out, capped at 2x the current spread.
- Limit 2D selected-link spread relative to its projected drawable length, using
  the first supplied screenshot as the maximum acceptable silhouette.
- Keep projected 3D link-glow spread consistent along depth-varying straight
  links, including their middle sections.
- Preserve node bodies, expansion glow, normal-zoom link appearance, and public
  configuration.
- Do not add a new public tuning option or a persistent debug mode.

## Approaches

- **Adaptive, targeted caps — chosen.** Respond to camera zoom only where
  needed, and cap 2D link glow against its visible length. This preserves the
  current appearance for ordinary views and directly addresses the extreme
  cases.
- **Lower the shared response globally — rejected.** Simpler, but it can make
  normal views dimmer while still allowing very short links to become
  diamond-shaped; it also does not correct 3D interpolation between endpoints.

## Design

Use the existing zoom/projection reference points to smoothly increase node
glow spread below the reference view, with a hard maximum multiplier of 2.
Apply the same bounded behavior in 2D and 3D; leave node body dimensions and
expansion/collapse glow unchanged. Make both renderers' culling conservative
for the maximum possible node halo.

For 2D links, compute the existing zoom-responsive spread, then limit it by the
visible projected shaft length so its outer halo remains a small fraction of
the link rather than overwhelming a short link. Apply the same effective
spread to the arrow and shaft.

For 3D straight links, add enough intermediate ribbon samples that camera
projection compensation is evaluated through the path rather than only at its
two endpoints. Keep the existing per-sample camera correction, ribbon caps,
arrow, and depth behavior.

## Validation

Add focused tests for the 2x node-spread cap in both renderers, a 2D short-link
glow limit, and 3D projected glow width at the endpoints and interior of a
straight link whose depth varies. Preserve current normal-zoom and
camera/viewport-change coverage, then run the Canvas tests, typecheck, lint,
build, and `git diff --check`.
