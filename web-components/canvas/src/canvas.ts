import ForceGraph from "force-graph";
import * as d3 from "d3";
import {
  CanvasDimension,
  CanvasConfig,
  Data,
  TwoDGraphInstance,
  ThreeDGraphInstance,
  GraphData,
  GraphLink,
  GraphNode,
  LayoutMode,
  LayoutOptions,
  TwoDViewportState,
  CameraState,
  ThreeDCullingStats,
  Transform,
  CanvasRenderMode,
  InternalCanvasConfig,
  InternalNodeStyleConfig,
  TwoDNodeStyleConfig,
  InternalLinkStyleConfig,
  SimulationConfig,
  InteractionConfig,
  TwoDInteractionConfig,
  LargeGraphConfig,
  ThreeDLargeGraphConfig,
} from "./canvas-types.js";
import {
  dataToGraphData,
  ARROW_SIZE,
  DEFAULT_CANVAS_BACKGROUND,
  DEFAULT_CANVAS_FOREGROUND,
  getContrastTextColor,
  getNodeDisplayText,
  graphDataToData,
  LINK_DISTANCE,
  LINK_FONT_SIZE,
  LINK_WIDTH,
  getSelectedGlowZoomResponse,
  getSelectedNodeGlowZoomResponse,
  SELECTED_LINK_GLOW_REFERENCE_ZOOM,
  SELECTED_GLOW_2D_ZOOM_EXPONENT,
  SELECTED_NODE_GLOW_MAX_RESPONSE,
  THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT,
  NODE_SIZE,
  normalizeCaptionsKeys,
  getSelectedNodeOutlineRadius,
  getNodeOutlineRadius,
  wrapTextForCircularNode,
  wrapVisibleLinks,
} from "./canvas-utils.js";
import { isForceLayout, pinAllNodes, unpinAllNodes, computeTreePositions, computeRadialPositions } from "./layouts.js";
import { PointerHitFallback, type Bounds } from "./pointer-hit-fallback.js";
import { SelectionOrderTracker } from "./selection-order.js";
// Type-only: the 3D renderer and three.js are loaded on demand by setDimension.
import type { Graph3D } from "./canvas-3d.js";

const PADDING = 2;

function getTwoDSelectedLinkGlowSpread(
  spread: number,
  globalScale: number,
  drawablePathLength: number,
) {
  const unitsToGraph = THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT / globalScale;
  const zoomResponse = getSelectedGlowZoomResponse(
    globalScale / SELECTED_LINK_GLOW_REFERENCE_ZOOM,
    SELECTED_GLOW_2D_ZOOM_EXPONENT,
  );
  return Math.min(spread * unitsToGraph * zoomResponse, drawablePathLength * 0.1);
}

function getTwoDSelectedNodeGlowSpread(spread: number, globalScale: number) {
  return spread * getSelectedNodeGlowZoomResponse(
    SELECTED_LINK_GLOW_REFERENCE_ZOOM / globalScale,
    SELECTED_GLOW_2D_ZOOM_EXPONENT,
  );
}

function cloneCameraState(state: CameraState): CameraState {
  return {
    position: { ...state.position },
    target: { ...state.target },
    up: { ...state.up },
  };
}

function rejectFlatTwoDConfig(config: Partial<CanvasConfig>) {
  const movedOptions = [
    ["linkLineDash", "twoD.linkLineDash"],
    ["node", "twoD.node"],
    ["link", "twoD.link"],
  ] as const;
  for (const [option, destination] of movedOptions) {
    if (Object.prototype.hasOwnProperty.call(config, option)) {
      throw new TypeError(`Configuration option "${option}" has moved to "${destination}".`);
    }
  }

  if (config.twoD && Object.prototype.hasOwnProperty.call(config.twoD, "largeGraph")) {
    throw new TypeError('Configuration option "twoD.largeGraph" has moved to "largeGraph".');
  }
  const sharedLargeGraphOptions = [
    "enabled",
    "viewportPadding",
    "lowZoomThreshold",
    "skipLabelsAtLowZoom",
    "skipArrowsAtLowZoom",
    "skipLinkLabelsAtLowZoom",
  ];
  for (const option of sharedLargeGraphOptions) {
    if (config.threeD?.largeGraph && Object.prototype.hasOwnProperty.call(config.threeD.largeGraph, option)) {
      throw new TypeError(`Configuration option "threeD.largeGraph.${option}" has moved to "largeGraph.${option}".`);
    }
  }

  const rejectMovedSubOptions = (
    section: "nodeStyle" | "linkStyle" | "interaction",
    values: object | undefined,
    options: readonly string[],
  ) => {
    if (!values) return;
    for (const option of options) {
      if (Object.prototype.hasOwnProperty.call(values, option)) {
        throw new TypeError(`Configuration option "${section}.${option}" has moved to "twoD.${section}.${option}".`);
      }
    }
  };
  rejectMovedSubOptions("nodeStyle", config.nodeStyle, [
    "fontSize",
    "textFillRatio",
  ]);
  const removedGlowOptions: Record<string, string> = {
    glowDuration: "nodeStyle.expansionGlow.duration",
    glowSpread: "nodeStyle.selectedGlowSpread and nodeStyle.expansionGlow.spread",
    expansionGlowSpreadScale: "nodeStyle.expansionGlow.spreadScale",
    glowColor: "nodeStyle.expansionGlow.color",
    glowMaxOpacity: "nodeStyle.selectedGlowOpacity and nodeStyle.expansionGlow.opacity",
    glowSteps: "the single-glow renderer has no configurable ring count",
  };
  const rejectRemovedGlowOptions = (
    section: "nodeStyle" | "twoD.nodeStyle",
    values: object | undefined,
  ) => {
    if (!values) return;
    for (const [option, replacement] of Object.entries(removedGlowOptions)) {
      if (Object.prototype.hasOwnProperty.call(values, option)) {
        throw new TypeError(
          `Configuration option "${section}.${option}" was removed; use ${replacement}.`,
        );
      }
    }
  };
  rejectRemovedGlowOptions("nodeStyle", config.nodeStyle);
  rejectRemovedGlowOptions("twoD.nodeStyle", config.twoD?.nodeStyle);
  if (config.twoD?.nodeStyle) {
    for (const option of ["captionFontSize"]) {
      if (Object.prototype.hasOwnProperty.call(config.twoD.nodeStyle, option)) {
        throw new TypeError(`Configuration option "twoD.nodeStyle.${option}" has moved to "nodeStyle.${option}".`);
      }
    }
    for (const option of ["strokeWidthSelected", "strokeWidthUnselected"]) {
      if (Object.prototype.hasOwnProperty.call(config.twoD.nodeStyle, option)) {
        throw new TypeError(`Configuration option "twoD.nodeStyle.${option}" has moved to "nodeStyle.${option}".`);
      }
    }
  }
  rejectMovedSubOptions("linkStyle", config.linkStyle, [
    "arrowWidthRatio",
    "arrowNotchRatio",
    "selfLoopCurveFactor",
    "parallelEdgeCurveMultiplier",
    "labelBackgroundPadding",
  ]);
  if (config.twoD?.linkStyle && Object.prototype.hasOwnProperty.call(config.twoD.linkStyle, "edgeGap")) {
    throw new TypeError('Configuration option "twoD.linkStyle.edgeGap" has moved to "linkStyle.edgeGap".');
  }
  rejectMovedSubOptions("interaction", config.interaction, [
    "zoomToFitDelay",
    "linkHitWidth",
  ]);
}

/** Selected links are drawn this many times wider, with a proportionally larger arrowhead. */
const LINK_SELECTED_SCALE = 2;

type LinkArrow = {
  tipX: number;
  tipY: number;
  nx: number;
  ny: number;
  arrowLen: number;
  arrowHalfWidth: number;
};

type LinkGlowPoint = { x: number; y: number };

type LinkGlowPath =
  | { kind: "quadratic"; start: LinkGlowPoint; control: LinkGlowPoint; end: LinkGlowPoint }
  | {
    kind: "cubic";
    start: LinkGlowPoint;
    control1: LinkGlowPoint;
    control2: LinkGlowPoint;
    end: LinkGlowPoint;
  };

// ─── Default Sub-Configs ───────────────────────────────────────────────────────

const DEFAULT_NODE_STYLE: InternalNodeStyleConfig = {
  fontFamily: 'SofiaSans',
  captionFontSize: 6,
  fontWeightUnselected: 400,
  fontWeightSelected: 700,
  fontSize: 6,
  textFillRatio: 0.85,
  captionPosition: 'above',
  captionGap: 1,
  strokeWidthSelected: 1,
  strokeWidthUnselected: 0.5,
  selectedGlowColor: [59, 130, 246],
  selectedGlowOpacity: 0.8,
  selectedGlowSpread: 12,
  expansionGlow: {
    color: [255, 234, 167],
    opacity: 0.9,
    spread: 10,
    spreadScale: 0.9,
    duration: 10000,
  },
};

const DEFAULT_LINK_STYLE: InternalLinkStyleConfig = {
  fontFamily: 'SofiaSans',
  fontSize: LINK_FONT_SIZE,
  fontWeightUnselected: 400,
  fontWeightSelected: 700,
  selectedGlowColor: [59, 130, 246],
  selectedGlowOpacity: 0.8,
  selectedGlowSpread: 6,
  arrowWidthRatio: 1.6,
  arrowNotchRatio: 0.2,
  selfLoopCurveFactor: 11.67,
  parallelEdgeCurveMultiplier: 0.4,
  labelBackgroundPadding: 0.3,
  edgeGap: PADDING,
};

const DEFAULT_SIMULATION: Required<SimulationConfig> = {
  centerStrength: 0.03,
  chargeStrength: -400,
  velocityDecay: 0.4,
  alphaMin: 0.05,
  warmupTicks: 300,
  workerLayout: true,
  chargeDistanceMax: Infinity,
  disableCollisionAbove: 0,
};

const DEFAULT_INTERACTION: Required<InteractionConfig & TwoDInteractionConfig> = {
  tooltipFontSize: 12,
  tooltipPadding: '4px 8px',
  tooltipBorderRadius: '4px',
  tooltipZIndex: 1000,
  zoomToFitPadding: 0.1,
  zoomToFitMaxZoom: 8,
  zoomToFitDelay: 50,
  linkHitWidth: 10,
  contrastThreshold: 0.5,
};

const DEFAULT_LARGE_GRAPH: Required<LargeGraphConfig> = {
  enabled: true,
  viewportPadding: 0,
  lowZoomThreshold: 1,
  skipLabelsAtLowZoom: true,
  skipArrowsAtLowZoom: true,
  skipLinkLabelsAtLowZoom: true,
};

const DEFAULT_THREE_D_LARGE_GRAPH: Required<ThreeDLargeGraphConfig> = {
  maxLabeledElements: 1000,
  nodeInstancing: true,
};

/** A node as the 3D renderer leaves it: positioned, moving and pinned in depth too. */
type Node3D = GraphNode & { z?: number; vz?: number; fz?: number };

/** Axis-aligned bounding box in world-space coordinates. */
export type TwoDWorldBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

// Create styles for the web component
function createStyles(backgroundColor: string, foregroundColor: string, interaction: Required<import('./canvas-types.js').InteractionConfig>): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = `
    :host {
      display: block;
      width: 100%;
      height: 100%;
    }
    @keyframes pulse {
      0%, 100% {
        opacity: 1;
      }
      50% {
        opacity: 0.5;
      }
    }
    /* Force-graph tooltip styling */
    .float-tooltip-kap {
      position: absolute;
      pointer-events: none;
      background-color: ${backgroundColor};
      color: ${foregroundColor};
      padding: ${interaction.tooltipPadding};
      border-radius: ${interaction.tooltipBorderRadius};
      font-size: ${interaction.tooltipFontSize}px;
      white-space: nowrap;
      z-index: ${interaction.tooltipZIndex};
    }
  `;
  return style;
}

/**
 * FalkorDB Canvas — a Web Component (`<falkordb-canvas>`) that renders an
 * interactive force-directed graph visualization.
 *
 * Supports force, tree, and radial layouts; viewport culling for large graphs;
 * custom node/link rendering; and configurable styling.
 *
 * @example
 * ```html
 * <falkordb-canvas id="graph"></falkordb-canvas>
 * <script>
 *   const canvas = document.getElementById('graph');
 *   canvas.setConfig({ backgroundColor: '#1a1a2e' });
 *   canvas.setData({ nodes: [...], links: [...] });
 * </script>
 * ```
 */
class FalkorDBCanvas extends HTMLElement {
  private graph: TwoDGraphInstance | undefined;

  /** The 3D renderer, set while the graph is shown in 3D (when `graph` is unset). */
  private graph3d: Graph3D | null = null;

  /** The 2D viewport as it was when its renderer was last unmounted. */
  private detachedViewport: TwoDViewportState = undefined;

  /** The 3D camera as it was when its renderer was last unmounted. */
  private detachedCameraState: CameraState | undefined;

  /** The mode that was active when the element was disconnected, if any. */
  private detachedDimension: CanvasDimension | undefined;

  /** Bumped by each setDimension call, so a 3D load that was overtaken is dropped. */
  private dimensionRequest = 0;

  private container: HTMLDivElement | null = null;

  private resizeObserver: ResizeObserver | null = null;

  private data: GraphData = { nodes: [], links: [] };

  private readonly nodeSelectionOrder = new SelectionOrderTracker<GraphNode>();

  private readonly linkSelectionOrder = new SelectionOrderTracker<GraphLink>();

  private orderedNodes: readonly GraphNode[] = [];

  private orderedLinks: readonly GraphLink[] = [];

  private nodeOrderDirty = true;

  private linkOrderDirty = true;

  private selectionObservationDirty = true;

  private collectingOrderedFrame = false;

  private stagedFrameNodes = new Map<number, {
    node: GraphNode;
    isSelected?: boolean;
    isDimmed?: boolean;
  }>();

  private stagedFrameLinks = new Map<number, {
    link: GraphLink;
    isSelected?: boolean;
    isDimmed?: boolean;
    isSourceSelected?: boolean;
    isTargetSelected?: boolean;
  }>();

  private cachedFrameNodeOrder: readonly GraphNode[] | null = null;

  private cachedFrameLinkOrder: readonly GraphLink[] | null = null;

  private cachedVisibleFrameNodeIds = new Set<number>();

  private cachedVisibleFrameLinkIds = new Set<number>();

  private orderedFrameNodeIds: readonly number[] = [];

  private orderedFrameLinkIds: readonly number[] = [];

  // Keeps hover/click/drag working where canvas fingerprinting protection
  // scrambles force-graph's colour-picking. Nodes are painted over links.
  // Each layer's bounds let the fallback skip objects far from the pointer;
  // a custom painter's extent is unknown, so its objects are always traced.
  private hitFallback = new PointerHitFallback([
    {
      items: () => this.getOrderedNodes(),
      paint: (node, color, ctx) => this.paintNodePointerArea(node as GraphNode, color, ctx),
      bounds: (node) => (this.config.node ? null : this.nodeExtent(node as GraphNode)),
    },
    {
      items: () => this.getOrderedLinks(),
      paint: (link, color, ctx) => this.paintLinkPointerArea(link as GraphLink, color, ctx),
      bounds: (link) => (this.config.link ? null : this.linkExtent(link as GraphLink)),
      // The hit stroke is linkHitWidth screen pixels wide.
      padding: () => this.config.interaction.linkHitWidth,
    },
  ]);

  private debugEnabled: boolean = false;

  private config: InternalCanvasConfig = {
    // ─── Dimensions & Colors ─────────────────────────────────────────────────
    backgroundColor: DEFAULT_CANVAS_BACKGROUND,
    foregroundColor: DEFAULT_CANVAS_FOREGROUND,

    // ─── Layout ──────────────────────────────────────────────────────────────
    dimension: "2d",
    layoutMode: "force",
    layoutOptions: {},

    // ─── Style Sub-Configs ───────────────────────────────────────────────────
    nodeStyle: {
      ...DEFAULT_NODE_STYLE,
      expansionGlow: { ...DEFAULT_NODE_STYLE.expansionGlow },
    },
    linkStyle: { ...DEFAULT_LINK_STYLE },
    simulation: { ...DEFAULT_SIMULATION },
    interaction: { ...DEFAULT_INTERACTION },
    largeGraph: { ...DEFAULT_LARGE_GRAPH },
    modeConfig: {
      twoD: {
        nodeStyle: {
          fontSize: DEFAULT_NODE_STYLE.fontSize,
          textFillRatio: DEFAULT_NODE_STYLE.textFillRatio,
          captionPosition: DEFAULT_NODE_STYLE.captionPosition,
          captionGap: DEFAULT_NODE_STYLE.captionGap,
        },
        linkStyle: {
          arrowWidthRatio: DEFAULT_LINK_STYLE.arrowWidthRatio,
          arrowNotchRatio: DEFAULT_LINK_STYLE.arrowNotchRatio,
          selfLoopCurveFactor: DEFAULT_LINK_STYLE.selfLoopCurveFactor,
          parallelEdgeCurveMultiplier: DEFAULT_LINK_STYLE.parallelEdgeCurveMultiplier,
          labelBackgroundPadding: DEFAULT_LINK_STYLE.labelBackgroundPadding,
        },
        interaction: {
          zoomToFitDelay: DEFAULT_INTERACTION.zoomToFitDelay,
          linkHitWidth: DEFAULT_INTERACTION.linkHitWidth,
        },
      },
      threeD: {
        largeGraph: { ...DEFAULT_THREE_D_LARGE_GRAPH },
        linkWidth: 0,
      },
    },

    // ─── Display Options ─────────────────────────────────────────────────────
    captionsKeys: [],
    showPropertyKeyPrefix: false,
    pinOnDragEnd: false,
    dimmed: false,
  } as InternalCanvasConfig;

  readonly twoD = {
    getGraph: (): TwoDGraphInstance => this.require2DGraph(),
    getViewport: (): TwoDViewportState => this.getTwoDViewport(),
    setViewport: (viewport: TwoDViewportState): void => this.setTwoDViewport(viewport),
    getCullingStats: () => this.getTwoDCullingStats(),
  };

  readonly threeD = {
    getGraph: (): ThreeDGraphInstance => this.require3DGraph(),
    getCameraState: (): CameraState => this.getThreeDCameraState(),
    setCameraState: (state: CameraState): void => this.setThreeDCameraState(state),
    getCullingStats: (): ThreeDCullingStats => this.require3DRenderer().getCullingStats(),
  };

  private nodeMode: CanvasRenderMode = 'replace';

  private linkMode: CanvasRenderMode = 'replace';

  private nodeDegreeMap: Map<number, number> = new Map();

  // Per-node font size cache: computed once per node, read every frame.
  private nodeDisplayFontSize: Map<number, number> = new Map();

  // Baseline offsets for a node's caption, which cost a `measureText` to derive.
  // Keyed by node, revalidated against the font and text they were measured for.
  private nodeTextLayout: Map<
    number,
    {
      font: string;
      line1: string;
      halfTextHeight: number;
      yCorrection: number;
    }
  > = new Map();

  private outsideCaptionMetrics = new Map<number, {
    text: string;
    font: string;
    align: CanvasTextAlign;
    baseline: CanvasTextBaseline;
    width: number;
    height: number;
  }>();

  private cullingContext: CanvasRenderingContext2D | null = null;

  // Pending glow repaints, keyed by node, so a glowing node queues one timer
  // rather than one per frame.
  private glowRenderScheduled: Map<number, ReturnType<typeof setTimeout>> = new Map();
  private autoFitTimers = new Set<ReturnType<typeof setTimeout>>();

  private relationshipsTextCache: Map<
    string,
    {
      textWidth: number;
      textHeight: number;
    }
  > = new Map();

  /**
   * Cached world-space axis-aligned bounding box of the currently visible
   * viewport.  Updated on every zoom/pan event and on resize.
   * `null` means culling is disabled or not yet computed.
   */
  private cullingBounds: TwoDWorldBounds | null = null;

  /** Current zoom level, cached alongside cullingBounds. */
  private cullingZoom: number = 1;

  /** Last d3-zoom transform, cached so bounds can be recomputed on resize. */
  private lastTransform: Transform | null = null;

  private onFontsLoadingDone = () => {
    this.relationshipsTextCache.clear();
    this.nodeDisplayFontSize.clear();
    // The font string is unchanged, so only an explicit clear picks up the
    // metrics of the face that just replaced the fallback.
    this.nodeTextLayout.clear();
    this.outsideCaptionMetrics.clear();
    for (const node of this.data.nodes) {
      node.displayName = ["" , ""];
    }
    // 3D captions are textures drawn once, with whatever font was loaded then.
    this.graph3d?.rebuild(true);
    this.triggerRender();
  };

  /** Returns the configured edge gap (distance between edge tip and node border). */
  private get edgeGap(): number {
    return this.config.linkStyle.edgeGap;
  }

  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }

  /**
   * Enable or disable debug logging to the console.
   * @param enabled - Whether to enable debug logs
   */
  setDebug(enabled: boolean) {
    this.debugEnabled = enabled;
    // Always use console.log directly for the toggle message so it appears regardless of previous state
    console.log('[FalkorDBCanvas] Debug mode', enabled ? 'enabled' : 'disabled');
  }

  /**
   * Internal logging method that only logs when debug is enabled
   * @param args - Arguments to pass to console.log
   */
  private log(...args: unknown[]) {
    if (this.debugEnabled) {
      console.log('[FalkorDBCanvas]', ...args);
    }
  }

  connectedCallback() {
    this.detachedDimension = undefined;
    // Read mode attributes when element is connected to DOM
    const nodeModeAttr = this.getAttribute('node-mode');
    if (nodeModeAttr === 'before' || nodeModeAttr === 'after' || nodeModeAttr === 'replace') {
      this.nodeMode = nodeModeAttr;
      this.log('Node render mode set to:', this.nodeMode);
    }

    const linkModeAttr = this.getAttribute('link-mode');
    if (linkModeAttr === 'before' || linkModeAttr === 'after' || linkModeAttr === 'replace') {
      this.linkMode = linkModeAttr;
      this.log('Link render mode set to:', this.linkMode);
    }

    this.log('Component connected to DOM');
    this.render();

    // Text measurements taken before the custom font finishes loading use the
    // fallback system font and produce wrong widths that get locked in the cache.
    // Re-measure on every font-load batch (including the initial one).
    document.fonts.addEventListener("loadingdone", this.onFontsLoadingDone);
  }

  disconnectedCallback() {
    this.log('Component disconnected from DOM');
    this.detachedDimension = this.graph3d ? "3d" : this.graph ? "2d" : undefined;
    document.fonts.removeEventListener("loadingdone", this.onFontsLoadingDone);
    this.clearGlowTimers();
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.graph) this.detachedViewport = this.getTwoDViewport();
    // Everything is dropped, so a reconnect renders afresh rather than next
    // to the old, full-height container.
    this.unmountRenderer();
    this.shadowRoot?.replaceChildren();
    this.container = null;
  }

  /**
   * Update the canvas configuration. Accepts a partial config object —
   * only the provided fields are changed; others retain their current values.
   * Shared settings stay at the top level; renderer-specific settings are
   * deep-merged under `twoD` and `threeD`.
   * `captionsKeys` entries given as bare strings are normalized to `[key, false]` (fuzzy match).
   *
   * @param config - Partial configuration to apply
   */
  setConfig(config: Partial<CanvasConfig>) {
    rejectFlatTwoDConfig(config);
    this.log('Setting config:', config);

    const captionGap = config.twoD?.nodeStyle?.captionGap;
    if (captionGap !== undefined && (!Number.isFinite(captionGap) || captionGap < 0)) {
      throw new RangeError('twoD.nodeStyle.captionGap must be a finite non-negative number');
    }
    const captionFontSize = config.nodeStyle?.captionFontSize;
    if (captionFontSize !== undefined && (!Number.isFinite(captionFontSize) || captionFontSize <= 0)) {
      throw new RangeError('nodeStyle.captionFontSize must be a finite positive number');
    }
    const selectedNodeGlowOpacity = config.nodeStyle?.selectedGlowOpacity;
    if (selectedNodeGlowOpacity !== undefined
      && (!Number.isFinite(selectedNodeGlowOpacity) || selectedNodeGlowOpacity < 0 || selectedNodeGlowOpacity > 1)) {
      throw new RangeError('nodeStyle.selectedGlowOpacity must be a finite number between 0 and 1');
    }
    const selectedNodeGlowSpread = config.nodeStyle?.selectedGlowSpread;
    if (selectedNodeGlowSpread !== undefined
      && (!Number.isFinite(selectedNodeGlowSpread) || selectedNodeGlowSpread < 0)) {
      throw new RangeError('nodeStyle.selectedGlowSpread must be a finite non-negative number');
    }
    const expansionGlow = config.nodeStyle?.expansionGlow;
    const expansionGlowOpacity = expansionGlow?.opacity;
    if (expansionGlowOpacity !== undefined
      && (!Number.isFinite(expansionGlowOpacity) || expansionGlowOpacity < 0 || expansionGlowOpacity > 1)) {
      throw new RangeError('nodeStyle.expansionGlow.opacity must be a finite number between 0 and 1');
    }
    const expansionGlowSpread = expansionGlow?.spread;
    if (expansionGlowSpread !== undefined
      && (!Number.isFinite(expansionGlowSpread) || expansionGlowSpread < 0)) {
      throw new RangeError('nodeStyle.expansionGlow.spread must be a finite non-negative number');
    }
    const expansionGlowDuration = expansionGlow?.duration;
    if (expansionGlowDuration !== undefined
      && (!Number.isFinite(expansionGlowDuration) || expansionGlowDuration < 0)) {
      throw new RangeError('nodeStyle.expansionGlow.duration must be a finite non-negative number');
    }
    const expansionGlowSpreadScale = expansionGlow?.spreadScale;
    if (expansionGlowSpreadScale !== undefined
      && (!Number.isFinite(expansionGlowSpreadScale) || expansionGlowSpreadScale < 0 || expansionGlowSpreadScale > 1)) {
      throw new RangeError('nodeStyle.expansionGlow.spreadScale must be a finite number between 0 and 1');
    }
    const selectedGlowOpacity = config.linkStyle?.selectedGlowOpacity;
    if (selectedGlowOpacity !== undefined
      && (!Number.isFinite(selectedGlowOpacity) || selectedGlowOpacity < 0 || selectedGlowOpacity > 1)) {
      throw new RangeError('linkStyle.selectedGlowOpacity must be a finite number between 0 and 1');
    }
    const selectedGlowSpread = config.linkStyle?.selectedGlowSpread;
    if (selectedGlowSpread !== undefined && (!Number.isFinite(selectedGlowSpread) || selectedGlowSpread < 0)) {
      throw new RangeError('linkStyle.selectedGlowSpread must be a finite non-negative number');
    }

    const captionsKeys = config.captionsKeys
      ? normalizeCaptionsKeys(config.captionsKeys)
      : undefined;
    const { twoD, threeD, nodeStyle, linkStyle, interaction, largeGraph, simulation, eventHandlers, layoutOptions, captionsKeys: _captionsKeys, dimension, ...scalarConfig } = config;

    const merge = <T extends object>(target: T, value: Partial<T> | undefined): boolean => {
      if (!value) return false;
      Object.assign(target, value);
      return true;
    };

    const { expansionGlow: nodeExpansionGlow, ...sharedNodeStyle } = nodeStyle ?? {};
    const sharedNodeStyleFieldsChanged = Object.keys(sharedNodeStyle).length > 0
      ? merge(this.config.nodeStyle, sharedNodeStyle)
      : false;
    const expansionGlowChanged = nodeExpansionGlow
      ? merge(this.config.nodeStyle.expansionGlow, nodeExpansionGlow)
      : false;
    const sharedNodeStyleChanged = sharedNodeStyleFieldsChanged || expansionGlowChanged;
    const twoDNodeStyleChanged = merge(this.config.modeConfig.twoD.nodeStyle, twoD?.nodeStyle);
    if (twoD?.nodeStyle) Object.assign(this.config.nodeStyle, twoD.nodeStyle);

    const sharedLinkStyleChanged = merge(this.config.linkStyle, linkStyle);
    const twoDLinkStyleChanged = merge(this.config.modeConfig.twoD.linkStyle, twoD?.linkStyle);
    if (twoD?.linkStyle) Object.assign(this.config.linkStyle, twoD.linkStyle);

    const sharedInteractionChanged = merge(this.config.interaction, interaction);
    merge(this.config.modeConfig.twoD.interaction, twoD?.interaction);
    if (twoD?.interaction) Object.assign(this.config.interaction, twoD.interaction);

    const largeGraphChanged = merge(this.config.largeGraph, largeGraph);
    const simulationChanged = merge(this.config.simulation, simulation);
    const eventHandlersChanged = merge(this.config.eventHandlers ??= {}, eventHandlers);
    const threeDLargeGraphChanged = threeD?.largeGraph
      ? merge(this.config.modeConfig.threeD.largeGraph, threeD.largeGraph)
      : false;
    let threeDVisualConfigChanged = false;
    if (threeD && "nodeObject" in threeD) {
      if (threeD.nodeObject !== this.config.modeConfig.threeD.nodeObject) threeDVisualConfigChanged = true;
      this.config.modeConfig.threeD.nodeObject = threeD.nodeObject;
    }
    if (threeD && "linkObject" in threeD) {
      if (threeD.linkObject !== this.config.modeConfig.threeD.linkObject) threeDVisualConfigChanged = true;
      this.config.modeConfig.threeD.linkObject = threeD.linkObject;
    }
    if (threeD && "linkDashPattern" in threeD) {
      if (threeD.linkDashPattern !== this.config.modeConfig.threeD.linkDashPattern) threeDVisualConfigChanged = true;
      this.config.modeConfig.threeD.linkDashPattern = threeD.linkDashPattern;
    }
    if (threeD && "linkObjectPositionUpdate" in threeD) {
      this.config.modeConfig.threeD.linkObjectPositionUpdate = threeD.linkObjectPositionUpdate;
    }
    if (threeD && "linkWidth" in threeD && threeD.linkWidth !== undefined) {
      if (threeD.linkWidth !== this.config.modeConfig.threeD.linkWidth) threeDVisualConfigChanged = true;
      this.config.modeConfig.threeD.linkWidth = threeD.linkWidth;
    }
    if (threeD && "linkWidthSelected" in threeD) {
      if (threeD.linkWidthSelected !== this.config.modeConfig.threeD.linkWidthSelected) threeDVisualConfigChanged = true;
      this.config.modeConfig.threeD.linkWidthSelected = threeD.linkWidthSelected;
    }
    if (twoD && "linkLineDash" in twoD) {
      this.config.modeConfig.twoD.linkLineDash = twoD.linkLineDash;
      this.config.linkLineDash = twoD.linkLineDash;
    }
    if (twoD && "node" in twoD) {
      this.config.modeConfig.twoD.node = twoD.node;
      this.config.node = twoD.node;
    }
    if (twoD && "link" in twoD) {
      this.config.modeConfig.twoD.link = twoD.link;
      this.config.link = twoD.link;
    }
    // If captionsKeys or showPropertyKeyPrefix changed, invalidate cached display names and font sizes
    // so text is recomputed with the new keys on the next render.
    if ((captionsKeys && JSON.stringify(captionsKeys) !== JSON.stringify(this.config.captionsKeys))
      || (config.showPropertyKeyPrefix !== undefined && config.showPropertyKeyPrefix !== this.config.showPropertyKeyPrefix)) {
      this.nodeDisplayFontSize.clear();
      this.nodeTextLayout.clear();
      this.outsideCaptionMetrics.clear();
      for (const node of this.data.nodes) {
        node.displayName = ["", ""];
      }
    }

    Object.assign(this.config, scalarConfig);

    if (captionsKeys) {
      this.config.captionsKeys = captionsKeys;
    }

    if (layoutOptions) {
      const lo = layoutOptions;
      if (lo.tree) this.config.layoutOptions.tree = { ...this.config.layoutOptions.tree, ...lo.tree };
      if (lo.radial) this.config.layoutOptions.radial = { ...this.config.layoutOptions.radial, ...lo.radial };
      if (lo.force) this.config.layoutOptions.force = { ...this.config.layoutOptions.force, ...lo.force };
    }

    // Clear cached font sizes and display names when node style changes so text gets recalculated
    if (sharedNodeStyleChanged || twoDNodeStyleChanged) {
      this.nodeDisplayFontSize.clear();
      this.nodeTextLayout.clear();
      this.outsideCaptionMetrics.clear();
      for (const node of this.data.nodes) {
        node.displayName = ["", ""];
      }
      // Pending glow repaints hold the old glowDuration's deadline. Drop them so
      // the repaint below re-schedules a still-glowing node against the new one.
      this.clearGlowTimers();
    }

    // Clear cached link label metrics when link style changes
    if (sharedLinkStyleChanged || twoDLinkStyleChanged) {
      this.relationshipsTextCache.clear();
    }

    // Re-apply simulation forces when simulation config changes
    if (simulationChanged && this.graph) {
      this.setupForces();
    }
    if ((simulationChanged || layoutOptions) && this.graph3d) {
      this.graph3d.setupForces();
    }

    // Recompute or clear culling bounds when largeGraph config changes.
    if (largeGraphChanged) {
      if (this.config.largeGraph?.enabled) {
        this.recomputeCullingBoundsIfNeeded();
      } else {
        this.cullingBounds = null;
      }
    }

    // Update event handlers if they were provided
    if (eventHandlersChanged) {
      this.log('Updating event handlers');
      this.updateEventHandlers();
    }

    // Apply background/foreground colors through their dedicated methods
    // which also update the force-graph instance and tooltip styles.
    if (config.backgroundColor && this.graph) {
      this.graph.backgroundColor(this.config.backgroundColor);
    }
    if (config.backgroundColor && this.graph3d) {
      this.graph3d.setBackgroundColor(this.config.backgroundColor);
    } else if (
      (
        sharedNodeStyleChanged
        || sharedLinkStyleChanged
        || sharedInteractionChanged
        || largeGraphChanged
        || threeDLargeGraphChanged
        || threeDVisualConfigChanged
      )
      && this.graph3d
    ) {
      // 3D captions are textures, drawn with these fonts and contrast settings.
      this.graph3d.rebuild();
    }
    if (config.backgroundColor || config.foregroundColor || sharedInteractionChanged) {
      this.updateTooltipStyles();
    }

    // Always trigger a re-render so visual changes apply immediately
    this.triggerRender();

    if (dimension) {
      this.setDimension(dimension).catch((error) => console.error('[FalkorDBCanvas]', error));
    }
  }

  /** The dimension the graph is shown in, or is being switched to. */
  getDimension(): CanvasDimension {
    return this.config.dimension;
  }

  private inactiveRendererError(required: "2D" | "3D"): Error {
    const active = this.graph3d ? "3D" : this.graph ? "2D" : "uninitialized";
    return new Error(`[FalkorDBCanvas] ${required} renderer is not active (current renderer: ${active})`);
  }

  private require2DGraph(): TwoDGraphInstance {
    if (!this.graph) throw this.inactiveRendererError("2D");
    return this.graph;
  }

  private require3DGraph(): ThreeDGraphInstance {
    return this.require3DRenderer().graph;
  }

  private require3DRenderer(): Graph3D {
    if (!this.graph3d) throw this.inactiveRendererError("3D");
    return this.graph3d;
  }

  private getThreeDCameraState(): CameraState {
    if (this.graph3d) return this.graph3d.getCameraState();
    if (!this.container && this.detachedDimension === "3d" && this.detachedCameraState) {
      return cloneCameraState(this.detachedCameraState);
    }
    throw this.inactiveRendererError("3D");
  }

  /**
   * Show the graph flat in 2D or in 3D. Switching lays the graph out afresh
   * and restores that renderer's saved view when available; otherwise it fits
   * the graph to the view. A full setData replacement clears saved views.
   *
   * The 3D renderer (three.js) is downloaded the first time it is needed, so
   * the switch can take a moment; the returned promise settles once it is done,
   * and `onDimensionChange` fires. Until then the current view stays up. A
   * later call overtakes one still loading.
   *
   * Before the element is connected, the dimension is only recorded and the
   * promise settles at once; the graph is shown in it when the element
   * renders. For `'3d'`, `onDimensionChange` fires then; `'2d'` is how the
   * canvas starts anyway, so nothing changes and no event fires.
   *
   * If 3D cannot be shown (the bundle will not load, or WebGL will not
   * start), the promise rejects, the canvas stays or falls back to 2D, and
   * `onDimensionChange('2d')` fires.
   *
   * @param dimension - `'2d'` (default) or `'3d'`
   */
  async setDimension(dimension: CanvasDimension): Promise<void> {
    const request = ++this.dimensionRequest;
    this.config.dimension = dimension;
    this.log('Setting dimension to:', dimension);

    // Not rendered yet: render() mounts whichever dimension is configured.
    if (!this.container) return;

    const shown: CanvasDimension | undefined = this.graph3d ? '3d' : this.graph ? '2d' : undefined;
    if (shown === dimension) return;

    if (dimension === '3d') {
      try {
        const { Graph3D: Graph3DRenderer } = await import("./canvas-3d.js");
        if (request !== this.dimensionRequest || !this.container) return;
        this.mount3D(Graph3DRenderer);
      } catch (error) {
        // The bundle would not load, or WebGL would not start: stay usable in
        // 2D, mounting it again if the failed switch had already taken it down.
        if (request === this.dimensionRequest) {
          this.config.dimension = '2d';
          if (!this.graph) this.mount2D();
          this.config.eventHandlers?.onDimensionChange?.('2d');
        }
        throw error;
      }
    } else {
      this.mount2D();
    }

    this.config.eventHandlers?.onDimensionChange?.(dimension);
  }

  /** Drop whichever renderer is mounted, leaving the container empty. */
  private unmountRenderer() {
    this.clearAutoFitTimers();
    if (this.graph) this.detachedViewport = this.getTwoDViewport();
    if (this.graph3d) this.detachedCameraState = this.graph3d.getCameraState();
    if (this.graph) {
      this.graph._destructor();
      this.graph = undefined;
    }
    if (this.graph3d) {
      this.graph3d.destroy();
      this.graph3d = null;
    }
    // force-graph leaves its canvas behind when destroyed.
    this.container?.replaceChildren();
    this.lastTransform = null;
    this.cullingBounds = null;
    this.cullingZoom = 1;
    this.cullingContext = null;
  }

  private mount3D(Graph3DRenderer: typeof Graph3D) {
    if (!this.container) return;
    this.unmountRenderer();

    // Lay out from scratch: 2D positions and pins would flatten the 3D layout.
    for (const node of this.data.nodes as Node3D[]) {
      delete node.x; delete node.y; delete node.z;
      delete node.vx; delete node.vy; delete node.vz;
      delete node.fx; delete node.fy; delete node.fz;
    }

    const getConfig = () => this.config;
    const getData = () => this.data;
    this.graph3d = new Graph3DRenderer(this.container, {
      get config() { return getConfig(); },
      get data() { return getData(); },
      getOrderedNodes: () => this.getOrderedNodes(),
      getOrderedLinks: () => this.getOrderedLinks(),
      observeNodeSelections: (nodes: readonly GraphNode[]) => this.observeNodeSelections(nodes),
      observeLinkSelections: (links: readonly GraphLink[]) => this.observeLinkSelections(links),
      getNodeSelectionState: (id: number) => this.getNodeSelectionState(id),
      getLinkSelectionState: (id: number) => this.getLinkSelectionState(id),
      log: (...args: unknown[]) => this.log(...args),
      setEngineStatus: (isRunning: boolean) => this.updateCanvasSimulationAttribute(isRunning),
    });

    const { width, height } = this.container.getBoundingClientRect();
    if (width > 0 && height > 0) this.graph3d.setSize(width, height);

    const cameraState = this.detachedCameraState;
    this.graph3d.applyLayout(!cameraState);
    if (cameraState) this.graph3d.setCameraState(cameraState);
  }

  private mount2D() {
    if (!this.container) return;
    this.unmountRenderer();

    // The x/y the 3D layout left behind seed the 2D one; depth is dropped.
    for (const node of this.data.nodes as Node3D[]) {
      delete node.z; delete node.vz; delete node.fz;
    }

    this.initGraph();
    const { width, height } = this.container.getBoundingClientRect();
    if (this.graph && width > 0 && height > 0) this.graph.width(width).height(height);

    this.applyLayout(!this.detachedViewport);
  }

  /**
   * Set the canvas width in pixels.
   * @param width - Width in pixels
   */
  setWidth(width: number) {
    if (this.config.width === width) return;
    this.log('Setting width to:', width);
    this.config.width = width;
    if (this.graph) {
      this.graph.width(width);
      this.recomputeCullingBoundsIfNeeded();
    }
    this.graph3d?.setSize(width, this.graph3d.graph.height());
  }

  /**
   * Set the canvas height in pixels.
   * @param height - Height in pixels
   */
  setHeight(height: number) {
    if (this.config.height === height) return;
    this.log('Setting height to:', height);
    this.config.height = height;
    if (this.graph) {
      this.graph.height(height);
      this.recomputeCullingBoundsIfNeeded();
    }
    this.graph3d?.setSize(this.graph3d.graph.width(), height);
  }

  /**
   * Set the canvas background color.
   * @param color - CSS color string (hex, hsl, etc.)
   */
  setBackgroundColor(color: string) {
    if (this.config.backgroundColor === color) return;
    this.log('Setting background color to:', color);
    this.config.backgroundColor = color;
    if (this.graph) {
      this.graph.backgroundColor(color);
    }
    this.graph3d?.setBackgroundColor(color);
    this.updateTooltipStyles();
  }

  /**
   * Set the foreground color used for strokes, labels, and borders.
   * @param color - CSS color string (hex, hsl, etc.)
   */
  setForegroundColor(color: string) {
    if (this.config.foregroundColor === color) return;
    this.log('Setting foreground color to:', color);
    this.config.foregroundColor = color;
    this.updateTooltipStyles();
    this.triggerRender();
  }

  /**
   * Enable or disable the force simulation animation.
   * When disabled, nodes are frozen in place.
   * @param enabled - Whether animation/simulation should run
   */
  setAnimation(enabled: boolean) {
    if (this.config.animation === enabled) return;
    this.config.animation = enabled;
    if (this.graph3d) {
      this.graph3d.setAnimation(enabled);
      return;
    }
    if (!this.graph) return;

    if (enabled && isForceLayout(this.config.layoutMode) && !this.config.pinOnDragEnd) {
      // Turn animation on: unpin nodes and let the simulation run
      const graphNodes = this.graph.graphData().nodes as GraphNode[];
      unpinAllNodes(graphNodes);
      unpinAllNodes(this.data.nodes);
      this.graph.cooldownTicks(Infinity);
      this.graph.d3ReheatSimulation();
      this.updateCanvasSimulationAttribute(true);
    } else if (!enabled) {
      // Turn animation off: freeze the simulation and pin nodes in place
      this.graph.cooldownTicks(0);
      const graphNodes = this.graph.graphData().nodes as GraphNode[];
      pinAllNodes(graphNodes);
      pinAllNodes(this.data.nodes);
      this.updateCanvasSimulationAttribute(false);
    }
  }

  /**
   * Enable or disable the dim/focus effect.
   * When enabled, nodes and links for which `isNodeDimmed`/`isLinkDimmed` return
   * `true` are rendered at reduced opacity (`dimOpacity`).
   * When disabled (default), all elements render at full opacity regardless of
   * the dim predicates.
   * @param enabled - Whether to activate focus-mode dimming
   */
  setDimmed(enabled: boolean) {
    if (this.config.dimmed === enabled) return;
    this.config.dimmed = enabled;
    this.triggerRender();
  }



  /**
   * Set whether nodes should remain pinned after being dragged.
   * When enabled, all existing nodes are pinned and simulation stops.
   * When disabled, nodes are unpinned and simulation may resume (if animation is on).
   * @param pin - Whether to pin nodes on drag end
   */
  setPinOnDragEnd(pin: boolean) {
    if (this.config.pinOnDragEnd === pin) return;
    this.config.pinOnDragEnd = pin;
    if (this.graph3d) {
      this.graph3d.setPinned(pin);
      this.config.eventHandlers?.onPinChange?.(pin);
      return;
    }
    if (pin) {
      pinAllNodes(this.data.nodes);
      if (this.graph) {
        this.graph.cooldownTicks(0);
        this.updateCanvasSimulationAttribute(false);
      }
    } else {
      unpinAllNodes(this.data.nodes);
      if (this.graph) {
        // If animation is on and force layout, let simulation keep running
        if (this.config.animation && isForceLayout(this.config.layoutMode)) {
          this.graph.cooldownTicks(Infinity);
          this.graph.d3ReheatSimulation();
          this.updateCanvasSimulationAttribute(true);
        }
      }
    }
    this.config.eventHandlers?.onPinChange?.(pin);
  }

  /**
   * Switch to a different layout algorithm and recompute positions.
   * @param layoutMode - The layout to apply: 'force', 'tree', or 'radial'
   */
  setLayout(layoutMode: LayoutMode) {
    this.config.layoutMode = layoutMode;
    this.config.eventHandlers?.onLayoutChange?.(layoutMode);
    this.applyLayout();
  }

  /**
   * Update layout-specific options (direction, spacing, etc.) and recompute positions.
   * Only the provided sub-options are changed; others retain their current values.
   * @param options - Partial layout options to merge in
   */
  setLayoutOptions(options: Partial<LayoutOptions>) {
    // Deep merge each layout-specific section
    if (options.tree) {
      this.config.layoutOptions.tree = { ...this.config.layoutOptions.tree, ...options.tree };
    }
    if (options.radial) {
      this.config.layoutOptions.radial = { ...this.config.layoutOptions.radial, ...options.radial };
    }
    if (options.force) {
      this.config.layoutOptions.force = { ...this.config.layoutOptions.force, ...options.force };
    }
    this.applyLayout();
  }

  private applyLayout(zoomToFit = true) {
    if (this.graph3d) {
      // Fits once the new layout has landed rather than after a fixed delay.
      this.graph3d.applyLayout(zoomToFit);
      return;
    }
    if (!this.graph) return;

    const layoutMode = this.config.layoutMode;
    const layoutOptions = this.config.layoutOptions;

    if (layoutMode === 'tree') {
      unpinAllNodes(this.data.nodes);
      computeTreePositions(this.data, layoutOptions);

      // Pin nodes and render
      this.config.pinOnDragEnd = true;
      this.config.eventHandlers?.onPinChange?.(true);
      this.graph.cooldownTicks(0);
      this.graph.warmupTicks(0);
      this.graph.graphData(this.data);
      this.updateCanvasSimulationAttribute(false);
    } else if (layoutMode === 'radial') {
      // Deterministic radial layout — each level forms a perfect circle
      this.graph.dagMode(null as any);
      unpinAllNodes(this.data.nodes);
      computeRadialPositions(this.data, layoutOptions);

      // Pin nodes and render
      this.config.pinOnDragEnd = true;
      this.config.eventHandlers?.onPinChange?.(true);
      this.graph.cooldownTicks(0);
      this.graph.warmupTicks(0);
      this.graph.graphData(this.data);
      this.updateCanvasSimulationAttribute(false);
    } else {
      // Force layout — restore all forces, let simulation run
      this.graph.dagMode(null as any);
      this.graph.d3Force('link', d3.forceLink());
      this.graph.d3Force('center', d3.forceCenter(0, 0));
      this.graph.d3Force('centerX', d3.forceX(0).strength(this.config.simulation.centerStrength));
      this.graph.d3Force('centerY', d3.forceY(0).strength(this.config.simulation.centerStrength));
      this.setupForces();

      this.config.pinOnDragEnd = false;
      this.config.eventHandlers?.onPinChange?.(false);

      this.runForceWarmup();
    }

    // Delay zoomToFit so force-graph renders the new positions first
    if (zoomToFit) {
      this.scheduleAutoFit(() => this.zoomToFit(), this.config.interaction.zoomToFitDelay);
    }
  }

  /**
   * Get the current graph data as a plain Data object (nodes reference by ID, no internal state).
   * @returns A copy of the current graph data
   */
  getData(): Data {
    return graphDataToData(this.data);
  }

  /**
   * Replace the entire graph data. Computes layout positions for all nodes
   * and auto-zooms to fit. This is a full replacement — use `setGraphData` for
   * incremental updates that preserve existing node positions.
   *
   * @param data - The new graph data (nodes + links)
   */
  setData(data: Data) {
    this.log('setData called with', data.nodes.length, 'nodes and', data.links.length, 'links');
    const graphData = dataToGraphData(data, undefined, undefined, this.config.linkStyle.parallelEdgeCurveMultiplier);
    this.detachedViewport = undefined;
    this.detachedCameraState = undefined;
    // Convert data and apply circular layout to new nodes only
    this.data = graphData;
    this.nodeSelectionOrder.reset();
    this.linkSelectionOrder.reset();
    this.refreshSelectionOrder();

    // A full replacement can reuse node ids for different nodes, so drop
    // everything cached per id; pending glow repaints belong to the old graph.
    this.nodeDisplayFontSize.clear();
    this.nodeTextLayout.clear();
    this.outsideCaptionMetrics.clear();
    this.clearGlowTimers();

    // Initialize graph if it hasn't been initialized yet
    if (!this.graph && !this.graph3d && this.container && this.config.dimension === '2d') {
      this.log('Initializing graph');
      this.initGraph();
    }

    if (this.graph3d) {
      this.applyLayout();
      return;
    }

    if (!this.graph) return;

    this.log('Calculating node degrees and setting up forces');
    this.calculateNodeDegree();
    this.setupForces();

    if (this.data.nodes.length === 0) {
      this.graph.graphData(this.data);
      return;
    }

    // Apply layout based on mode
    const layoutMode = this.config.layoutMode;
    const layoutOptions = this.config.layoutOptions;

    this.graph.dagMode(null as any);

    if (layoutMode === 'tree') {
      computeTreePositions(this.data, layoutOptions);
      this.graph.cooldownTicks(0);
      this.graph.warmupTicks(0);
      this.graph.graphData(this.data);
      this.updateCanvasSimulationAttribute(false);
    } else if (layoutMode === 'radial') {
      // Deterministic radial layout — positions computed directly
      computeRadialPositions(this.data, layoutOptions);
      this.config.pinOnDragEnd = true;
      this.config.eventHandlers?.onPinChange?.(true);
      this.graph.cooldownTicks(0);
      this.graph.warmupTicks(0);
      this.graph.graphData(this.data);
      this.updateCanvasSimulationAttribute(false);
    } else {
      // Force layout
      this.runForceWarmup();
    }

    // Auto zoom to fit (delay to let positions render)
    const nodeCount = this.data.nodes.length;
    this.scheduleAutoFit(() => {
      this.zoomToFit(1);
      // For very small graphs the force simulation may push nodes far apart,
      // producing a near-zero zoom that makes them invisible.
      // zoomToFit is now synchronous, so this.graph.zoom() reflects the new
      // value immediately and we can enforce a readable minimum.
      if (nodeCount > 0 && nodeCount <= 3 && this.graph) {
        const z = this.graph.zoom() ?? 1;
        if (z < 1.0) this.graph.zoom(1.0);
      }
    }, this.config.interaction.zoomToFitDelay);
  }

  /**
   * Get the current viewport state (zoom level and center position).
   * While disconnected, returns the saved 2D viewport if the element was left
   * in 2D. Throws while 3D is active or when no 2D viewport is available.
   */
  private getTwoDViewport(): TwoDViewportState {
    // Disconnected: the view as it was left. Otherwise, a 2D zoom-and-centre
    // does not describe a 3D camera.
    if (!this.graph) {
      // A copy, like the live path's fresh snapshot, so a caller adjusting it
      // cannot change what later reads return.
      if (!this.container && this.detachedDimension === "2d" && this.detachedViewport) {
        return { ...this.detachedViewport };
      }
      throw this.inactiveRendererError("2D");
    }

    const { x: centerX, y: centerY } = this.graph.centerAt();
    const zoom = this.graph.zoom();

    this.log('Getting viewport - zoom:', zoom, 'center:', centerX, centerY);
    return {
      zoom,
      centerX,
      centerY,
    };
  }

  /**
   * Restore a previously saved viewport state (zoom and center).
   * Ignored while the graph is shown in 3D.
   * @param viewport - The viewport state to restore
   */
  private setTwoDViewport(viewport: TwoDViewportState) {
    this.log('Setting viewport:', viewport);
    if (!viewport) return;
    const graph = this.require2DGraph();
    this.clearAutoFitTimers();
    graph.centerAt(viewport.centerX, viewport.centerY, 0);
    graph.zoom(viewport.zoom, 0);
  }

  private setThreeDCameraState(state: CameraState) {
    const renderer = this.require3DRenderer();
    this.clearAutoFitTimers();
    renderer.setCameraState(state);
  }

  /**
   * Get the internal graph data with resolved references (GraphNode/GraphLink objects).
   * Useful for reading current positions and runtime state. In 3D, nodes
   * also carry `z`.
   */
  getGraphData(): GraphData {
    return this.data;
  }

  getOrderedNodes(): readonly GraphNode[] {
    if (this.nodeOrderDirty) {
      this.orderedNodes = this.nodeSelectionOrder.sort(this.data.nodes);
      this.nodeOrderDirty = false;
    }
    return this.orderedNodes;
  }

  getOrderedLinks(): readonly GraphLink[] {
    if (this.linkOrderDirty) {
      this.orderedLinks = this.linkSelectionOrder.sort(this.data.links);
      this.linkOrderDirty = false;
    }
    return this.orderedLinks;
  }

  observeNodeSelections(nodes: readonly GraphNode[]) {
    if (this.nodeSelectionOrder.observe(nodes, (node) => this.config.isNodeSelected?.(node) ?? false)) {
      this.nodeOrderDirty = true;
    }
  }

  observeLinkSelections(links: readonly GraphLink[]) {
    if (this.linkSelectionOrder.observe(links, (link) => this.config.isLinkSelected?.(link) ?? false)) {
      this.linkOrderDirty = true;
    }
  }

  getNodeSelectionState(id: number) {
    return this.nodeSelectionOrder.getState(id);
  }

  getLinkSelectionState(id: number) {
    return this.linkSelectionOrder.getState(id);
  }

  /**
   * Trigger a repaint after in-place property mutations on nodes/links
   * (e.g. visibility, color, size, data attributes).
   * For deterministic layouts (tree, radial), recomputes positions
   * to account for any size changes.
   */
  refresh() {
    // Clear font size cache so text re-fits updated node sizes
    this.nodeDisplayFontSize.clear();
    this.nodeTextLayout.clear();
    this.outsideCaptionMetrics.clear();
    // The repaint below re-schedules any node that is still glowing.
    this.clearGlowTimers();
    // Clear display names so text re-wraps for the new node sizes
    for (const node of this.data.nodes) {
      node.displayName = ["", ""];
    }
    // Clear link label cache in case link colors/properties changed
    this.relationshipsTextCache.clear();

    if (this.graph3d) {
      // Sizes and shapes are built into the 3D objects.
      this.graph3d.refresh();
      return;
    }

    const layoutMode = this.config.layoutMode;
    if (layoutMode === 'tree' || layoutMode === 'radial') {
      // Recompute layout to handle node size changes
      this.applyLayout(false);
    } else {
      // Callers mutate the live links from getGraphData(), and d3 caches link
      // strengths and distances at initialise time. Re-binding the links
      // re-derives both (through the visibility filter) without re-applying the
      // rest of setupForces(), which would overwrite any forces the host tuned.
      const linkForce = this.graph?.d3Force("link");
      if (linkForce) this.bindVisibleLinks(linkForce);
      this.triggerRender();
    }
  }

  /**
   * Incrementally update the graph data. Preserves positions of existing nodes,
   * positions new nodes near their connected parent, and removes nodes/links
   * that are no longer in the input. Recomputes layout for tree/radial modes.
   *
   * @param data - The updated graph data (full replacement, but positions are preserved)
   */
  setGraphData(data: Data) {
    this.log('setGraphData called with', data.nodes.length, 'nodes and', data.links.length, 'links');

    const existingNodesMap = new Map(this.data.nodes.map(n => [n.id, n]));
    const incomingNodeIds = new Set(data.nodes.map(n => n.id));

    // Track removals before converting
    const removedNodes = this.data.nodes.filter(n => !incomingNodeIds.has(n.id)).length;

    // Use dataToGraphData with existing nodes map — reuses existing nodes, creates new ones
    const prevNodeCount = existingNodesMap.size;
    const converted = dataToGraphData(data, undefined, existingNodesMap, this.config.linkStyle.parallelEdgeCurveMultiplier);
    const hasNewNodes = converted.nodes.length > prevNodeCount - removedNodes;
    const hasNewLinks = converted.links.length > this.data.links.filter(l => 
      incomingNodeIds.has(l.source.id) && incomingNodeIds.has(l.target.id)
    ).length - removedNodes;

    this.data = converted;
    this.refreshSelectionOrder();

    // Invalidate display caches — reused nodes may have new color/size/data
    // that affects text wrapping or font sizing.
    this.nodeDisplayFontSize.clear();
    this.nodeTextLayout.clear();
    this.outsideCaptionMetrics.clear();
    for (const node of this.data.nodes) {
      node.displayName = ["", ""];
    }
    this.relationshipsTextCache.clear();
    // The update repaints, which re-schedules any node that is still glowing.
    this.clearGlowTimers();

    if (this.graph3d) {
      // Existing nodes keep their place; the simulation places new ones.
      this.graph3d.updateData();
      return;
    }

    if (!this.graph) return;

    this.calculateNodeDegree();

    if (hasNewNodes) {
      if (isForceLayout(this.config.layoutMode)) {
        // Force layout: position new nodes near their connected parent, then warmup
        const newNodes = this.data.nodes.filter(n => !existingNodesMap.has(n.id));
        const newNodeIds = new Set(newNodes.map(n => n.id));
        for (const node of newNodes) {
          const parentLink = this.data.links.find(l =>
            (l.source.id === node.id && !newNodeIds.has(l.target.id)) ||
            (l.target.id === node.id && !newNodeIds.has(l.source.id))
          );
          if (parentLink) {
            const parent = newNodeIds.has(parentLink.source.id) ? parentLink.target : parentLink.source;
            const angle = Math.random() * 2 * Math.PI;
            const dist = 40 + Math.random() * 30;
            node.x = (parent.x ?? 0) + Math.cos(angle) * dist;
            node.y = (parent.y ?? 0) + Math.sin(angle) * dist;
          }
        }

        this.graph.dagMode(null as any);
        this.graph.d3Force('link', d3.forceLink());
        this.setupForces();
        this.runForceWarmup();
      } else {
        // Non-force layout (tree/radial): reapply the current layout
        this.applyLayout(false);
      }
    } else if (hasNewLinks && !isForceLayout(this.config.layoutMode)) {
      // New edges change the tree structure — recompute positions
      this.applyLayout(false);
    } else if (removedNodes > 0 && !isForceLayout(this.config.layoutMode)) {
      // Nodes were removed (collapse) — recompute layout to close gaps
      this.applyLayout(false);
    } else {
      this.graph.graphData(this.data);
      this.triggerRender();
    }
  }

  /** Get the current zoom level */
  public getZoom(): number {
    if (this.graph3d) return this.graph3d.getZoom();
    return this.graph?.zoom() || 0;
  }

  /**
   * Get viewport culling statistics for debugging large-graph performance.
   * Shows how many nodes/links are visible vs total.
   */
  private getTwoDCullingStats(): { enabled: boolean; bounds: TwoDWorldBounds | null; zoom: number; visibleNodes: number; totalNodes: number; visibleLinks: number; totalLinks: number } {
    this.require2DGraph();
    const enabled = this.config.largeGraph?.enabled ?? false;
    const totalNodes = this.data.nodes.length;
    const totalLinks = this.data.links.length;
    let visibleNodes = this.data.nodes.filter(node => node.visible !== false).length;
    let visibleLinks = this.data.links.filter(link => link.visible !== false).length;
    if (enabled && this.cullingBounds) {
      visibleNodes = this.data.nodes.filter(n =>
        n.visible !== false && (
          this.isNodeInRenderBounds(n) ||
          (this.cullingContext !== null && this.isOutsideCaptionInCullingBounds(n, this.cullingContext))
        ),
      ).length;
      visibleLinks = this.data.links.filter(l => l.visible !== false && this.isLinkInCullingBounds(l)).length;
    }
    return {
      enabled,
      bounds: this.cullingBounds,
      zoom: this.cullingZoom,
      visibleNodes,
      totalNodes,
      visibleLinks,
      totalLinks,
    };
  }

  /**
   * Programmatically set the zoom level.
   * @param zoomLevel - The desired zoom scale (1 = 100%)
   */
  public zoom(zoomLevel: number): void {
    if (this.graph3d) {
      this.graph3d.zoom(zoomLevel);
      return;
    }
    if (!this.graph) return;

    this.log('Setting zoom level to:', zoomLevel);
    this.graph.zoom(zoomLevel);
  }

  /**
   * Pan the viewport so the given world-space coordinates are at the center.
   * @param x - World X coordinate
   * @param y - World Y coordinate
   * @param duration - Transition duration in ms (default 0 = instant)
   */
  public centerAt(x: number, y: number, duration = 0): void {
    if (this.graph3d) {
      this.graph3d.centerAt(x, y, duration);
      return;
    }
    this.graph?.centerAt(x, y, duration);
  }

  /**
   * Zoom the viewport to fit all visible nodes (or a filtered subset).
   * Respects maxZoom and padding configuration.
   *
   * @param paddingMultiplier - Multiplier for the configured padding (default 1)
   * @param filter - Optional filter function to zoom only to specific nodes
   */
  /**
   * Zoom the viewport to fit all visible nodes (or a filtered subset).
   *
   * Unlike the underlying force-graph `zoomToFit`, this implementation is
   * **synchronous**: it computes the bounding box, derives the fit zoom, and
   * calls `centerAt` + `zoom` directly so callers can read the new zoom level
   * immediately after the call returns.
   *
   * @param zoomMultiplier - Scale factor applied to the computed fit-zoom (0–2).
   *   `1` uses the natural fit zoom, `>1` zooms in further, `<1` zooms out further.
   *   Default: `1`.
   * @param filter - Optional predicate to zoom only to a subset of nodes.
   */
  public zoomToFit(zoomMultiplier = 1, filter?: (node: GraphNode) => boolean) {
    if (this.graph3d) {
      this.graph3d.zoomToFit(filter, zoomMultiplier);
      return;
    }
    if (!this.graph || !this.shadowRoot) return;

    // Get canvas from shadow DOM
    const canvas = this.shadowRoot.querySelector("canvas") as HTMLCanvasElement;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const nodes = filter ? this.data.nodes.filter(filter) : this.data.nodes;

    if (nodes.length === 0) return;

    // Compute node bounding box
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of nodes) {
      if (n.x !== undefined && n.y !== undefined) {
        minX = Math.min(minX, n.x);
        maxX = Math.max(maxX, n.x);
        minY = Math.min(minY, n.y);
        maxY = Math.max(maxY, n.y);
      }
    }

    // No node had valid coordinates yet (layout hasn't run); fall back to the library default.
    if (!isFinite(minX)) {
      const padding = Math.min(rect.width, rect.height) * this.config.interaction.zoomToFitPadding;
      this.graph.zoomToFit(0, padding, filter);
      return;
    }

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const worldWidth = maxX - minX;
    const worldHeight = maxY - minY;
    const maxZoom = this.config.interaction.zoomToFitMaxZoom ?? 8;

    let zoom: number;
    if (worldWidth === 0 && worldHeight === 0) {
      // Single node or all nodes overlapping: zoom to max
      zoom = maxZoom;
    } else {
      // Compute natural fit zoom with the configured edge padding
      const minDimension = Math.min(rect.width, rect.height);
      const padding = minDimension * this.config.interaction.zoomToFitPadding;
      const availableW = Math.max(rect.width - 2 * padding, 0);
      const availableH = Math.max(rect.height - 2 * padding, 0);
      
      // Cap effective world dimensions to prevent over-zoom on small node sets.
      // When the bounding box is tiny relative to the viewport, the effective dimensions
      // are floored to 70% of the available viewport, limiting auto-zoom to ~1.43x
      // (availableViewport / (0.7 * availableViewport) = 1/0.7 ≈ 1.43).
      const minWorldW = availableW * 0.7;
      const minWorldH = availableH * 0.7;
      const effectiveWorldW = Math.max(worldWidth, minWorldW);
      const effectiveWorldH = Math.max(worldHeight, minWorldH);

      zoom = Math.min(availableW / effectiveWorldW, availableH / effectiveWorldH);
      // Guard against NaN when both the canvas dimension and the world dimension are 0
      // (e.g., a hidden canvas combined with all nodes sharing the same coordinate axis).
      if (!isFinite(zoom)) zoom = maxZoom;
    }

    // Apply the caller-supplied multiplier then clamp to the configured max
    zoom = Math.min(zoom * zoomMultiplier, maxZoom);
    // Never collapse to zero (can happen with extreme zoomMultiplier values)
    zoom = Math.max(zoom, 0.01);

    this.log('Zooming to fit: center=(', centerX, ',', centerY, ') zoom=', zoom, ' multiplier=', zoomMultiplier);
    this.graph.centerAt(centerX, centerY, 0);
    this.graph.zoom(zoom);
  }

  /**
   * Queues the repaint that ends `nodeId`'s glow. Called from the draw loop, so
   * it collapses the one-timer-per-frame a glowing node would otherwise queue.
   */
  private clearGlowTimers() {
    this.glowRenderScheduled.forEach(clearTimeout);
    this.glowRenderScheduled.clear();
  }

  private clearAutoFitTimers() {
    this.autoFitTimers.forEach(clearTimeout);
    this.autoFitTimers.clear();
  }

  private scheduleAutoFit(callback: () => void, delay: number) {
    const timer = setTimeout(() => {
      this.autoFitTimers.delete(timer);
      callback();
    }, delay);
    this.autoFitTimers.add(timer);
  }

  private scheduleGlowRender(nodeId: number, delay: number) {
    if (this.glowRenderScheduled.has(nodeId)) return;

    this.glowRenderScheduled.set(
      nodeId,
      setTimeout(() => {
        this.glowRenderScheduled.delete(nodeId);
        this.triggerRender();
      }, delay),
    );
  }

  private triggerRender() {
    this.nodeOrderDirty = true;
    this.linkOrderDirty = true;
    this.selectionObservationDirty = true;
    // Restyle also wakes an idle 3D renderer for the updated objects.
    if (this.graph3d) {
      this.graph3d.restyle();
      return;
    }
    if (!this.graph) return;

    // Temporarily disable auto-pause so force-graph renders a frame even though
    // the simulation is stopped.  Restore after two animation frames.
    this.graph.autoPauseRedraw(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.graph?.autoPauseRedraw(true);
      });
    });
  }

  private updateCanvasSimulationAttribute(isRunning: boolean) {
    if (!this.shadowRoot) return;

    const canvas = this.shadowRoot.querySelector("canvas") as HTMLCanvasElement;

    if (canvas) {
      canvas.setAttribute('data-engine-status', isRunning ? "running" : "stopped");
    }
  }

  private calculateNodeDegree() {
    this.log('Calculating node degrees for', this.data.nodes.length, 'nodes');
    this.nodeDegreeMap.clear();
    const { nodes, links } = this.data;

    nodes.forEach((node) => this.nodeDegreeMap.set(node.id, 0));

    links.forEach((link) => {
      const sourceId = link.source.id;
      const targetId = link.target.id;

      this.nodeDegreeMap.set(
        sourceId,
        (this.nodeDegreeMap.get(sourceId) || 0) + 1
      );
      this.nodeDegreeMap.set(
        targetId,
        (this.nodeDegreeMap.get(targetId) || 0) + 1
      );
    });
  }

  private render() {
    if (!this.shadowRoot) return;

    this.log('Rendering canvas component');
    // Create container
    this.container = document.createElement("div");
    this.container.style.width = "100%";
    this.container.style.height = "100%";
    this.container.style.position = "relative";

    // Add styles using standalone function
    const style = createStyles(this.config.backgroundColor, this.config.foregroundColor, this.config.interaction);

    this.shadowRoot.appendChild(style);
    this.shadowRoot.appendChild(this.container);

    if (this.config.dimension === '3d') {
      this.setDimension('3d').catch((error) => console.error('[FalkorDBCanvas]', error));
    } else {
      this.initGraph();
    }
    this.setupResizeObserver();
  }

  private setupResizeObserver() {
    if (!this.container) return;

    this.log('Setting up resize observer');
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          this.graph3d?.setSize(width, height);
        }
        if (this.graph && width > 0 && height > 0) {
          this.log('Container resized to:', width, 'x', height);
          this.graph.width(width).height(height);
          this.recomputeCullingBoundsIfNeeded();
          this.selectionObservationDirty = true;
        }
      }
    });

    this.resizeObserver.observe(this.container);
  }

  private initGraph() {
    if (!this.container) return;

    this.refreshSelectionOrder();
    this.log('Initializing force graph with', this.data.nodes.length, 'nodes and', this.data.links.length, 'links');
    this.calculateNodeDegree();

    // Initialize force-graph
    // Cast to any for the factory call pattern; the result has the 2D instance type.
    this.graph = (ForceGraph as any)()(this.container)
      .width(this.config.width || 800)
      .height(this.config.height || 600)
      .backgroundColor(this.config.backgroundColor)
      .graphData(this.data)
      .nodeCanvasObjectMode(() => this.nodeMode)
      .linkCanvasObjectMode(() => this.linkMode)
      .nodeLabel((node: GraphNode) =>
        getNodeDisplayText(node, this.config.captionsKeys, this.config.showPropertyKeyPrefix)
      )
      .linkLabel((link: GraphLink) => link.relationship)
      .linkDirectionalArrowLength(0)
      .linkWidth(0)
      .linkCurvature("curve")
      .linkVisibility("visible")
      .nodeVisibility("visible")
      .cooldownTicks(0)
      .cooldownTime(Infinity)
      .enableNodeDrag(true)
      .enableZoomInteraction(true)
      .enablePanInteraction(true);

    this.bindEventHandlers();

    // Setup forces
    this.setupForces();
    if (this.detachedViewport) this.setTwoDViewport(this.detachedViewport);
    this.log('Force graph initialization complete');
  }

  private refreshSelectionOrder() {
    this.nodeSelectionOrder.prune(this.data.nodes);
    this.linkSelectionOrder.prune(this.data.links);
    this.nodeOrderDirty = true;
    this.linkOrderDirty = true;
    this.selectionObservationDirty = true;
  }

  /**
   * Run the force simulation warmup synchronously and show the result.
   * Resets node positions so d3 computes a fresh layout, then pins if needed.
   * @param freeNodeIds - if provided, only these nodes are free to move; all others are pinned.
   */
  private runForceWarmup(freeNodeIds?: Set<number>) {
    if (!this.graph) return;

    if (freeNodeIds) {
      // Local warmup: only unpin specified nodes, keep the rest pinned
      this.data.nodes.forEach(n => {
        if (freeNodeIds.has(n.id)) {
          delete n.fx; delete n.fy; n.vx = 0; n.vy = 0;
        } else {
          n.fx = n.x; n.fy = n.y;
        }
      });
      // Disable center forces during local warmup — free nodes should cluster
      // around their parent, not get pulled to origin
      this.graph.d3Force('centerX', null);
      this.graph.d3Force('centerY', null);
    } else {
      // Full warmup: unpin all nodes
      this.data.nodes.forEach(n => { delete n.fx; delete n.fy; n.vx = 0; n.vy = 0; });
    }

    this.graph.cooldownTicks(0);
    this.graph.warmupTicks(this.config.simulation.warmupTicks);

    if (this.config.animation) {
      this.graph.graphData(this.data);
      // Restore center forces after graphData applies
      if (freeNodeIds) {
        this.graph.d3Force('centerX', d3.forceX(0).strength(this.config.simulation.centerStrength));
        this.graph.d3Force('centerY', d3.forceY(0).strength(this.config.simulation.centerStrength));
      }
      this.graph.cooldownTicks(Infinity);
      this.graph.d3ReheatSimulation();
      this.updateCanvasSimulationAttribute(true);
    } else {
      // Pin all nodes once the engine stops
      this.graph.onEngineStop(() => {
        pinAllNodes(this.data.nodes);
        this.graph!.onEngineStop(() => {});
        // Restore center forces after warmup settles
        if (freeNodeIds) {
          this.graph!.d3Force('centerX', d3.forceX(0).strength(this.config.simulation.centerStrength));
          this.graph!.d3Force('centerY', d3.forceY(0).strength(this.config.simulation.centerStrength));
        }
      });
      this.graph.graphData(this.data);
      this.updateCanvasSimulationAttribute(false);
    }
  }

  /**
   * Binds the current links to `linkForce`, first wrapping its `links` binder so
   * hidden links are dropped (once per force). The force may be one a host set
   * through `getGraph().d3Force("link", ...)`, so every caller goes through here.
   * Binding runs d3's initialize(), which re-derives link strengths and distances.
   */
  private bindVisibleLinks(linkForce: object) {
    wrapVisibleLinks(linkForce).links(this.data.links);
  }

  private setupForces() {
    this.log('Setting up force simulation');
    const linkForce = this.graph?.d3Force("link");

    if (!linkForce) return;
    if (!this.graph) return;

    const linkDist = this.config.layoutOptions.force?.linkDistance ?? LINK_DISTANCE;
    const collisionPad = this.config.layoutOptions.force?.collisionPadding ?? 25;

    // force-graph's linkVisibility only filters drawing; see wrapVisibleLinks.
    this.bindVisibleLinks(linkForce);

    // distance based on node size + constant
    linkForce
      .distance((link: GraphLink) => {
        const sourceSize = link.source.size;
        const targetSize = link.target.size;
        return sourceSize + targetSize + linkDist * 2;
      });

    // Collision force - node size + padding (can be disabled for large graphs)
    const nodeCount = this.graph.graphData()?.nodes?.length ?? 0;
    const disableCollisionAbove = this.config.simulation.disableCollisionAbove;
    if (disableCollisionAbove > 0 && nodeCount > disableCollisionAbove) {
      this.graph.d3Force("collide", null);
    } else {
      this.graph.d3Force(
        "collide",
        d3.forceCollide((node: GraphNode) => node.size + collisionPad)
      );
    }

    // Center forces - separate X and Y forces
    this.graph.d3Force(
      "centerX",
      d3.forceX(0).strength(this.config.simulation.centerStrength)
    );

    this.graph.d3Force(
      "centerY",
      d3.forceY(0).strength(this.config.simulation.centerStrength)
    );

    // Charge force
    const chargeForce = this.graph.d3Force("charge");
    if (chargeForce) {
      chargeForce.strength(this.config.simulation.chargeStrength);
      // Limit charge interaction distance for performance on large graphs
      const distMaxConfig = this.config.simulation.chargeDistanceMax;
      let distMax: number;
      if (distMaxConfig === "auto") {
        distMax = Math.sqrt(nodeCount) * 30;
      } else {
        distMax = distMaxConfig;
      }
      if (chargeForce.distanceMax) {
        // Always update the setter; use Infinity to reset to unlimited when the
        // cap is cleared (distMaxConfig === undefined).
        chargeForce.distanceMax(isFinite(distMax) ? distMax : Infinity);
      }
    }

    // Set velocity decay and alpha min
    // Access the underlying d3 simulation
    const simulation = this.graph.d3Force('simulation');
    if (simulation && typeof simulation === 'object') {
      // @ts-ignore - accessing d3 simulation methods
      if (simulation.velocityDecay) simulation.velocityDecay(this.config.simulation.velocityDecay);
      // @ts-ignore
      if (simulation.alphaMin) simulation.alphaMin(this.config.simulation.alphaMin);
    }
    this.log('Force simulation setup complete');
  }

  /**
   * Recompute the world-space culling bounds from force-graph's `onZoom` callback.
   *
   * force-graph passes { k, x, y } where x,y are the world-space coordinates
   * of the viewport center (from centerAt()), NOT raw d3 translation values.
   * The viewport spans w/k world units wide and h/k tall, centered on (x, y).
   */
  private updateCullingBounds(transform: Transform) {
    this.lastTransform = transform;
    this.cullingZoom = Number.isFinite(transform.k) && transform.k > 0 ? transform.k : 1;
    if (!this.config.largeGraph?.enabled) {
      this.cullingBounds = null;
      return;
    }

    const w = this.graph?.width() ?? 0;
    const h = this.graph?.height() ?? 0;
    const { k, x: cx, y: cy } = transform;

    if (k <= 0 || w <= 0 || h <= 0) {
      this.cullingBounds = null;
      this.cullingZoom = 1;
      return;
    }

    const padding = this.config.largeGraph?.viewportPadding ?? 0;
    const halfW = w / (2 * k);
    const halfH = h / (2 * k);

    this.cullingBounds = {
      minX: cx - halfW - padding,
      maxX: cx + halfW + padding,
      minY: cy - halfH - padding,
      maxY: cy + halfH + padding,
    };
    this.cullingZoom = k;
  }

  /** Recompute culling bounds using the last known transform (e.g. after resize). */
  private recomputeCullingBoundsIfNeeded() {
    if (!this.config.largeGraph?.enabled) return;
    if (this.lastTransform) {
      this.updateCullingBounds(this.lastTransform);
    } else if (this.graph) {
      // Seed from current graph state before first onZoom fires.
      const k = this.graph.zoom() ?? 1;
      const center = this.graph.centerAt() ?? { x: 0, y: 0 };
      const w = this.graph.width() ?? 0;
      const h = this.graph.height() ?? 0;
      if (k > 0 && w > 0 && h > 0) {
        this.updateCullingBounds({ k, x: center.x, y: center.y });
      }
    }
  }

  /**
   * Returns `true` when the node is (at least partially) inside the current
   * culling viewport, or when culling is disabled / bounds are not yet known.
   */
  private isNodeInCullingBounds(node: GraphNode): boolean {
    if (!this.cullingBounds) return true;
    return FalkorDBCanvas.overlaps(this.nodeExtent(node), this.cullingBounds);
  }

  private isNodeInRenderBounds(node: GraphNode, isSelectedOverride?: boolean): boolean {
    if (!this.cullingBounds) return true;
    const { selectedGlowSpread, selectedGlowOpacity, expansionGlow } = this.config.nodeStyle;
    const hasSelectedGlow = (isSelectedOverride ?? (this.config.isNodeSelected?.(node) ?? false))
      && selectedGlowSpread > 0
      && selectedGlowOpacity > 0;
    const selectedGlowRadius = hasSelectedGlow
      ? getSelectedNodeOutlineRadius(
        node.size,
        selectedGlowSpread * SELECTED_NODE_GLOW_MAX_RESPONSE,
        selectedGlowOpacity,
        this.config.nodeStyle.strokeWidthSelected,
      )
      : 0;
    const expansionSpread = expansionGlow.spread * expansionGlow.spreadScale;
    const expansionOutlineRadius = expansionGlow.opacity > 0 && expansionSpread > 0
      ? getNodeOutlineRadius(node.size, expansionSpread, expansionGlow.opacity)
      : node.size;
    const expansionRadius = node.size + PADDING + (expansionOutlineRadius - node.size)
      * THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT / this.cullingZoom;
    const renderRadius = Math.max(expansionRadius, selectedGlowRadius);
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    return FalkorDBCanvas.overlaps({
      minX: x - renderRadius,
      maxX: x + renderRadius,
      minY: y - renderRadius,
      maxY: y + renderRadius,
    }, this.cullingBounds);
  }

  private outsideCaptionLayout(
    node: GraphNode,
    position: Exclude<Required<TwoDNodeStyleConfig>['captionPosition'], 'inside'>,
    isSelected?: boolean,
  ) {
    const selected = isSelected ?? (this.config.isNodeSelected?.(node) ?? false);
    const strokeWidth = selected
      ? this.config.nodeStyle.strokeWidthSelected
      : this.config.nodeStyle.strokeWidthUnselected;
    const offset = node.size + strokeWidth + this.config.nodeStyle.captionGap;
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    switch (position) {
      case "above": return { x, y: y - offset, align: "center", baseline: "bottom" } as const;
      case "below": return { x, y: y + offset, align: "center", baseline: "top" } as const;
      case "left": return { x: x - offset, y, align: "right", baseline: "middle" } as const;
      case "right": return { x: x + offset, y, align: "left", baseline: "middle" } as const;
    }
  }

  private isOutsideCaptionInCullingBounds(
    node: GraphNode,
    ctx: CanvasRenderingContext2D,
    isSelectedOverride?: boolean,
  ): boolean {
    const { captionPosition, fontFamily, fontWeightSelected, fontWeightUnselected } = this.config.nodeStyle;
    const captionFontSize = this.config.nodeStyle.captionFontSize;
    const { skipLabelsAtLowZoom, lowZoomThreshold } = this.config.largeGraph;
    if (!this.cullingBounds || captionPosition === "inside" || (skipLabelsAtLowZoom && this.cullingZoom <= lowZoomThreshold)) return false;
    const isSelected = isSelectedOverride ?? (this.config.isNodeSelected?.(node) ?? false);
    const { x, y, align, baseline } = this.outsideCaptionLayout(node, captionPosition, isSelected);
    const text = node.displayName[0] || getNodeDisplayText(node, this.config.captionsKeys, this.config.showPropertyKeyPrefix);
    const font = `${isSelected ? fontWeightSelected : fontWeightUnselected} ${captionFontSize}px ${fontFamily}`;
    let cached = this.outsideCaptionMetrics.get(node.id);
    if (!cached || cached.text !== text || cached.font !== font || cached.align !== align || cached.baseline !== baseline) {
      ctx.save();
      ctx.font = font;
      ctx.textAlign = align;
      ctx.textBaseline = baseline;
      const metrics = ctx.measureText(text);
      ctx.restore();
      cached = {
        text, font, align, baseline,
        width: Math.max(metrics.width, Math.abs(metrics.actualBoundingBoxLeft || 0), Math.abs(metrics.actualBoundingBoxRight || 0)),
        height: Math.max(captionFontSize * 2, Math.abs(metrics.actualBoundingBoxAscent || 0), Math.abs(metrics.actualBoundingBoxDescent || 0)),
      };
      this.outsideCaptionMetrics.set(node.id, cached);
    }
    const { width, height } = cached;
    return FalkorDBCanvas.overlaps({ minX: x - width, maxX: x + width, minY: y - height, maxY: y + height }, this.cullingBounds);
  }

  /** The box around `node`'s hit area: its shape at `size + PADDING`, circle or square. */
  private nodeExtent(node: GraphNode): Bounds {
    const r = node.size + PADDING;
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    return { minX: x - r, maxX: x + r, minY: y - r, maxY: y + r };
  }

  private static overlaps(a: Bounds, b: { minX: number; maxX: number; minY: number; maxY: number }): boolean {
    return a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;
  }

  /**
   * Returns `true` when a link's visual representation overlaps the current
   * culling viewport, or when culling is disabled / bounds are not yet known.
   *
   * For straight / quadratic-bezier links the test uses the convex-hull bounding
   * box of (source, control point, target), which is always a conservative
   * (never-false-negative) bound.  For self-loops the test uses a square of
   * side ≈ the loop diameter centred on the node.  Both are grown by the link's
   * visual extent (arrowhead / label) so a large per-link `arrowSize` or
   * `fontSize` never gets culled while still partly on screen.
   */
  private isLinkInCullingBounds(link: GraphLink): boolean {
    if (!this.cullingBounds) return true;
    return FalkorDBCanvas.overlaps(this.linkExtent(link), this.cullingBounds);
  }

  /**
   * A conservative box around `link`'s visual extent, in graph coordinates.
   * Shared by viewport culling and the pointer-hit fallback; see
   * isLinkInCullingBounds for how it is built.
   */
  private linkExtent(link: GraphLink): Bounds {
    const sx = link.source.x ?? 0;
    const sy = link.source.y ?? 0;
    const ex = link.target.x ?? 0;
    const ey = link.target.y ?? 0;

    // Visual extent beyond the pure link geometry: the arrowhead sticks out
    // along the curve and the label is drawn around its midpoint.
    const arrowAndCaptionMargin = Math.max(
      (link.arrowSize ?? ARROW_SIZE) * LINK_SELECTED_SCALE,
      link.fontSize ?? this.config.linkStyle.fontSize,
    );
    const unselectedWidth = link.width ?? this.config.linkStyle.widthUnselected ?? LINK_WIDTH;
    const selectedWidth = this.config.linkStyle.widthSelected ?? unselectedWidth * LINK_SELECTED_SCALE;
    const glowSpread = this.config.linkStyle.selectedGlowOpacity > 0
      ? getTwoDSelectedLinkGlowSpread(
        this.config.linkStyle.selectedGlowSpread,
        Math.max(this.cullingZoom, Number.EPSILON),
        Number.POSITIVE_INFINITY,
      )
      : 0;
    const glowMargin = selectedWidth / (2 * Math.max(this.cullingZoom, Number.EPSILON)) + glowSpread;
    const margin = Math.max(arrowAndCaptionMargin, glowMargin);

    if (link.source.id === link.target.id) {
      // Self-loop: the cubic bezier extends roughly |curve| * nodeSize * factor
      // away from the node centre. Use that as a conservative radius.
      const nodeSize = link.source.size;
      const loopRadius = Math.abs(link.curve2D || 1) * nodeSize * this.config.linkStyle.selfLoopCurveFactor + margin;
      return { minX: sx - loopRadius, maxX: sx + loopRadius, minY: sy - loopRadius, maxY: sy + loopRadius };
    }

    // Compute quadratic-bezier control point (same formula as drawLink).
    const dx = ex - sx;
    const dy = ey - sy;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance === 0) {
      // Co-located nodes: just the point.
      return { minX: sx - margin, maxX: sx + margin, minY: sy - margin, maxY: sy + margin };
    }

    const curvature = link.curve2D ?? 0;
    const perpX = dy / distance;
    const perpY = -dx / distance;
    const cx = (sx + ex) / 2 + perpX * curvature * distance;
    const cy = (sy + ey) / 2 + perpY * curvature * distance;

    // Convex-hull AABB of the three control points, grown by the visual margin.
    return {
      minX: Math.min(sx, ex, cx) - margin,
      maxX: Math.max(sx, ex, cx) + margin,
      minY: Math.min(sy, ey, cy) - margin,
      maxY: Math.max(sy, ey, cy) + margin,
    };
  }

  /**
   * Starts a path outlining `node` at `radius`, in the node's shape.
   *
   * A square is the circle's bounding box rather than its inscribed square, so
   * a caption laid out for the default circle keeps fitting.
   */
  private traceNodeShape(node: GraphNode, ctx: CanvasRenderingContext2D, radius: number) {
    ctx.beginPath();

    if (node.shape === "square") {
      ctx.rect(node.x! - radius, node.y! - radius, radius * 2, radius * 2);
      return;
    }

    ctx.arc(node.x!, node.y!, radius, 0, 2 * Math.PI, false);
  }

  /**
   * How far `node`'s outline sits from its centre along `(dx, dy)`.
   *
   * A circle is `radius` away in every direction, but a square reaches out to
   * `radius * √2` towards its corners — clipping a diagonal link at `radius`
   * would end it under the fill and hide the arrowhead.
   */
  private static borderDistance(node: GraphNode, radius: number, dx: number, dy: number): number {
    if (node.shape !== "square") return radius;

    const longest = Math.max(Math.abs(dx), Math.abs(dy));
    if (longest === 0) return radius;

    return (radius * Math.hypot(dx, dy)) / longest;
  }

  /**
   * Binary search for the self-loop bezier parameter whose point sits
   * `targetDist` from the node centre. Distance is monotonically decreasing on
   * [0.5, 1], where dist(t) = 3(1-t)t|d|√(t² + (1-t)²).
   */
  private static solveSelfLoopT(absD: number, targetDist: number): number {
    let lo = 0.5;
    let hi = 1.0;

    for (let i = 0; i < 20; i += 1) {
      const mid = (lo + hi) / 2;
      const um = 1 - mid;
      const dist = 3 * um * mid * absD * Math.sqrt(mid * mid + um * um);
      if (dist > targetDist) lo = mid;
      else hi = mid;
    }

    return (lo + hi) / 2;
  }

  /**
   * The distance a self-loop has to clear to leave `node`'s outline. Circles
   * clear at `borderRadius`; for a square the direction of the exit point is
   * only known once solved, so the circular solution seeds a single refinement.
   */
  private static selfLoopBorderRadius(node: GraphNode, d: number, borderRadius: number): number {
    if (node.shape !== "square") return borderRadius;

    const t = FalkorDBCanvas.solveSelfLoopT(Math.abs(d), borderRadius);
    const u = 1 - t;

    return FalkorDBCanvas.borderDistance(node, borderRadius, 3 * u * t * t * d, -3 * u * u * t * d);
  }

  private beginOrderedFrame() {
    this.collectingOrderedFrame = true;
    this.stagedFrameNodes.clear();
    this.stagedFrameLinks.clear();
  }

  private stageNodeForOrderedFrame(node: GraphNode, ctx: CanvasRenderingContext2D) {
    if (!this.config.node) {
      this.cullingContext = ctx;
      node.x ??= 0;
      node.y ??= 0;
      const selectedForCulling = this.selectionObservationDirty
        ? true
        : this.getNodeSelectionState(node.id).selected;
      if (
        this.config.largeGraph?.enabled
        && !this.isNodeInRenderBounds(node, selectedForCulling)
        && !this.isOutsideCaptionInCullingBounds(node, ctx, selectedForCulling)
      ) return;
    }

    this.stagedFrameNodes.set(node.id, { node });
  }

  private stageLinkForOrderedFrame(link: GraphLink) {
    if (!this.config.link) {
      const { source, target } = link;
      if (source.x === undefined || source.y === undefined || target.x === undefined || target.y === undefined) {
        source.x = 0;
        source.y = 0;
        target.x = 0;
        target.y = 0;
      }
      if (this.config.largeGraph?.enabled && !this.isLinkInCullingBounds(link)) return;
    }

    this.stagedFrameLinks.set(link.id, { link });
  }

  private sameIdSet(first: Set<number>, second: Set<number>) {
    if (first.size !== second.size) return false;
    for (const id of first) {
      if (!second.has(id)) return false;
    }
    return true;
  }

  private drawOrderedFrame(ctx: CanvasRenderingContext2D, globalScale: number) {
    this.collectingOrderedFrame = false;

    const candidateNodeIds = new Set(this.stagedFrameNodes.keys());
    const candidateLinkIds = new Set(this.stagedFrameLinks.keys());
    const candidateSetChanged = !this.sameIdSet(this.cachedVisibleFrameNodeIds, candidateNodeIds)
      || !this.sameIdSet(this.cachedVisibleFrameLinkIds, candidateLinkIds);
    if (this.selectionObservationDirty || candidateSetChanged) {
      this.observeNodeSelections([...this.stagedFrameNodes.values()].map(({ node }) => node));
      this.observeLinkSelections([...this.stagedFrameLinks.values()].map(({ link }) => link));
      this.selectionObservationDirty = false;
    }

    for (const record of this.stagedFrameNodes.values()) {
      const { node } = record;
      record.isSelected = this.getNodeSelectionState(node.id).selected;
      record.isDimmed = this.config.dimmed === true && (this.config.isNodeDimmed?.(node) ?? false);
      if (
        !this.config.node
        && this.config.largeGraph?.enabled
        && !this.isNodeInRenderBounds(node, record.isSelected)
        && !this.isOutsideCaptionInCullingBounds(node, ctx, record.isSelected)
      ) this.stagedFrameNodes.delete(node.id);
    }
    for (const record of this.stagedFrameLinks.values()) {
      const { link } = record;
      record.isSelected = this.getLinkSelectionState(link.id).selected;
      record.isDimmed = this.config.dimmed === true && (this.config.isLinkDimmed?.(link) ?? false);
      record.isSourceSelected = this.getNodeSelectionState(link.source.id).selected;
      record.isTargetSelected = this.getNodeSelectionState(link.target.id).selected;
    }

    const visibleNodeIds = new Set(this.stagedFrameNodes.keys());
    const visibleLinkIds = new Set(this.stagedFrameLinks.keys());
    const orderedNodes = this.getOrderedNodes();
    const orderedLinks = this.getOrderedLinks();
    if (
      orderedNodes !== this.cachedFrameNodeOrder
      || orderedLinks !== this.cachedFrameLinkOrder
      || !this.sameIdSet(this.cachedVisibleFrameNodeIds, visibleNodeIds)
      || !this.sameIdSet(this.cachedVisibleFrameLinkIds, visibleLinkIds)
    ) {
      this.cachedFrameNodeOrder = orderedNodes;
      this.cachedFrameLinkOrder = orderedLinks;
      this.cachedVisibleFrameNodeIds = visibleNodeIds;
      this.cachedVisibleFrameLinkIds = visibleLinkIds;
      this.orderedFrameNodeIds = orderedNodes
        .filter(({ id }) => visibleNodeIds.has(id))
        .map(({ id }) => id);
      this.orderedFrameLinkIds = orderedLinks
        .filter(({ id }) => visibleLinkIds.has(id))
        .map(({ id }) => id);
    }

    const paintNode = (id: number, stage: "body" | "glow" | "border" | "caption") => {
      const record = this.stagedFrameNodes.get(id);
      if (!record) return;
      if (this.config.node) {
        if (stage !== "body") return;
        this.config.node.nodeCanvasObject(record.node, ctx);
        const [, expandTime] = record.node.expand;
        const expandAge = Date.now() - expandTime.getTime();
        const glowDuration = this.config.nodeStyle.expansionGlow.duration;
        if (expandAge < glowDuration) {
          this.scheduleGlowRender(record.node.id, Math.min(100, glowDuration - expandAge));
        }
        return;
      }
      this.drawNode(record.node, ctx, stage, {
        skipCulling: true,
        isSelected: record.isSelected,
        isDimmed: record.isDimmed,
      });
    };

    const paintLink = (id: number, stage: "body" | "glow" | "title") => {
      const record = this.stagedFrameLinks.get(id);
      if (!record) return;
      if (this.config.link) {
        if (stage === "body") this.config.link.linkCanvasObject(record.link, ctx, globalScale);
        return;
      }
      this.drawLink(record.link, ctx, globalScale, stage, {
        skipCulling: true,
        isSelected: record.isSelected,
        isDimmed: record.isDimmed,
        isSourceSelected: record.isSourceSelected,
        isTargetSelected: record.isTargetSelected,
      });
    };

    for (const id of this.orderedFrameLinkIds) paintLink(id, "glow");
    for (const id of this.orderedFrameLinkIds) paintLink(id, "body");
    for (const id of this.orderedFrameNodeIds) paintNode(id, "body");
    for (const id of this.orderedFrameNodeIds) paintNode(id, "glow");
    for (const id of this.orderedFrameNodeIds) paintNode(id, "border");
    for (const id of this.orderedFrameNodeIds) paintNode(id, "caption");
    for (const id of this.orderedFrameLinkIds) paintLink(id, "title");
  }

  private drawNode(
    node: GraphNode,
    ctx: CanvasRenderingContext2D,
    stage: "all" | "body" | "glow" | "border" | "caption" = "all",
    frameState?: { skipCulling?: boolean; isSelected?: boolean; isDimmed?: boolean },
  ) {
    this.cullingContext = ctx;

    const nodeX = node.x ??= 0;
    const nodeY = node.y ??= 0;

    // Viewport culling: skip nodes that are entirely outside the visible area.
    if (!frameState?.skipCulling && this.config.largeGraph?.enabled && !this.isNodeInRenderBounds(node) && !this.isOutsideCaptionInCullingBounds(node, ctx)) return;

    // Focus mode dimming: reduce opacity for nodes outside the focused set.
    const isDimmed = frameState?.isDimmed ?? (this.config.dimmed === true && (this.config.isNodeDimmed?.(node) ?? false));
    if (isDimmed) {
      ctx.save();
      ctx.globalAlpha = this.config.dimOpacity ?? 0.15;
    }

    const isSelected = frameState?.isSelected ?? (this.config.isNodeSelected?.(node) ?? false);
    ctx.lineWidth = isSelected ? this.config.nodeStyle.strokeWidthSelected : this.config.nodeStyle.strokeWidthUnselected;
    ctx.strokeStyle = node.borderColor ?? this.config.foregroundColor;
    ctx.fillStyle = node.color;

    const radius = node.size + ctx.lineWidth / 2;
    const { selectedGlowColor, selectedGlowOpacity, selectedGlowSpread, expansionGlow } = this.config.nodeStyle;
    const expansionGlowSpread = expansionGlow.spread * expansionGlow.spreadScale;
    const [, expandTime] = node.expand;
    const expandAge = Date.now() - expandTime.getTime();
    const glowDuration = expansionGlow.duration;
    const expansionGlowActive = glowDuration > 0
      && expandAge < glowDuration
      && expansionGlowSpread > 0
      && expansionGlow.opacity > 0;
    const drawRadialGlow = (
      color: [number, number, number],
      opacity: number,
      spread: number,
      geometryOpacity = opacity,
      screenSpaceSpread = true,
      nodeRelativeSpread = false,
    ) => {
      if (spread <= 0 || opacity <= 0) return;
      const outlineRadius = nodeRelativeSpread
        ? getSelectedNodeOutlineRadius(
          node.size,
          spread,
          geometryOpacity,
          this.config.nodeStyle.strokeWidthSelected,
        )
        : getNodeOutlineRadius(node.size, spread, geometryOpacity);
      const outerRadius = radius
        + (outlineRadius - node.size)
        * (screenSpaceSpread ? THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT / this.cullingZoom : 1);
      const gradient = ctx.createRadialGradient(nodeX, nodeY, radius, nodeX, nodeY, outerRadius);
      const gradientSteps = 8;
      const [red, green, blue] = color;
      for (let step = 0; step <= gradientSteps; step++) {
        const falloff = step / gradientSteps;
        const glowOpacity = opacity * (1 - falloff) ** 2;
        gradient.addColorStop(falloff, `rgba(${red}, ${green}, ${blue}, ${glowOpacity})`);
      }

      ctx.save();
      ctx.fillStyle = gradient;
      this.traceNodeShape(node, ctx, outerRadius);
      ctx.fill();
      ctx.restore();
    };

    if (stage === "all" || stage === "glow") {
      if (isSelected && !expansionGlowActive && selectedGlowSpread > 0 && selectedGlowOpacity > 0) {
        drawRadialGlow(
          selectedGlowColor,
          selectedGlowOpacity,
          getTwoDSelectedNodeGlowSpread(selectedGlowSpread, this.cullingZoom),
          selectedGlowOpacity,
          false,
          true,
        );
      }

      // Draw glow after expand/collapse state change
      if (expansionGlowActive) {
        const progress = Math.max(0, expandAge) / glowDuration;
        drawRadialGlow(
          expansionGlow.color,
          expansionGlow.opacity * (1 - progress),
          expansionGlowSpread,
          expansionGlow.opacity,
        );
        this.scheduleGlowRender(node.id, Math.min(100, glowDuration - expandAge));
      }
    }

    if (stage === "all" || stage === "border") {
      this.traceNodeShape(node, ctx, radius);
      ctx.stroke();
    }

    if (stage === "all" || stage === "body") {
      this.traceNodeShape(node, ctx, node.size);
      ctx.fill();
    }

    if (stage === "body" || stage === "glow" || stage === "border") {
      if (isDimmed) ctx.restore();
      return;
    }

    // Low-zoom optimisation: skip labels when zoomed out beyond threshold.
    // lowZoomThreshold is the zoom level below which details are hidden (e.g. 0.5 = skip at half zoom).
    const nodeZoomThreshold = this.config.largeGraph.lowZoomThreshold;
    const skipLabels = this.config.largeGraph.enabled &&
      this.config.largeGraph.skipLabelsAtLowZoom  &&
      this.cullingZoom <= nodeZoomThreshold;
    if (skipLabels) {
      if (isDimmed) ctx.restore();
      return;
    }

    // Draw text
    const nodeStyle = this.config.nodeStyle;
    const nodeFontWeight = isSelected ? nodeStyle.fontWeightSelected : nodeStyle.fontWeightUnselected;
    ctx.textAlign = "center";

    if (nodeStyle.captionPosition !== "inside") {
      const text = node.displayName[0] || getNodeDisplayText(node, this.config.captionsKeys, this.config.showPropertyKeyPrefix);
      node.displayName = [text, ""];
      ctx.fillStyle = this.config.foregroundColor;
      ctx.font = `${nodeFontWeight} ${nodeStyle.captionFontSize}px ${nodeStyle.fontFamily}`;
      const { x, y, align, baseline } = this.outsideCaptionLayout(node, nodeStyle.captionPosition, isSelected);
      ctx.textAlign = align;
      ctx.textBaseline = baseline;
      ctx.fillText(text, x, y);
      if (isDimmed) ctx.restore();
      return;
    }

    ctx.fillStyle = getContrastTextColor(node.color, this.config.interaction.contrastThreshold);
    ctx.textBaseline = "middle";

    const textRadius = node.size - PADDING / 2;

    if (textRadius <= 0) {
      if (isDimmed) ctx.restore();
      return;
    }

    const previousLayout = this.nodeTextLayout.get(node.id);
    const cachedFontSize = this.nodeDisplayFontSize.get(node.id) ?? nodeStyle.fontSize;
    const currentFont = `${nodeFontWeight} ${cachedFontSize}px ${nodeStyle.fontFamily}`;
    if (previousLayout && previousLayout.font !== currentFont) {
      node.displayName = ["", ""];
      this.nodeDisplayFontSize.delete(node.id);
      this.nodeTextLayout.delete(node.id);
    }

    let [line1, line2] = node.displayName;
    if (!this.nodeDisplayFontSize.has(node.id)) {
      const text = getNodeDisplayText(node, this.config.captionsKeys, this.config.showPropertyKeyPrefix);

      const baseFontSize = this.config.nodeStyle.fontSize;

      let chosenSize = baseFontSize;

      if (this.config.nodeStyle.textFillRatio > 0) {
        line1 = text;
        line2 = "";
        // Auto-size mode: scale text to fill textFillRatio × nodeRadius.
        // Measure at a large reference size (20px) where canvas metrics are precise.
        const REF = 20;
        ctx.font = `${nodeFontWeight} ${REF}px ${this.config.nodeStyle.fontFamily}`;
        const refMetrics = ctx.measureText(line1);
        const visualWidth = (refMetrics.actualBoundingBoxLeft ?? 0)
          + (refMetrics.actualBoundingBoxRight ?? 0);
        const refWidth = Math.max(visualWidth, refMetrics.width);
        const refHeight = (refMetrics.actualBoundingBoxAscent ?? 0)
          + (refMetrics.actualBoundingBoxDescent ?? 0);

        // Inscribed-rectangle-in-circle constraint: every corner of the text
        // bounding box must lie inside the circle.
        const r = this.config.nodeStyle.textFillRatio * textRadius;
        if (refWidth > 0 && refHeight > 0) {
          const diagonal = Math.sqrt(refWidth * refWidth + refHeight * refHeight);
          chosenSize = REF * (2 * r / diagonal);
        } else if (refWidth > 0) {
          chosenSize = REF * (2 * r / refWidth);
        }
      } else {
        ctx.font = `${nodeFontWeight} ${baseFontSize}px ${this.config.nodeStyle.fontFamily}`;
        [line1, line2] = wrapTextForCircularNode(ctx, text, textRadius);
      }

      node.displayName = [line1, line2];
      this.nodeDisplayFontSize.set(node.id, chosenSize);
    }

    // The font size was stored when displayName was first computed.
    const chosenSize = this.nodeDisplayFontSize.get(node.id) ?? this.config.nodeStyle.fontSize;
    const font = `${nodeFontWeight} ${chosenSize}px ${this.config.nodeStyle.fontFamily}`;
    ctx.font = font;

    let layout = this.nodeTextLayout.get(node.id);
    if (!layout || layout.font !== font || layout.line1 !== line1) {
      const textMetrics = ctx.measureText(line1);
      const textHeight =
        textMetrics.actualBoundingBoxAscent +
        textMetrics.actualBoundingBoxDescent;

      layout = {
        font,
        line1,
        halfTextHeight: (textHeight / 2) * 1.5,
        // textBaseline="middle" centers on the em-box midpoint, but for glyphs
        // without descenders (e.g. digits) the visual center sits above that.
        // Nudge down by (ascent − descent) / 2 to true-center the rendered pixels.
        yCorrection:
          (textMetrics.actualBoundingBoxAscent - textMetrics.actualBoundingBoxDescent) / 2,
      };
      this.nodeTextLayout.set(node.id, layout);
    }

    if (line1) {
      ctx.fillText(line1, node.x, line2 ? node.y - layout.halfTextHeight : node.y + layout.yCorrection);
    }
    if (line2) {
      ctx.fillText(line2, node.x, node.y + layout.halfTextHeight);
    }

    // Restore opacity after dimmed draw.
    if (isDimmed) {
      ctx.restore();
    }
  }

  private pointerNode(node: GraphNode, color: string, ctx: CanvasRenderingContext2D) {
    if (node.x === undefined || node.y === undefined) {
      node.x = 0;
      node.y = 0;
    };

    // Viewport culling: skip hit-test painting for offscreen nodes.
    if (this.config.largeGraph?.enabled && !this.isNodeInCullingBounds(node)) return;

    const radius = node.size + PADDING;

    ctx.fillStyle = color;
    this.traceNodeShape(node, ctx, radius);
    ctx.fill();
  }

  private strokeSelectedLinkGlow(
    ctx: CanvasRenderingContext2D,
    globalScale: number,
    isSelected: boolean,
    path: LinkGlowPath,
    source: GraphNode,
    target: GraphNode,
    link: GraphLink,
    isSourceSelected?: boolean,
    isTargetSelected?: boolean,
  ): number {
    const { selectedGlowColor, selectedGlowOpacity, selectedGlowSpread } = this.config.linkStyle;
    if (!isSelected || selectedGlowOpacity <= 0 || selectedGlowSpread <= 0) return 0;

    const unselectedWidth = link.width ?? this.config.linkStyle.widthUnselected ?? LINK_WIDTH;
    const selectedWidth = this.config.linkStyle.widthSelected ?? unselectedWidth * LINK_SELECTED_SCALE;
    const innerRadius = selectedWidth / (2 * globalScale);
    const drawablePathLength = this.getLinkGlowPathLength(path);
    const spread = getTwoDSelectedLinkGlowSpread(selectedGlowSpread, globalScale, drawablePathLength);
    const outerRadius = innerRadius + spread;
    const segmentCount = this.getLinkGlowSegmentCount(path, outerRadius * 0.25);
    const hasLineDash = ctx.getLineDash().length > 0;
    const initialLineDashOffset = ctx.lineDashOffset;
    let distanceAlongPath = 0;

    ctx.save();
    const sourceControl = path.kind === "quadratic" ? path.control : path.control1;
    const targetControl = path.kind === "quadratic" ? path.control : path.control2;
    this.clipLinkGlowAtUnselectedEndpoints(ctx, [
      { node: source, directionX: sourceControl.x - path.start.x, directionY: sourceControl.y - path.start.y },
      { node: target, directionX: targetControl.x - path.end.x, directionY: targetControl.y - path.end.y },
    ], outerRadius, (node) => node.id === source.id
      ? (isSourceSelected ?? (this.config.isNodeSelected?.(node) ?? false))
      : (isTargetSelected ?? (this.config.isNodeSelected?.(node) ?? false)));
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowColor = "rgba(0, 0, 0, 0)";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.lineWidth = outerRadius * 2;

    for (let segment = 0; segment < segmentCount; segment++) {
      const startProgress = segment / segmentCount;
      const endProgress = (segment + 1) / segmentCount;
      const startFrame = this.getLinkGlowFrame(path, startProgress);
      const endFrame = this.getLinkGlowFrame(path, endProgress);
      const middleFrame = this.getLinkGlowFrame(path, (segment + 0.5) / segmentCount);
      const segmentLength = Math.hypot(middleFrame.x - startFrame.x, middleFrame.y - startFrame.y)
        + Math.hypot(endFrame.x - middleFrame.x, endFrame.y - middleFrame.y);
      const segmentPath = this.getLinkGlowSubpath(path, startProgress, endProgress);
      const clipStartX = startFrame.x - (segment === 0 ? startFrame.tangentX * outerRadius : 0);
      const clipStartY = startFrame.y - (segment === 0 ? startFrame.tangentY * outerRadius : 0);
      const clipEndX = endFrame.x + (segment === segmentCount - 1 ? endFrame.tangentX * outerRadius : 0);
      const clipEndY = endFrame.y + (segment === segmentCount - 1 ? endFrame.tangentY * outerRadius : 0);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(
        clipStartX + startFrame.normalX * outerRadius,
        clipStartY + startFrame.normalY * outerRadius,
      );
      ctx.lineTo(
        clipEndX + endFrame.normalX * outerRadius,
        clipEndY + endFrame.normalY * outerRadius,
      );
      ctx.lineTo(
        clipEndX - endFrame.normalX * outerRadius,
        clipEndY - endFrame.normalY * outerRadius,
      );
      ctx.lineTo(
        clipStartX - startFrame.normalX * outerRadius,
        clipStartY - startFrame.normalY * outerRadius,
      );
      ctx.closePath();
      ctx.clip();

      ctx.beginPath();
      this.traceLinkGlowPath(ctx, segmentPath);
      if (hasLineDash) ctx.lineDashOffset = initialLineDashOffset + distanceAlongPath;
      ctx.strokeStyle = this.createSelectedLinkGlowGradient(
        ctx,
        middleFrame.x,
        middleFrame.y,
        middleFrame.normalX,
        middleFrame.normalY,
        innerRadius,
        spread,
        selectedGlowColor,
        selectedGlowOpacity,
      );
      ctx.stroke();
      ctx.restore();
      if (hasLineDash) distanceAlongPath += segmentLength;
    }
    ctx.restore();
    return drawablePathLength;
  }

  private createSelectedLinkGlowGradient(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    normalX: number,
    normalY: number,
    innerRadius: number,
    spread: number,
    color: [number, number, number],
    opacity: number,
  ) {
    const outerRadius = innerRadius + spread;
    const gradient = ctx.createLinearGradient(
      x - normalX * outerRadius,
      y - normalY * outerRadius,
      x + normalX * outerRadius,
      y + normalY * outerRadius,
    );
    const gradientSteps = 8;
    const [red, green, blue] = color;
    for (let step = 0; step <= gradientSteps; step++) {
      const falloff = 1 - step / gradientSteps;
      const alpha = opacity * (1 - falloff) ** 2;
      const offset = step * spread / (gradientSteps * 2 * outerRadius);
      gradient.addColorStop(offset, `rgba(${red}, ${green}, ${blue}, ${alpha})`);
      if (step === gradientSteps) {
        gradient.addColorStop(0.5, `rgba(${red}, ${green}, ${blue}, ${alpha})`);
      }
    }
    for (let step = gradientSteps; step >= 0; step--) {
      const falloff = 1 - step / gradientSteps;
      const alpha = opacity * (1 - falloff) ** 2;
      const offset = 1 - step * spread / (gradientSteps * 2 * outerRadius);
      if (offset > 0.5) gradient.addColorStop(offset, `rgba(${red}, ${green}, ${blue}, ${alpha})`);
    }
    return gradient;
  }

  private traceLinkGlowPath(ctx: CanvasRenderingContext2D, path: LinkGlowPath) {
    ctx.moveTo(path.start.x, path.start.y);
    if (path.kind === "quadratic") {
      ctx.quadraticCurveTo(path.control.x, path.control.y, path.end.x, path.end.y);
    } else {
      ctx.bezierCurveTo(
        path.control1.x,
        path.control1.y,
        path.control2.x,
        path.control2.y,
        path.end.x,
        path.end.y,
      );
    }
  }

  private getLinkGlowSubpath(path: LinkGlowPath, start: number, end: number): LinkGlowPath {
    const interval = end - start;
    const pointAt = (progress: number): LinkGlowPoint => {
      const inverse = 1 - progress;
      if (path.kind === "quadratic") {
        return {
          x: inverse ** 2 * path.start.x + 2 * inverse * progress * path.control.x + progress ** 2 * path.end.x,
          y: inverse ** 2 * path.start.y + 2 * inverse * progress * path.control.y + progress ** 2 * path.end.y,
        };
      }
      return {
        x: inverse ** 3 * path.start.x
          + 3 * inverse ** 2 * progress * path.control1.x
          + 3 * inverse * progress ** 2 * path.control2.x
          + progress ** 3 * path.end.x,
        y: inverse ** 3 * path.start.y
          + 3 * inverse ** 2 * progress * path.control1.y
          + 3 * inverse * progress ** 2 * path.control2.y
          + progress ** 3 * path.end.y,
      };
    };
    const derivativeAt = (progress: number): LinkGlowPoint => {
      const inverse = 1 - progress;
      if (path.kind === "quadratic") {
        return {
          x: 2 * inverse * (path.control.x - path.start.x) + 2 * progress * (path.end.x - path.control.x),
          y: 2 * inverse * (path.control.y - path.start.y) + 2 * progress * (path.end.y - path.control.y),
        };
      }
      return {
        x: 3 * inverse ** 2 * (path.control1.x - path.start.x)
          + 6 * inverse * progress * (path.control2.x - path.control1.x)
          + 3 * progress ** 2 * (path.end.x - path.control2.x),
        y: 3 * inverse ** 2 * (path.control1.y - path.start.y)
          + 6 * inverse * progress * (path.control2.y - path.control1.y)
          + 3 * progress ** 2 * (path.end.y - path.control2.y),
      };
    };
    const segmentStart = pointAt(start);
    const segmentEnd = pointAt(end);
    const startDerivative = derivativeAt(start);
    const endDerivative = derivativeAt(end);
    if (path.kind === "quadratic") {
      return {
        kind: "quadratic",
        start: segmentStart,
        control: {
          x: segmentStart.x + startDerivative.x * interval / 2,
          y: segmentStart.y + startDerivative.y * interval / 2,
        },
        end: segmentEnd,
      };
    }
    return {
      kind: "cubic",
      start: segmentStart,
      control1: {
        x: segmentStart.x + startDerivative.x * interval / 3,
        y: segmentStart.y + startDerivative.y * interval / 3,
      },
      control2: {
        x: segmentEnd.x - endDerivative.x * interval / 3,
        y: segmentEnd.y - endDerivative.y * interval / 3,
      },
      end: segmentEnd,
    };
  }

  private getLinkGlowFrame(path: LinkGlowPath, progress = 0.5) {
    const inverseProgress = 1 - progress;
    let x: number;
    let y: number;
    let tangentX: number;
    let tangentY: number;
    if (path.kind === "quadratic") {
      x = inverseProgress ** 2 * path.start.x
        + 2 * inverseProgress * progress * path.control.x
        + progress ** 2 * path.end.x;
      y = inverseProgress ** 2 * path.start.y
        + 2 * inverseProgress * progress * path.control.y
        + progress ** 2 * path.end.y;
      tangentX = 2 * inverseProgress * (path.control.x - path.start.x)
        + 2 * progress * (path.end.x - path.control.x);
      tangentY = 2 * inverseProgress * (path.control.y - path.start.y)
        + 2 * progress * (path.end.y - path.control.y);
    } else {
      x = inverseProgress ** 3 * path.start.x
        + 3 * inverseProgress ** 2 * progress * path.control1.x
        + 3 * inverseProgress * progress ** 2 * path.control2.x
        + progress ** 3 * path.end.x;
      y = inverseProgress ** 3 * path.start.y
        + 3 * inverseProgress ** 2 * progress * path.control1.y
        + 3 * inverseProgress * progress ** 2 * path.control2.y
        + progress ** 3 * path.end.y;
      tangentX = 3 * inverseProgress ** 2 * (path.control1.x - path.start.x)
        + 6 * inverseProgress * progress * (path.control2.x - path.control1.x)
        + 3 * progress ** 2 * (path.end.x - path.control2.x);
      tangentY = 3 * inverseProgress ** 2 * (path.control1.y - path.start.y)
        + 6 * inverseProgress * progress * (path.control2.y - path.control1.y)
        + 3 * progress ** 2 * (path.end.y - path.control2.y);
    }

    const tangentLength = Math.hypot(tangentX, tangentY);
    const safeTangentLength = tangentLength || 1;
    return {
      x,
      y,
      tangentX: tangentX / safeTangentLength,
      tangentY: tangentY / safeTangentLength,
      normalX: tangentLength > 0 ? -tangentY / tangentLength : 0,
      normalY: tangentLength > 0 ? tangentX / tangentLength : 1,
    };
  }

  private getLinkGlowPathLength(path: LinkGlowPath) {
    const sampleCount = 32;
    let length = 0;
    let previousFrame = this.getLinkGlowFrame(path, 0);

    for (let sample = 1; sample <= sampleCount; sample += 1) {
      const frame = this.getLinkGlowFrame(path, sample / sampleCount);
      length += Math.hypot(frame.x - previousFrame.x, frame.y - previousFrame.y);
      previousFrame = frame;
    }

    return length;
  }

  private getLinkGlowSegmentCount(path: LinkGlowPath, maxDeviation: number) {
    const maxSegments = 128;
    const maxTurnPerSegment = Math.PI / 18;
    let segmentCount = 1;

    while (segmentCount < maxSegments) {
      let needsSubdivision = false;
      for (let segment = 0; segment < segmentCount && !needsSubdivision; segment++) {
        const startProgress = segment / segmentCount;
        const endProgress = (segment + 1) / segmentCount;
        const startFrame = this.getLinkGlowFrame(path, startProgress);
        const endFrame = this.getLinkGlowFrame(path, endProgress);
        const tangentDot = Math.max(-1, Math.min(
          1,
          startFrame.tangentX * endFrame.tangentX + startFrame.tangentY * endFrame.tangentY,
        ));
        if (Math.acos(tangentDot) > maxTurnPerSegment) {
          needsSubdivision = true;
          break;
        }

        for (let sample = 1; sample < 4; sample++) {
          const ratio = sample / 4;
          const frame = this.getLinkGlowFrame(
            path,
            startProgress + (endProgress - startProgress) * ratio,
          );
          const chordX = startFrame.x + (endFrame.x - startFrame.x) * ratio;
          const chordY = startFrame.y + (endFrame.y - startFrame.y) * ratio;
          if (Math.hypot(frame.x - chordX, frame.y - chordY) > maxDeviation) {
            needsSubdivision = true;
            break;
          }
        }
      }

      if (!needsSubdivision) break;
      segmentCount = Math.min(maxSegments, segmentCount * 2);
    }

    return segmentCount;
  }

  private traceLinkArrow(ctx: CanvasRenderingContext2D, arrow: LinkArrow, spread = 0) {
    const tipX = arrow.tipX + arrow.nx * spread;
    const tipY = arrow.tipY + arrow.ny * spread;
    const { nx, ny } = arrow;
    const arrowLen = arrow.arrowLen + 2 * spread;
    const arrowHalfWidth = arrow.arrowHalfWidth + spread;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - nx * arrowLen + ny * arrowHalfWidth, tipY - ny * arrowLen - nx * arrowHalfWidth);
    ctx.lineTo(
      tipX - nx * arrowLen * (1 - this.config.linkStyle.arrowNotchRatio),
      tipY - ny * arrowLen * (1 - this.config.linkStyle.arrowNotchRatio),
    );
    ctx.lineTo(tipX - nx * arrowLen - ny * arrowHalfWidth, tipY - ny * arrowLen + nx * arrowHalfWidth);
    ctx.closePath();
  }

  private clipLinkGlowAtUnselectedEndpoints(
    ctx: CanvasRenderingContext2D,
    endpoints: Array<{ node: GraphNode; directionX: number; directionY: number }>,
    glowRadius: number,
    isNodeSelected: (node: GraphNode) => boolean = (node) => this.config.isNodeSelected?.(node) ?? false,
  ) {
    if (typeof ctx.getTransform !== "function" || !ctx.canvas.width || !ctx.canvas.height) return;
    const uniqueEndpoints = endpoints.length > 1 && endpoints[0].node.id === endpoints[1].node.id
      ? endpoints.slice(0, 1)
      : endpoints;

    const transform = ctx.getTransform();
    const determinant = transform.a * transform.d - transform.b * transform.c;
    if (!Number.isFinite(determinant) || determinant === 0) return;
    const toCanvasSpace = (x: number, y: number) => ({
      x: (transform.d * (x - transform.e) - transform.c * (y - transform.f)) / determinant,
      y: (-transform.b * (x - transform.e) + transform.a * (y - transform.f)) / determinant,
    });
    const corners = [
      toCanvasSpace(0, 0),
      toCanvasSpace(ctx.canvas.width, 0),
      toCanvasSpace(ctx.canvas.width, ctx.canvas.height),
      toCanvasSpace(0, ctx.canvas.height),
    ];

    const traceCanvasBounds = () => {
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      for (let index = 1; index < corners.length; index++) {
        ctx.lineTo(corners[index].x, corners[index].y);
      }
      ctx.closePath();
    };

    let hasEndpointClip = false;
    for (const { node, directionX, directionY } of uniqueEndpoints) {
      if (isNodeSelected(node) || node.x === undefined || node.y === undefined) continue;
      const directionLength = Math.hypot(directionX, directionY);
      if (directionLength === 0) continue;
      traceCanvasBounds();
      const nodeSize = node.size ?? NODE_SIZE;
      const borderWidth = this.config.nodeStyle.strokeWidthUnselected;
      const nodeRadius = (node.shape === "square" ? nodeSize * Math.SQRT2 : nodeSize)
        + borderWidth + this.edgeGap;
      const radius = nodeRadius + glowRadius * 2;
      const angle = Math.atan2(directionY, directionX);
      const previousHalfAngle = Math.asin(Math.min(0.42, glowRadius / (nodeRadius + glowRadius)));
      const geometryHalfAngle = Math.asin(Math.min(1, glowRadius / radius));
      const halfAngle = Math.max(previousHalfAngle, geometryHalfAngle);
      const startAngle = angle + halfAngle;
      const endAngle = angle + Math.PI * 2 - halfAngle;

      // Leave only a link-facing corridor open to avoid a halo around unselected endpoints.
      ctx.moveTo(node.x, node.y);
      ctx.lineTo(node.x + Math.cos(startAngle) * radius, node.y + Math.sin(startAngle) * radius);
      ctx.arc(node.x, node.y, radius, startAngle, endAngle);
      ctx.closePath();
      ctx.clip("evenodd");
      hasEndpointClip = true;
    }
    if (!hasEndpointClip) {
      traceCanvasBounds();
      ctx.clip();
    }
  }

  private strokeSelectedLinkArrowGlow(
    ctx: CanvasRenderingContext2D,
    arrow: LinkArrow,
    isSelected: boolean,
    globalScale: number,
    target: GraphNode,
    drawablePathLength: number,
  ) {
    const { selectedGlowColor, selectedGlowOpacity, selectedGlowSpread } = this.config.linkStyle;
    if (!isSelected || selectedGlowOpacity <= 0 || selectedGlowSpread <= 0) return;

    const unitsToGraph = THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT / globalScale;
    const spread = getTwoDSelectedLinkGlowSpread(selectedGlowSpread, globalScale, drawablePathLength);
    const outerRadius = arrow.arrowHalfWidth * unitsToGraph + spread;
    const [red, green, blue] = selectedGlowColor;
    const steps = 16;

    ctx.save();
    this.clipLinkGlowAtUnselectedEndpoints(ctx, [
      { node: target, directionX: -arrow.nx, directionY: -arrow.ny },
    ], outerRadius);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowColor = "rgba(0, 0, 0, 0)";
    ctx.shadowBlur = 0;
    let previousAlpha = 0;

    for (let step = 0; step <= steps; step += 1) {
      const progress = step / steps;
      const targetAlpha = Math.min(1, selectedGlowOpacity * progress ** 2);
      const layerAlpha = (targetAlpha - previousAlpha) / (1 - previousAlpha);
      if (layerAlpha > 0) {
        const radius = Math.max(spread * (1 - progress), 0.5 / globalScale);
        ctx.lineWidth = radius * 2;
        ctx.strokeStyle = `rgba(${red}, ${green}, ${blue}, ${layerAlpha})`;
        this.traceLinkArrow(ctx, arrow);
        ctx.stroke();
      }
      previousAlpha = targetAlpha;
    }
    ctx.restore();
  }

  private drawLink(
    link: GraphLink,
    ctx: CanvasRenderingContext2D,
    globalScale: number,
    stage: "all" | "body" | "glow" | "title" = "all",
    frameState?: {
      skipCulling?: boolean;
      isSelected?: boolean;
      isDimmed?: boolean;
      isSourceSelected?: boolean;
      isTargetSelected?: boolean;
    },
  ) {
    const start = link.source;
    const end = link.target;

    if (start.x === undefined || start.y === undefined || end.x === undefined || end.y === undefined) {
      start.x = 0;
      start.y = 0;
      end.x = 0;
      end.y = 0;
    }

    // Viewport culling: skip links whose visual extent is entirely outside the
    // visible area.  The check is conservative (convex-hull AABB) so it never
    // produces false negatives.
    if (!frameState?.skipCulling && this.config.largeGraph?.enabled && !this.isLinkInCullingBounds(link)) return;
    const originalLineDash = ctx.getLineDash();

    // Focus mode dimming: reduce opacity for links outside the focused set.
    const isLinkDimmed = frameState?.isDimmed ?? (this.config.dimmed === true && (this.config.isLinkDimmed?.(link) ?? false));
    if (isLinkDimmed) {
      ctx.save();
      ctx.globalAlpha = this.config.dimOpacity ?? 0.15;
    }

    let textX;
    let textY;
    let angle;

    const isLinkSelected = frameState?.isSelected ?? (this.config.isLinkSelected?.(link) ?? false);
    const isSourceSelected = frameState?.isSourceSelected ?? (this.config.isNodeSelected?.(start) ?? false);
    const isTargetSelected = frameState?.isTargetSelected ?? (this.config.isNodeSelected?.(end) ?? false);
    // Link sizes live on the link itself (mirroring node.size); a selected link
    // is drawn at double width/arrow size so selection stays visible.
    const emphasis = isLinkSelected ? LINK_SELECTED_SCALE : 1;
    const arrowLen = (link.arrowSize ?? ARROW_SIZE) * emphasis;
    const unselectedWidth = link.width ?? this.config.linkStyle.widthUnselected ?? LINK_WIDTH;
    const lineWidth = isLinkSelected
      ? this.config.linkStyle.widthSelected ?? unselectedWidth * LINK_SELECTED_SCALE
      : unselectedWidth;
    const fontSize = link.fontSize ?? this.config.linkStyle.fontSize;

    // Low-zoom flags – evaluated once per link draw.
    // lowZoomThreshold is the zoom level below which details are hidden (e.g. 0.5 = skip at half zoom).
    const lowZoomThreshold = this.config.largeGraph.lowZoomThreshold;
    const atLowZoom = this.config.largeGraph.enabled && this.cullingZoom <= lowZoomThreshold;
    const skipArrows = atLowZoom && this.config.largeGraph.skipArrowsAtLowZoom;
    const skipLinkLabels = atLowZoom && this.config.largeGraph.skipLinkLabelsAtLowZoom;

    // Deferred arrowhead — drawn after the label so it is never covered by
    // the label background rect (which happens for short links where the
    // bezier midpoint and the arrow tip are at almost the same position).
    let pendingArrow: LinkArrow | null = null;
    let pendingArrowPathLength = 0;

    if (start.id === end.id) {
      const nodeSize = start.size;
      const d = (link.curve2D || 0) * nodeSize * this.config.linkStyle.selfLoopCurveFactor;

      ctx.lineWidth = lineWidth / globalScale;
      if ((stage === "all" || stage === "body" || stage === "glow") && this.config.linkLineDash) {
        ctx.setLineDash(this.config.linkLineDash(link));
      }

      // The visible outer edge of the node border is nodeSize + strokeWidth
      // (stroke is centered on nodeSize + strokeWidth/2, so outer edge = nodeSize + strokeWidth).
      const nodeStrokeWidth = isSourceSelected ? this.config.nodeStyle.strokeWidthSelected : this.config.nodeStyle.strokeWidthUnselected;
      const borderRadius = nodeSize + nodeStrokeWidth + this.edgeGap;

      // Bezier parametric form: Bx(t)=sx+3(1-t)t²d, By(t)=sy-3(1-t)²td.
      const arrowHalfWidth = arrowLen / this.config.linkStyle.arrowWidthRatio / 2;
      const absD = Math.abs(d);
      const solveT = (targetDist: number) => FalkorDBCanvas.solveSelfLoopT(absD, targetDist);
      // Max reachable distance in [0.5, 1.0] is ≈ 0.53 * |d| (at t = 0.5).
      // If |d| is too small to reach borderRadius, skip the arrowhead entirely.
      const maxReachableDist = 3 * 0.5 * 0.5 * absD * Math.sqrt(0.5);
      // A square node's outline sits further out along the loop's exit
      // direction, so the loop has to clear more than the circular radius.
      const loopRadius = maxReachableDist >= borderRadius
        ? FalkorDBCanvas.selfLoopBorderRadius(start, d, borderRadius)
        : borderRadius;
      const canReachBorder = absD > 0 && maxReachableDist >= loopRadius;
      const tArrow = canReachBorder ? solveT(loopRadius) : 0.75;
      const uArrow = 1 - tArrow;
      const tipX = start.x + 3 * uArrow * tArrow * tArrow * d;
      const tipY = start.y - 3 * uArrow * uArrow * tArrow * d;

      // Stop the stroke at the arrowhead notch so the line never shows through
      // the arrow tip.
      const arrowBack = skipArrows ? 0 : arrowLen * (1 - this.config.linkStyle.arrowNotchRatio);
      const tLine = canReachBorder ? solveT(loopRadius + arrowBack) : tArrow;
      const uLine = 1 - tLine;
      const lineEndX = start.x + 3 * uLine * tLine * tLine * d;
      const lineEndY = start.y - 3 * uLine * uLine * tLine * d;

      const glowPath: LinkGlowPath = canReachBorder
        ? {
          kind: "cubic",
          start: { x: start.x!, y: start.y! },
          control1: { x: start.x, y: start.y - tLine * d },
          control2: {
            x: start.x + tLine * tLine * d,
            y: start.y - 2 * tLine * uLine * d,
          },
          end: { x: lineEndX, y: lineEndY },
        }
        : {
          kind: "cubic",
          start: { x: start.x!, y: start.y! },
          control1: { x: start.x, y: start.y - d },
          control2: { x: start.x + d, y: start.y },
          end: { x: start.x!, y: start.y! },
        };
      if (stage === "all" || stage === "glow") {
        pendingArrowPathLength = this.strokeSelectedLinkGlow(
          ctx,
          globalScale,
          isLinkSelected,
          glowPath,
          start,
          end,
          link,
          isSourceSelected,
          isTargetSelected,
        );
      }

      if (stage === "all" || stage === "body") {
        ctx.strokeStyle = link.color;
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        if (canReachBorder) {
          // Clip the bezier stroke at tLine using De Casteljau subdivision so the
          // stroke stops at the arrowhead base and does not continue through it.
          // Split control points for the [0, tLine] segment:
          //   CP1 = (sx,             sy - tLine*d)
          //   CP2 = (sx + tLine²*d,  sy - 2*tLine*(1-tLine)*d)
          //   End = B(tLine) = (lineEndX, lineEndY)
          ctx.bezierCurveTo(
            start.x,
            start.y - tLine * d,
            start.x + tLine * tLine * d,
            start.y - 2 * tLine * uLine * d,
            lineEndX,
            lineEndY,
          );
        } else {
          // d is too small to reach the node border — draw the full self-loop
          // back to the source node (t=1.0) so the loop is always complete.
          // Full bezier: P0=(sx,sy), P1=(sx,sy-d), P2=(sx+d,sy), P3=(sx,sy)
          ctx.bezierCurveTo(start.x, start.y - d, start.x + d, start.y, start.x, start.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Tangent at tArrow (direction the curve travels toward the node)
      const tdx = 3 * d * tArrow * (2 - 3 * tArrow);
      const tdy = -3 * d * uArrow * (1 - 3 * tArrow);
      const tLen = Math.sqrt(tdx * tdx + tdy * tdy);

      // Guard against zero-length tangent vector (e.g. when d ≈ 0) to avoid NaN
      // normals and invalid arrowhead geometry. Also skip when d is too small to
      // place the arrowhead at the node border (canReachBorder is false).
      if (!skipArrows && tLen !== 0 && canReachBorder) {
        const nx = tdx / tLen;
        const ny = tdy / tLen;
        pendingArrow = { tipX, tipY, nx, ny, arrowLen, arrowHalfWidth };
      }

      // Midpoint of cubic bezier: P0=(sx,sy), P1=(sx,sy-d), P2=(sx+d,sy), P3=(sx,sy)
      textX = start.x + 0.375 * d;
      textY = start.y - 0.375 * d;
      // Tangent at midpoint is (0.75d, 0.75d), angle always resolves to PI/4
      angle = Math.atan2(0.75 * d, 0.75 * d);
      if (angle > Math.PI / 2) angle = -(Math.PI - angle);
      if (angle < -Math.PI / 2) angle = -(-Math.PI - angle);
    } else {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const distance = Math.sqrt(dx * dx + dy * dy);

      // Guard: skip drawing when source and target are co-located (e.g. during
      // simulation start-up). perpX/perpY would be NaN and propagate through
      // all downstream bezier and arrowhead calculations.
      if (distance === 0) {
        if (isLinkDimmed) ctx.restore();
        return;
      }

      const perpX = dy / distance;
      const perpY = -dx / distance;

      const curvature = link.curve2D || 0;
      const controlX =
        (start.x + end.x) / 2 + perpX * curvature * distance * 1.0;
      const controlY =
        (start.y + end.y) / 2 + perpY * curvature * distance * 1.0;

      const t = 0.5;
      const oneMinusT = 1 - t;
      textX =
        oneMinusT * oneMinusT * start.x +
        2 * oneMinusT * t * controlX +
        t * t * end.x;
      textY =
        oneMinusT * oneMinusT * start.y +
        2 * oneMinusT * t * controlY +
        t * t * end.y;

      const tangentX =
        2 * oneMinusT * (controlX - start.x) + 2 * t * (end.x - controlX);
      const tangentY =
        2 * oneMinusT * (controlY - start.y) + 2 * t * (end.y - controlY);
      angle = Math.atan2(tangentY, tangentX);

      if (angle > Math.PI / 2) angle = -(Math.PI - angle);
      if (angle < -Math.PI / 2) angle = -(-Math.PI - angle);

      // Draw regular link line and arrowhead
      const arrowHalfWidth = arrowLen / this.config.linkStyle.arrowWidthRatio / 2;

      // Target-side clip: place edge tip at borderRadius from node center
      // along the bezier tangent direction. Near t=1 the bezier is linear,
      // so t offset = borderRadius / (2 * |control - end|).
      const endNodeSize = end.size;
      const ceX = controlX - end.x;
      const ceY = controlY - end.y;
      const borderRadius = FalkorDBCanvas.borderDistance(
        end,
        endNodeSize + (isTargetSelected ? this.config.nodeStyle.strokeWidthSelected : this.config.nodeStyle.strokeWidthUnselected) + this.edgeGap,
        ceX,
        ceY,
      );

      const ctrlEndDist = Math.sqrt(ceX * ceX + ceY * ceY);
      const tArrow = Math.max(0.5, 1 - borderRadius / (2 * ctrlEndDist));
      const uArrow = 1 - tArrow;

      const tipX = uArrow * uArrow * start.x + 2 * uArrow * tArrow * controlX + tArrow * tArrow * end.x;
      const tipY = uArrow * uArrow * start.y + 2 * uArrow * tArrow * controlY + tArrow * tArrow * end.y;

      // Stop the stroke at the arrowhead notch so the line never shows through
      // the arrow tip.
      const arrowBack = skipArrows ? 0 : arrowLen * (1 - this.config.linkStyle.arrowNotchRatio);
      const tLine = Math.max(0.5, 1 - (borderRadius + arrowBack) / (2 * ctrlEndDist));
      const uLine = 1 - tLine;
      const lineEndX = uLine * uLine * start.x + 2 * uLine * tLine * controlX + tLine * tLine * end.x;
      const lineEndY = uLine * uLine * start.y + 2 * uLine * tLine * controlY + tLine * tLine * end.y;

      // Source-side clip: place edge start at srcBorderRadius from node center
      const startNodeSize = start.size;
      const csX = controlX - start.x;
      const csY = controlY - start.y;
      const srcBorderRadius = FalkorDBCanvas.borderDistance(
        start,
        startNodeSize + (isSourceSelected
          ? this.config.nodeStyle.strokeWidthSelected
          : this.config.nodeStyle.strokeWidthUnselected) + this.edgeGap,
        csX,
        csY,
      );

      const ctrlStartDist = Math.sqrt(csX * csX + csY * csY);
      const tStart = Math.min(0.5, srcBorderRadius / (2 * ctrlStartDist));

      // Gap start point: Q(tStart)
      const uS = 1 - tStart;
      const gapStartX = uS * uS * start.x + 2 * uS * tStart * controlX + tStart * tStart * end.x;
      const gapStartY = uS * uS * start.y + 2 * uS * tStart * controlY + tStart * tStart * end.y;

      // Sub-bezier [tStart, tLine] control point via De Casteljau:
      //   Right sub-bezier at tStart → NewP1 = lerp(control, end, tStart)
      //   Left sub-curve at tLine' = (tLine-tStart)/(1-tStart) → ctrl = lerp(gapStart, NewP1, tLine')
      const tLinePrime = tStart < tLine ? (tLine - tStart) / (1 - tStart) : 0;
      const newP1X = (1 - tStart) * controlX + tStart * end.x;
      const newP1Y = (1 - tStart) * controlY + tStart * end.y;
      const subCtrlX = (1 - tLinePrime) * gapStartX + tLinePrime * newP1X;
      const subCtrlY = (1 - tLinePrime) * gapStartY + tLinePrime * newP1Y;

      if (stage === "all" || stage === "body" || stage === "glow") {
        ctx.setLineDash(this.config.linkLineDash?.(link) ?? []);
      }
      if (stage === "all" || stage === "glow") {
        pendingArrowPathLength = this.strokeSelectedLinkGlow(ctx, globalScale, isLinkSelected, {
          kind: "quadratic",
          start: { x: gapStartX, y: gapStartY },
          control: { x: subCtrlX, y: subCtrlY },
          end: { x: lineEndX, y: lineEndY },
        }, start, end, link, isSourceSelected, isTargetSelected);
      }

      if (stage === "all" || stage === "body") {
        ctx.strokeStyle = link.color;
        ctx.lineWidth = lineWidth / globalScale;

        ctx.beginPath();
        ctx.moveTo(gapStartX, gapStartY);
        ctx.quadraticCurveTo(subCtrlX, subCtrlY, lineEndX, lineEndY);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const atx = 2 * uArrow * (controlX - start.x) + 2 * tArrow * (end.x - controlX);
      const aty = 2 * uArrow * (controlY - start.y) + 2 * tArrow * (end.y - controlY);
      const atLen = Math.sqrt(atx * atx + aty * aty);

      if (!skipArrows && atLen !== 0) {
        const nx = atx / atLen;
        const ny = aty / atLen;
        pendingArrow = { tipX, tipY, nx, ny, arrowLen, arrowHalfWidth };
      }
    }

    if (stage === "all" || stage === "title") {
      ctx.font = isLinkSelected ? `${this.config.linkStyle.fontWeightSelected} ${fontSize}px ${this.config.linkStyle.fontFamily}` : `${this.config.linkStyle.fontWeightUnselected} ${fontSize}px ${this.config.linkStyle.fontFamily}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      if (!skipLinkLabels) {
        const cacheKey = `${link.relationship}_${isLinkSelected ? "700" : "400"}_${fontSize}`;
        let cached = this.relationshipsTextCache.get(cacheKey);

        if (!cached) {
          const metrics = ctx.measureText(link.relationship);
          const bgPadding = this.config.linkStyle.labelBackgroundPadding;

          cached = {
            textWidth: metrics.width + bgPadding * 2,
            textHeight: fontSize + bgPadding * 2,
          };
          this.relationshipsTextCache.set(cacheKey, cached);
        }

        const { textWidth, textHeight } = cached;

        ctx.save();
        ctx.translate(textX, textY);
        ctx.rotate(angle);

        ctx.fillStyle = this.config.backgroundColor;
        ctx.fillRect(
          -textWidth / 2,
          -textHeight / 2,
          textWidth,
          textHeight
        );

        ctx.fillStyle = getContrastTextColor(this.config.backgroundColor, this.config.interaction.contrastThreshold);
        ctx.fillText(link.relationship, 0, 0);
        ctx.restore();
      }
    }

    // Draw arrowhead last so it always appears on top of the label background.
    if (pendingArrow) {
      if (stage === "all" || stage === "glow") {
        this.strokeSelectedLinkArrowGlow(
          ctx,
          pendingArrow,
          isLinkSelected,
          globalScale,
          end,
          pendingArrowPathLength,
        );
      }
      if (stage === "all" || stage === "body") {
        ctx.fillStyle = link.color;
        this.traceLinkArrow(ctx, pendingArrow);
        ctx.fill();
      }
    }

    ctx.setLineDash(originalLineDash);

    // Restore opacity after dimmed draw.
    if (isLinkDimmed) {
      ctx.restore();
    }
  }

  private pointerLink(link: GraphLink, color: string, ctx: CanvasRenderingContext2D) {
    const start = link.source;
    const end = link.target;

    if (start.x == null || start.y == null || end.x == null || end.y == null) return;

    // Viewport culling: skip hit-test painting for offscreen links.
    if (this.config.largeGraph?.enabled && !this.isLinkInCullingBounds(link)) return;

    ctx.strokeStyle = color;
    const basePointerWidth = this.config.interaction.linkHitWidth;
    const transform = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
    if (transform) {
      const scaleX = Math.hypot(transform.a, transform.c);
      const scaleY = Math.hypot(transform.b, transform.d);
      const avgScale = (scaleX + scaleY) / 2 || 1;
      ctx.lineWidth = basePointerWidth / avgScale;
    } else {
      ctx.lineWidth = basePointerWidth;
    }
    ctx.beginPath();

    if (start.id === end.id) {
      // Self-loop: replicate exact cubic bezier clip from drawLink
      const nodeSize = start.size;
      const d = (link.curve2D || 0) * nodeSize * this.config.linkStyle.selfLoopCurveFactor;

      const nodeStrokeWidth = this.config.isNodeSelected?.(start) ? this.config.nodeStyle.strokeWidthSelected : this.config.nodeStyle.strokeWidthUnselected;
      const borderRadius = nodeSize + nodeStrokeWidth + this.edgeGap;
      const absD = Math.abs(d);
      const maxReachableDist = 3 * 0.5 * 0.5 * absD * Math.sqrt(0.5);
      const loopRadius = maxReachableDist >= borderRadius
        ? FalkorDBCanvas.selfLoopBorderRadius(start, d, borderRadius)
        : borderRadius;
      const canReachBorder = absD > 0 && maxReachableDist >= loopRadius;

      ctx.moveTo(start.x, start.y);
      if (canReachBorder) {
        const tArrow = FalkorDBCanvas.solveSelfLoopT(absD, loopRadius);
        const uArrow = 1 - tArrow;
        const tipX = start.x + 3 * uArrow * tArrow * tArrow * d;
        const tipY = start.y - 3 * uArrow * uArrow * tArrow * d;
        ctx.bezierCurveTo(
          start.x,
          start.y - tArrow * d,
          start.x + tArrow * tArrow * d,
          start.y - 2 * tArrow * uArrow * d,
          tipX,
          tipY,
        );
      } else {
        ctx.bezierCurveTo(start.x, start.y - d, start.x + d, start.y, start.x, start.y);
      }
    } else {
      // Regular link: replicate exact quadratic bezier clip from drawLink
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      const curvature = link.curve2D || 0;

      if (distance === 0) {
        ctx.moveTo(start.x, start.y);
        ctx.lineTo(end.x, end.y);
      } else {
        const perpX = dy / distance;
        const perpY = -dx / distance;
        const controlX = (start.x + end.x) / 2 + perpX * curvature * distance;
        const controlY = (start.y + end.y) / 2 + perpY * curvature * distance;

        // Target-side clip: constant gap from node center along tangent direction
        const endNodeSize = end.size;
        const ceX = controlX - end.x;
        const ceY = controlY - end.y;
        const borderRadius = FalkorDBCanvas.borderDistance(
          end,
          endNodeSize + (this.config.isNodeSelected?.(end) ? this.config.nodeStyle.strokeWidthSelected : this.config.nodeStyle.strokeWidthUnselected) + this.edgeGap,
          ceX,
          ceY,
        );

        const ctrlEndDist = Math.sqrt(ceX * ceX + ceY * ceY);
        const tArrow = Math.max(0.5, 1 - borderRadius / (2 * ctrlEndDist));
        const uArrow = 1 - tArrow;
        const tipX = uArrow * uArrow * start.x + 2 * uArrow * tArrow * controlX + tArrow * tArrow * end.x;
        const tipY = uArrow * uArrow * start.y + 2 * uArrow * tArrow * controlY + tArrow * tArrow * end.y;

        // Source-side clip: constant gap from node center along tangent direction
        const startNodeSize = start.size;
        const csX = controlX - start.x;
        const csY = controlY - start.y;
        const srcBorderRadius = FalkorDBCanvas.borderDistance(
          start,
          startNodeSize + (this.config.isNodeSelected?.(start)
            ? this.config.nodeStyle.strokeWidthSelected
            : this.config.nodeStyle.strokeWidthUnselected) + this.edgeGap,
          csX,
          csY,
        );

        const ctrlStartDist = Math.sqrt(csX * csX + csY * csY);
        const tStart = Math.min(0.5, srcBorderRadius / (2 * ctrlStartDist));

        const uS = 1 - tStart;
        const gapStartX = uS * uS * start.x + 2 * uS * tStart * controlX + tStart * tStart * end.x;
        const gapStartY = uS * uS * start.y + 2 * uS * tStart * controlY + tStart * tStart * end.y;

        const tArrowPrime = tStart < tArrow ? (tArrow - tStart) / (1 - tStart) : 0;
        const newP1X = (1 - tStart) * controlX + tStart * end.x;
        const newP1Y = (1 - tStart) * controlY + tStart * end.y;
        const subCtrlX = (1 - tArrowPrime) * gapStartX + tArrowPrime * newP1X;
        const subCtrlY = (1 - tArrowPrime) * gapStartY + tArrowPrime * newP1Y;

        ctx.moveTo(gapStartX, gapStartY);
        ctx.quadraticCurveTo(subCtrlX, subCtrlY, tipX, tipY);
      }
    }

    ctx.stroke();
  }

  private handleEngineStop() {
    if (!this.graph) return;
    this.log('Engine stopped');
    this.updateCanvasSimulationAttribute(false);
    this.config.eventHandlers?.onEngineStop?.();
  }

  private updateEventHandlers() {
    this.bindEventHandlers();
  }

  private bindEventHandlers() {
    if (!this.graph) return;

    this.graph
      .onNodeClick((node: GraphNode, event: MouseEvent) => {
        this.config.eventHandlers?.onNodeClick?.(node, event);
        this.triggerRender();
      })
      .onLinkClick((link: GraphLink, event: MouseEvent) => {
        this.config.eventHandlers?.onLinkClick?.(link, event);
        this.triggerRender();
      })
      .onNodeRightClick((node: GraphNode, event: MouseEvent) => {
        this.config.eventHandlers?.onNodeRightClick?.(node, event);
        this.triggerRender();
      })
      .onLinkRightClick((link: GraphLink, event: MouseEvent) => {
        this.config.eventHandlers?.onLinkRightClick?.(link, event);
        this.triggerRender();
      })
      .onNodeDragEnd((node: GraphNode, translate: {x: number, y: number}) => {
        if (this.config.pinOnDragEnd && node.fx !== undefined && node.fy !== undefined) {
          // Node is pinned — snap back to original position
          node.x = (node.x ?? 0) - translate.x;
          node.y = (node.y ?? 0) - translate.y;
          node.fx = node.x;
          node.fy = node.y;
          node.vx = 0;
          node.vy = 0;
        } else if (this.config.pinOnDragEnd) {
          // Pin mode but node wasn't pinned yet — pin at drop position
          node.fx = node.x;
          node.fy = node.y;
        }
        this.config.eventHandlers?.onNodeDragEnd?.(node);
      })
      .onNodeHover((node: GraphNode | null) => {
        this.config.eventHandlers?.onNodeHover?.(node);
      })
      .onLinkHover((link: GraphLink | null) => {
        this.config.eventHandlers?.onLinkHover?.(link);
      })
      .onBackgroundClick((event: MouseEvent) => {
        this.config.eventHandlers?.onBackgroundClick?.(event);
        this.triggerRender();
      })
      .onBackgroundRightClick((event: MouseEvent) => {
        this.config.eventHandlers?.onBackgroundRightClick?.(event);
      })
      .onZoom((transform: Transform) => {
        this.updateCullingBounds(transform);
        this.selectionObservationDirty = true;
        this.config.eventHandlers?.onZoom?.(transform);
      })
      .onEngineStop(() => {
        this.handleEngineStop();
        this.config.eventHandlers?.onEngineStop?.();
      })
      .onRenderFramePre(() => this.beginOrderedFrame())
      .onRenderFramePost((ctx: CanvasRenderingContext2D, globalScale: number) => {
        this.drawOrderedFrame(ctx, globalScale);
      })
      .nodeCanvasObject((node: GraphNode, ctx: CanvasRenderingContext2D) => {
        if (this.collectingOrderedFrame && this.nodeMode !== "before") {
          this.stageNodeForOrderedFrame(node, ctx);
          return;
        }
        if (this.config.node) {
          this.config.node.nodeCanvasObject(node, ctx);
          // Schedule re-render if the node has an active glow (expand/collapse animation)
          const [, expandTime] = node.expand;
          const expandAge = Date.now() - expandTime.getTime();
          const glowDuration = this.config.nodeStyle.expansionGlow.duration;
          if (expandAge < glowDuration) {
            this.scheduleGlowRender(node.id, Math.min(100, glowDuration - expandAge));
          }
        } else {
          this.drawNode(node, ctx);
        }
      })
      .linkCanvasObject((link: GraphLink, ctx: CanvasRenderingContext2D, globalScale: number) => {
        if (this.collectingOrderedFrame && this.linkMode !== "before") {
          this.stageLinkForOrderedFrame(link);
          return;
        }
        if (this.config.link) {
          this.config.link.linkCanvasObject(link, ctx, globalScale);
        } else {
          this.drawLink(link, ctx, globalScale);
        }
      });

    this.graph
      .nodePointerAreaPaint((node: GraphNode, color: string, ctx: CanvasRenderingContext2D) => {
        this.hitFallback.track(node, color, ctx);
        this.paintNodePointerArea(node, color, ctx);
      })
      .linkPointerAreaPaint((link: GraphLink, color: string, ctx: CanvasRenderingContext2D) => {
        this.hitFallback.track(link, color, ctx);
        this.paintLinkPointerArea(link, color, ctx);
      });
  }

  private paintNodePointerArea(node: GraphNode, color: string, ctx: CanvasRenderingContext2D) {
    if (this.config.node) {
      this.config.node.nodePointerAreaPaint(node, color, ctx);
    } else {
      this.pointerNode(node, color, ctx);
    }
  }

  private paintLinkPointerArea(link: GraphLink, color: string, ctx: CanvasRenderingContext2D) {
    if (this.config.link) {
      this.config.link.linkPointerAreaPaint(link, color, ctx);
    } else {
      this.pointerLink(link, color, ctx);
    }
  }

  private updateTooltipStyles() {
    if (!this.shadowRoot) return;

    const existingStyle = this.shadowRoot.querySelector('style');
    if (existingStyle) {
      const newStyle = createStyles(this.config.backgroundColor, this.config.foregroundColor, this.config.interaction);
      existingStyle.textContent = newStyle.textContent;
    }
  }
}

// Define the custom element
if (typeof window !== "undefined" && !customElements.get("falkordb-canvas")) {
  customElements.define("falkordb-canvas", FalkorDBCanvas);
}

export default FalkorDBCanvas;
