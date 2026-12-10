import {
  Data,
  GraphData,
  Node,
  Link,
  GraphNode,
  GraphLink,
} from "./canvas-types.js";

type LinkBinder = { links: (links?: GraphLink[]) => unknown };

/** Link forces whose `links` binder already drops hidden links. */
const visibilityFilteredLinkForces = new WeakSet<object>();

/**
 * Makes a d3 link force drop hidden links whenever links are bound to it, and
 * returns it. force-graph and 3d-force-graph both treat `linkVisibility` as
 * drawing-only and bind the full link array to the force on every data update,
 * so a link filtered from the outside is overwritten before it does any work;
 * patching the force's own binder filters every bind, whoever makes it. Hidden
 * links have to stay out of d3 rather than merely be zeroed: d3 also derives
 * each link's `bias` from degree counts in initialize(), and bias has no setter.
 * Wraps a force once, so it is safe to call on every setup.
 */
export function wrapVisibleLinks(force: object): LinkBinder {
  const linkForce = force as LinkBinder;
  if (!visibilityFilteredLinkForces.has(force)) {
    const bind = linkForce.links.bind(linkForce);
    linkForce.links = (links?: GraphLink[]) =>
      (links === undefined ? bind() : bind(links.filter((link) => link.visible !== false)));
    visibilityFilteredLinkForces.add(force);
  }
  return linkForce;
}

/** Default canvas background color */
export const DEFAULT_CANVAS_BACKGROUND = '#FFFFFF';

/** Default canvas foreground color (text, node labels, etc.) */
export const DEFAULT_CANVAS_FOREGROUND = '#1A1A1A';

/** Default link distance between connected nodes (world units) */
export const LINK_DISTANCE = 45;
/** Default circle/sphere radius or half the square/cube side length (world units). */
export const NODE_SIZE = 9;
/** Selected border width is a small fraction of node size in 3D. */
export const SELECTED_BORDER_SCALE = 1.05;
/** Both renderers use the same normalized selected-halo envelope and opacity. */
export const SELECTED_GLOW_OPACITY_SCALE = 0.9;
/** Default link line width, in screen pixels (divided by globalScale so it stays constant while zooming) */
export const LINK_WIDTH = 1;
/** Selected 3D links scale their inherited width by this amount. */
export const SELECTED_LINK_WIDTH_SCALE = 1.5;
/** CSS pixels per 3D world unit in the default reference view used for glow parity. */
export const THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT = 1.566;
export const SELECTED_GLOW_MIN_RESPONSE = 1.25;
export const SELECTED_GLOW_MAX_RESPONSE = 1.5;
export const SELECTED_LINK_GLOW_REFERENCE_ZOOM = 1.43;
export const SELECTED_GLOW_2D_ZOOM_EXPONENT = 0.25;
export const SELECTED_GLOW_3D_ZOOM_EXPONENT = 0.15;
export const SELECTED_NODE_GLOW_MAX_RESPONSE = 4;
/** Default link label font size (world units — scales with zoom) */
export const LINK_FONT_SIZE = 6;
/** Default link arrowhead length (world units — scales with zoom) */
export const ARROW_SIZE = 8;
const DEFAULT_LINK_CURVE_MULTIPLIER = 0.4;

export function getSelectedGlowZoomResponse(zoomRatio: number, exponent: number): number {
  return Math.min(
    SELECTED_GLOW_MAX_RESPONSE,
    Math.max(SELECTED_GLOW_MIN_RESPONSE, zoomRatio ** exponent),
  );
}

export function getSelectedNodeGlowZoomResponse(zoomRatio: number, exponent: number): number {
  return Math.min(SELECTED_NODE_GLOW_MAX_RESPONSE, Math.max(1, zoomRatio ** exponent));
}

export function getSelectedNodeOutlineRadius(
  nodeSize: number,
  selectedGlowSpread: number,
  selectedGlowOpacity: number,
): number {
  return getNodeOutlineRadius(
    nodeSize,
    selectedGlowSpread * nodeSize / NODE_SIZE,
    selectedGlowOpacity,
  );
}

export function getNodeOutlineRadius(
  nodeSize: number,
  glowSpread: number,
  glowOpacity: number,
): number {
  if (glowSpread <= 0 || glowOpacity <= 0) {
    return nodeSize * SELECTED_BORDER_SCALE;
  }
  return (nodeSize * 1.2 + glowSpread * 1.25) * 1.1;
}

type NodePair = [number, number];

function getPairIds(source: number, target: number): NodePair {
  if (source <= target) {
    return [source, target];
  }
  return [target, source];
}

/**
 * Calculates the curvature value for a link based on its position among parallel edges.
 * Parallel edges between the same node pair alternate above/below the straight line.
 * Self-loops get stronger curvature to form visible loops.
 *
 * @param index - The 0-based index of this link among all links between the same node pair
 * @param isSelfLoop - Whether source and target are the same node
 * @param curveMultiplier - Multiplier controlling curve intensity. Default: 0.4
 * @returns A curvature value (positive = above, negative = below the straight line)
 */
export function calculateLinkCurve(index: number, isSelfLoop: boolean, curveMultiplier = DEFAULT_LINK_CURVE_MULTIPLIER): number {
  const even = index % 2 === 0;

  if (isSelfLoop) {
    if (even) {
      return (Math.floor(-(index / 2)) - 3) * curveMultiplier;
    }
    return (Math.floor((index + 1) / 2) + 2) * curveMultiplier;
  }

  if (even) {
    return Math.floor(-(index / 2)) * curveMultiplier;
  }
  return Math.floor((index + 1) / 2) * curveMultiplier;
}

/**
 * Applies circular layout to nodes (neo4j-style)
 * Only positions nodes that haven't been positioned yet
 */
function circularLayout(nodes: GraphNode[], center: { x: number; y: number }, radius: number): void {
  const unlocatedNodes = nodes.filter(node => !node.initialPositionCalculated);

  unlocatedNodes.forEach((node, i) => {
    node.x = center.x + radius * Math.sin((2 * Math.PI * i) / unlocatedNodes.length);
    node.y = center.y + radius * Math.cos((2 * Math.PI * i) / unlocatedNodes.length);
    node.initialPositionCalculated = true;
  });
}

/**
 * Converts Data format to GraphData format
 * Adds runtime properties (x, y, vx, vy, fx, fy, displayName, curve, curve2D)
 */
export function dataToGraphData(
  data: Data,
  position?: { x?: number, y?: number },
  oldNodesMap?: Map<number, GraphNode>,
  curveMultiplier?: number
): GraphData {
  const nodes: GraphNode[] = data.nodes.map((node) => {
    const oldNode = oldNodesMap?.get(node.id);
    // Reuse the original node object if it exists — preserves object identity
    // so that links resolved against this array point to the same objects in the graph
    if (oldNode) {
      if (oldNode.expand[0] !== (node.expand ?? false)) {
        oldNode.expand = [node.expand ?? false, new Date()];
      }
      // Always sync mutable fields so callers can update color, visibility, borderColor,
      // size, labels, and arbitrary data (e.g. isPath / isPathSelected) without losing position.
      oldNode.labels = node.labels ?? oldNode.labels;
      oldNode.size = node.size ?? oldNode.size;
      oldNode.shape = node.shape ?? oldNode.shape;
      oldNode.color = node.color ?? oldNode.color;
      oldNode.borderColor = node.borderColor ?? oldNode.borderColor;
      oldNode.visible = node.visible ?? oldNode.visible;
      oldNode.data = node.data ?? oldNode.data;

      return oldNode;
    }

    return {
      ...node,
      size: node.size ?? NODE_SIZE,
      expand: [node.expand ?? false, new Date(0)],
      displayName: ["", ""] as [string, string],
      x: position?.x,
      y: position?.y,
      vx: undefined,
      vy: undefined,
      fx: undefined,
      fy: undefined,
      initialPositionCalculated: false,
    };
  });

  // Apply circular layout to nodes that haven't been positioned yet
  const radius = (nodes.length * LINK_DISTANCE) / (Math.PI * 2);
  const center = { x: 0, y: 0 };
  circularLayout(nodes, center, radius);

  // Create a Map for O(1) node lookups by id
  const nodeMap = new Map<number, GraphNode>();
  nodes.forEach((node) => {
    nodeMap.set(node.id, node);
  });

  const linksByPairCount = new Map<number, Map<number, number>>();

  const links: GraphLink[] = data.links.map((link) => {
    const sourceNode = nodeMap.get(link.source) || oldNodesMap?.get(link.source);
    const targetNode = nodeMap.get(link.target) || oldNodesMap?.get(link.target);

    if (!sourceNode) {
      console.error(`Link with id ${link.id} has invalid source node ${link.source}.`);
    }

    if (!targetNode) {
      console.error(`Link with id ${link.id} has invalid target node ${link.target}.`);
    }

    if (!sourceNode || !targetNode) return undefined;

    const [pairMinId, pairMaxId] = getPairIds(sourceNode.id, targetNode.id);
    let pairMap = linksByPairCount.get(pairMinId);

    if (!pairMap) {
      pairMap = new Map<number, number>();
      linksByPairCount.set(pairMinId, pairMap);
    }

    const duplicateIndex = pairMap.get(pairMaxId) ?? 0;
    pairMap.set(pairMaxId, duplicateIndex + 1);

    return {
      ...link,
      source: sourceNode,
      target: targetNode,
      // Reversing endpoints reverses the curve's perpendicular. Keep each
      // unordered pair's assigned lane distinct in both rendering dimensions.
      curve: calculateLinkCurve(duplicateIndex, sourceNode.id === targetNode.id)
        * (sourceNode.id > targetNode.id ? -1 : 1),
      curve2D: calculateLinkCurve(duplicateIndex, sourceNode.id === targetNode.id, curveMultiplier)
        * (sourceNode.id > targetNode.id ? -1 : 1),
    };
  }).filter((link) => link !== undefined);

  return { nodes, links };
}

/**
 * Converts GraphData format to Data format
 * Removes runtime properties (x/y/z, layoutTargetX/Y, vx/vy/vz, fx/fy/fz, displayName, curve, curve2D)
 * Preserves the expand boolean so the state survives round-trips through dataToGraphData.
 */
export function graphDataToData(graphData: GraphData): Data {
  const nodes: Node[] = graphData.nodes.map((node: GraphNode & { z?: number; vz?: number; fz?: number }) => {
    const { x, y, z, layoutTargetX, layoutTargetY, vx, vy, vz, fx, fy, fz, displayName, expand, ...rest } = node;
    return { ...rest, expand: expand[0] };
  });

  const links: Link[] = graphData.links.map((link) => {
    const { curve, curve2D, source, target, ...rest } = link;
    return {
      ...rest,
      source: source.id,
      target: target.id,
    };
  });

  return { nodes, links };
}

/**
 * Normalizes user-supplied caption keys into `[key, exactMatch]` tuples.
 * Bare strings default to a fuzzy (non-exact) match.
 *
 * @param captionKeys - Caption keys as plain strings and/or `[key, exactMatch]` tuples
 * @returns Normalized `[key, exactMatch]` tuples
 */
export const normalizeCaptionsKeys = (
  captionKeys: Array<string | [string, boolean?]> | undefined
): [string, boolean][] =>
  (captionKeys ?? []).map((key): [string, boolean] =>
    typeof key === "string" ? [key, false] : [key[0], key[1] ?? false]
  );

/**
 * Resolves which data property key to use as the node caption/label.
 * Iterates through captionKeys in order and returns the first key that
 * matches a non-empty property in node.data.
 *
 * @param node - The node to resolve caption for
 * @param captionKeys - Ordered list of [key, exactMatch] tuples to try
 * @returns The matched key pair, or null if no keys match
 */
const resolveNodeCaption = (
  node: Node | GraphNode,
  captionKeys: [string, boolean][]
): { requestedKey: string; actualKey: string } | null => {
  for (const [requestedKey, exactMatch] of captionKeys) {
    const dataKeys = Object.keys(node.data);
    const matchedKey = dataKeys.find((dk) =>
      exactMatch
        ? dk === requestedKey
        : dk.toLowerCase().includes(requestedKey.toLowerCase())
    );
    if (
      matchedKey &&
      String(node.data[matchedKey]).trim().length > 0
    ) {
      return { requestedKey, actualKey: matchedKey };
    }
  }
  return null;
};

const contrastTextColorCache = new Map<string, string>();
/** Palettes are small; the bound only stops an unbounded run of generated colors. */
const CONTRAST_CACHE_LIMIT = 512;

const computeContrastTextColor = (bgColor: string, threshold: number): string => {
  let r: number;
  let g: number;
  let b: number;

  // Handle HSL colors
  if (bgColor.startsWith('hsl')) {
    // Parse HSL: hsl(h, s%, l%)
    const hslMatch = bgColor.match(/hsl\((\d+),\s*([\d.]+)%,\s*([\d.]+)%\)/);
    if (hslMatch) {
      const h = parseInt(hslMatch[1], 10) / 360;
      const s = parseFloat(hslMatch[2]) / 100;
      const l = parseFloat(hslMatch[3]) / 100;

      // Convert HSL to RGB
      const hue2rgb = (p: number, q: number, tParam: number) => {
        let t = tParam;
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };

      if (s === 0) {
        r = l;
        g = l;
        b = l; // achromatic
      } else {
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1 / 3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1 / 3);
      }
    } else {
      // Fallback if parsing fails
      return 'white';
    }
  } else {
    // Handle hex colors
    let hex = bgColor.replace('#', '');
    // Support 3-digit shorthand hex codes
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    r = parseInt(hex.substring(0, 2), 16) / 255;
    g = parseInt(hex.substring(2, 4), 16) / 255;
    b = parseInt(hex.substring(4, 6), 16) / 255;
  }

  // Calculate relative luminance
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;

  // Return white for dark backgrounds, black for light backgrounds
  return luminance > threshold ? 'black' : 'white';
};

/**
 * Calculates the appropriate text color (black or white) based on background color brightness
 * Uses the relative luminance formula from WCAG guidelines
 *
 * Memoized: this runs once per node per frame, and the result depends only on
 * the arguments.
 *
 * @param bgColor Background color in hex format (e.g., "#ff5733")
 * @returns "white" for dark backgrounds, "black" for light backgrounds
 */
export const getContrastTextColor = (bgColor: string, threshold = 0.5): string => {
  const key = `${bgColor}|${threshold}`;
  const hit = contrastTextColorCache.get(key);
  if (hit !== undefined) return hit;

  const color = computeContrastTextColor(bgColor, threshold);
  if (contrastTextColorCache.size >= CONTRAST_CACHE_LIMIT) {
    // Evict the oldest entry (Maps iterate in insertion order) rather than
    // clearing, so one extra colour doesn't throw away every cached result.
    const oldest = contrastTextColorCache.keys().next().value;
    if (oldest !== undefined) contrastTextColorCache.delete(oldest);
  }
  contrastTextColorCache.set(key, color);

  return color;
};

/**
 * Returns the display text for a node based on the configured captionsKeys.
 * Tries each key in order; falls back to the node ID if none match.
 *
 * @param node - The node to get display text for
 * @param captionKeys - Ordered list of [key, exactMatch] tuples
 * @param showPropertyKeyPrefix - When true, prepends the key name (e.g. "name: Foo")
 * @returns The resolved display string
 */
export const getNodeDisplayText = (
  node: Node | GraphNode,
  captionKeys: [string, boolean][],
  showPropertyKeyPrefix: boolean
) => {
  const caption = resolveNodeCaption(node, captionKeys);

  if (caption) {
    const { requestedKey, actualKey } = caption;
    const value = String(node.data[actualKey]);
    return showPropertyKeyPrefix ? `${requestedKey}: ${value}` : value;
  }

  return showPropertyKeyPrefix ? `ID: ${String(node.id)}` : String(node.id);
};

/**
 * Returns the actual data property key used for a node's display text.
 * Useful for determining which property is currently being shown.
 *
 * @param node - The node to check
 * @param captionKeys - Ordered list of [key, exactMatch] tuples
 * @returns The matched property key name, or "id" if no keys match
 */
export const getNodeDisplayKey = (
  node: Node | GraphNode,
  captionKeys: [string, boolean][]
) => {
  const caption = resolveNodeCaption(node, captionKeys);
  return caption?.actualKey || "id";
}

/**
 * Wraps text into two lines with ellipsis handling for circular nodes.
 * The context must use center alignment and a middle baseline, matching the renderer.
 * Returns empty lines when no text can fit.
 */
export const wrapTextForCircularNode = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxRadius: number
): [string, string] => {
  if (maxRadius <= 0) return ["", ""];

  const fits = (value: string, offset: number): boolean => {
    const metrics = ctx.measureText(value);
    const halfWidth = Math.max(
      metrics.width / 2,
      Math.abs(metrics.actualBoundingBoxLeft ?? 0),
      Math.abs(metrics.actualBoundingBoxRight ?? 0),
    );
    const height = Math.max(
      Math.abs(offset - (metrics.actualBoundingBoxAscent ?? 0)),
      Math.abs(offset + (metrics.actualBoundingBoxDescent ?? 0)),
    );
    return Math.hypot(halfWidth, height) <= maxRadius;
  };
  const lineOffset = (value: string): number => {
    const metrics = ctx.measureText(value);
    return ((metrics.actualBoundingBoxAscent ?? 0) + (metrics.actualBoundingBoxDescent ?? 0)) * 0.75;
  };
  const ellipsis = "...";
  const fitsCentered = (value: string): boolean => {
    const metrics = ctx.measureText(value);
    const correction = ((metrics.actualBoundingBoxAscent ?? 0) - (metrics.actualBoundingBoxDescent ?? 0)) / 2;
    return fits(value, correction);
  };
  if (fitsCentered(text)) return [text, ""];

  const truncateSingleLine = (): [string, string] => {
    const suffix = fitsCentered(ellipsis) ? ellipsis : "";
    let prefix = text;
    while (prefix && !fitsCentered(prefix + suffix)) {
      prefix = prefix.slice(0, -1);
    }
    return [prefix + suffix, ""];
  };
  const words = text.split(/\s+/);
  let line1 = "";
  let line2 = "";

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const testLine = line1 ? `${line1} ${word}` : word;

    if (fits(testLine, -lineOffset(testLine))) {
      line1 = testLine;
    } else if (!line1) {
      let partialWord = word;
      while (
        partialWord.length > 0 &&
        !fits(partialWord, -lineOffset(partialWord))
      ) {
        partialWord = partialWord.slice(0, -1);
      }
      line1 = partialWord;
      if (!line1) return truncateSingleLine();
      const remainingWords = [
        word.slice(partialWord.length),
        ...words.slice(i + 1),
      ];
      line2 = remainingWords.join(" ");
      break;
    } else {
      line2 = words.slice(i).join(" ");
      break;
    }
  }

  const offset = lineOffset(line1);
  if (line2 && !fits(line2, offset)) {
    if (!fits(ellipsis, offset)) return [line1, ""];
    while (
      line2.length > 0 &&
      !fits(line2 + ellipsis, offset)
    ) {
      line2 = line2.slice(0, -1);
    }
    line2 += ellipsis;
  }

  return [line1, line2 || ""];
};
