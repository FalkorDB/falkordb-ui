# Migrate to Canvas 1.0.0

Canvas 1.0.0 includes breaking API changes. It replaces the flat renderer API
with explicit mode groups and mode-specific namespaces. There are no deprecated
aliases: update call sites and TypeScript imports before upgrading.

## 1.0.0 release notes

- Shared configuration stays at the top level; dimension-specific options move
  under `twoD` and `threeD`.
- Node stroke widths and link endpoint gap are shared root settings; the gap now
  trims built-in links in both renderers.
- Large-graph controls shared by both renderers use root `largeGraph`.
  `threeD.largeGraph` contains only the 3D caption limit and node instancing.
- Selected-node halo settings are independently configurable through
  `nodeStyle.selectedGlowColor`, `selectedGlowOpacity` (`0.8`), and
  `selectedGlowSpread` (`12`).
  Expansion/collapse settings move to `nodeStyle.expansionGlow`, with defaults
  yellow (`[255, 234, 167]`), opacity `0.9`, spread `10`, spread scale `0.9`,
  and duration `10000` ms.
  Link halos default to opacity `0.8` and spread `6`. The obsolete combined
  node glow fields and `twoD.nodeStyle.glowSteps` are removed without aliases.
  The selected halo is suppressed while an expansion/collapse pulse is active,
  then returns when the pulse expires.
- 2D captions now default to `above` nodes. Set
  `twoD.nodeStyle.captionPosition: 'inside'` to keep the previous placement.
- Mode-specific viewport, camera, graph-instance, and culling operations move
  to typed `canvas.twoD` / `canvas.threeD` namespaces.
- Adds 3D camera save/restore, accurate frustum diagnostics, custom Three.js
  visuals with reference-counted resource ownership, world-unit dashed links,
  and configurable selected and unselected 3D link widths.
- `ForceGraphConfig` and the old flat mode-specific method/config names are
  removed; use `CanvasConfig` and the migration table below.

## Configuration and type names

`ForceGraphConfig` has been removed. Use `CanvasConfig`; shared options remain
at the top level, and renderer-only options move under `twoD` or `threeD`.
The 2D/3D groups are independently retained when switching dimensions, and
partial nested updates preserve sibling settings.
Replace imports of `TwoDLargeGraphConfig` with `LargeGraphConfig`.
`ThreeDLargeGraphConfig` now contains only the 3D-specific caption limit and
node-instancing options.

```typescript
// Before
canvas.setConfig({
  nodeStyle: {
    fontFamily: 'SofiaSans',
    fontSize: 2,
    strokeWidthSelected: 1.5,
    strokeWidthUnselected: 0.5,
  },
  linkStyle: { edgeGap: 4 },
  interaction: { linkHitWidth: 12 },
  largeGraph: { enabled: true },
  linkLineDash: (link) => link.relationship === 'KNOWS' ? [8, 4] : [],
});

// After (Canvas 1.0.0)
canvas.setConfig({
  nodeStyle: {
    fontFamily: 'SofiaSans',
    captionFontSize: 6,
    strokeWidthSelected: 1.5,
    strokeWidthUnselected: 0.5,
  }, // shared by both renderers
  linkStyle: { edgeGap: 4 },
  largeGraph: { enabled: true },
  twoD: {
    nodeStyle: { fontSize: 2 }, // inside 2D captions only
    interaction: { linkHitWidth: 12 },
    linkLineDash: (link) => link.relationship === 'KNOWS' ? [8, 4] : [],
  },
  threeD: {
    largeGraph: { maxLabeledElements: 1000, nodeInstancing: true },
  },
});
```

Move the following 2D-only settings into `twoD`:

- Canvas-only fields of `nodeStyle`, `linkStyle`, and `interaction`
- `linkLineDash` and custom Canvas `node` / `link` renderers

The shared node strokes and link gap belong at the root:

- Move `twoD.nodeStyle.strokeWidthSelected` and
  `twoD.nodeStyle.strokeWidthUnselected` to `nodeStyle`.
- Move `twoD.linkStyle.edgeGap` to `linkStyle.edgeGap`; the default gap of `2`
  now trims built-in links in both dimensions.
- Replace `nodeStyle.glowDuration` with
  `nodeStyle.expansionGlow.duration`.
- Replace `nodeStyle.expansionGlowSpreadScale` with
  `nodeStyle.expansionGlow.spreadScale`.
- Replace `nodeStyle.glowColor` with `nodeStyle.expansionGlow.color`.
- Replace `nodeStyle.glowSpread` with both
  `nodeStyle.selectedGlowSpread` and `nodeStyle.expansionGlow.spread` when
  preserving the former shared spread.
- Replace `nodeStyle.glowMaxOpacity` with both
  `nodeStyle.selectedGlowOpacity` and `nodeStyle.expansionGlow.opacity` when
  preserving the former shared opacity.
- Remove `twoD.nodeStyle.glowSteps` and `nodeStyle.glowSteps`; the new renderers
  do not expose a configurable ring count.

For example, preserve previous values explicitly instead of relying on the
new independent defaults:

```typescript
canvas.setConfig({
  nodeStyle: {
    selectedGlowColor: [59, 130, 246],
    selectedGlowOpacity: 0.8,
    selectedGlowSpread: 12,
    expansionGlow: {
      color: [255, 234, 167],
      opacity: 0.8,
      spread: 12,
      spreadScale: 0.9,
      duration: 10000,
    },
  },
});
```

`twoD.nodeStyle.fontSize` and `textFillRatio` affect inside captions only;
outside captions use the shared `nodeStyle.captionFontSize` (default `6`
world units) in both dimensions. This replaces the old node-relative 3D label
size, so 3D labels now have a consistent configurable size. Inside 2D captions
retain their node-fit, wrapping, and two-line behavior. The 3D expansion pulse
now keeps a fixed spread and fades like the 2D pulse.

Shared font family/weight fields in `nodeStyle` and `linkStyle`, shared
interaction settings, simulation, selection/dimming predicates, layout options,
captions, and event handlers remain at the top level.

Large-graph settings are shared across dimensions. Put `enabled`,
`viewportPadding`, `lowZoomThreshold`, and the `skip*AtLowZoom` settings at the
root in `largeGraph`; a single value controls both renderers and remains
unchanged when switching dimensions. If migrating from a version that used
`twoD.largeGraph` or repeated these shared fields under `threeD.largeGraph`,
move them to the root. Keep the 3D-only `maxLabeledElements` and `nodeInstancing`
under `threeD.largeGraph`. Three.js native frustum culling remains active even
when the shared CPU-side optimizations are disabled.

Other 3D-only configuration belongs under `threeD`: `nodeObject`, `linkObject`,
`linkObjectPositionUpdate`, `linkDashPattern`, `linkWidth`, and
`linkWidthSelected`. `linkDashPattern` lengths and both link widths are world
units. A link-position
update that would exceed 4096 rendered dash segments proportionally scales the
dash and gap lengths, and coarsens curve tessellation as needed to stay within
the cap. Canvas emits one warning per 3D renderer when it scales a pattern;
dash overflow no longer throws during rendering. Unselected `linkWidth`
defaults to `0`, preserving the native hairline; selected links remain thicker.
`linkWidthSelected` is optional and, when unset, keeps the existing selected
width scaling. 2D link width overrides remain under `twoD.linkStyle` and use
screen pixels.

## Move mode operations into namespaces

| Before | After (Canvas 1.0.0) |
|---|---|
| `canvas.getGraph()` | `canvas.twoD.getGraph()` or `canvas.threeD.getGraph()` |
| `canvas.getViewport()` | `canvas.twoD.getViewport()` |
| `canvas.setViewport(viewport)` | `canvas.twoD.setViewport(viewport)` |
| `canvas.getCullingStats()` | `canvas.twoD.getCullingStats()` or `canvas.threeD.getCullingStats()` |
| `canvas.getCameraState()` / `canvas.setCameraState(state)` | `canvas.threeD.getCameraState()` / `canvas.threeD.setCameraState(state)` |

These namespaces expose typed renderer instances and renderer-specific state.
Calling an operation while its renderer is inactive or unavailable throws an
error that identifies the required and active dimension. Shared operations,
including `setDimension`, data/layout/zoom/fit methods, stay on `canvas`.

## Separate 2D and 3D link curvature

`GraphLink.curve` now describes 3D curvature only; 2D rendering uses the
separate `GraphLink.curve2D` value. Update code that changes a live link's
curvature for 2D:

```typescript
// Before: changing curve also affected the 2D renderer.
graphLink.curve = 0.4;

// After: select the renderer-specific curvature.
graphLink.curve2D = 0.4;
```

Both `curve` and `curve2D` are required on `GraphLink` object literals. They
are computed runtime values and are omitted from input `Link` / `Data` values.

The 3D camera snapshot includes `position`, `target`, and `up`, so it preserves
camera roll. Dimension switches restore a renderer’s saved view when one
exists, and fit otherwise. After disconnection, the mode-specific getter for
the renderer that was active returns a copy of its saved viewport or camera;
while connected, getters remain unavailable when their renderer is inactive.
A full `setData()` replacement clears saved views. The active 2D renderer
auto-fits after a full replacement; the active 3D renderer refits once the new
layout lands, rather than preserving its live camera. Incremental
`setGraphData()` updates retain the inactive renderer’s saved view.

## Custom Three.js visual lifecycle

`threeD.nodeObject(node, state)` and `threeD.linkObject(link, state)` return a
`THREE.Object3D`. The state is `{ selected, dimmed, opacity }`. A custom node
replaces its built-in body but retains the Canvas caption and selection
outline; a custom link replaces its built-in line but retains its relationship
label. Factories run when data or visual state changes, not on animation ticks.
Use `linkObjectPositionUpdate(object, { start, end }, link)` to update custom
link geometry as world-space endpoints move. A custom `linkObject` takes
precedence over the built-in `linkDashPattern`.

Canvas reference-counts each distinct geometry, material, and reachable
texture across active custom visuals. To defer `3d-force-graph` cleanup,
Canvas replaces each leased resource object's `dispose()` method with a
no-op. This mutates the Three.js object itself, so every alias—including
references held by application code or another renderer—observes the
replacement.

1. Creating or replacing a visual acquires leases for its resources before the
   old visual releases its leases. For graph-data updates, Canvas waits until
   the renderer has applied the update before releasing removed visuals, so
   replacement factories can acquire shared resources first.
2. Removing/replacing a visual releases its lease. Duplicate references inside
   one visual count once. Dimension teardown releases the leases for the
   renderer's remaining custom visuals.
3. While any lease exists, calls to `dispose()` through any reference are
   intercepted; they do not dispose the resource immediately. When the final
   active visual releases it, Canvas invokes the originally captured
   `dispose()` once. The replacement no-op remains installed afterward, so
   later `dispose()` calls through aliases are also suppressed.
4. An external reference does not create a lease. Resources used outside
   Canvas are not tracked: the final Canvas release disposes them even if an
   external owner still holds or uses the object. Coordinate disposal with
   other owners and do not call `dispose()` expecting immediate disposal while
   Canvas has a lease. If the external use must outlive the Canvas visual,
   provide an independent copy of every resource that must remain usable.
   Resources hidden outside the returned object's traversed geometry/material
   graph remain caller-owned.

The tracker tests cover explicit `dispose()` calls through an external alias,
shared-resource replacement, visual removal, and renderer teardown. Create
fresh resources before rendering again after the last visual released them; an
external JavaScript reference does not keep a released GPU resource usable.

## 3D culling diagnostics

`canvas.threeD.getCullingStats()` reports current frustum-intersecting node
bodies, node captions, links, and link labels, plus their totals and whether
the caption limit is enabled. It traverses scene drawables and checks actual
geometry/sprite bounds, including partial intersections; collect these
diagnostics on demand rather than each animation frame. Three.js performs native frustum culling in addition to the Canvas's CPU-side
bounds checks. Root `largeGraph.enabled` controls those CPU-side optimizations
only. `threeD.largeGraph.maxLabeledElements` controls the 3D caption limit.
Disabling `largeGraph.enabled` does not disable native culling or remove nodes
or links from the force simulation.

## Release

This breaking API ships in the combined Canvas 1.0.0 release. Merge PR #45 and
PR #46 before creating a GitHub Release from the merged commit with the tag
`canvas-v1.0.0`. The repository release workflow derives the package version
from that tag and publishes `@falkordb/canvas@1.0.0`; do not manually edit the
placeholder version in `package.json` or publish the package separately.
