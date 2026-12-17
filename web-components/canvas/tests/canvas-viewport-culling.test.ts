import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  forceGraphMockState,
  resetForceGraphMockState,
} from "./mocks/force-graph";
import {
  forceGraph3DMockState,
  resetForceGraph3DMockState,
  type MockForceGraph3DInstance,
} from "./mocks/3d-force-graph";

vi.mock("force-graph", async () => import("./mocks/force-graph"));
vi.mock("3d-force-graph", async () => import("./mocks/3d-force-graph"));

import { BoxGeometry, BufferGeometry, Frustum, Group, Line, LineBasicMaterial, Matrix4, Mesh, MeshBasicMaterial, Object3D, Sprite, SpriteMaterial, Vector3 } from "three";
import "../src/canvas";
import type { CanvasTestElement, Data, GraphNode } from "./test-types";

function createCtxSpy() {
  return {
    beginPath: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    setLineDash: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    clip: vi.fn(),
    closePath: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    clearRect: vi.fn(),
    getLineDash: vi.fn(() => []),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    measureText: vi.fn(() => ({
      width: 10,
      actualBoundingBoxAscent: 2,
      actualBoundingBoxDescent: 1,
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: 10,
    })),
    canvas: { width: 800, height: 600 },
    lineWidth: 1,
    strokeStyle: "#000",
    fillStyle: "#000",
    font: "12px sans-serif",
    textAlign: "center" as CanvasTextAlign,
    textBaseline: "middle" as CanvasTextBaseline,
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
}

beforeAll(() => {
  class ResizeObserverMock {
    observe() {}
    disconnect() {}
  }

  Object.defineProperty(globalThis, "ResizeObserver", {
    value: ResizeObserverMock,
    configurable: true,
  });

  Object.defineProperty(document, "fonts", {
    value: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
    configurable: true,
  });

  Object.defineProperty(HTMLCanvasElement.prototype, "getBoundingClientRect", {
    value: () => ({
      width: 1000, height: 600, top: 0, left: 0,
      right: 1000, bottom: 600, x: 0, y: 0, toJSON: () => ({}),
    }),
    configurable: true,
  });
});

function createCanvas(): CanvasTestElement {
  const canvas = document.createElement("falkordb-canvas") as CanvasTestElement;
  document.body.appendChild(canvas);
  return canvas;
}

function getLastInstance() {
  return forceGraphMockState.lastInstance!;
}

function triggerZoom(transform: { k: number; x: number; y: number }) {
  const instance = getLastInstance();
  instance.callbacks.onZoom?.(transform);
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

const SIMPLE_DATA: Data = {
  nodes: [
    { id: 1, labels: ["A"], visible: true, color: "#f00", data: { name: "n1" } },
    { id: 2, labels: ["B"], visible: true, color: "#0f0", data: { name: "n2" } },
    { id: 3, labels: ["C"], visible: true, color: "#00f", data: { name: "n3" } },
  ],
  links: [
    { id: 1, relationship: "REL", source: 1, target: 2, visible: true, color: "#888", data: {} },
    { id: 2, relationship: "REL", source: 2, target: 3, visible: true, color: "#888", data: {} },
    { id: 3, relationship: "SELF", source: 1, target: 1, visible: true, color: "#888", data: {} },
  ],
};

function create3DData(): Data {
  return {
    nodes: [1, 2, 3, 4].map((id) => ({
      id,
      labels: ["A"],
      visible: true,
      color: "#f00",
      data: { name: `node-${id}` },
    })),
    links: [
      { id: 1, relationship: "VISIBLE", source: 1, target: 2, visible: true, color: "#888", data: {} },
      { id: 2, relationship: "OFFSCREEN", source: 3, target: 4, visible: true, color: "#888", data: {} },
    ],
  };
}

function add3DDrawables(canvas: CanvasTestElement, graph: MockForceGraph3DInstance) {
  const data = canvas.getGraphData();
  const positions = [[0, 0, 0], [487, 0, 0], [1000, 0, 0], [1200, 0, 0]];
  const nodeFactory = graph.callback("nodeThreeObject") as (node: GraphNode) => Object3D;

  data.nodes.forEach((node, index) => {
    const [x, y, z] = positions[index];
    Object.assign(node, { x, y, z, size: 6 });
    const object = nodeFactory(node);
    object.position.set(x, y, z);
    Object.assign(object, { __graphObjType: "node", __data: node });
    graph.sceneObject.add(object);
  });

  const linkFactory = graph.callback("linkThreeObject") as (link: (typeof data.links)[number]) => Object3D;
  for (const link of data.links) {
    const start = link.source as GraphNode;
    const end = link.target as GraphNode;
    const body = new Line(
      new BufferGeometry().setFromPoints([
        new Vector3(start.x!, start.y!, start.z!),
        new Vector3(end.x!, end.y!, end.z!),
      ]),
      new LineBasicMaterial(),
    );
    const label = linkFactory(link);
    label.position.set((start.x! + end.x!) / 2, 0, 0);
    const object = new Group().add(body, label);
    Object.assign(object, { __graphObjType: "link", __data: link });
    graph.sceneObject.add(object);
  }
}

describe("viewport culling", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it("culling is disabled when largeGraph.enabled is false — offscreen nodes are still drawn", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600, largeGraph: { enabled: false } });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    // Position node far offscreen
    const data = canvas.getGraphData();
    data.nodes[0].x = -5000;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    // Trigger zoom — with largeGraph disabled, culling should not activate
    triggerZoom({ k: 1, x: 0, y: 0 });

    // Invoke the nodeCanvasObject callback for the offscreen node
    const ctx = createCtxSpy();
    const painter = instance.callbacks.nodeCanvasObject!;
    expect(painter).toBeDefined();
    painter(data.nodes[0], ctx);

    // Node should still be drawn (arc called) because culling is disabled
    expect(ctx.arc).toHaveBeenCalled();
  });

  it("enabled culling skips offscreen nodes and draws onscreen nodes", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    // Node at center of viewport (visible)
    data.nodes[0].x = 0;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;
    // Node far offscreen (should be culled)
    data.nodes[1].x = -5000;
    data.nodes[1].y = -5000;
    data.nodes[1].size = 6;

    // Identity transform: visible area is [-400,400] x [-300,300] (centered)
    triggerZoom({ k: 1, x: 0, y: 0 });

    const painter = instance.callbacks.nodeCanvasObject!;

    // Onscreen node should be drawn
    const ctxOn = createCtxSpy();
    painter(data.nodes[0], ctxOn);
    expect(ctxOn.arc).toHaveBeenCalled();

    // Offscreen node should be skipped
    const ctxOff = createCtxSpy();
    painter(data.nodes[1], ctxOff);
    expect(ctxOff.arc).not.toHaveBeenCalled();
  });

  it.each([
    ["left", 450, 0, 383.5, 0],
    ["right", -450, 0, -383.5, 0],
    ["above", 0, 350, 0, 283.5],
    ["below", 0, -350, 0, -283.5],
  ] as const)("draws a visible %s caption even when its node is offscreen", (side, x, y, textX, textY) => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800, height: 600,
      largeGraph: { viewportPadding: 0, skipLabelsAtLowZoom: false },
      twoD: {
        nodeStyle: { captionPosition: side, captionGap: 60 },
      },
    });
    canvas.setData(SIMPLE_DATA);
    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const node = canvas.getGraphData().nodes[0];
    node.x = x;
    node.y = y;
    node.size = 6;
    triggerZoom({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);
    expect(ctx.fillText).toHaveBeenCalledWith("1", textX, textY);

    node.x = 5000;
    node.y = 5000;
    const farAway = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, farAway);
    expect(farAway.fillText).not.toHaveBeenCalled();
  });

  it("uses the shared caption font size when culling outside captions", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800, height: 600,
      captionsKeys: [["name", true]],
      nodeStyle: { captionFontSize: 16 },
      largeGraph: { viewportPadding: 0, skipLabelsAtLowZoom: false },
      twoD: { nodeStyle: { captionPosition: "above", captionGap: 0 } },
    });
    canvas.setData(SIMPLE_DATA);
    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const node = canvas.getGraphData().nodes[0];
    node.x = 0;
    node.y = 330;
    node.size = 6;
    triggerZoom({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.fillText).toHaveBeenCalledWith("n1", 0, 323.5);
  });

  it("reuses offscreen caption measurements and refreshes them when text or fonts change", () => {
    let selected = false;
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800, height: 600,
      captionsKeys: [["name", true]],
      isNodeSelected: () => selected,
      largeGraph: { viewportPadding: 0, skipLabelsAtLowZoom: false },
      twoD: {
        nodeStyle: { captionPosition: "left", captionGap: 20 },
      },
    });
    canvas.setData(SIMPLE_DATA);
    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const node = canvas.getGraphData().nodes[0];
    node.x = 5000;
    node.y = 0;
    triggerZoom({ k: 1, x: 0, y: 0 });
    const ctx = createCtxSpy();
    const measure = vi.mocked(ctx.measureText);
    const draw = () => instance.callbacks.nodeCanvasObject!(node, ctx);

    draw();
    draw();
    expect(measure).toHaveBeenCalledTimes(1);
    expect(ctx.fillText).not.toHaveBeenCalled();

    selected = true;
    draw();
    expect(measure).toHaveBeenCalledTimes(2);
    expect(ctx.font).toContain("700 ");

    canvas.setConfig({ twoD: { nodeStyle: { fontSize: 9 } } });
    draw();
    expect(measure).toHaveBeenCalledTimes(3);

    node.data.name = "changed";
    canvas.refresh();
    draw();
    expect(measure).toHaveBeenLastCalledWith("changed");
    expect(measure).toHaveBeenCalledTimes(4);

    const listeners = vi.mocked(document.fonts.addEventListener).mock.calls;
    const listener = listeners.filter(([event]) => event === "loadingdone").at(-1)?.[1];
    expect(listener).toBeTypeOf("function");
    (listener as EventListener).call(document.fonts, new Event("loadingdone"));
    draw();
    expect(measure).toHaveBeenCalledTimes(5);

    node.x = 420;
    draw();
    expect(measure).toHaveBeenCalledTimes(5);
    expect(ctx.fillText).toHaveBeenCalledWith("changed", expect.any(Number), 0);
  });

  it("culling bounds include viewport padding — borderline node is drawn", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { viewportPadding: 100 },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    // Node just outside viewport but within padding
    // Identity transform: viewport [-400,400]x[-300,300], with padding: [-500,500]x[-400,400]
    data.nodes[0].x = -450;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    triggerZoom({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    const painter = instance.callbacks.nodeCanvasObject!;
    painter(data.nodes[0], ctx);

    // Node at x=-450 is within padded bounds [-500, 500], so it should be drawn
    expect(ctx.arc).toHaveBeenCalled();
  });

  it("uses configured selected and expansion spreads when culling nodes", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { viewportPadding: 0 },
      isNodeSelected: () => true,
      nodeStyle: {
        selectedGlowSpread: 0,
        expansionGlow: { opacity: 0.9, spread: 0 },
      },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const node = canvas.getGraphData().nodes[0];
    node.x = 410;
    node.y = 0;
    node.size = 6;
    triggerZoom({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.arc).not.toHaveBeenCalled();
  });

  it("keeps a low-zoom expansion pulse when its rendered radius enters the viewport", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { viewportPadding: 0 },
      nodeStyle: {
        expansionGlow: { opacity: 0.9, spread: 30, spreadScale: 1, duration: 10_000 },
      },
    });
    canvas.setData(SIMPLE_DATA);
    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { x: 4_100, y: 0, size: 6, expand: [true, new Date()] });
    triggerZoom({ k: 0.1, x: 0, y: 0 });

    const context = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(node, context);

    expect(context.createRadialGradient).toHaveBeenCalled();
  });

  it("keeps a selected link when its halo reaches the viewport beyond its arrow and label", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { viewportPadding: 0 },
      isLinkSelected: () => true,
      linkStyle: { selectedGlowOpacity: 0.8, selectedGlowSpread: 20 },
    });
    canvas.setData(SIMPLE_DATA);
    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const link = canvas.getGraphData().links[0];
    link.source = { ...canvas.getGraphData().nodes[0], x: 0, y: 310, size: 6 } as GraphNode;
    link.target = { ...canvas.getGraphData().nodes[1], x: 100, y: 310, size: 6 } as GraphNode;
    link.arrowSize = 0;
    link.fontSize = 0;
    triggerZoom({ k: 1, x: 0, y: 0 });

    const context = createCtxSpy();
    instance.callbacks.linkCanvasObject!(link, context, 1);

    expect(context.createLinearGradient).toHaveBeenCalled();
  });

  it("disabling largeGraph stops culling — previously culled nodes are drawn", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    data.nodes[0].x = -5000;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    triggerZoom({ k: 1, x: 0, y: 0 });

    // Verify node is culled while enabled
    const ctx1 = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctx1);
    expect(ctx1.arc).not.toHaveBeenCalled();

    // Disable culling
    canvas.setConfig({ largeGraph: { enabled: false } });

    // Now the same offscreen node should be drawn
    const ctx2 = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctx2);
    expect(ctx2.arc).toHaveBeenCalled();
  });

  it("deep-merges largeGraph config — partial updates preserve other fields", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { viewportPadding: 50 },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    // Update only viewportPadding — enabled should remain true
    canvas.setConfig({ largeGraph: { viewportPadding: 200 } });

    const data = canvas.getGraphData();
    data.nodes[0].x = -5000;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    triggerZoom({ k: 1, x: 0, y: 0 });

    // Culling should still be active (enabled wasn't wiped)
    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctx);
    expect(ctx.arc).not.toHaveBeenCalled();
  });

  it("resize recomputes culling bounds using cached transform", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    let mockWidth = 800;
    (instance as any).width = (value?: number) => {
      if (value === undefined) return mockWidth;
      mockWidth = value!;
      return instance;
    };
    (instance as any).height = (value?: number) => {
      if (value === undefined) return 600;
      return instance;
    };

    const data = canvas.getGraphData();
    // Node at x=500 — outside 800px viewport [-400,400] but inside 1200px viewport [-600,600]
    data.nodes[0].x = 500;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    // With width=800, identity transform: bounds are [-400,400]x[-300,300]
    triggerZoom({ k: 1, x: 0, y: 0 });

    // Node at x=500 should be culled
    const ctx1 = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctx1);
    expect(ctx1.arc).not.toHaveBeenCalled();

    // Resize to 1200px — bounds should recompute to [-600,600]x[-300,300]
    canvas.setWidth(1200);
    expect(mockWidth).toBe(1200);

    // Now node at x=500 should be visible
    const ctx2 = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctx2);
    expect(ctx2.arc).toHaveBeenCalled();
  });

  it("invalid transform (k<=0) clears culling bounds — nodes are drawn", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    data.nodes[0].x = 0;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    // First set valid bounds
    triggerZoom({ k: 1, x: 0, y: 0 });

    // Now trigger with k=0 — should clear bounds (not keep stale ones)
    triggerZoom({ k: 0, x: 0, y: 0 });

    // With null bounds, culling check passes (no bounds = no culling)
    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctx);
    expect(ctx.arc).toHaveBeenCalled();
  });

  it("zero-size canvas clears culling bounds", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance, 0, 0);

    const data = canvas.getGraphData();
    data.nodes[0].x = 0;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    // With zero-size canvas, bounds should be cleared
    triggerZoom({ k: 1, x: 0, y: 0 });

    // Node should still be drawn (null bounds = no culling active)
    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctx);
    expect(ctx.arc).toHaveBeenCalled();
  });

  it("link culling skips offscreen links", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    // Position link endpoints far offscreen
    const link = data.links[0];
    link.source = { ...data.nodes[0], x: -5000, y: -5000, size: 6 } as GraphNode;
    link.target = { ...data.nodes[1], x: -4000, y: -4000, size: 6 } as GraphNode;

    triggerZoom({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    const linkPainter = instance.callbacks.linkCanvasObject!;
    linkPainter(link, ctx, 1);

    // Offscreen link should be skipped
    expect(ctx.moveTo).not.toHaveBeenCalled();
    expect(ctx.quadraticCurveTo).not.toHaveBeenCalled();
  });

  it("culls offscreen nodes and links before ordered frame painting", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { viewportPadding: 0 },
    });
    canvas.setData({
      nodes: [
        { id: 1, labels: ["A"], visible: true, color: "#f00", data: {} },
        { id: 2, labels: ["B"], visible: true, color: "#0f0", data: {} },
        { id: 3, labels: ["C"], visible: true, color: "#00f", data: {} },
      ],
      links: [{
        id: 1,
        relationship: "OFFSCREEN",
        source: 2,
        target: 3,
        visible: true,
        color: "#888",
        data: {},
      }],
    });

    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const { nodes, links } = canvas.getGraphData();
    Object.assign(nodes[0], { x: 0, y: 0, size: 6 });
    Object.assign(nodes[1], { x: -5000, y: -5000, size: 6 });
    Object.assign(nodes[2], { x: -4000, y: -4000, size: 6 });
    triggerZoom({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.onRenderFramePre?.(ctx, 1);
    nodes.forEach((node) => instance.callbacks.nodeCanvasObject!(node, ctx));
    links.forEach((link) => instance.callbacks.linkCanvasObject!(link, ctx, 1));
    instance.callbacks.onRenderFramePost?.(ctx, 1);

    expect(ctx.arc).toHaveBeenCalledTimes(2);
    expect(ctx.quadraticCurveTo).not.toHaveBeenCalled();
    canvas.remove();
  });
});

describe("low-zoom draw skipping", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it("retains the maximum 4x selected-node halo in 2D culling", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { viewportPadding: 0 },
      isNodeSelected: () => true,
      nodeStyle: { selectedGlowSpread: 40 },
    });
    canvas.setData({
      nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
      links: [],
    });

    const node = canvas.getGraphData().nodes[0];
    node.x = 4_000_200;
    node.y = 0;
    node.size = 9;
    triggerZoom({ k: 0.0001, x: 0, y: 0 });

    const ctx = createCtxSpy();
    getLastInstance().callbacks.nodeCanvasObject!(node, ctx);

    expect(ctx.arc).toHaveBeenCalled();
  });

  describe("3D culling diagnostics", () => {
    afterEach(() => {
      document.body.innerHTML = "";
      resetForceGraphMockState();
      resetForceGraph3DMockState();
      vi.restoreAllMocks();
    });

    it("retains the maximum 4x selected-node halo in 3D culling", async () => {
      const canvas = createCanvas();
      canvas.setConfig({
        width: 1000,
        height: 600,
        largeGraph: { enabled: true, viewportPadding: 0 },
        isNodeSelected: () => true,
        nodeStyle: { selectedGlowSpread: 40 },
      });
      canvas.setData({
        nodes: [{ id: 1, labels: ["A"], visible: true, color: "#f00", data: {} }],
        links: [],
      });
      await canvas.setDimension("3d");

      const graph = forceGraph3DMockState.lastInstance!;
      const node = canvas.getGraphData().nodes[0];
      Object.assign(node, { x: 750, y: 0, z: 0 });
      const nodeFactory = graph.callback("nodeThreeObject") as (current: GraphNode) => Object3D;
      const object = nodeFactory(node);
      object.position.set(750, 0, 0);
      Object.assign(object, { __graphObjType: "node", __data: node });
      graph.sceneObject.add(object);
      graph.controlsChanged();

      expect(object.visible).toBe(true);
    });

    it("orders initially selected offscreen nodes above unselected nodes", async () => {
      const canvas = createCanvas();
      const data = create3DData();
      data.nodes.forEach((node) => { node.x = 10000; });
      const isNodeSelected = vi.fn((node: GraphNode) => node.id === 2);
      canvas.setConfig({
        isNodeSelected,
        largeGraph: { enabled: true },
      });
      canvas.setData(data);
      await canvas.setDimension("3d");

      expect(canvas.getOrderedNodes().map((node) => node.id)).toEqual([1, 2, 3, 4]);
      const selectedNode = canvas.getGraphData().nodes[1];
      expect(isNodeSelected).not.toHaveBeenCalledWith(selectedNode);

      selectedNode.x = 0;
      const graph = forceGraph3DMockState.lastInstance!;
      const nodeFactory = graph.callback("nodeThreeObject") as (node: GraphNode) => Object3D;
      const object = nodeFactory(selectedNode);
      object.position.set(0, 0, 0);
      Object.assign(object, { __graphObjType: "node", __data: selectedNode });
      graph.sceneObject.add(object);
      forceGraph3DMockState.lastInstance!.controlsChanged();

      expect(isNodeSelected).toHaveBeenCalledWith(selectedNode);
      expect(canvas.getOrderedNodes().map((node) => node.id)).toEqual([1, 3, 4, 2]);
    });

    it("refreshes link selection order when a link object is created", async () => {
      let selectedLinkId = 0;
      const canvas = createCanvas();
      canvas.setConfig({
        isLinkSelected: (link) => link.id === selectedLinkId,
        largeGraph: { enabled: true },
      });
      canvas.setData(create3DData());
      await canvas.setDimension("3d");

      expect(canvas.getOrderedLinks().map((link) => link.id)).toEqual([1, 2]);
      selectedLinkId = 1;
      const graph = forceGraph3DMockState.lastInstance!;
      const link = canvas.getGraphData().links[0];
      const factory = graph.callback("linkThreeObject") as (current: typeof link) => Object3D;
      graph.sceneObject.add(factory(link));
      graph.controlsChanged();

      expect(canvas.getOrderedLinks().map((current) => current.id)).toEqual([2, 1]);
    });

    it("counts partial bounds and actual captions independently of the caption limit", async () => {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
        measureText: (text: string) => ({ width: text.length * 10 }),
        fillRect: () => {},
        fillText: () => {},
      }) as unknown as CanvasRenderingContext2D);
      const canvas = createCanvas();
      canvas.setConfig({
        captionsKeys: ["name"],
        largeGraph: { enabled: false },
        threeD: { largeGraph: { maxLabeledElements: 1 } },
      });
      canvas.setData(create3DData());
      await canvas.setDimension("3d");
      const graph = forceGraph3DMockState.lastInstance!;
      add3DDrawables(canvas, graph);

      expect(canvas.threeD.getCullingStats()).toEqual({
        frustumVisibleNodeBodies: 2,
        totalNodeBodies: 4,
        frustumVisibleNodeCaptions: 2,
        totalNodeCaptions: 4,
        frustumVisibleLinks: 1,
        totalLinks: 2,
        frustumVisibleLinkLabels: 1,
        totalLinkLabels: 2,
        captionLimitEnabled: false,
      });
    });

    it("honors the configured 3D caption limit", async () => {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
        measureText: (text: string) => ({ width: text.length * 10 }),
        fillRect: () => {},
        fillText: () => {},
      }) as unknown as CanvasRenderingContext2D);
      const canvas = createCanvas();
      canvas.setConfig({
        captionsKeys: ["name"],
        largeGraph: { enabled: true },
        threeD: { largeGraph: { maxLabeledElements: 1 } },
      });
      canvas.setData(create3DData());
      await canvas.setDimension("3d");
      const graph = forceGraph3DMockState.lastInstance!;
      add3DDrawables(canvas, graph);

      expect(canvas.threeD.getCullingStats()).toMatchObject({
        totalNodeCaptions: 0,
        totalLinkLabels: 0,
        captionLimitEnabled: true,
      });
    });

    it.each(["dashed", "custom"] as const)("shows %s link captions after moving onscreen", async (kind) => {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
        measureText: (text: string) => ({ width: text.length * 10 }),
        fillRect: () => {},
        fillText: () => {},
      }) as unknown as CanvasRenderingContext2D);
      const visualConfig = kind === "dashed"
        ? { linkDashPattern: () => [4, 2] }
        : { linkObject: () => new Group() };
      const canvas = createCanvas();
      canvas.setConfig({
        largeGraph: { enabled: true, lowZoomThreshold: 0 },
        threeD: visualConfig,
      });
      canvas.setData(create3DData());
      await canvas.setDimension("3d");

      const graph = forceGraph3DMockState.lastInstance!;
      const link = canvas.getGraphData().links[0];
      const factory = graph.callback("linkThreeObject") as (current: typeof link) => Object3D;
      const object = factory(link);
      const label = object.getObjectByProperty("type", "Sprite") as Sprite;
      const update = graph.callback("linkPositionUpdate") as (
        object: Object3D,
        coordinates: { start: Vector3; end: Vector3 },
        current: typeof link,
      ) => void;
      graph.sceneObject.add(object);

      update(object, {
        start: new Vector3(10000, 0, 0),
        end: new Vector3(10100, 0, 0),
      }, link);
      graph.controlsChanged();
      expect(label.visible).toBe(false);

      update(object, {
        start: new Vector3(0, 0, 0),
        end: new Vector3(100, 0, 0),
      }, link);
      expect(label.visible).toBe(true);
    });

    it("counts instanced node bodies using the total-node threshold when one node is hidden", async () => {
      const canvas = createCanvas();
      const nodes = Array.from({ length: 1000 }, (_, id) => ({
        id,
        labels: ["A"],
        visible: id !== 999,
        color: "#f00",
        data: {},
      }));
      canvas.setData({ nodes, links: [] });
      await canvas.setDimension("3d");

      const graph = forceGraph3DMockState.lastInstance!;
      const nodeFactory = graph.callback("nodeThreeObject") as (current: GraphNode) => Object3D;
      for (const node of canvas.getGraphData().nodes) {
        Object.assign(node, { x: 0, y: 0, z: 0 });
        graph.sceneObject.add(nodeFactory(node));
      }
      graph.controlsChanged();

      expect(canvas.threeD.getCullingStats()).toMatchObject({
        frustumVisibleNodeBodies: 999,
        totalNodeBodies: 999,
      });
    });

    it("counts visible drawables nested inside custom 3D node objects", async () => {
      const canvas = createCanvas();
      canvas.setConfig({
        threeD: {
          nodeObject: () => new Group().add(new Mesh(new BoxGeometry(10, 10, 10), new MeshBasicMaterial())),
        },
      });
      canvas.setData(create3DData());
      await canvas.setDimension("3d");

      const graph = forceGraph3DMockState.lastInstance!;
      const node = canvas.getGraphData().nodes[0];
      Object.assign(node, { x: 0, y: 0, z: 0 });
      const factory = graph.callback("nodeThreeObject") as (current: GraphNode) => Object3D;
      const object = factory(node);
      Object.assign(object, { __graphObjType: "node", __data: node });
      graph.sceneObject.add(object);

      expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(1);

      object.visible = false;
      expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(0);
    });

    it("culls custom nodes by their own bounds while retaining caption and node visibility checks", async () => {
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
        measureText: (text: string) => ({ width: text.length * 10 }),
        fillRect: () => {},
        fillText: () => {},
      }) as unknown as CanvasRenderingContext2D);
      const nodeObject = vi.fn(() => {
        const mesh = new Mesh(new BoxGeometry(10, 10, 10), new MeshBasicMaterial());
        mesh.position.x = -10000;
        return mesh;
      });
      const canvas = createCanvas();
      canvas.setConfig({ captionsKeys: ["name"], threeD: { nodeObject } });
      canvas.setData(create3DData());
      await canvas.setDimension("3d");

      const graph = forceGraph3DMockState.lastInstance!;
      const node = canvas.getGraphData().nodes[0];
      Object.assign(node, { x: 10000, y: 0, z: 0 });
      const nodeFactory = graph.callback("nodeThreeObject") as (current: GraphNode) => Object3D;
      const object = nodeFactory(node);
      object.position.set(10000, 0, 0);
      graph.sceneObject.add(object);
      graph.controlsChanged();

      expect(nodeObject).toHaveBeenCalledTimes(1);
      expect(object.visible).toBe(true);
      expect(object.children.find((child) => child instanceof Sprite)?.visible).toBe(false);
      expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(1);

      node.visible = false;
      graph.controlsChanged();
      expect(object.visible).toBe(false);
      expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(0);
    });

    it("uses camera-facing bounds for custom sprites in node and link diagnostics", async () => {
      const canvas = createCanvas();
      canvas.setConfig({
        threeD: {
          nodeObject: () => {
            const sprite = new Sprite(new SpriteMaterial());
            sprite.name = "custom-node";
            sprite.center.set(0, 0);
            return sprite;
          },
          linkObject: () => {
            const sprite = new Sprite(new SpriteMaterial());
            sprite.name = "custom-link";
            sprite.center.set(0, 0);
            return sprite;
          },
        },
      });
      canvas.setData(create3DData());
      await canvas.setDimension("3d");

      const graph = forceGraph3DMockState.lastInstance!;
      const data = canvas.getGraphData();
      const camera = graph.camera();
      const frustum = new Frustum().setFromProjectionMatrix(
        new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      );
      const edgePlane = frustum.planes[0];
      const edgePosition = edgePlane.normal.clone().multiplyScalar(-1 - edgePlane.constant);
      const node = data.nodes[0];
      Object.assign(node, { x: edgePosition.x, y: edgePosition.y, z: edgePosition.z });
      const nodeFactory = graph.callback("nodeThreeObject") as (current: GraphNode) => Object3D;
      const nodeObject = nodeFactory(node);
      nodeObject.position.copy(edgePosition);
      graph.sceneObject.add(nodeObject);

      const link = data.links[0];
      const linkFactory = graph.callback("linkThreeObject") as (current: typeof link) => Object3D;
      const linkObject = linkFactory(link);
      Object.assign(linkObject, { __graphObjType: "link", __data: link });
      graph.sceneObject.add(linkObject);
      const updateLink = graph.callback("linkPositionUpdate") as (
        object: Object3D,
        coordinates: { start: Vector3; end: Vector3 },
        current: typeof link,
      ) => void;
      updateLink(linkObject, {
        start: edgePosition.clone(),
        end: edgePosition.clone(),
      }, link);
      graph.sceneObject.updateMatrixWorld(true);

      const nodeSprite = nodeObject.getObjectByName("custom-node") as Sprite;
      const linkSprite = linkObject.getObjectByName("custom-link") as Sprite;
      expect(frustum.intersectsObject(nodeSprite)).toBe(false);
      expect(frustum.intersectsSprite(nodeSprite)).toBe(true);
      expect(frustum.intersectsObject(linkSprite)).toBe(false);
      expect(frustum.intersectsSprite(linkSprite)).toBe(true);

      expect(canvas.threeD.getCullingStats()).toMatchObject({
        frustumVisibleNodeBodies: 1,
        frustumVisibleLinks: 1,
      });
    });
  });

  it("labels are skipped below lowZoomThreshold", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: {
        lowZoomThreshold: 0.5,
      },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    data.nodes[0].x = 0;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    // Zoom out beyond threshold (k=0.3 < 0.5) — labels should be skipped
    triggerZoom({ k: 0.3, x: 0, y: 0 });
    const ctxLow = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctxLow);
    // Node circle is still drawn
    expect(ctxLow.arc).toHaveBeenCalled();
    // But label text is skipped
    expect(ctxLow.fillText).not.toHaveBeenCalled();

    // Zoom above threshold (k=0.8 > 0.5) — labels should be drawn
    triggerZoom({ k: 0.8, x: 0, y: 0 });
    const ctxHigh = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctxHigh);
    expect(ctxHigh.arc).toHaveBeenCalled();
    expect(ctxHigh.fillText).toHaveBeenCalled();
  });

  it("custom lowZoomThreshold is respected", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: {
        lowZoomThreshold: 0.8,
      },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    data.nodes[0].x = 0;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;

    // At k=0.7 — below custom threshold of 0.8 — labels skipped
    triggerZoom({ k: 0.7, x: 0, y: 0 });
    const ctxLow = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctxLow);
    expect(ctxLow.arc).toHaveBeenCalled();
    expect(ctxLow.fillText).not.toHaveBeenCalled();

    // At k=0.9 — above threshold — labels drawn
    triggerZoom({ k: 0.9, x: 0, y: 0 });
    const ctxHigh = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(data.nodes[0], ctxHigh);
    expect(ctxHigh.arc).toHaveBeenCalled();
    expect(ctxHigh.fillText).toHaveBeenCalled();
  });

  it("arrows are skipped below lowZoomThreshold when skipArrowsAtLowZoom is true", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: {
        lowZoomThreshold: 0.5,
      },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    // Position a link with enough separation for an arrowhead to render
    const link = data.links[0];
    link.source = { ...data.nodes[0], x: -100, y: 0, size: 6 } as GraphNode;
    link.target = { ...data.nodes[1], x: 100, y: 0, size: 6 } as GraphNode;
    link.curve2D = 0;

    // Above threshold (k=0.8 > 0.5) — arrow should be drawn
    triggerZoom({ k: 0.8, x: 0, y: 0 });
    const ctxHigh = createCtxSpy();
    const linkPainter = instance.callbacks.linkCanvasObject!;
    linkPainter(link, ctxHigh, 1);
    expect(ctxHigh.fill).toHaveBeenCalled();

    // Below threshold (k=0.3 < 0.5) — arrow should be skipped
    triggerZoom({ k: 0.3, x: 0, y: 0 });
    const ctxLow = createCtxSpy();
    linkPainter(link, ctxLow, 1);
    // Link stroke still drawn but arrowhead fill is not called
    expect(ctxLow.stroke).toHaveBeenCalled();
    expect(ctxLow.fill).not.toHaveBeenCalled();
  });

  it("link labels are skipped below lowZoomThreshold when skipLinkLabelsAtLowZoom is true", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: {
        lowZoomThreshold: 0.5,
      },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    const link = data.links[0];
    link.source = { ...data.nodes[0], x: -100, y: 0, size: 6 } as GraphNode;
    link.target = { ...data.nodes[1], x: 100, y: 0, size: 6 } as GraphNode;
    link.curve2D = 0;

    // Above threshold (k=0.8 > 0.5) — link label should be drawn
    triggerZoom({ k: 0.8, x: 0, y: 0 });
    const ctxHigh = createCtxSpy();
    const linkPainter = instance.callbacks.linkCanvasObject!;
    linkPainter(link, ctxHigh, 1);
    expect(ctxHigh.fillText).toHaveBeenCalled();

    // Below threshold (k=0.3 < 0.5) — link label text should not be drawn
    triggerZoom({ k: 0.3, x: 0, y: 0 });
    const ctxLow = createCtxSpy();
    linkPainter(link, ctxLow, 1);
    expect(ctxLow.fillText).not.toHaveBeenCalled();
  });
});

describe("getCullingStats", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    resetForceGraphMockState();
  });

  it("returns disabled with no bounds when largeGraph is not enabled", () => {
    const canvas = createCanvas();
    canvas.setConfig({ width: 800, height: 600, largeGraph: { enabled: false } });
    canvas.setData(SIMPLE_DATA);

    const stats = canvas.twoD.getCullingStats();
    expect(stats.enabled).toBe(false);
    expect(stats.bounds).toBeNull();
    expect(stats.visibleNodes).toBe(3);
    expect(stats.totalNodes).toBe(3);
    expect(stats.visibleLinks).toBe(3);
    expect(stats.totalLinks).toBe(3);
  });

  it("returns correct visible counts when culling is active", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    // Node 0 at center (visible)
    data.nodes[0].x = 0;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;
    // Node 1 far offscreen (culled)
    data.nodes[1].x = -5000;
    data.nodes[1].y = -5000;
    data.nodes[1].size = 6;
    // Node 2 at center (visible)
    data.nodes[2].x = 50;
    data.nodes[2].y = 50;
    data.nodes[2].size = 6;

    triggerZoom({ k: 1, x: 0, y: 0 });

    const stats = canvas.twoD.getCullingStats();
    expect(stats.enabled).toBe(true);
    expect(stats.bounds).not.toBeNull();
    expect(stats.zoom).toBe(1);
    expect(stats.visibleNodes).toBe(2);
    expect(stats.totalNodes).toBe(3);
  });

  it.each([false, true])("excludes hidden nodes and links from visible counts when culling is %s", enabled => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { enabled, viewportPadding: 0 },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const data = canvas.getGraphData();
    for (const [index, node] of data.nodes.entries()) {
      Object.assign(node, { x: index * 10, y: 0, size: 6 });
    }
    data.nodes[2].visible = false;
    data.links[2].visible = false;
    triggerZoom({ k: 1, x: 0, y: 0 });

    const stats = canvas.twoD.getCullingStats();
    expect(stats.visibleNodes).toBe(2);
    expect(stats.visibleLinks).toBe(2);
    expect(stats.totalNodes).toBe(3);
    expect(stats.totalLinks).toBe(3);
  });

  it("counts nodes whose outside captions remain visible after their bodies are culled", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
      largeGraph: { viewportPadding: 0, skipLabelsAtLowZoom: false },
      twoD: {
        nodeStyle: { captionPosition: "left", captionGap: 60 },
      },
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);
    const nodes = canvas.getGraphData().nodes;
    Object.assign(nodes[0], { x: 450, y: 0, size: 6 });
    for (const node of nodes.slice(1)) Object.assign(node, { x: 5000, y: 5000, size: 6 });
    triggerZoom({ k: 1, x: 0, y: 0 });

    const ctx = createCtxSpy();
    instance.callbacks.nodeCanvasObject!(nodes[0], ctx);
    expect(ctx.fillText).toHaveBeenCalledWith("1", 383.5, 0);

    expect(canvas.twoD.getCullingStats().visibleNodes).toBe(1);
  });

  it("panning updates visible counts correctly", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    // All nodes at origin
    data.nodes[0].x = 0;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;
    data.nodes[1].x = 10;
    data.nodes[1].y = 10;
    data.nodes[1].size = 6;
    data.nodes[2].x = 20;
    data.nodes[2].y = 20;
    data.nodes[2].size = 6;

    // Centered on origin — all visible
    triggerZoom({ k: 1, x: 0, y: 0 });
    let stats = canvas.twoD.getCullingStats();
    expect(stats.visibleNodes).toBe(3);

    // Pan far away — none visible
    triggerZoom({ k: 1, x: 5000, y: 5000 });
    stats = canvas.twoD.getCullingStats();
    expect(stats.visibleNodes).toBe(0);
  });

  it("zooming in reduces visible area and culls distant nodes", () => {
    const canvas = createCanvas();
    canvas.setConfig({
      width: 800,
      height: 600,
    });
    canvas.setData(SIMPLE_DATA);

    const instance = getLastInstance();
    setupInstanceDimensions(instance);

    const data = canvas.getGraphData();
    data.nodes[0].x = 0;
    data.nodes[0].y = 0;
    data.nodes[0].size = 6;
    data.nodes[1].x = 300;
    data.nodes[1].y = 0;
    data.nodes[1].size = 6;
    data.nodes[2].x = -300;
    data.nodes[2].y = 0;
    data.nodes[2].size = 6;

    // At k=1, viewport half-width = 400 — all nodes within [-400, 400]
    triggerZoom({ k: 1, x: 0, y: 0 });
    let stats = canvas.twoD.getCullingStats();
    expect(stats.visibleNodes).toBe(3);

    // At k=2, viewport half-width = 200 — nodes at ±300 are outside [-200, 200]
    triggerZoom({ k: 2, x: 0, y: 0 });
    stats = canvas.twoD.getCullingStats();
    expect(stats.visibleNodes).toBe(1);
    expect(stats.zoom).toBe(2);
  });
});
