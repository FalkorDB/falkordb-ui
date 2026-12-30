import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createCanvas as createPixelCanvas } from "@napi-rs/canvas";
import {
  forceGraphMockState,
  resetForceGraphMockState,
} from "./mocks/force-graph";

vi.mock("force-graph", async () => import("./mocks/force-graph"));

import "../src/canvas";
import * as canvasUtils from "../src/canvas-utils";
import type { CanvasTestElement } from "./test-types";

type CanvasElement = CanvasTestElement;

const MIN_VISIBLE_GLOW_ALPHA = 3;
const GLOW_REFERENCE_CAMERA_HEIGHT = 534.4;
const GLOW_REFERENCE_CAMERA_FOV = 50;
const GLOW_REFERENCE_CAMERA_DISTANCE = 366.253897;
const GLOW_REFERENCE_ZOOM = 1.43;

const glowReferencePixelsPerWorldUnit = GLOW_REFERENCE_CAMERA_HEIGHT
  / (2 * Math.tan((GLOW_REFERENCE_CAMERA_FOV * Math.PI) / 360) * GLOW_REFERENCE_CAMERA_DISTANCE);

function createCtxSpy() {
  let lineDash: number[] = [];
  const stateStack: Array<Record<string, unknown>> = [];
  const spy = {
    beginPath: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    setLineDash: vi.fn((dash: number[]) => {
      lineDash = [...dash];
    }),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    clip: vi.fn(),
    closePath: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    rect: vi.fn(),
    clearRect: vi.fn(),
    getLineDash: vi.fn(() => lineDash),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    measureText: vi.fn(() => ({
      width: 10,
      actualBoundingBoxAscent: 2,
      actualBoundingBoxDescent: 1,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: 10,
    })),
    canvas: { width: 800, height: 600 },
    lineWidth: 1,
    lineDashOffset: 0,
    lineCap: "butt" as CanvasLineCap,
    lineJoin: "miter" as CanvasLineJoin,
    strokeStyle: "#000",
    fillStyle: "#000",
    shadowColor: "rgba(0, 0, 0, 0)",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    font: "12px sans-serif",
    textAlign: "center" as CanvasTextAlign,
    textBaseline: "middle" as CanvasTextBaseline,
    globalAlpha: 1,
    transform: "identity",
  };
  spy.save.mockImplementation(() => {
    stateStack.push({
      lineWidth: spy.lineWidth,
      lineDashOffset: spy.lineDashOffset,
      lineCap: spy.lineCap,
      lineJoin: spy.lineJoin,
      strokeStyle: spy.strokeStyle,
      fillStyle: spy.fillStyle,
      shadowColor: spy.shadowColor,
      shadowBlur: spy.shadowBlur,
      shadowOffsetX: spy.shadowOffsetX,
      shadowOffsetY: spy.shadowOffsetY,
      font: spy.font,
      textAlign: spy.textAlign,
      textBaseline: spy.textBaseline,
      globalAlpha: spy.globalAlpha,
      lineDash: [...lineDash],
      transform: spy.transform,
    });
  });
  spy.restore.mockImplementation(() => {
    const state = stateStack.pop();
    if (!state) return;
    Object.assign(spy, state);
    lineDash = state.lineDash as number[];
  });
  spy.translate.mockImplementation(() => {
    spy.transform = "translated";
  });
  spy.rotate.mockImplementation(() => {
    spy.transform = "rotated";
  });
  return spy as typeof spy & CanvasRenderingContext2D;
}

function observeDrawEffects(ctx: CanvasRenderingContext2D) {
  const strokes: Array<{ shadowColor: string; shadowBlur: number; lineDash: number[] }> = [];
  const fills: Array<{ shadowColor: string; shadowBlur: number; lineDash: number[] }> = [];
  const lineCaps: CanvasLineCap[] = [];
  const readState = () => ({
    shadowColor: ctx.shadowColor,
    shadowBlur: ctx.shadowBlur,
    lineDash: ctx.getLineDash(),
  });
  (ctx.stroke as ReturnType<typeof vi.fn>).mockImplementation(() => {
    strokes.push(readState());
    lineCaps.push(ctx.lineCap);
  });
  (ctx.fill as ReturnType<typeof vi.fn>).mockImplementation(() => fills.push(readState()));
  return { strokes, fills, lineCaps };
}

function trackStrokeStyles(ctx: CanvasRenderingContext2D) {
  const styles: string[] = [];
  let strokeStyle = ctx.strokeStyle;
  Object.defineProperty(ctx, "strokeStyle", {
    get: () => strokeStyle,
    set: (value: string) => {
      strokeStyle = value;
      styles.push(value);
    },
  });
  return styles;
}

function countMagentaPixels(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  const { data } = ctx.getImageData(x, y, width, height);
  let count = 0;
  for (let offset = 0; offset < data.length; offset += 4) {
    if (
      data[offset] > 0
      && data[offset + 1] < 8
      && data[offset + 2] > 0
      && data[offset + 3] >= MIN_VISIBLE_GLOW_ALPHA
    ) count++;
  }
  return count;
}

function magentaAlphaAt(ctx: CanvasRenderingContext2D, x: number, y: number): number {
  const { data } = ctx.getImageData(Math.round(x), Math.round(y), 1, 1);
  return data[0] > 0 && data[1] < 8 && data[2] > 0
    ? data[3] / 255
    : 0;
}

function maxMagentaAlphaInRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): number {
  const { data } = ctx.getImageData(x, y, width, height);
  let maxAlpha = 0;
  for (let offset = 0; offset < data.length; offset += 4) {
    if (data[offset] > 0 && data[offset + 1] < 8 && data[offset + 2] > 0) {
      maxAlpha = Math.max(maxAlpha, data[offset + 3] / 255);
    }
  }
  return maxAlpha;
}

function findMagentaRadius(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  directionX: number,
  directionY: number,
  maxRadius: number,
): number {
  let radius = 0;
  for (let distance = 0; distance <= maxRadius; distance++) {
    if (magentaAlphaAt(ctx, centerX + directionX * distance, centerY + directionY * distance)
      * 255 >= MIN_VISIBLE_GLOW_ALPHA) {
      radius = distance;
    }
  }
  return radius;
}

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    disconnect() {}
  }
  Object.defineProperty(globalThis, "ResizeObserver", { value: ResizeObserverMock, configurable: true });
  Object.defineProperty(document, "fonts", {
    value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
    configurable: true,
  });
  Object.defineProperty(HTMLCanvasElement.prototype, "getBoundingClientRect", {
    value: () => ({ width: 800, height: 600, top: 0, left: 0, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }),
    configurable: true,
  });
});

function createCanvas(): CanvasElement {
  const canvas = document.createElement("falkordb-canvas") as CanvasElement;
  document.body.appendChild(canvas);
  return canvas;
}

function getLastInstance() {
  return forceGraphMockState.lastInstance!;
}

function setupInstanceDimensions(instance: ReturnType<typeof getLastInstance>, w = 800, h = 600) {
  (instance as any).width = (value?: number) => {
    if (value === undefined) return w;
    return instance;
  };
  (instance as any).height = (value?: number) => {
    if (value === undefined) return h;
    return instance;
  };
}

describe("3D glow projection calibration", () => {
  it("matches the default camera reference view", () => {
    const projectionScale = Reflect.get(canvasUtils, "THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT");
    expect(projectionScale).toBeCloseTo(glowReferencePixelsPerWorldUnit, 2);
  });
});

describe("2D glow rendered pixels", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it("renders a selected-node halo outside the node body", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isNodeSelected: () => true,
      nodeStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 6,
      },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#00ff00", size: 20, data: {} }],
      links: [],
    });

    const node = canvas.getGraphData().nodes[0];
    node.x = 200;
    node.y = 200;
    const instance = getLastInstance();
    const context = createPixelCanvas(800, 600).getContext("2d");
    const renderFrame = () => {
      context.clearRect(0, 0, 800, 600);
      instance.callbacks.onRenderFramePre?.();
      instance.callbacks.nodeCanvasObject!(node, context);
      instance.callbacks.onRenderFramePost?.(context, 1);
    };

    renderFrame();
    expect(magentaAlphaAt(context, 200, 200)).toBe(0);
    expect(context.getImageData(218, 200, 1, 1).data[1]).toBe(255);
    expect(countMagentaPixels(context, 210, 170, 45, 60)).toBeGreaterThan(0);
    canvas.setConfig({ isNodeSelected: () => false });
    renderFrame();
    expect(countMagentaPixels(context, 210, 170, 45, 60)).toBe(0);

    canvas.setConfig({ isNodeSelected: () => true, nodeStyle: { selectedGlowOpacity: 0 } });
    renderFrame();
    expect(countMagentaPixels(context, 210, 170, 45, 60)).toBe(0);
    canvas.remove();
  });

  it("scales the 2D selected-node halo with node size", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isNodeSelected: () => true,
      nodeStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 12,
      },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} }],
      links: [],
    });

    const node = canvas.getGraphData().nodes[0];
    const instance = getLastInstance();
    const measureNormalizedHaloRadius = (zoom: number, nodeSize: number) => {
      node.size = nodeSize;
      node.x = 200 / zoom;
      node.y = 200 / zoom;
      instance.callbacks.onZoom?.({ k: zoom, x: 0, y: 0 });
      const context = createPixelCanvas(800, 600).getContext("2d");
      context.setTransform(zoom, 0, 0, zoom, 0, 0);
      instance.callbacks.nodeCanvasObject!(node, context);
      return findMagentaRadius(context, 200, 200, 1, 0, 250) / (zoom * nodeSize);
    };

    const reference = measureNormalizedHaloRadius(1.43, 9);
    const largerNode = measureNormalizedHaloRadius(1.43, 18);
    expect(Math.abs(largerNode - reference)).toBeLessThanOrEqual(0.25);
    canvas.remove();
  });

  it("selected-node halo grows farther at extreme zoom and caps at 4x", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isNodeSelected: () => true,
      nodeStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 12,
      },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} }],
      links: [],
    });

    const node = canvas.getGraphData().nodes[0];
    const instance = getLastInstance();
    const measureNormalizedHaloRadius = (zoom: number, nodeSize: number) => {
      node.size = nodeSize;
      node.x = 200 / zoom;
      node.y = 200 / zoom;
      instance.callbacks.onZoom?.({ k: zoom, x: 0, y: 0 });
      const context = createPixelCanvas(800, 600).getContext("2d");
      context.setTransform(zoom, 0, 0, zoom, 0, 0);
      instance.callbacks.nodeCanvasObject!(node, context);
      return findMagentaRadius(context, 200, 200, 1, 0, 400) / (zoom * nodeSize);
    };

    const reference = measureNormalizedHaloRadius(1.43, 90);
    const far = measureNormalizedHaloRadius(0.05, 90);
    expect(node.size).toBe(90);
    const farther = measureNormalizedHaloRadius(0.01, 450);
    const capped = measureNormalizedHaloRadius(0.0001, 45_000);
    const beyondCap = measureNormalizedHaloRadius(0.00001, 450_000);
    const close = measureNormalizedHaloRadius(4, 9);
    expect(far).toBeGreaterThan(reference * 1.4);
    expect(far).toBeLessThan(reference * 1.8);
    expect(farther).toBeGreaterThan(far * 1.2);
    expect(farther).toBeLessThan(reference * 3.9);
    expect(capped).toBeGreaterThan(farther);
    expect(capped).toBeLessThan(reference * 4);
    expect(beyondCap).toBeCloseTo(capped, 0);
    expect(close).toBeCloseTo(reference, 1);
    expect(canvasUtils.getSelectedNodeGlowZoomResponse(1, 0.25)).toBe(1);
    expect(canvasUtils.getSelectedNodeGlowZoomResponse(10_000, 0.25)).toBe(4);
    expect(canvasUtils.getSelectedNodeGlowZoomResponse(1_000_000, 0.25)).toBe(4);
    expect(node.size).toBe(9);
    canvas.remove();
  });

  it("renders selected-link glow along the shaft and arrow without lighting endpoint nodes", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      linkStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 6,
      },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 3, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 100;
    link.source.y = 200;
    link.target.x = 500;
    link.target.y = 200;
    const context = createPixelCanvas(800, 600).getContext("2d");
    getLastInstance().callbacks.linkCanvasObject!(link, context, 1);

    expect(countMagentaPixels(context, 180, 208, 80, 24)).toBeGreaterThan(0);
    expect(countMagentaPixels(context, 460, 180, 45, 40)).toBeGreaterThan(0);
    expect(countMagentaPixels(context, 80, 165, 40, 20)).toBe(0);
    canvas.remove();
  });

  it("limits low-zoom 2D selected-link glow relative to drawable length", () => {
    const selectedGlowSpread = 6;
    const selectedLinkWidth = 2;
    const zoom = 0.5;
    const measureGlow = (linkLength: number) => {
      const canvas = createCanvas();
      canvas.setConfig({
        width: 800,
        height: 600,
        largeGraph: { enabled: false },
        isLinkSelected: () => true,
        linkStyle: {
          selectedGlowColor: [255, 0, 255],
          selectedGlowOpacity: 0.72,
          selectedGlowSpread,
          widthSelected: selectedLinkWidth,
        },
      });
      canvas.setData({
        nodes: [
          { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
          { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
        ],
        links: [
          { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 1, data: {} },
        ],
      });

      const link = canvas.getGraphData().links[0];
      link.source.x = 100;
      link.source.y = 200;
      link.target.x = 100 + linkLength;
      link.target.y = 200;
      const context = createCtxSpy();
      const strokes: Array<{ style: string | CanvasGradient | CanvasPattern; width: number }> = [];
      let drawablePathLength = 0;
      context.stroke.mockImplementation(() => {
        strokes.push({ style: context.strokeStyle, width: context.lineWidth });
      });
      context.quadraticCurveTo.mockImplementation((_controlX, _controlY, endX, endY) => {
        const [startX, startY] = context.moveTo.mock.calls.at(-1) ?? [];
        drawablePathLength = Math.hypot(endX - startX, endY - startY);
      });
      getLastInstance().callbacks.linkCanvasObject!(link, context, zoom);

      const shaftStroke = strokes.find(stroke => typeof stroke.style !== "string");
      const arrowGlowWidths = strokes
        .filter(stroke => typeof stroke.style === "string" && stroke.style.startsWith("rgba(255, 0, 255,"))
        .map(stroke => stroke.width);
      canvas.remove();
      if (shaftStroke === undefined || arrowGlowWidths.length === 0 || drawablePathLength <= 0) {
        throw new Error("Expected selected shaft and arrow glow along a drawable link path.");
      }

      const innerRadius = selectedLinkWidth / 2
        / zoom;
      return {
        drawablePathLength,
        spread: shaftStroke.width / 2 - innerRadius,
        arrowSpread: Math.max(...arrowGlowWidths) * 8 / 15,
      };
    };

    const shortLink = measureGlow(100);
    const ordinaryLink = measureGlow(600);
    const uncappedSpread = selectedGlowSpread
      * canvasUtils.THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT / zoom * 1.25;

    expect(shortLink.spread).toBeLessThanOrEqual(shortLink.drawablePathLength * 0.1);
    expect(shortLink.arrowSpread).toBeLessThanOrEqual(shortLink.drawablePathLength * 0.1);
    expect(ordinaryLink.drawablePathLength * 0.1).toBeGreaterThan(uncappedSpread);
    expect(ordinaryLink.spread).toBeCloseTo(uncappedSpread, 4);
    expect(ordinaryLink.arrowSpread).toBeCloseTo(uncappedSpread, 4);
  });

  it("keeps the selected-link shaft and arrow glow response within bounds across 2D zoom", () => {
    const selectedGlowSpread = 6;
    const selectedLinkWidth = 2;
    const measureGlowWidths = (zoom: number) => {
      const canvas = createCanvas();
      canvas.setConfig({
        width: 800,
        height: 600,
        largeGraph: { enabled: false },
        isLinkSelected: () => true,
        linkStyle: {
          selectedGlowColor: [255, 0, 255],
          selectedGlowOpacity: 0.72,
          selectedGlowSpread,
          widthSelected: selectedLinkWidth,
        },
      });
      canvas.setData({
        nodes: [
          { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
          { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
        ],
        links: [
          { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 1, data: {} },
        ],
      });

      const link = canvas.getGraphData().links[0];
      link.source.x = -100000;
      link.source.y = 0;
      link.target.x = 100000;
      link.target.y = 0;
      const context = createCtxSpy();
      const strokes: Array<{ style: string | CanvasGradient | CanvasPattern; width: number }> = [];
      context.stroke.mockImplementation(() => {
        strokes.push({ style: context.strokeStyle, width: context.lineWidth });
      });
      getLastInstance().callbacks.onZoom?.({ k: zoom, x: 0, y: 0 });
      getLastInstance().callbacks.linkCanvasObject!(link, context, zoom);

      const shaftWidth = strokes.find(stroke => typeof stroke.style !== "string")?.width;
      const arrowWidths = strokes
        .filter(stroke => typeof stroke.style === "string" && stroke.style.startsWith("rgba(255, 0, 255,"))
        .map(stroke => stroke.width);
      canvas.remove();
      if (shaftWidth === undefined || arrowWidths.length === 0) {
        throw new Error("Expected selected shaft and arrow glow strokes.");
      }
      return {
        shaft: shaftWidth * zoom,
        arrow: Math.max(...arrowWidths) * zoom,
      };
    };

    const extremeLowZoom = measureGlowWidths(0.01);
    const lowZoom = measureGlowWidths(0.5);
    const referenceZoom = measureGlowWidths(GLOW_REFERENCE_ZOOM);
    const highZoom = measureGlowWidths(5);
    const extremeHighZoom = measureGlowWidths(100);
    const spreadInPixels = selectedGlowSpread * canvasUtils.THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT;
    const innerRadiusInPixels = selectedLinkWidth / 2;
    const zoomResponse = (zoom: number) => Math.min(
      1.5,
      Math.max(1.25, (zoom / GLOW_REFERENCE_ZOOM) ** 0.25),
    );
    const expectedShaftWidth = (zoom: number) => 2 * (
      innerRadiusInPixels + spreadInPixels * zoomResponse(zoom)
    );
    const expectedArrowWidth = (zoom: number) =>
      2 * spreadInPixels * zoomResponse(zoom) * 15 / 16;

    expect(extremeLowZoom.shaft).toBeCloseTo(expectedShaftWidth(0.01), 4);
    expect(lowZoom.shaft).toBeCloseTo(expectedShaftWidth(0.5), 4);
    expect(referenceZoom.shaft).toBeCloseTo(expectedShaftWidth(GLOW_REFERENCE_ZOOM), 4);
    expect(highZoom.shaft).toBeCloseTo(expectedShaftWidth(5), 4);
    expect(extremeHighZoom.shaft).toBeCloseTo(expectedShaftWidth(100), 4);
    expect(extremeLowZoom.arrow).toBeCloseTo(expectedArrowWidth(0.01), 4);
    expect(lowZoom.arrow).toBeCloseTo(expectedArrowWidth(0.5), 4);
    expect(referenceZoom.arrow).toBeCloseTo(expectedArrowWidth(GLOW_REFERENCE_ZOOM), 4);
    expect(highZoom.arrow).toBeCloseTo(expectedArrowWidth(5), 4);
    expect(extremeHighZoom.arrow).toBeCloseTo(expectedArrowWidth(100), 4);
    expect(extremeLowZoom.shaft).toBeCloseTo(referenceZoom.shaft, 4);
    expect(lowZoom.shaft).toBeCloseTo(referenceZoom.shaft, 4);
    expect(highZoom.shaft).toBeGreaterThan(referenceZoom.shaft);
    expect(extremeHighZoom.shaft).toBeGreaterThan(highZoom.shaft);
    expect(extremeLowZoom.arrow).toBeCloseTo(referenceZoom.arrow, 4);
    expect(lowZoom.arrow).toBeCloseTo(referenceZoom.arrow, 4);
    expect(highZoom.arrow).toBeGreaterThan(referenceZoom.arrow);
    expect(extremeHighZoom.arrow).toBeGreaterThan(highZoom.arrow);
  });

  it("rounds the source-side edge of the selected-link glow", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      isNodeSelected: node => node.id === 1,
      linkStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 6,
      },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 3, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 100;
    link.source.y = 200;
    link.target.x = 500;
    link.target.y = 200;
    const context = createPixelCanvas(800, 600).getContext("2d");
    getLastInstance().callbacks.linkCanvasObject!(link, context, 1);

    const sourceCapX = link.source.x + link.source.size + 3;
    expect(magentaAlphaAt(context, sourceCapX - 2, link.source.y + 2)).toBeGreaterThan(0.01);
    canvas.remove();
  });

  it("extends the selected-link glow around the arrow's tail edge", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      linkStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 6,
      },
      twoD: { linkStyle: { arrowWidthRatio: 1.6 } },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", size: 10, data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", size: 10, data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 3, arrowSize: 8, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 100;
    link.source.y = 200;
    link.target.x = 500;
    link.target.y = 200;
    const context = createPixelCanvas(800, 600).getContext("2d");
    context.setTransform(GLOW_REFERENCE_ZOOM, 0, 0, GLOW_REFERENCE_ZOOM, 0, 0);
    getLastInstance().callbacks.onZoom?.({ k: GLOW_REFERENCE_ZOOM, x: 0, y: 0 });
    getLastInstance().callbacks.linkCanvasObject!(link, context, GLOW_REFERENCE_ZOOM);

    const arrowTipT = 1 - (10 + 0.5 + 2) / 400;
    const arrowTipU = 1 - arrowTipT;
    const arrowTipX = arrowTipU ** 2 * 100
      + 2 * arrowTipU * arrowTipT * 300
      + arrowTipT ** 2 * 500;
    const arrowLength = 16;
    const arrowHalfWidth = arrowLength / 1.6 / 2;
    const sampleX = (arrowTipX - arrowLength) * GLOW_REFERENCE_ZOOM;
    const tailEdgeAlphas = Array.from({ length: 9 }, (_, offset) =>
      magentaAlphaAt(context, sampleX, 286 + (arrowHalfWidth + offset) * GLOW_REFERENCE_ZOOM));

    expect(tailEdgeAlphas[0]).toBeGreaterThan(0.6);
    expect(tailEdgeAlphas.every((alpha, index) => index === 0 || alpha <= tailEdgeAlphas[index - 1])).toBe(true);
    expect(tailEdgeAlphas[5]).toBeGreaterThan(0.005);
    expect(tailEdgeAlphas[6]).toBeGreaterThan(0.005);
    expect(tailEdgeAlphas[7]).toBeGreaterThan(0);
    expect(tailEdgeAlphas[8]).toBe(0);
    canvas.remove();
  });

  it("does not stroke the endpoint clipping shape at viewport edges", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      linkStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 6,
      },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 3, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 100;
    link.source.y = 200;
    link.target.x = 500;
    link.target.y = 200;
    const context = createPixelCanvas(800, 600).getContext("2d");
    getLastInstance().callbacks.linkCanvasObject!(link, context, 1);

    expect(countMagentaPixels(context, 0, 190, 3, 20)).toBe(0);
    expect(countMagentaPixels(context, 797, 190, 3, 20)).toBe(0);
    canvas.remove();
  });

  it("preserves the full selected-link glow corridor at extreme zoom-out", () => {
    const zoom = 0.05;
    const selectedGlowSpread = 8;
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      nodeStyle: { strokeWidthUnselected: 0 },
      linkStyle: {
        edgeGap: 0,
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.8,
        selectedGlowSpread,
      },
      threeD: { linkWidth: 1.5, linkWidthSelected: 1.5 },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", size: 40, data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", size: 40, data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 1, arrowSize: 0, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 1000;
    link.source.y = 4000;
    link.target.x = 9000;
    link.target.y = 4000;
    const context = createPixelCanvas(800, 600).getContext("2d");
    context.setTransform(zoom, 0, 0, zoom, 0, 0);
    getLastInstance().callbacks.onZoom?.({ k: zoom, x: 0, y: 0 });
    getLastInstance().callbacks.linkCanvasObject!(link, context, zoom);

    const zoomResponse = (zoom / GLOW_REFERENCE_ZOOM) ** 0.25;
    const glowRadius = (0.75 + selectedGlowSpread * zoomResponse)
      * canvasUtils.THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT / zoom;
    const clipRadius = 40 + 2 * glowRadius;
    const sampleRadius = clipRadius * 0.3;
    const sampleAngle = 0.45;
    const sampleX = (link.source.x + sampleRadius * Math.cos(sampleAngle)) * zoom;
    const sampleY = (link.source.y + sampleRadius * Math.sin(sampleAngle)) * zoom;

    getLastInstance().callbacks.nodeCanvasObject!(link.source, context);
    getLastInstance().callbacks.nodeCanvasObject!(link.target, context);
    expect(magentaAlphaAt(context, sampleX, sampleY)).toBeGreaterThan(0.05);
    expect(countMagentaPixels(context, 49, 199, 3, 3)).toBe(0);
    expect(countMagentaPixels(context, 449, 199, 3, 3)).toBe(0);
    canvas.remove();
  });

  it("keeps overlapping low-zoom endpoint clips from restoring glow outside the link corridor", () => {
    const zoom = 0.05;
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      nodeStyle: { strokeWidthUnselected: 0 },
      linkStyle: {
        edgeGap: 0,
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.8,
        selectedGlowSpread: 8,
      },
      threeD: { linkWidth: 1.5, linkWidthSelected: 1.5 },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", size: 40, data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", size: 40, data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 1, arrowSize: 0, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 1000;
    link.source.y = 4000;
    link.target.x = 1200;
    link.target.y = 4000;
    const context = createPixelCanvas(800, 600).getContext("2d");
    context.setTransform(zoom, 0, 0, zoom, 0, 0);
    getLastInstance().callbacks.onZoom?.({ k: zoom, x: 0, y: 0 });
    getLastInstance().callbacks.linkCanvasObject!(link, context, zoom);

    expect(magentaAlphaAt(context, link.source.x * zoom, (link.source.y + 120) * zoom)).toBe(0);
    expect(magentaAlphaAt(context, 54, 198)).toBeGreaterThan(0);
    canvas.remove();
  });

  it("preserves the selected-link glow corridor on a curved link at low zoom", () => {
    const zoom = 0.05;
    const selectedGlowSpread = 8;
    const curvature = 0.2;
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      nodeStyle: { strokeWidthUnselected: 0 },
      linkStyle: {
        edgeGap: 0,
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.8,
        selectedGlowSpread,
      },
      threeD: { linkWidth: 1.5, linkWidthSelected: 1.5 },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", size: 40, data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", size: 40, data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 1, curve2D: curvature, arrowSize: 0, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 1000;
    link.source.y = 4000;
    link.target.x = 9000;
    link.target.y = 4000;
    const controlX = (link.source.x + link.target.x) / 2;
    const controlY = link.source.y - curvature * (link.target.x - link.source.x);
    const glowRadius = (0.75 + selectedGlowSpread) * glowReferencePixelsPerWorldUnit / zoom;
    const clipRadius = 40 + 2 * glowRadius;
    const sampleRadius = clipRadius * 0.2;
    const context = createPixelCanvas(800, 600).getContext("2d");
    context.setTransform(zoom, 0, 0, zoom, 0, 0);
    const sampleAtEndpoint = (x: number, y: number, directionX: number, directionY: number) => {
      const angle = Math.atan2(directionY, directionX) + 0.45;
      const sampleX = (x + sampleRadius * Math.cos(angle)) * zoom;
      const sampleY = (y + sampleRadius * Math.sin(angle)) * zoom;
      return countMagentaPixels(context, Math.round(sampleX) - 1, Math.round(sampleY) - 1, 3, 3);
    };
    getLastInstance().callbacks.onZoom?.({ k: zoom, x: 0, y: 0 });
    getLastInstance().callbacks.linkCanvasObject!(link, context, zoom);

    getLastInstance().callbacks.nodeCanvasObject!(link.source, context);
    getLastInstance().callbacks.nodeCanvasObject!(link.target, context);
    expect(sampleAtEndpoint(link.source.x, link.source.y, controlX - link.source.x, controlY - link.source.y))
      .toBeGreaterThan(0);
    expect(sampleAtEndpoint(link.target.x, link.target.y, controlX - link.target.x, controlY - link.target.y))
      .toBeGreaterThan(0);
    expect(countMagentaPixels(context, 49, 199, 3, 3)).toBe(0);
    expect(countMagentaPixels(context, 449, 199, 3, 3)).toBe(0);
    canvas.remove();
  });

  it("uses the local tangent for a curved selected-link glow", () => {
    const selectedGlowOpacity = 0.72;
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      threeD: { linkWidth: 1.5, linkWidthSelected: 1.5 },
      linkStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity,
        selectedGlowSpread: 6,
        widthSelected: 4,
      },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 3, curve2D: 0.8, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.curve2D = 0.8;
    link.source.x = 100;
    link.source.y = 200;
    link.target.x = 500;
    link.target.y = 200;
    const context = createPixelCanvas(800, 600).getContext("2d");
    getLastInstance().callbacks.linkCanvasObject!(link, context, 1);

    const tangentLength = Math.hypot(400, -256);
    const normalX = 256 / tangentLength;
    const normalY = 400 / tangentLength;
    const centerX = 220;
    const centerY = 65.6;
    const innerRadius = 0.75 * glowReferencePixelsPerWorldUnit;
    const spread = 6 * glowReferencePixelsPerWorldUnit;
    const sampleOpacity = (spreadFraction: number) => magentaAlphaAt(
      context,
      centerX + normalX * (innerRadius + spread * spreadFraction),
      centerY + normalY * (innerRadius + spread * spreadFraction),
    );

    const localTangentOpacity = sampleOpacity(0.25);
    const endpointTangentOpacity = magentaAlphaAt(
      context,
      centerX,
      centerY + innerRadius + spread * 0.25,
    );
    expect(localTangentOpacity).toBeGreaterThan(0.1);
    expect(endpointTangentOpacity).toBeGreaterThan(localTangentOpacity);
    canvas.remove();
  });

  it("keeps the glow continuous across a long, shallow curved link", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 1000,
      height: 500,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      linkStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 1,
      },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 3, curve2D: 0.01, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.curve2D = 0.01;
    link.source.x = 100;
    link.source.y = 200;
    link.target.x = 900;
    link.target.y = 200;
    const context = createPixelCanvas(1000, 500).getContext("2d");
    getLastInstance().callbacks.linkCanvasObject!(link, context, 1);

    for (const x of [200, 350, 500, 650, 800]) {
      expect(maxMagentaAlphaInRect(context, x - 2, 180, 5, 40)).toBeGreaterThan(0.01);
    }
    canvas.remove();
  });

  it("does not glow inside dashed gaps", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      linkStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity: 0.72,
        selectedGlowSpread: 6,
      },
      twoD: { linkLineDash: () => [10, 40] },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 3, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 100;
    link.source.y = 200;
    link.target.x = 500;
    link.target.y = 200;
    const context = createPixelCanvas(800, 600).getContext("2d");
    getLastInstance().callbacks.linkCanvasObject!(link, context, 1);

    expect(magentaAlphaAt(context, 140, 207)).toBe(0);
    expect(magentaAlphaAt(context, 116, 207)).toBeGreaterThan(0);
    canvas.remove();
  });

  it("matches the projected 3D selected-node halo edge at the reference view", () => {
    const canvas = createCanvas();
    const nodeSize = 9;
    const selectedGlowOpacity = 0.8;
    const selectedGlowSpread = 12;
    const outerRadius = Reflect.get(canvasUtils, "getSelectedNodeOutlineRadius")(
      nodeSize,
      selectedGlowSpread,
      selectedGlowOpacity,
    );
    const falloffAtVisibleEdge = 1 - Math.sqrt((MIN_VISIBLE_GLOW_ALPHA / 255) / selectedGlowOpacity);
    const expectedRadius = (
      nodeSize + (outerRadius - nodeSize) * falloffAtVisibleEdge
    ) * glowReferencePixelsPerWorldUnit;

    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isNodeSelected: () => true,
      nodeStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity,
        selectedGlowSpread,
      },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} }],
      links: [],
    });

    const node = canvas.getGraphData().nodes[0];
    const nodeReferenceZoom = glowReferencePixelsPerWorldUnit;
    node.x = 200 / nodeReferenceZoom;
    node.y = 200 / nodeReferenceZoom;
    const context = createPixelCanvas(800, 600).getContext("2d");
    context.setTransform(nodeReferenceZoom, 0, 0, nodeReferenceZoom, 0, 0);
    getLastInstance().callbacks.onZoom?.({ k: nodeReferenceZoom, x: 0, y: 0 });
    getLastInstance().callbacks.nodeCanvasObject!(node, context);

    const actualRadius = findMagentaRadius(context, 200, 200, 1, 0, 70);
    const opacitySampleDistance = 28.5;
    const nodeFalloff = Math.max(0, Math.min(
      1,
      (opacitySampleDistance / glowReferencePixelsPerWorldUnit - nodeSize)
        / (outerRadius - nodeSize),
    ));
    const expectedOpacity = selectedGlowOpacity * (1 - nodeFalloff) ** 2;
    const actualOpacity = magentaAlphaAt(context, 228, 200);
    expect(actualRadius).toBeGreaterThanOrEqual(expectedRadius - 1);
    expect(actualRadius).toBeLessThanOrEqual(expectedRadius + 1);
    expect(Math.abs(actualOpacity - expectedOpacity)).toBeLessThanOrEqual(0.03);
    canvas.remove();
  });

  it("matches the projected 3D selected-link shaft edge and opacity at the reference view", () => {
    const canvas = createCanvas();
    const selectedGlowOpacity = 0.8;
    const selectedGlowSpread = 6;
    const selectedThreeDLinkWidth = 1.5;
    const effectiveGlowSpread = selectedGlowSpread * 1.25;
    const linkOuterRadius = selectedThreeDLinkWidth / 2 + effectiveGlowSpread;
    const falloffAtVisibleEdge = 1 - Math.sqrt((MIN_VISIBLE_GLOW_ALPHA / 255) / selectedGlowOpacity);
    const expectedRadius = linkOuterRadius * falloffAtVisibleEdge * glowReferencePixelsPerWorldUnit;
    const opacitySampleDistance = 5;
    const innerRadius = selectedThreeDLinkWidth / 2;
    const distanceInWorldUnits = (opacitySampleDistance + 0.5) / glowReferencePixelsPerWorldUnit;
    const falloff = Math.max(0, Math.min(1, (distanceInWorldUnits - innerRadius) / effectiveGlowSpread));
    const expectedOpacity = selectedGlowOpacity * (1 - falloff) ** 2;

    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      linkStyle: {
        selectedGlowColor: [255, 0, 255],
        selectedGlowOpacity,
        selectedGlowSpread,
      },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 1, data: {} },
      ],
    });

    const link = canvas.getGraphData().links[0];
    link.source.x = 100;
    link.source.y = 200;
    link.target.x = 500;
    link.target.y = 200;
    const context = createPixelCanvas(800, 600).getContext("2d");
    context.setTransform(GLOW_REFERENCE_ZOOM, 0, 0, GLOW_REFERENCE_ZOOM, 0, 0);
    getLastInstance().callbacks.onZoom?.({ k: GLOW_REFERENCE_ZOOM, x: 0, y: 0 });
    getLastInstance().callbacks.linkCanvasObject!(link, context, GLOW_REFERENCE_ZOOM);

    const actualRadius = findMagentaRadius(context, 280, 286, 0, 1, 30);
    const actualOpacity = magentaAlphaAt(context, 280, 286 + opacitySampleDistance);
    expect(actualRadius).toBeGreaterThanOrEqual(expectedRadius - 1);
    expect(actualRadius).toBeLessThanOrEqual(expectedRadius + 1);
    expect(Math.abs(actualOpacity - expectedOpacity)).toBeLessThanOrEqual(0.03);
    canvas.remove();
  });
});

describe("node rendering", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it("draws a circle for each visible node", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "test" } }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 100;
    node.y = 100;

    // Trigger onZoom to set culling bounds so node is visible
    instance.callbacks.onZoom?.({ k: 1, x: 100, y: 100 });

    const ctx = createCtxSpy();
    const painter = instance.callbacks.nodeCanvasObject!;
    painter(node, ctx);

    // Should draw a circle (arc call)
    expect(ctx.arc).toHaveBeenCalled();
    expect(ctx.fill).toHaveBeenCalled();
  });

  it("draws a square for a node with shape 'square'", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", shape: "square", data: { name: "test" } }],
      links: [],
    });

    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.x = 100;
    node.y = 100;
    instance.callbacks.onZoom?.({ k: 1, x: 100, y: 100 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.rect).toHaveBeenCalled();
    expect(ctx.arc).not.toHaveBeenCalled();
    expect(ctx.fill).toHaveBeenCalled();

    // The square is the circle's bounding box: side = 2 × radius.
    const [x, y, width, height] = ctx.rect.mock.calls.at(-1)!;
    expect(width).toBe(node.size * 2);
    expect(height).toBe(width);
    expect(x).toBe(node.x! - node.size);
    expect(y).toBe(node.y! - node.size);
  });

  it("applies node color as fill style", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#ff5733", data: { name: "test" } }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    // fillStyle should be set to the node color at some point
    // We check that fill was called (the color is set via ctx.fillStyle assignment)
    expect(ctx.fill).toHaveBeenCalled();
  });

  it("renders text inside node using textFillRatio", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      captionsKeys: [["name", true]],
      largeGraph: { lowZoomThreshold: 0.5 },
      twoD: { nodeStyle: { captionPosition: "inside" } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "Alice" } }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    // Text should be rendered
    expect(ctx.fillText).toHaveBeenCalled();
  });

  it("fits the full inside caption regardless of the fixed font size in auto-size mode", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: [["name", true]],
      largeGraph: { enabled: false },
      twoD: { nodeStyle: { captionPosition: "inside" } },
    });
    const caption = "A long caption that should not be truncated";
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: caption } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;
    node.size = 10;

    const draw = () => {
      const ctx = createCtxSpy();
      ctx.measureText.mockImplementation((text: string) => {
        const size = Number.parseFloat(ctx.font.split(" ")[1]);
        const width = text.length * size * 0.6;
        return {
          width,
          actualBoundingBoxAscent: size * 0.7,
          actualBoundingBoxDescent: size * 0.2,
          actualBoundingBoxLeft: 0,
          actualBoundingBoxRight: width,
        };
      });
      getLastInstance().callbacks.nodeCanvasObject!(node, ctx);
      return ctx;
    };

    const first = draw();
    expect(first.fillText).toHaveBeenCalledExactlyOnceWith(caption, 0, expect.any(Number));
    const fittedFont = first.font;
    const fittedSize = Number.parseFloat(fittedFont.split(" ")[1]);
    const diagonal = Math.hypot(caption.length * fittedSize * 0.6, fittedSize * 0.9);
    expect(diagonal).toBeCloseTo(2 * 0.85 * 9);
    canvas.setConfig({ twoD: { nodeStyle: { fontSize: 12 } } });
    const second = draw();
    expect(second.fillText).toHaveBeenCalledExactlyOnceWith(caption, 0, expect.any(Number));
    expect(second.font).toBe(fittedFont);
  });

  it("does not render an auto-sized inside caption when the usable radius is non-positive", () => {
    const canvas = createCanvas();
    canvas.setConfig({ largeGraph: { enabled: false }, twoD: { nodeStyle: { captionPosition: "inside" } } });
    canvas.setData({
      nodes: [{ id: 1, labels: [], visible: true, color: "#f00", size: 0.5, data: {} }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;
    const ctx = createCtxSpy();
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);
    expect(ctx.fill).toHaveBeenCalled();
    expect(ctx.fillText).not.toHaveBeenCalled();
  });

  it("keeps outside caption size at its default when inside-caption size is configured", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      captionsKeys: [["name", true]],
      largeGraph: { enabled: false },
      twoD: { nodeStyle: { captionPosition: "above", fontSize: 12 } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "A" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;

    const ctx = createCtxSpy();
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.font).toContain("6px");
  });

  it("uses the shared caption font size for outside captions", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      captionsKeys: [["name", true]],
      largeGraph: { enabled: false },
      nodeStyle: { captionFontSize: 9 },
      twoD: { nodeStyle: { captionPosition: "above" } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "A" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;

    const ctx = createCtxSpy();
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.font).toContain("9px");
  });

  it("keeps inside caption fitting independent of the shared outside caption size", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: [["name", true]],
      largeGraph: { enabled: false },
      nodeStyle: { captionFontSize: 12 },
      twoD: { nodeStyle: { captionPosition: "inside" } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", size: 10, data: { name: "A" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;

    const ctx = createCtxSpy();
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.fillText).toHaveBeenCalled();
    expect(ctx.font).not.toContain("12px");
  });

  it("caches a fixed-size caption that cannot fit and retries when its font changes", () => {
    let selected = false;
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: ["name"],
      isNodeSelected: () => selected,
      largeGraph: { enabled: false },
      twoD: { nodeStyle: { captionPosition: "inside", textFillRatio: 0, fontSize: 6 } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: [], visible: true, color: "#f00", size: 2, data: { name: "abc" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;
    const ctx = createCtxSpy();
    ctx.measureText.mockImplementation((text: string) => {
      const small = ctx.font.startsWith("700 ");
      const width = text.length * (small ? 0.4 : 4);
      return {
        width,
        actualBoundingBoxAscent: text ? (small ? 0.2 : 3) : 0,
        actualBoundingBoxDescent: text ? (small ? 0.2 : 2) : 0,
        actualBoundingBoxLeft: width / 2,
        actualBoundingBoxRight: width / 2,
      };
    });
    const draw = () => getLastInstance().callbacks.nodeCanvasObject!(node, ctx);

    draw();
    expect(ctx.fillText).not.toHaveBeenCalled();
    expect(ctx.measureText).toHaveBeenCalled();
    ctx.measureText.mockClear();
    draw();
    expect(ctx.measureText).not.toHaveBeenCalled();
    expect(ctx.fillText).not.toHaveBeenCalled();

    selected = true;
    draw();
    expect(ctx.fillText).toHaveBeenCalledWith("abc", 0, 0);
    selected = false;
    ctx.fillText.mockClear();
    draw();
    expect(ctx.fillText).not.toHaveBeenCalled();
    canvas.setConfig({ twoD: { nodeStyle: { textFillRatio: 0.85 } } });
    draw();
    expect(ctx.fillText).toHaveBeenCalledWith("abc", 0, expect.any(Number));
  });

  it("keeps both fixed-size caption lines inside the usable circular radius", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: ["name"],
      largeGraph: { enabled: false },
      twoD: { nodeStyle: { captionPosition: "inside", textFillRatio: 0, fontSize: 6 } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: [], visible: true, color: "#f00", size: 9, data: { name: "abcd efgh ijkl" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;
    const ctx = createCtxSpy();
    ctx.measureText.mockImplementation((text: string) => {
      const width = text.length * 2;
      return {
        width,
        actualBoundingBoxAscent: 3,
        actualBoundingBoxDescent: 2,
        actualBoundingBoxLeft: width / 2,
        actualBoundingBoxRight: width / 2,
      };
    });
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);
    expect(ctx.fillText).toHaveBeenCalledTimes(2);
    for (const [text, x, y] of ctx.fillText.mock.calls) {
      const halfWidth = String(text).length;
      expect(x).toBe(0);
      expect(Math.hypot(halfWidth, Math.max(Math.abs(y - 3), Math.abs(y + 2)))).toBeLessThanOrEqual(8);
    }
  });

  it("re-wraps fixed-size captions when selection changes the font weight", () => {
    let selected = false;
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: ["name"],
      isNodeSelected: () => selected,
      largeGraph: { enabled: false },
      twoD: { nodeStyle: { captionPosition: "inside", textFillRatio: 0, fontSize: 6 } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: [], visible: true, color: "#f00", size: 9, data: { name: "abcd efgh ijkl" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;
    const ctx = createCtxSpy();
    ctx.measureText.mockImplementation((text: string) => {
      const width = text.length * (ctx.font.startsWith("700 ") ? 3 : 2);
      return {
        width,
        actualBoundingBoxAscent: 3,
        actualBoundingBoxDescent: 2,
        actualBoundingBoxLeft: width / 2,
        actualBoundingBoxRight: width / 2,
      };
    });
    const draw = () => getLastInstance().callbacks.nodeCanvasObject!(node, ctx);
    draw();
    ctx.fillText.mockClear();
    selected = true;
    draw();
    expect(ctx.fillText).toHaveBeenCalled();
    for (const [text, x, y] of ctx.fillText.mock.calls) {
      const halfWidth = String(text).length * 1.5;
      expect(x).toBe(0);
      expect(Math.hypot(halfWidth, Math.max(Math.abs(y - 3), Math.abs(y + 2)))).toBeLessThanOrEqual(8);
    }
  });

  it("uses a truncated single line when two fixed-size lines cannot fit", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: ["name"],
      largeGraph: { enabled: false },
      twoD: { nodeStyle: { captionPosition: "inside", textFillRatio: 0, fontSize: 6 } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: [], visible: true, color: "#f00", size: 7, data: { name: "abcdefghijk" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;
    const ctx = createCtxSpy();
    ctx.measureText.mockImplementation((text: string) => ({
      width: text.length * 2,
      actualBoundingBoxAscent: 3,
      actualBoundingBoxDescent: 2,
      actualBoundingBoxLeft: text.length,
      actualBoundingBoxRight: text.length,
    }));
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);
    expect(ctx.fillText).toHaveBeenCalledExactlyOnceWith("ab...", 0, 0.5);
  });

  it("renders text with fixed fontSize when textFillRatio is 0", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      twoD: { nodeStyle: { captionPosition: "inside", textFillRatio: 0, fontSize: 3 } },
      largeGraph: { lowZoomThreshold: 0.5 },
      captionsKeys: [["name", true]],
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "Bob" } }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    ctx.measureText.mockImplementation((text: string) => ({
      width: text.length * 2,
      actualBoundingBoxAscent: 2,
      actualBoundingBoxDescent: 1,
      actualBoundingBoxLeft: text.length,
      actualBoundingBoxRight: text.length,
    }));
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.fillText).toHaveBeenCalled();
  });

  it("renders 2D captions above nodes by default", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: [["name", true]],
      foregroundColor: "#345678",
      largeGraph: { enabled: false },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "Alice" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 12;
    node.y = 25;
    node.size = 10;

    const ctx = createCtxSpy();
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.fillText).toHaveBeenCalledExactlyOnceWith("Alice", 12, expect.any(Number));
    expect(ctx.fillText.mock.calls[0][2]).toBeLessThan(node.y - node.size);
    expect(ctx.textBaseline).toBe("bottom");
  });

  it("moves a 2D caption below a node and back inside without replacing the graph", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: [["name", true]],
      foregroundColor: "#345678",
      largeGraph: { enabled: false },
    });
    canvas.setConfig({ twoD: { nodeStyle: { captionPosition: "inside" } } });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "Alice" } }],
      links: [],
    });
    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.x = 12;
    node.y = 25;

    const draw = () => {
      const ctx = createCtxSpy();
      instance.callbacks.nodeCanvasObject!(node, ctx);
      return ctx;
    };

    const inside = draw();
    expect(inside.fillText).toHaveBeenCalledExactlyOnceWith("Alice", 12, 25.5);

    canvas.setConfig({ twoD: { nodeStyle: { captionPosition: "below" } } });
    const below = draw();
    expect(below.fillText).toHaveBeenCalledExactlyOnceWith("Alice", 12, expect.any(Number));
    expect(below.fillText.mock.calls[0][2]).toBeGreaterThan(25 + node.size);
    expect(below.textBaseline).toBe("top");
    expect(below.fillStyle).toBe("#345678");
    expect(below.font).toBe("400 6px SofiaSans");

    canvas.setConfig({ twoD: { nodeStyle: { captionPosition: "inside" } } });
    expect(draw().fillText.mock.calls).toEqual(inside.fillText.mock.calls);
    expect(canvas.getGraphData().nodes[0]).toBe(node);
  });

  it.each([
    ["above", 12, 11.5, "center", "bottom"],
    ["below", 12, 38.5, "center", "top"],
    ["left", -1.5, 25, "right", "middle"],
    ["right", 25.5, 25, "left", "middle"],
  ] as const)("places a 2D caption %s the node with the configured gap and default size", (side, x, y, align, baseline) => {
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: [["name", true]],
      largeGraph: { enabled: false },
      twoD: { nodeStyle: { captionPosition: side, captionGap: 3, fontSize: 5 } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "Alice" } }],
      links: [],
    });
    const node = canvas.getGraphData().nodes[0];
    node.x = 12;
    node.y = 25;
    node.size = 10;

    const ctx = createCtxSpy();
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);
    expect(ctx.fillText).toHaveBeenCalledExactlyOnceWith("Alice", x, y);
    expect(ctx.textAlign).toBe(align);
    expect(ctx.textBaseline).toBe(baseline);
    expect(ctx.font).toBe("400 6px SofiaSans");

    canvas.setConfig({ twoD: { nodeStyle: { captionGap: 0, fontSize: 3 } } });
    const updated = createCtxSpy();
    getLastInstance().callbacks.nodeCanvasObject!(node, updated);
    expect(updated.font).toBe("400 6px SofiaSans");
    const [updatedX, updatedY] = updated.fillText.mock.calls[0].slice(1);
    expect(Math.abs(updatedX - 12) + Math.abs(updatedY - 25)).toBe(10.5);
  });

  it.each([-1, NaN, Infinity])("rejects invalid caption gap %s", (captionGap) => {
    const canvas = createCanvas();
    expect(() => canvas.setConfig({ twoD: { nodeStyle: { captionGap } } })).toThrow(RangeError);
  });

  it("draws one projected radial gradient for the selected-node halo", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      nodeStyle: {
        selectedGlowColor: [255, 0, 0],
        selectedGlowOpacity: 0.6,
        selectedGlowSpread: 12,
        strokeWidthSelected: 1,
      },
      isNodeSelected: () => true,
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.size = 9;
    node.x = 0;
    node.y = 0;
    node.expand = [false, new Date(0)];
    instance.callbacks.onZoom?.({ k: 1.43, x: 0, y: 0 });

    const ctx = createCtxSpy();
    const effects = observeDrawEffects(ctx);
    instance.callbacks.nodeCanvasObject!(node, ctx);

    const expectedOuterRadius = 9.5
      + (Reflect.get(canvasUtils, "getSelectedNodeOutlineRadius")(9, 12, 0.6) - 9);
    expect(ctx.createRadialGradient).toHaveBeenCalledWith(0, 0, 9.5, 0, 0, expectedOuterRadius);
    expect(effects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    const gradient = ctx.createRadialGradient.mock.results[0].value;
    expect(gradient.addColorStop.mock.calls[0]).toEqual([0, "rgba(255, 0, 0, 0.6)"]);
    expect(gradient.addColorStop.mock.calls.at(-1)).toEqual([1, "rgba(255, 0, 0, 0)"]);
  });

  it("maps expansion spread and scale to a projected radial gradient", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      nodeStyle: { expansionGlow: { spread: 12, spreadScale: 0.8 } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.size = 20;
    node.x = 0;
    node.y = 0;
    node.expand = [true, new Date()];
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    const effects = observeDrawEffects(ctx);
    instance.callbacks.nodeCanvasObject!(node, ctx);

    const outerRadius = Reflect.get(canvasUtils, "getNodeOutlineRadius")(20, 12 * 0.8, 0.9);
    const expectedOuterRadius = 20.25
      + (outerRadius - 20) * Reflect.get(canvasUtils, "THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT");
    expect(ctx.createRadialGradient).toHaveBeenCalledWith(0, 0, 20.25, 0, 0, expectedOuterRadius);
    expect(effects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    const gradient = ctx.createRadialGradient.mock.results[0].value;
    expect(gradient.addColorStop.mock.calls[0][1]).toContain("rgba(255, 234, 167,");
    const firstStop = gradient.addColorStop.mock.calls[0][1] as string;
    expect(Number(firstStop.slice(firstStop.lastIndexOf(",") + 1, -1))).toBeCloseTo(0.9, 3);
    expect(gradient.addColorStop.mock.calls.at(-1)?.[1]).toContain("rgba(255, 234, 167, 0)");
  });

  it("does not multiply node glow into concentric outline rings", () => {
    const canvas = createCanvas();
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.expand = [true, new Date()];
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    const effects = observeDrawEffects(ctx);
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.createRadialGradient).toHaveBeenCalledOnce();
    expect(effects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
  });

  it.each([
    { opacity: 0, spread: 10 },
    { opacity: 0.9, spread: 0 },
  ])("skips an invisible expansion glow with $opacity opacity and $spread spread", ({ opacity, spread }) => {
    const canvas = createCanvas();
    canvas.setConfig({
      nodeStyle: { expansionGlow: { opacity, spread } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.expand = [true, new Date()];
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    const effects = observeDrawEffects(ctx);
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(effects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    expect(ctx.createRadialGradient).not.toHaveBeenCalled();
  });

  it.each([
    { selectedGlowOpacity: 0, selectedGlowSpread: 12 },
    { selectedGlowOpacity: 0.8, selectedGlowSpread: 0 },
  ])("skips a selected-node halo with $selectedGlowOpacity opacity and $selectedGlowSpread spread", (nodeStyle) => {
    const canvas = createCanvas();
    canvas.setConfig({ isNodeSelected: () => true, nodeStyle });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.expand = [false, new Date(0)];
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    const effects = observeDrawEffects(ctx);
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(effects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
  });

  it("restores alpha, shadow, line dash, and transform after drawing a node glow", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      dimmed: true,
      isNodeDimmed: () => true,
      dimOpacity: 0.2,
      nodeStyle: { expansionGlow: { spread: 8 } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });
    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.expand = [true, new Date()];
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    ctx.globalAlpha = 0.37;
    ctx.shadowColor = "rgba(9, 8, 7, 0.3)";
    ctx.shadowBlur = 3;
    ctx.shadowOffsetX = 4;
    ctx.shadowOffsetY = 5;
    ctx.setLineDash([2, 3]);
    ctx.transform = "original";
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.globalAlpha).toBe(0.37);
    expect(ctx.shadowColor).toBe("rgba(9, 8, 7, 0.3)");
    expect(ctx.shadowBlur).toBe(3);
    expect(ctx.shadowOffsetX).toBe(4);
    expect(ctx.shadowOffsetY).toBe(5);
    expect(ctx.getLineDash()).toEqual([2, 3]);
    expect(ctx.transform).toBe("original");
  });

  it("draws a persistent blue halo only for selected nodes", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      isNodeSelected: (node) => node.id === 1,
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [],
    });

    const instance = getLastInstance();
    const [selectedNode, unselectedNode] = canvas.getGraphData().nodes;
    selectedNode.size = 20;
    unselectedNode.size = 20;
    selectedNode.expand = [false, new Date(0)];
    unselectedNode.expand = [false, new Date(0)];
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const selectedCtx = createCtxSpy();
    const selectedEffects = observeDrawEffects(selectedCtx);
    instance.callbacks.nodeCanvasObject!(selectedNode, selectedCtx);

    const unselectedCtx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(unselectedNode, unselectedCtx);

    expect(selectedCtx.createRadialGradient).toHaveBeenCalledOnce();
    expect(unselectedCtx.createRadialGradient).not.toHaveBeenCalled();
    expect(selectedEffects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    const gradient = selectedCtx.createRadialGradient.mock.results[0].value;
    expect(gradient.addColorStop.mock.calls[0][1]).toContain("59, 130, 246, 0.8");
  });

  it("hides the selected halo during the expansion pulse and restores it afterward", () => {
    const startedAt = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(startedAt);
    try {
      const canvas = createCanvas();
      canvas.setConfig({ isNodeSelected: () => true });
      canvas.setData({
        nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
        links: [],
      });

      const instance = getLastInstance();
      const node = canvas.getGraphData().nodes[0];
      node.expand = [true, new Date(startedAt)];
      instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

      const drawFrame = () => {
        const ctx = createCtxSpy();
        const styles = trackStrokeStyles(ctx);
        instance.callbacks.nodeCanvasObject!(node, ctx);
        const gradients = ctx.createRadialGradient.mock.results.map((result) => result.value);
        return { ctx, styles, gradients };
      };

      const active = drawFrame();
      expect(active.gradients).toHaveLength(1);
      expect(active.gradients[0].addColorStop.mock.calls[0][1]).toContain("255, 234, 167, 0.9");
      expect(active.styles.some((style) => style.includes("255, 234, 167"))).toBe(false);

      now.mockReturnValue(startedAt + 10001);
      const expired = drawFrame();
      expect(expired.gradients).toHaveLength(1);
      expect(expired.gradients[0].addColorStop.mock.calls[0][1]).toContain("59, 130, 246");
      expect(expired.styles.some((style) => style.includes("255, 234, 167"))).toBe(false);
    } finally {
      now.mockRestore();
    }
  });

  it("fades the expansion pulse over its configured duration", () => {
    const startedAt = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(startedAt);
    try {
      const canvas = createCanvas();
      canvas.setData({
        nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
        links: [],
      });
      const instance = getLastInstance();
      const node = canvas.getGraphData().nodes[0];
      node.expand = [true, new Date(startedAt)];
      instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

      const pulseOpacity = () => {
        const ctx = createCtxSpy();
        instance.callbacks.nodeCanvasObject!(node, ctx);
        const gradient = ctx.createRadialGradient.mock.results[0].value;
        const firstStop = gradient.addColorStop.mock.calls[0][1] as string;
        return Number(firstStop.slice(firstStop.lastIndexOf(",") + 1, -1));
      };

      const initialOpacity = pulseOpacity();
      now.mockReturnValue(startedAt + 5000);
      expect(pulseOpacity()).toBeLessThan(initialOpacity);
    } finally {
      now.mockRestore();
    }
  });

  it("requests intermediate redraws while a built-in expansion pulse is active", () => {
    vi.useFakeTimers();
    try {
      const canvas = createCanvas();
      canvas.setData({
        nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
        links: [],
      });

      const instance = getLastInstance();
      const node = canvas.getGraphData().nodes[0];
      node.expand = [true, new Date(Date.now())];
      const autoPauseRedraw = vi.spyOn(instance, "autoPauseRedraw");

      instance.callbacks.nodeCanvasObject!(node, createCtxSpy());
      vi.advanceTimersByTime(100);

      expect(autoPauseRedraw).toHaveBeenCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("applies stroke to selected nodes", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      nodeStyle: { strokeWidthSelected: 1.5 },
      isNodeSelected: () => true,
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    // Selected node should have stroke
    expect(ctx.stroke).toHaveBeenCalled();
  });

  it("skips rendering for nodes outside culling bounds (large graph mode)", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { lowZoomThreshold: 0.5, viewportPadding: 10 },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    // Place node far outside viewport
    node.x = 9999;
    node.y = 9999;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    // Node outside bounds should not draw arc
    expect(ctx.arc).not.toHaveBeenCalled();
  });

  it("keeps the full selected halo visible when the node body is outside the culling bounds", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      isNodeSelected: () => true,
      nodeStyle: { selectedGlowColor: [255, 0, 255], selectedGlowSpread: 12 },
      largeGraph: { lowZoomThreshold: 0, skipLabelsAtLowZoom: false },
      twoD: {
        nodeStyle: { captionPosition: "inside" },
      },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", size: 20, data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { x: 440, y: 0, expand: [false, new Date(0)] });
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createPixelCanvas(800, 600).getContext("2d");
    ctx.translate(400, 300);
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(maxMagentaAlphaInRect(ctx, 775, 290, 5, 20)).toBeGreaterThan(0.01);
  });

  it("uses the effective 2D selected link width for the selected halo core", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 500,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      linkStyle: { selectedGlowOpacity: 0.72, selectedGlowSpread: 6 },
      threeD: { linkWidthSelected: 100 },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#00ff00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0000ff", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#222222", width: 3, data: {} },
      ],
    });
    const instance = getLastInstance();
    const link = canvas.getGraphData().links[0];
    Object.assign(link.source, { x: 100, y: 250 });
    Object.assign(link.target, { x: 700, y: 250 });
    const measureOuterRadius = (selectedWidth: number) => {
      canvas.setConfig({
        twoD: { linkStyle: { widthUnselected: 8, widthSelected: selectedWidth } },
      });
      const context = createCtxSpy();
      instance.callbacks.linkCanvasObject!(link, context, 1);
      const [x1, y1, x2, y2] = context.createLinearGradient.mock.calls[0];
      return Math.hypot(x2 - x1, y2 - y1) / 2;
    };

    const firstRadius = measureOuterRadius(20);
    const secondRadius = measureOuterRadius(40);

    expect(secondRadius - firstRadius).toBeCloseTo(10);
    canvas.remove();
  });

  it("resolves caption from captionsKeys with fuzzy match", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      captionsKeys: [["Name", false]], // non-exact match (case-insensitive includes)
      largeGraph: { lowZoomThreshold: 0.5 },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { displayName: "Hello" } }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    // displayName key contains "Name" (case-insensitive) so it should match
    expect(ctx.fillText).toHaveBeenCalled();
    const textArg = ctx.fillText.mock.calls[0]?.[0];
    expect(textArg).toContain("Hello");
  });

  it("resolves caption from a bare-string captionsKeys entry", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      captionsKeys: ["Name"], // bare string → fuzzy, case-insensitive match
      largeGraph: { lowZoomThreshold: 0.5 },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { displayName: "Hello" } }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.fillText).toHaveBeenCalled();
    const textArg = ctx.fillText.mock.calls[0]?.[0];
    expect(textArg).toContain("Hello");
  });

  it("falls back to node ID if no caption key matches", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      captionsKeys: [["nonexistent", true]],
      largeGraph: { lowZoomThreshold: 0.5 },
    });
    canvas.setData({
      nodes: [{ id: 42, labels: ["A"], visible: true, color: "#f00", data: { x: "y" } }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    // Should still render something — likely the node id
    expect(ctx.fillText).toHaveBeenCalled();
  });

  it("renders expand indicator for nodes with expand[0]=true", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {}, expand: true }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    // Should draw extra elements for expand indicator
    expect(ctx.beginPath.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("node label caching", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  function paintRepeatedly(frames: number) {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      captionsKeys: [["name", true]],
      largeGraph: { lowZoomThreshold: 0.5 },
      twoD: { nodeStyle: { captionPosition: "inside" } },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "test", title: "other" } }],
      links: [],
    });

    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.x = 100;
    node.y = 100;
    instance.callbacks.onZoom?.({ k: 1, x: 100, y: 100 });

    const contexts = Array.from({ length: frames }, () => createCtxSpy());
    contexts.forEach((ctx) => instance.callbacks.nodeCanvasObject!(node, ctx));

    return { canvas, contexts };
  }

  it("measures a node's label once, not once per frame", () => {
    const { contexts } = paintRepeatedly(3);
    const [first, ...rest] = contexts;

    expect(first.measureText).toHaveBeenCalled();
    rest.forEach((ctx) => expect(ctx.measureText).not.toHaveBeenCalled());
  });

  it("keeps the label in the same place across frames", () => {
    const { contexts } = paintRepeatedly(3);
    const positions = contexts.map((ctx) => ctx.fillText.mock.calls);

    positions.forEach((calls) => expect(calls).toEqual(positions[0]));
    expect(positions[0].length).toBeGreaterThan(0);
  });

  it("re-measures after the caption keys change", () => {
    const { canvas, contexts } = paintRepeatedly(2);
    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];

    expect(contexts[1].measureText).not.toHaveBeenCalled();

    canvas.setConfig({ captionsKeys: [["title", true]] });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.measureText).toHaveBeenCalled();
    expect(ctx.fillText.mock.calls[0]?.[0]).toBe("other");
  });
});

describe("link rendering", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it.each([
    { curve: 0, loop: false, selected: false },
    { curve: 0.5, loop: false, selected: false },
    { curve: 0.5, loop: false, selected: true },
    { curve: 0.5, loop: true, selected: false },
    { curve: 0.5, loop: true, selected: true },
  ])("ends the 2D stroke behind its arrow tip: %o", ({ curve, loop, selected }) => {
    const canvas = createCanvas();
    canvas.setConfig({ largeGraph: { lowZoomThreshold: 0 }, isLinkSelected: () => selected });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["A"], visible: true, color: "#f00", data: {} },
      ],
      links: [{ id: 1, relationship: "", source: 1, target: loop ? 1 : 2, visible: true, color: "#888", data: {} }],
    });
    const link = canvas.getGraphData().links[0];
    Object.assign(link.source, { x: 0, y: 0 });
    if (!loop) Object.assign(link.target, { x: 500, y: 0 });
    link.curve2D = curve;
    const ctx = createCtxSpy();
    getLastInstance().callbacks.linkCanvasObject!(link, ctx, 2);
    const stroke = loop ? ctx.bezierCurveTo.mock.calls.at(-1)! : ctx.quadraticCurveTo.mock.calls.at(-1)!;
    const [x, y] = stroke.slice(-2) as number[];
    const [tipX, tipY] = ctx.moveTo.mock.calls.at(-1)! as number[];
    const [backX, backY] = ctx.lineTo.mock.calls.at(-2)! as number[];
    const dx = tipX - backX;
    const dy = tipY - backY;
    const back = Math.hypot(dx, dy);
    const behind = ((tipX - x) * dx + (tipY - y) * dy) / back;
    expect(behind).toBeGreaterThan(back * 0.8);
    if (!curve) expect(behind).toBeCloseTo(back);
  });

  it("draws a straight line for simple link", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "REL", source: 1, target: 2, visible: true, color: "#888", data: {} },
      ],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const link = graphData.links[0];
    link.source.x = -50;
    link.source.y = 0;
    link.target.x = 50;
    link.target.y = 0;

    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(link, ctx, 1);

    // Should call moveTo/lineTo or bezierCurveTo for straight/curved link
    const drawCalls = ctx.moveTo.mock.calls.length + ctx.bezierCurveTo.mock.calls.length + ctx.quadraticCurveTo.mock.calls.length;
    expect(drawCalls).toBeGreaterThan(0);
  });

  it("draws curved links for parallel edges", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R1", source: 1, target: 2, visible: true, color: "#888", data: {} },
        { id: 2, relationship: "R2", source: 1, target: 2, visible: true, color: "#888", data: {} },
      ],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    // Parallel links should have different curve values
    expect(graphData.links[0].curve2D).not.toBe(graphData.links[1].curve2D);

    // Position nodes
    graphData.links[0].source.x = -50;
    graphData.links[0].source.y = 0;
    graphData.links[0].target.x = 50;
    graphData.links[0].target.y = 0;

    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(graphData.links[1], ctx, 1);

    // Curved link should use bezierCurveTo or quadraticCurveTo
    const curveCalls = ctx.bezierCurveTo.mock.calls.length + ctx.quadraticCurveTo.mock.calls.length;
    expect(curveCalls).toBeGreaterThan(0);
  });

  it("draws self-loop links", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [{ id: 1, relationship: "SELF", source: 1, target: 1, visible: true, color: "#888", data: {} }],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const link = graphData.links[0];
    link.source.x = 0;
    link.source.y = 0;

    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(link, ctx, 1);

    // Self-loop should draw something (arc or bezier)
    const drawCalls = ctx.arc.mock.calls.length + ctx.bezierCurveTo.mock.calls.length + ctx.quadraticCurveTo.mock.calls.length;
    expect(drawCalls).toBeGreaterThan(0);
  });

  it("renders link label", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600, largeGraph: { lowZoomThreshold: 0.5 } });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "KNOWS", source: 1, target: 2, visible: true, color: "#888", data: {} },
      ],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    graphData.links[0].source.x = -50;
    graphData.links[0].source.y = 0;
    graphData.links[0].target.x = 50;
    graphData.links[0].target.y = 0;

    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(graphData.links[0], ctx, 1);

    // Should render the relationship label as text
    expect(ctx.fillText).toHaveBeenCalled();
    const textArgs = ctx.fillText.mock.calls.map((c: any[]) => c[0]);
    expect(textArgs.some((t: string) => t.includes("KNOWS"))).toBe(true);
  });

  it("skips rendering links outside culling bounds (large graph mode)", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { lowZoomThreshold: 2, viewportPadding: 10 },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", data: {} },
      ],
    });

    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const graphData = canvas.getGraphData();
    const link = graphData.links[0];
    // Place both endpoints far outside viewport
    link.source.x = 9999;
    link.source.y = 9999;
    link.target.x = 9998;
    link.target.y = 9998;

    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(link, ctx, 1);

    // Link outside bounds should not draw
    expect(ctx.moveTo).not.toHaveBeenCalled();
    expect(ctx.bezierCurveTo).not.toHaveBeenCalled();
    expect(ctx.lineTo).not.toHaveBeenCalled();
  });

  it("applies dash pattern to dashed links", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      twoD: { linkLineDash: () => [5, 3] },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", data: {} },
      ],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    graphData.links[0].source.x = -50;
    graphData.links[0].source.y = 0;
    graphData.links[0].target.x = 50;
    graphData.links[0].target.y = 0;

    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(graphData.links[0], ctx, 1);

    expect(ctx.setLineDash).toHaveBeenCalled();
  });

  it("uses the configured link text size while preserving per-link overrides", () => {
    const canvas = createCanvas();
    canvas.setConfig({ largeGraph: { enabled: false } });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "DEFAULT", source: 1, target: 2, visible: true, color: "#888", data: {} },
        { id: 2, relationship: "OVERRIDE", source: 1, target: 2, visible: true, color: "#888", fontSize: 13, data: {} },
      ],
    });
    const links = canvas.getGraphData().links;
    links[0].source.x = 0;
    links[0].source.y = 0;
    links[0].target.x = 100;
    links[0].target.y = 0;
    const paint = (index: number) => {
      const ctx = createCtxSpy();
      getLastInstance().callbacks.linkCanvasObject!(links[index], ctx, 1);
      return ctx.font;
    };
    expect(paint(0)).toContain("6px");
    canvas.setConfig({ linkStyle: { fontSize: 9 } });
    expect(paint(0)).toContain("9px");
    expect(paint(1)).toContain("13px");
    canvas.setConfig({ linkStyle: { fontSize: 4 } });
    expect(paint(0)).toContain("4px");
  });

  it("uses per-link width, fontSize and arrowSize overrides", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
        { id: 3, labels: ["C"], visible: true, color: "#00f", data: {} },
      ],
      links: [
        { id: 1, relationship: "PLAIN", source: 1, target: 2, visible: true, color: "#888", data: {} },
        {
          id: 2,
          relationship: "BIG",
          source: 1,
          target: 3,
          visible: true,
          color: "#888",
          width: 5,
          fontSize: 20,
          arrowSize: 40,
          data: {},
        },
      ],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    graphData.nodes.forEach((node, i) => {
      node.x = i === 0 ? -50 : 50;
      node.y = i === 2 ? 40 : 0;
    });

    // Above largeGraph.lowZoomThreshold (1), where arrowheads are skipped.
    instance.callbacks.onZoom?.({ k: 2, x: 0, y: 0 });

    const plainCtx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(graphData.links[0], plainCtx, 1);
    const plainArrowPoints = plainCtx.lineTo.mock.calls.length;

    const bigCtx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(graphData.links[1], bigCtx, 1);

    // width override drives ctx.lineWidth (divided by globalScale = 1 here)
    expect(bigCtx.lineWidth).toBeGreaterThan(plainCtx.lineWidth);
    expect(bigCtx.lineWidth).toBe(5);

    // fontSize override drives the label font
    expect(bigCtx.font).toContain("20px");

    // arrowSize override makes the arrowhead geometry larger
    expect(plainArrowPoints).toBeGreaterThan(0);
    const arrowSpread = (calls: [number, number][]) => {
      const xs = calls.map(([x]) => x);
      const ys = calls.map(([, y]) => y);
      return Math.max(...xs) - Math.min(...xs) + (Math.max(...ys) - Math.min(...ys));
    };
    expect(arrowSpread(bigCtx.lineTo.mock.calls as [number, number][]))
      .toBeGreaterThan(arrowSpread(plainCtx.lineTo.mock.calls as [number, number][]));
  });

  it("doubles the width and arrow size of a selected link", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", width: 3, data: {} },
      ],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    graphData.links[0].source.x = -50;
    graphData.links[0].source.y = 0;
    graphData.links[0].target.x = 50;
    graphData.links[0].target.y = 0;

    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const unselectedCtx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(graphData.links[0], unselectedCtx, 1);
    expect(unselectedCtx.lineWidth).toBe(3);

    canvas.setConfig({ isLinkSelected: () => true });
    const selectedCtx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(graphData.links[0], selectedCtx, 1);
    expect(selectedCtx.lineWidth).toBe(6);
  });

  it("draws the selected link halo only while the link is selected", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600, largeGraph: { enabled: false } });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", width: 3, data: {} },
      ],
    });

    const instance = getLastInstance();
    const link = canvas.getGraphData().links[0];
    link.source.x = -50;
    link.source.y = 0;
    link.target.x = 50;
    link.target.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const unselectedCtx = createCtxSpy();
    const unselectedEffects = observeDrawEffects(unselectedCtx);
    const unselectedStyles = trackStrokeStyles(unselectedCtx);
    instance.callbacks.linkCanvasObject!(link, unselectedCtx, 1);
    expect(unselectedStyles.some(style => style.startsWith("rgba(59, 130, 246,"))).toBe(false);
    expect(unselectedEffects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);

    canvas.setConfig({ isLinkSelected: () => true });
    const selectedCtx = createCtxSpy();
    const selectedEffects = observeDrawEffects(selectedCtx);
    instance.callbacks.linkCanvasObject!(link, selectedCtx, 1);
    expect(selectedCtx.createLinearGradient).toHaveBeenCalled();
    expect(selectedEffects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    expect(selectedEffects.fills.filter(effect => effect.shadowColor === "rgba(59, 130, 246, 0.8)")).toHaveLength(0);
    expect(selectedCtx.stroke.mock.calls.length).toBeGreaterThan(unselectedCtx.stroke.mock.calls.length);
    expect(selectedEffects.lineCaps).toContain("round");
    expect(selectedCtx.lineCap).toBe("butt");
  });

  it("preserves dashed link styling and canvas state across the selected glow", () => {
    const selectedGlowOpacity = 0.72;
    const selectedGlowSpread = 6;
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      dimmed: true,
      isLinkDimmed: () => true,
      dimOpacity: 0.2,
      linkStyle: {
        selectedGlowColor: [4, 5, 6],
        selectedGlowOpacity,
        selectedGlowSpread,
      },
      twoD: { linkLineDash: () => [4, 2] },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", width: 3, curve2D: 0.2, data: {} },
      ],
    });

    const instance = getLastInstance();
    const link = canvas.getGraphData().links[0];
    link.source.x = -50;
    link.source.y = 0;
    link.target.x = 50;
    link.target.y = 0;
    instance.callbacks.onZoom?.({ k: 1.43, x: 0, y: 0 });

    const ctx = createCtxSpy();
    ctx.globalAlpha = 0.37;
    ctx.shadowColor = "rgba(9, 8, 7, 0.3)";
    ctx.shadowBlur = 3;
    ctx.setLineDash([2, 3]);
    ctx.transform = "original";
    const effects = observeDrawEffects(ctx);
    instance.callbacks.linkCanvasObject!(link, ctx, 1.43);

    const shadowedArrow = effects.fills.filter(effect => effect.shadowColor === "rgba(4, 5, 6, 0.72)");
    expect(ctx.createLinearGradient.mock.results.length).toBeGreaterThan(0);
    expect(effects.strokes[0].lineDash).toEqual([4, 2]);
    expect(shadowedArrow).toHaveLength(0);
    expect(ctx.globalAlpha).toBe(0.37);
    expect(ctx.shadowColor).toBe("rgba(9, 8, 7, 0.3)");
    expect(ctx.shadowBlur).toBe(3);
    expect(ctx.getLineDash()).toEqual([2, 3]);
    expect(ctx.transform).toBe("original");
    canvas.remove();
  });

  it("does not draw selected link glow when unselected or either setting is zero", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600, largeGraph: { enabled: false } });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", width: 3, data: {} },
      ],
    });

    const instance = getLastInstance();
    const link = canvas.getGraphData().links[0];
    link.source.x = -50;
    link.source.y = 0;
    link.target.x = 50;
    link.target.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const unselectedCtx = createCtxSpy();
    const unselectedStyles = trackStrokeStyles(unselectedCtx);
    instance.callbacks.linkCanvasObject!(link, unselectedCtx, 1);
    expect(unselectedStyles.some(style => style.startsWith("rgba(59, 130, 246,"))).toBe(false);

    canvas.setConfig({ isLinkSelected: () => true, linkStyle: { selectedGlowSpread: 0 } });
    const zeroSpreadCtx = createCtxSpy();
    const zeroSpreadEffects = observeDrawEffects(zeroSpreadCtx);
    const zeroSpreadStyles = trackStrokeStyles(zeroSpreadCtx);
    instance.callbacks.linkCanvasObject!(link, zeroSpreadCtx, 1);
    expect(zeroSpreadStyles.some(style => style.startsWith("rgba(59, 130, 246,"))).toBe(false);
    expect(zeroSpreadEffects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    expect(zeroSpreadCtx.createLinearGradient).not.toHaveBeenCalled();

    canvas.setConfig({ linkStyle: { selectedGlowSpread: 6, selectedGlowOpacity: 0 } });
    const zeroOpacityCtx = createCtxSpy();
    const zeroOpacityEffects = observeDrawEffects(zeroOpacityCtx);
    instance.callbacks.linkCanvasObject!(link, zeroOpacityCtx, 1);
    expect(zeroOpacityEffects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    expect(zeroOpacityCtx.createLinearGradient).not.toHaveBeenCalled();
    canvas.remove();
  });

  it("traces local curve segments for selected-link glow instead of replaying the full curve", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [1, 2].map((id) => ({
        id,
        relationship: "R",
        source: 1,
        target: 2,
        visible: true,
        color: "#888",
        data: {},
      })),
    });
    const instance = getLastInstance();
    const link = canvas.getGraphData().links[0];
    link.curve2D = 0.4;
    link.source.x = -400;
    link.source.y = 0;
    link.target.x = 400;
    link.target.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });
    const ctx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(link, ctx, 1);

    const glowSegments = ctx.quadraticCurveTo.mock.calls.slice(0, -1);
    const endpoints = glowSegments.map(([, , x]) => x);
    expect(glowSegments.length).toBeGreaterThan(5);
    expect(new Set(endpoints).size).toBe(endpoints.length);
    expect(endpoints.every((x, index) => index === 0 || x > endpoints[index - 1])).toBe(true);
    canvas.remove();
  });

  it("preserves dash phase across selected curved-link glow segments", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      twoD: { linkLineDash: () => [8, 6] },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [{
        id: 1,
        relationship: "R",
        source: 1,
        target: 2,
        visible: true,
        color: "#888",
        data: {},
      }],
    });
    const instance = getLastInstance();
    const link = canvas.getGraphData().links[0];
    link.curve2D = 0.4;
    link.source.x = -400;
    link.source.y = 0;
    link.target.x = 400;
    link.target.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });
    const ctx = createCtxSpy();
    ctx.lineDashOffset = 3;
    const glowDashOffsets: number[] = [];
    (ctx.stroke as ReturnType<typeof vi.fn>).mockImplementation(() => {
      if (typeof ctx.strokeStyle !== "string") glowDashOffsets.push(ctx.lineDashOffset);
    });

    instance.callbacks.linkCanvasObject!(link, ctx, 1);

    expect(glowDashOffsets.length).toBeGreaterThan(5);
    expect(glowDashOffsets[0]).toBe(3);
    expect(glowDashOffsets.every((offset, index) => index === 0 || offset > glowDashOffsets[index - 1])).toBe(true);
    canvas.remove();
  });

  it("maps selected link opacity to the shaft and arrow glow profiles", () => {
    const selectedGlowOpacity = 0.72;
    const spread = 6;
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled: false },
      isLinkSelected: () => true,
      linkStyle: { selectedGlowOpacity, selectedGlowSpread: spread },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", width: 3, data: {} },
      ],
    });

    const instance = getLastInstance();
    const link = canvas.getGraphData().links[0];
    link.source.x = -50;
    link.source.y = 0;
    link.target.x = 50;
    link.target.y = 0;
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    const effects = observeDrawEffects(ctx);
    const strokeStyles = trackStrokeStyles(ctx);
    instance.callbacks.linkCanvasObject!(link, ctx, 1);

    expect(ctx.createLinearGradient.mock.results.length).toBeGreaterThan(0);
    const shaftGradient = ctx.createLinearGradient.mock.results[0].value;
    expect(shaftGradient.addColorStop.mock.calls[0][1]).toContain("59, 130, 246, 0");
    expect(shaftGradient.addColorStop.mock.calls[8][1]).toBe("rgba(59, 130, 246, 0.72)");
    const arrowLayerAlphas = strokeStyles
      .filter(style => typeof style === "string" && style.startsWith("rgba(59, 130, 246,"))
      .map(style => Number(style.match(/, ([\d.]+)\)$/)?.[1] ?? 0));
    const combinedArrowOpacity = 1 - arrowLayerAlphas.reduce((remaining, alpha) => remaining * (1 - alpha), 1);
    expect(arrowLayerAlphas.length).toBeGreaterThan(0);
    expect(combinedArrowOpacity).toBeCloseTo(selectedGlowOpacity, 4);
    expect(effects.strokes.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    expect(effects.fills.filter(effect => effect.shadowBlur > 0)).toHaveLength(0);
    canvas.remove();
  });

  it("uses configured 2D link widths while preserving per-link unselected widths", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      twoD: { linkStyle: { widthUnselected: 2, widthSelected: 4 } },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
        { id: 3, labels: ["C"], visible: true, color: "#00f", data: {} },
      ],
      links: [
        { id: 1, relationship: "DEFAULT", source: 1, target: 2, visible: true, color: "#888", data: {} },
        { id: 2, relationship: "CUSTOM", source: 1, target: 3, visible: true, color: "#888", width: 5, data: {} },
      ],
    });

    const instance = getLastInstance();
    const links = canvas.getGraphData().links;
    links.forEach((link) => {
      link.source.x = -50;
      link.source.y = 0;
      link.target.x = 50;
      link.target.y = 0;
    });
    instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

    const defaultCtx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(links[0], defaultCtx, 1);
    const customCtx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(links[1], customCtx, 1);
    expect(defaultCtx.lineWidth).toBe(2);
    expect(customCtx.lineWidth).toBe(5);

    canvas.setConfig({ isLinkSelected: () => true });
    const selectedDefaultCtx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(links[0], selectedDefaultCtx, 1);
    const selectedCustomCtx = createCtxSpy();
    instance.callbacks.linkCanvasObject!(links[1], selectedCustomCtx, 1);
    expect(selectedDefaultCtx.lineWidth).toBe(4);
    expect(selectedCustomCtx.lineWidth).toBe(4);
  });

  it("clips a diagonal link at the square outline of its target", () => {
    // A square reaches out to radius × √2 towards its corners, so a link
    // arriving diagonally has to stop that much further from the centre.
    const drawDiagonalLink = (shape?: "square", edgeGap = 2, strokeWidthUnselected = 0.5) => {
      const canvas = createCanvas();
      canvas.setConfig({
        width: 800,
        height: 600,
        linkStyle: { edgeGap },
        nodeStyle: { strokeWidthUnselected },
      });
      canvas.setData({
        nodes: [
          { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
          { id: 2, labels: ["B"], visible: true, color: "#0f0", shape, data: {} },
        ],
        links: [{ id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", data: {} }],
      });

      const instance = getLastInstance();
      const link = canvas.getGraphData().links[0];
      link.source.x = 0;
      link.source.y = 0;
      link.target.x = 100;
      link.target.y = 100;

      instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

      const ctx = createCtxSpy();
      instance.callbacks.linkCanvasObject!(link, ctx, 1);

      const [, , endX, endY] = ctx.quadraticCurveTo.mock.calls.at(-1)!;
      const [startX, startY] = ctx.moveTo.mock.calls[0]!;
      return {
        target: Math.hypot(endX - link.target.x!, endY - link.target.y!),
        source: Math.hypot(startX - link.source.x!, startY - link.source.y!),
      };
    };

    const circleGap = drawDiagonalLink();
    const squareGap = drawDiagonalLink("square");
    const largerCircleGap = drawDiagonalLink(undefined, 12);
    const largerStroke = drawDiagonalLink(undefined, 2, 4);

    expect(squareGap.target / circleGap.target).toBeCloseTo(Math.SQRT2, 2);
    expect(largerCircleGap.target).toBeGreaterThan(circleGap.target);
    expect(largerStroke.source).toBeGreaterThan(circleGap.source);
  });

  it("clips a self-loop at the square outline of its node", () => {
    const drawSelfLoop = (shape?: "square") => {
      const canvas = createCanvas();
      canvas.setConfig({ width: 800, height: 600 });
      canvas.setData({
        nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", shape, data: {} }],
        links: [{ id: 1, relationship: "SELF", source: 1, target: 1, visible: true, color: "#888", data: {} }],
      });

      const instance = getLastInstance();
      const link = canvas.getGraphData().links[0];
      link.source.x = 0;
      link.source.y = 0;

      instance.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });

      const ctx = createCtxSpy();
      instance.callbacks.linkCanvasObject!(link, ctx, 1);

      const [, , , , endX, endY] = ctx.bezierCurveTo.mock.calls.at(-1)!;
      return Math.hypot(endX - link.source.x!, endY - link.source.y!);
    };

    // The loop leaves the node off-axis, so a square pushes its tip further out
    // than a circle of the same radius — but by less than the √2 corner factor.
    expect(drawSelfLoop("square")).toBeGreaterThan(drawSelfLoop());
  });
});

describe("nodePointerAreaPaint", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it("paints pointer area as filled circle with given color", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const node = graphData.nodes[0];
    node.x = 0;
    node.y = 0;

    const ctx = createCtxSpy();
    const areaPainter = instance.callbacks.nodePointerAreaPaint!;
    areaPainter(node, "#00ff00", ctx);

    expect(ctx.arc).toHaveBeenCalled();
    expect(ctx.fill).toHaveBeenCalled();
  });

  it("resolves a scrambled pointer pixel to the node under it", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const instance = getLastInstance();
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 0;

    // Fingerprinting protection nudges the colour the hidden canvas reads back.
    const shadowCtx = Object.assign(createCtxSpy(), {
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray([0, 0xff, 1, 255]) })),
      // force-graph centres the graph, so graph point (0, 0) is device pixel (400, 300).
      getTransform: vi.fn(() => ({ a: 1, b: 0, c: 0, d: 1, e: 400, f: 300 }) as DOMMatrix),
    });
    const scratch = Object.assign(createCtxSpy(), {
      setTransform: vi.fn(),
      isPointInPath: vi.fn(() => true),
      isPointInStroke: vi.fn(() => false),
    });
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(scratch as unknown as RenderingContext);

    let pixel: number[];
    try {
      instance.callbacks.nodePointerAreaPaint!(node, "#00ff00", shadowCtx);
      pixel = Array.from(shadowCtx.getImageData(400, 300, 1, 1).data);
    } finally {
      // Restore even when the paint or read throws, so later tests get the real getContext.
      getContext.mockRestore();
    }

    expect(pixel).toEqual([0, 0xff, 0, 255]);
    // The scratch canvas re-traced the node's real hit area.
    expect(scratch.arc).toHaveBeenCalled();
  });
});

describe("linkPointerAreaPaint", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it("paints link pointer area with given color", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600 });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [
        { id: 1, relationship: "R", source: 1, target: 2, visible: true, color: "#888", data: {} },
      ],
    });

    const instance = getLastInstance();
    const graphData = canvas.getGraphData();
    const link = graphData.links[0];
    link.source.x = -50;
    link.source.y = 0;
    link.target.x = 50;
    link.target.y = 0;

    const ctx = createCtxSpy();
    const areaPainter = instance.callbacks.linkPointerAreaPaint!;
    areaPainter(link, "#00ff00", ctx);

    // Should paint the hit area along the link path
    expect(ctx.stroke).toHaveBeenCalled();
  });
});

describe("ordered 2D frame rendering", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it("paints link glow behind link and node bodies, then foreground details", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      captionsKeys: [["name", true]],
      showPropertyKeyPrefix: false,
      isNodeSelected: node => node.id === 3,
      isLinkSelected: () => true,
      largeGraph: { enabled: false, skipLabelsAtLowZoom: false, skipLinkLabelsAtLowZoom: false },
      nodeStyle: {
        selectedGlowOpacity: 0.8,
        selectedGlowSpread: 6,
        expansionGlow: { duration: 0 },
      },
      linkStyle: { selectedGlowOpacity: 0.8, selectedGlowSpread: 6 },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", size: 20, data: { name: "NODE_CAPTION" } },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", size: 20, data: { name: "TARGET" } },
        { id: 3, labels: ["C"], visible: true, color: "#00f", size: 20, data: { name: "CROSSING" } },
      ],
      links: [{
        id: 1,
        relationship: "LINK_TITLE",
        source: 1,
        target: 2,
        visible: true,
        color: "#888",
        data: {},
      }],
    });

    const instance = getLastInstance();
    const { nodes, links } = canvas.getGraphData();
    Object.assign(nodes[0], { x: -100, y: 0 });
    Object.assign(nodes[1], { x: 100, y: 0 });
    Object.assign(nodes[2], { x: 0, y: 0 });
    const link = links[0];
    const events: string[] = [];
    const ctx = createCtxSpy();
    ctx.stroke.mockImplementation(() => {
      events.push(
        ctx.shadowBlur > 0 || (typeof ctx.strokeStyle !== "string" && ctx.strokeStyle !== link.color)
          ? "link-glow"
          : ctx.strokeStyle === link.color ? "link-body" : "border",
      );
    });
    ctx.fill.mockImplementation(() => {
      if (typeof ctx.fillStyle !== "string") {
        events.push("node-glow");
      } else if (nodes.some(node => ctx.fillStyle === node.color)) {
        events.push("node-body");
      }
    });
    ctx.fillText.mockImplementation((text: string) => {
      events.push(text === "LINK_TITLE" ? "title" : "caption");
    });

    instance.callbacks.onRenderFramePre?.(ctx, 1);
    nodes.forEach(node => instance.callbacks.nodeCanvasObject!(node, ctx));
    instance.callbacks.linkCanvasObject!(link, ctx, 1);
    instance.callbacks.onRenderFramePost?.(ctx, 1);

    const indexOf = (event: string) => events.indexOf(event);
    expect(ctx.fillText).toHaveBeenCalled();
    expect(events).toEqual(expect.arrayContaining(["link-glow", "node-glow", "caption", "title"]));
    expect(indexOf("link-glow")).toBeLessThan(indexOf("link-body"));
    expect(indexOf("link-glow")).toBeLessThan(indexOf("node-body"));
    expect(indexOf("link-body")).toBeLessThan(indexOf("node-body"));
    expect(indexOf("node-glow")).toBeLessThan(indexOf("node-body"));
    const nodeGlowIndex = indexOf("node-glow");
    const borderIndex = events.findIndex((event, index) => event === "border" && index > nodeGlowIndex);
    expect(nodeGlowIndex).toBeLessThan(borderIndex);
    expect(borderIndex).toBeLessThan(indexOf("caption"));
    expect(indexOf("caption")).toBeLessThan(indexOf("title"));
    canvas.remove();
  });

  it("uses cached per-type selection order and rebuilds when visible items change", () => {
    const canvas = createCanvas();
    const selectedIds = new Set([2]);
    const isNodeSelected = vi.fn((node: { id: number }) => selectedIds.has(node.id));
    canvas.setConfig({
      width: 800,
      height: 600,
      isNodeSelected,
      largeGraph: { enabled: false },
    });
    canvas.setData({
      nodes: [
        { id: 2, labels: ["B"], visible: true, color: "#f00", size: 20, data: {} },
        { id: 1, labels: ["A"], visible: true, color: "#0f0", size: 20, data: {} },
      ],
      links: [],
    });

    const instance = getLastInstance();
    const nodes = canvas.getGraphData().nodes;
    const originalNodes = [...nodes];
    const originalIndexes = nodes.map(({ index }) => index);
    const paint = (frameNodes: typeof nodes) => {
      const fills: string[] = [];
      const ctx = createCtxSpy();
      ctx.fill.mockImplementation(() => {
        if (ctx.fillStyle === "#f00" || ctx.fillStyle === "#0f0") fills.push(ctx.fillStyle);
      });
      instance.callbacks.onRenderFramePre?.(ctx, 1);
      for (const node of frameNodes) instance.callbacks.nodeCanvasObject!(node, ctx);
      instance.callbacks.onRenderFramePost?.(ctx, 1);
      return fills;
    };

    expect(paint(nodes)).toEqual(["#0f0", "#f00"]);
    expect(isNodeSelected).toHaveBeenCalledTimes(2);

    selectedIds.add(1);
    canvas.setConfig({ isNodeSelected });
    expect(paint(nodes)).toEqual(["#f00", "#0f0"]);
    expect(isNodeSelected).toHaveBeenCalledTimes(4);
    expect(paint(nodes)).toEqual(["#f00", "#0f0"]);
    expect(isNodeSelected).toHaveBeenCalledTimes(4);

    expect(paint([nodes[0]])).toEqual(["#f00"]);
    expect(isNodeSelected).toHaveBeenCalledTimes(5);
    expect(paint([nodes[0]])).toEqual(["#f00"]);
    expect(isNodeSelected).toHaveBeenCalledTimes(5);
    expect(canvas.getGraphData().nodes).toEqual(originalNodes);
    expect(canvas.getGraphData().nodes[0]).toBe(originalNodes[0]);
    expect(canvas.getGraphData().nodes[1]).toBe(originalNodes[1]);
    expect(canvas.getGraphData().nodes.map(({ index }) => index)).toEqual(originalIndexes);
    canvas.remove();
  });

  it("invokes each custom renderer once during an ordered frame", () => {
    const nodeRenderer = vi.fn();
    const linkRenderer = vi.fn();
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      twoD: {
        node: { nodeCanvasObject: nodeRenderer, nodePointerAreaPaint: vi.fn() },
        link: { linkCanvasObject: linkRenderer, linkPointerAreaPaint: vi.fn() },
      },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [{
        id: 1,
        relationship: "REL",
        source: 1,
        target: 2,
        visible: true,
        color: "#888",
        data: {},
      }],
    });

    const instance = getLastInstance();
    const { nodes, links } = canvas.getGraphData();
    const ctx = createCtxSpy();
    instance.callbacks.onRenderFramePre?.(ctx, 1);
    nodes.forEach((node) => instance.callbacks.nodeCanvasObject!(node, ctx));
    links.forEach((link) => instance.callbacks.linkCanvasObject!(link, ctx, 1));
    instance.callbacks.onRenderFramePost?.(ctx, 1);

    expect(nodeRenderer).toHaveBeenCalledTimes(2);
    expect(linkRenderer).toHaveBeenCalledTimes(1);
    canvas.remove();
  });

  it("runs before-mode custom painters before the ordered frame's post phase", () => {
    const nodeRenderer = vi.fn();
    const linkRenderer = vi.fn();
    const canvas = document.createElement("falkordb-canvas") as CanvasTestElement;
    canvas.setAttribute("node-mode", "before");
    canvas.setAttribute("link-mode", "before");
    document.body.appendChild(canvas);
    canvas.setConfig({
      twoD: {
        node: { nodeCanvasObject: nodeRenderer, nodePointerAreaPaint: vi.fn() },
        link: { linkCanvasObject: linkRenderer, linkPointerAreaPaint: vi.fn() },
      },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
      ],
      links: [{
        id: 1,
        relationship: "REL",
        source: 1,
        target: 2,
        visible: true,
        color: "#888",
        data: {},
      }],
    });

    const instance = getLastInstance();
    const { nodes, links } = canvas.getGraphData();
    const ctx = createCtxSpy();
    instance.callbacks.onRenderFramePre?.(ctx, 1);
    instance.callbacks.nodeCanvasObject!(nodes[0], ctx);
    instance.callbacks.linkCanvasObject!(links[0], ctx, 1);

    expect(nodeRenderer).toHaveBeenCalledTimes(1);
    expect(linkRenderer).toHaveBeenCalledTimes(1);
    instance.callbacks.onRenderFramePost?.(ctx, 1);
    expect(nodeRenderer).toHaveBeenCalledTimes(1);
    expect(linkRenderer).toHaveBeenCalledTimes(1);
    canvas.remove();
  });
});
