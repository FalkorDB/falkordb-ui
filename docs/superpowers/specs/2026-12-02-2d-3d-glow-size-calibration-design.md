# 2D-to-3D Glow Size Calibration

## Intent

Make the 2D glow's apparent size closer to the 3D glow, while preserving the
current 3D appearance and the 2D single-shadow rendering path.

## Approaches

1. **Calibrate only 2D (recommended).** Measure the halo in rendered pixels at
   the example's reference zoom and view, then adjust the 2D blur conversion.
   This preserves the user's preferred 3D glow and avoids additional drawing.
2. **Adjust both dimensions.** Change 2D and 3D until they match at one view.
   This alters the preferred 3D appearance and still cannot guarantee a match
   as the 3D camera changes.
3. **Keep the current 2D footprint.** Retain the old 2D calibration, which
   does not meet the requested cross-dimension visual parity.

## Design

- Keep the 3D glow settings and shader unchanged.
- Keep each 2D glow as one `shadowBlur`; change only its calibration.
- Compare the rendered 2D and 3D halo extent in screen pixels at the example's
  reference view and default zoom (1.43x), then encode the resulting
  calibration in tests.
- Treat parity as a reference-view target: 3D glow size remains perspective-
  dependent, while 2D blur is screen-space.

## Validation

Use the running example to measure representative 2D and 3D glow footprints at
matching zoom. Add or update tests to verify the measured 2D conversion across
representative zoom levels, then run the focused Canvas tests, typecheck,
lint, and build.
