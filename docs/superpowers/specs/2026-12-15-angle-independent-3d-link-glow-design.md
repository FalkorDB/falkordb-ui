# Angle-Independent 3D Link Glow

## Intent

Make selected 3D link and arrow glow wrap around the link in every camera
orientation, like the 2D reference appears from its fixed view. Keep the existing
3D arrow shape and preserve node occlusion.

## Goals and non-goals

- Replace the camera-facing ribbon used for 3D selected-link glow with
  view-independent radial geometry around the link path and arrow.
- Preserve the current glow color, opacity, spread behavior, link endpoints,
  arrow shape, render ordering, and node-over-link occlusion.
- Cover solid and dashed links, including curved paths.
- Do not change 2D rendering or node glow.

## Approaches

- **Tune the current camera-facing ribbon:** smaller change, but it remains a
  single view-oriented surface and cannot provide radial coverage from every
  angle.
- **Use view-independent radial halo geometry:** generate a 360-degree
  shell around the existing link path and taper it through the arrow length.
  Preserve the 3D path and core-radius data and shade its surface normals with
  the node-style silhouette falloff. This changes only the halo, not the native
  arrow, and is selected because it directly meets the all-angle requirement.

## Design

Build the selected 3D link halo as geometry whose cross-section surrounds the
link path instead of orienting a single ribbon toward the camera. The arrow
section tapers with the existing arrow-length and width values; it must not
replace or reshape the native arrow. Keep depth testing enabled so nodes
naturally occlude the halo. Retain the existing link render layers and spread
limits. Calculate the path-length spread cap from the 3D path length rather
than its screen projection so the halo does not collapse when the camera looks
along the link. Shade the radial shell using its surface normals and a
silhouette-based falloff like node glow, rather than a camera-facing ribbon
gradient.

Use a 24-segment circumferential frame for solid and dashed link segments, and
parallel-transport the frame along curved paths. Keep endpoint trimming, gap
behavior, selection, camera updates, and resource cleanup consistent with
current behavior. This is a geometry-and-shader change; preserve the existing
glow color, opacity, spread limits, and render order.

## Verification

- Add regression tests proving the halo has full radial cross-sections and is
  independent of camera orientation, while preserving endpoint and node-layer
  behavior.
- Validate a selected link between two nodes at face-on, side-on, and
  along-the-link camera views.
- Run the Canvas tests, typecheck, lint, and build.
