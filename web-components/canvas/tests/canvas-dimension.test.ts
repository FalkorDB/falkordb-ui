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

import { Box3, BoxGeometry, DoubleSide, Group, InstancedMesh, Line, LineBasicMaterial, LineSegments, Matrix4, MOUSE, Mesh, MeshBasicMaterial, Object3D, OrthographicCamera, PerspectiveCamera, QuadraticBezierCurve3, Raycaster, ShaderMaterial, SphereGeometry, Sprite, Vector2, Vector3, type BufferGeometry, type MeshLambertMaterial, type SpriteMaterial, type WebGLRenderer } from "three";
import { TrackballControls } from "three/examples/jsm/controls/TrackballControls.js";
import { LinkShaft } from "../src/link-shaft";
import "../src/canvas";
import type { CanvasConfig, CanvasTestElement, GraphNode, GraphLink } from "./test-types";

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
});

afterEach(() => {
  document.body.innerHTML = "";
  resetForceGraphMockState();
  resetForceGraph3DMockState();
});

const DATA = {
  nodes: [
    { id: 1, labels: ["A"], visible: true, color: "#ff0000", data: { name: "n1" } },
    { id: 2, labels: ["B"], visible: true, color: "#00ff00", data: { name: "n2" } },
  ],
  links: [
    { id: 10, relationship: "REL", source: 1, target: 2, visible: true, color: "#888888", data: {} },
  ],
};

function createCanvas(): CanvasTestElement {
  const canvas = document.createElement("falkordb-canvas") as CanvasTestElement;
  document.body.appendChild(canvas);
  return canvas;
}

function last3D(): MockForceGraph3DInstance {
  return forceGraph3DMockState.lastInstance!;
}

function dispatchPointer(
  target: EventTarget,
  type: string,
  options: { button?: number; clientX?: number; clientY?: number; pointerId?: number } = {},
) {
  const { pointerId = 1, ...mouseOptions } = options;
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...mouseOptions });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  target.dispatchEvent(event);
}

function finish3DLayout(graph = last3D()) {
  (graph.callback("onEngineStop") as () => void)();
}

function linkLabelFactory() {
  const factory = last3D().props.get("linkThreeObject") as (link: GraphLink) => LinkShaft;
  return (link: GraphLink) => factory(link).label as Sprite;
}

async function canvasIn3D(): Promise<CanvasTestElement> {
  const canvas = createCanvas();
  canvas.setData(structuredClone(DATA));
  await canvas.setDimension("3d");
  return canvas;
}

function setThreeDConfig(canvas: CanvasTestElement, config: NonNullable<CanvasConfig["threeD"]>) {
  canvas.setConfig({ threeD: config });
}

describe("dimension", () => {
  it("aims the mock camera at a changed controls target", async () => {
    await canvasIn3D();
    const graph = last3D();
    graph.cameraPosition({ x: 0, y: 0, z: 100 }, { x: 25, y: 0, z: 0 }, 0);

    const direction = graph.camera().getWorldDirection(new Vector3());
    expect(direction.x).toBeGreaterThan(0);
    expect(direction.z).toBeLessThan(0);
  });

  it("keeps left-drag rotation and enables right-drag panning", async () => {
    await canvasIn3D();
    expect(last3D().controlsState).toMatchObject({
      noPan: false, noRotate: false, noZoom: false,
      mouseButtons: { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN },
    });
  });

  it("keeps stable mode namespaces and rejects operations for the inactive renderer", async () => {
    const canvas = createCanvas();
    canvas.setData(DATA);
    const api = canvas as unknown as {
      twoD: { getGraph(): unknown };
      threeD: { getGraph(): unknown };
    };
    const twoD = api.twoD;
    const threeD = api.threeD;

    expect(twoD.getGraph()).toBe(forceGraphMockState.lastInstance);
    expect(() => threeD.getGraph()).toThrow(/3D.*not active.*2D/i);

    const switchTo3D = canvas.setDimension("3d");
    expect(() => twoD.getGraph()).not.toThrow();
    await switchTo3D;

    expect(api.twoD).toBe(twoD);
    expect(api.threeD).toBe(threeD);
    expect(() => twoD.getGraph()).toThrow(/2D.*not active.*3D/i);
    expect(threeD.getGraph()).toBe(last3D());

    await canvas.setDimension("2d");
    expect(api.twoD).toBe(twoD);
    expect(api.threeD).toBe(threeD);
    expect(twoD.getGraph()).toBe(forceGraphMockState.lastInstance);
  });

  it("defaults to 2D without loading the 3D renderer", () => {
    const canvas = createCanvas();
    canvas.setData(DATA);

    expect(canvas.getDimension()).toBe("2d");
    expect(forceGraphMockState.instances).toHaveLength(1);
    expect(forceGraph3DMockState.instances).toHaveLength(0);
  });

  it("swaps the 2D renderer for a 3D one with the same data", async () => {
    const onDimensionChange = vi.fn();
    const canvas = createCanvas();
    canvas.setConfig({ eventHandlers: { onDimensionChange } });
    canvas.setData(DATA);
    const graph2D = forceGraphMockState.lastInstance!;

    await canvas.setDimension("3d");

    expect(canvas.getDimension()).toBe("3d");
    expect(graph2D.destroyed).toBe(true);
    expect(forceGraph3DMockState.instances).toHaveLength(1);
    expect(() => canvas.twoD.getGraph()).toThrow(/2D renderer is not active.*3D/i);
    expect(onDimensionChange).toHaveBeenCalledWith("3d");

    const shown = last3D().data.nodes as GraphNode[];
    expect(shown.map((n) => n.id)).toEqual([1, 2]);
    // 2D positions would flatten the 3D layout, so it starts from scratch.
    expect(shown.every((n) => n.x === undefined && n.fx === undefined)).toBe(true);

    // Only the 3D canvas is left in the shadow DOM.
    expect(canvas.shadowRoot!.querySelectorAll("canvas")).toHaveLength(1);
  });

  it("switches back to a fresh 2D renderer and drops depth", async () => {
    const canvas = await canvasIn3D();
    const graph3D = last3D();
    for (const node of canvas.getGraphData().nodes as Array<GraphNode & { z?: number }>) node.z = 5;

    await canvas.setDimension("2d");

    expect(graph3D.destroyed).toBe(true);
    expect(forceGraphMockState.instances).toHaveLength(2);
    expect(canvas.twoD.getGraph()).toBe(forceGraphMockState.lastInstance);
    const nodes = canvas.getGraphData().nodes as Array<GraphNode & { z?: number }>;
    expect(nodes.every((n) => n.z === undefined)).toBe(true);
  });

  it("does nothing when asked for the dimension already shown", async () => {
    const onDimensionChange = vi.fn();
    const canvas = createCanvas();
    canvas.setConfig({ eventHandlers: { onDimensionChange } });
    canvas.setData(DATA);

    await canvas.setDimension("2d");

    expect(forceGraphMockState.instances).toHaveLength(1);
    expect(onDimensionChange).not.toHaveBeenCalled();
  });

  it("drops a 3D switch overtaken by a switch back to 2D", async () => {
    const canvas = createCanvas();
    canvas.setData(DATA);

    const toThree = canvas.setDimension("3d");
    const toTwo = canvas.setDimension("2d");
    await Promise.all([toThree, toTwo]);

    expect(canvas.getDimension()).toBe("2d");
    expect(forceGraph3DMockState.instances).toHaveLength(0);
    expect(forceGraphMockState.lastInstance!.destroyed).toBe(false);
  });

  it("can be chosen through setConfig", async () => {
    const onDimensionChange = vi.fn();
    const canvas = createCanvas();
    canvas.setData(DATA);

    canvas.setConfig({ dimension: "3d", eventHandlers: { onDimensionChange } });
    await vi.waitFor(() => expect(onDimensionChange).toHaveBeenCalledWith("3d"));

    expect(forceGraph3DMockState.instances).toHaveLength(1);
  });

  it("falls back to 2D when the 3D view cannot start", async () => {
    const canvas = createCanvas();
    canvas.setData(DATA);
    forceGraph3DMockState.failNext = true;

    const onDimensionChange = vi.fn();
    canvas.setConfig({ eventHandlers: { onDimensionChange } });

    await expect(canvas.setDimension("3d")).rejects.toThrow("WebGL");
    expect(onDimensionChange).toHaveBeenCalledWith("2d");

    // The 2D view was already taken down; a fresh one is put back.
    expect(canvas.getDimension()).toBe("2d");
    expect(canvas.twoD.getGraph()).toBe(forceGraphMockState.lastInstance);
    expect(forceGraphMockState.instances).toHaveLength(2);
  });

  it("falls back to a 2D view when a first render into 3D cannot start", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    forceGraph3DMockState.failNext = true;
    const canvas = document.createElement("falkordb-canvas") as CanvasTestElement;
    await canvas.setDimension("3d");

    document.body.appendChild(canvas);

    await vi.waitFor(() => expect(canvas.twoD.getGraph()).toBeDefined());
    expect(canvas.getDimension()).toBe("2d");
  });

  it("mounts a fresh 3D view when a 3D canvas is moved in the page", async () => {
    const canvas = await canvasIn3D();
    const first = last3D();

    canvas.remove();
    document.body.appendChild(canvas);

    await vi.waitFor(() => expect(forceGraph3DMockState.instances).toHaveLength(2));
    expect(first.destroyed).toBe(true);
    expect(last3D()).not.toBe(first);
    // The old full-height container is gone, so the new view is not pushed below it.
    expect(canvas.shadowRoot!.children).toHaveLength(2);
    expect(canvas.shadowRoot!.querySelectorAll("canvas")).toHaveLength(1);
  });

  it("still reports the viewport it was left at once disconnected", () => {
    const canvas = createCanvas();
    canvas.setData(DATA);
    canvas.twoD.setViewport({ zoom: 2.5, centerX: 10, centerY: -4 });

    // Hosts save the view while unmounting, after the element has left the page.
    canvas.remove();

    expect(canvas.twoD.getViewport()).toEqual({ zoom: 2.5, centerX: 10, centerY: -4 });
    // Each read is its own snapshot.
    canvas.twoD.getViewport()!.zoom = 99;
    expect(canvas.twoD.getViewport()!.zoom).toBe(2.5);

    // Back on the page, it reports the live view again.
    document.body.appendChild(canvas);
    expect(canvas.twoD.getViewport()).toEqual({ zoom: 2.5, centerX: 10, centerY: -4 });
  });

  it("cancels a pending 2D fit when the canvas is disconnected", () => {
    vi.useFakeTimers();
    try {
      const canvas = createCanvas();
      canvas.setData(DATA);
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      canvas.remove();

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports no viewport once disconnected from 3D", async () => {
    const canvas = await canvasIn3D();

    canvas.remove();

    expect(() => canvas.twoD.getViewport()).toThrow(/2D renderer is not active/i);
  });

  it("renders a 2D canvas moved in the page afresh, in one container", () => {
    const canvas = createCanvas();
    canvas.setData(DATA);
    const first = forceGraphMockState.lastInstance!;

    canvas.remove();
    document.body.appendChild(canvas);

    expect(first.destroyed).toBe(true);
    expect(canvas.twoD.getGraph()).not.toBe(first);
    expect(canvas.shadowRoot!.children).toHaveLength(2);
  });

  it("mounts in 3D when chosen before the element is connected", async () => {
    const canvas = document.createElement("falkordb-canvas") as CanvasTestElement;
    await canvas.setDimension("3d");
    expect(forceGraph3DMockState.instances).toHaveLength(0);

    document.body.appendChild(canvas);
    await vi.waitFor(() => expect(forceGraph3DMockState.instances).toHaveLength(1));
    expect(forceGraphMockState.instances).toHaveLength(0);
  });
});

describe("3D background panning", () => {
  it.each([
    { width: 800, height: 600, distance: 1000, up: { x: 0, y: 1, z: 0 }, dx: 12, dy: -9 },
    { width: 640, height: 480, distance: 250, up: { x: 0, y: 1, z: 0 }, dx: -8, dy: 6 },
    { width: 900, height: 500, distance: 500, up: { x: 1, y: 0, z: 0 }, dx: 13, dy: 7 },
  ])("moves the target point by the pointer delta ($width x $height, distance $distance)", async ({
    width, height, distance, up, dx, dy,
  }) => {
    const canvas = await canvasIn3D();
    canvas.setWidth(width);
    canvas.setHeight(height);
    const graph = last3D();
    graph.cameraObject.up.set(up.x, up.y, up.z);
    graph.simulateDrag({ x: 0, y: 0, z: distance }, { x: 0, y: 0, z: 0 });

    const target = new Vector3(0, 0, 0);
    const before = target.clone().project(graph.camera());
    const beforePixel = { x: (before.x + 1) * width / 2, y: (1 - before.y) * height / 2 };
    dispatchPointer(graph.container, "pointerdown", { button: 2, clientX: 100, clientY: 100 });
    expect(graph.controlsState.mouseButtons.RIGHT).toBe(null);
    dispatchPointer(window, "pointermove", { clientX: 100 + dx, clientY: 100 + dy });
    dispatchPointer(window, "pointerup");

    const after = target.clone().project(graph.camera());
    const afterPixel = { x: (after.x + 1) * width / 2, y: (1 - after.y) * height / 2 };
    expect(afterPixel.x - beforePixel.x).toBeCloseTo(dx, 4);
    expect(afterPixel.y - beforePixel.y).toBeCloseTo(dy, 4);
    expect(graph.controlsState.noPan).toBe(false);
    expect(graph.controlsState.mouseButtons.RIGHT).toBe(MOUSE.PAN);
  });

  it("does not pan when a right drag starts over a graph node", async () => {
    const canvas = await canvasIn3D();
    const graph = last3D();
    const node = canvas.getGraphData().nodes[0];
    graph.callback("onNodeHover")(node);
    graph.simulateDrag({ x: 0, y: 0, z: 500 }, { x: 0, y: 0, z: 0 });
    const start = graph.cameraPosition();

    dispatchPointer(graph.container, "pointerdown", { button: 2, clientX: 100, clientY: 100 });
    dispatchPointer(window, "pointermove", { clientX: 120, clientY: 100 });
    dispatchPointer(window, "pointerup");

    expect(graph.cameraPosition()).toEqual(start);
    expect(graph.controlsState.noPan).toBe(false);
  });

  it("does not pan when navigation controls are disabled", async () => {
    await canvasIn3D();
    const graph = last3D();
    graph.simulateDrag({ x: 0, y: 0, z: 500 }, { x: 0, y: 0, z: 0 });
    graph.enableNavigationControls(false);
    const start = graph.cameraPosition();

    dispatchPointer(graph.container, "pointerdown", { button: 2, clientX: 100, clientY: 100 });
    dispatchPointer(window, "pointermove", { clientX: 120, clientY: 100 });
    dispatchPointer(window, "pointerup");

    expect(graph.cameraPosition()).toEqual(start);
  });

  it("does not pan when TrackballControls.noPan is enabled", async () => {
    await canvasIn3D();
    const graph = last3D();
    graph.simulateDrag({ x: 0, y: 0, z: 500 }, { x: 0, y: 0, z: 0 });
    graph.controlsState.noPan = true;
    const start = graph.cameraPosition();

    dispatchPointer(graph.container, "pointerdown", { button: 2, clientX: 100, clientY: 100 });
    dispatchPointer(window, "pointermove", { clientX: 120, clientY: 100 });
    dispatchPointer(window, "pointerup");

    expect(graph.cameraPosition()).toEqual(start);
  });

  it.each(["pointerup", "pointercancel"])("stops panning after %s", async (endEvent) => {
    await canvasIn3D();
    const graph = last3D();
    graph.simulateDrag({ x: 0, y: 0, z: 500 }, { x: 0, y: 0, z: 0 });
    const start = graph.cameraPosition();

    dispatchPointer(graph.container, "pointerdown", { button: 2, clientX: 100, clientY: 100 });
    dispatchPointer(window, "pointermove", { clientX: 110, clientY: 100 });
    const afterFirstMove = graph.cameraPosition();
    expect(afterFirstMove).not.toEqual(start);

    dispatchPointer(window, endEvent);
    dispatchPointer(window, "pointermove", { clientX: 130, clientY: 100 });
    expect(graph.cameraPosition()).toEqual(afterFirstMove);
    expect(graph.controlsState.noPan).toBe(false);
    expect(graph.controlsState.mouseButtons.RIGHT).toBe(MOUSE.PAN);
  });
});

describe("2D viewport state", () => {
  it("survives dimension switches", async () => {
    const canvas = createCanvas();
    canvas.setData(DATA);
    const state = { zoom: 2.5, centerX: 10, centerY: -4 };
    canvas.twoD.setViewport(state);

    await canvas.setDimension("3d");
    await canvas.setDimension("2d");

    expect(canvas.twoD.getViewport()).toEqual(state);
  });

  it("does not restore a saved viewport after a full data replacement in 3D", async () => {
    const canvas = createCanvas();
    canvas.setData(structuredClone(DATA));
    const savedViewport = { zoom: 2.5, centerX: 10, centerY: -4 };
    canvas.twoD.setViewport(savedViewport);

    await canvas.setDimension("3d");
    canvas.setData({
      nodes: [{ id: 3, labels: ["C"], visible: true, color: "#0000ff", data: {} }],
      links: [],
    });
    await canvas.setDimension("2d");

    expect(canvas.twoD.getViewport()).not.toEqual(savedViewport);
  });

  it("keeps a restored viewport after a pending fit", () => {
    vi.useFakeTimers();
    try {
      const canvas = createCanvas();
      canvas.setData(DATA);
      const state = { zoom: 2.5, centerX: 10, centerY: -4 };

      canvas.twoD.setViewport(state);
      vi.advanceTimersByTime(100);

      expect(canvas.twoD.getViewport()).toEqual(state);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("3D camera state", () => {
  it("round-trips position, target, and camera up", async () => {
    const canvas = await canvasIn3D();
    const graph = last3D();
    const state = {
      position: { x: 120, y: -80, z: 450 },
      target: { x: 12, y: 34, z: -5 },
      up: { x: 0.2, y: 0.9, z: 0.3 },
    };
    const setUp = vi.spyOn(graph.camera().up, "set");
    const cameraPosition = vi.spyOn(graph, "cameraPosition");

    canvas.threeD.setCameraState(state);

    expect(setUp.mock.invocationCallOrder[0]).toBeLessThan(cameraPosition.mock.invocationCallOrder[0]);
    expect(canvas.threeD.getCameraState()).toEqual(state);
    const snapshot = canvas.threeD.getCameraState();
    snapshot.position.x = 999;
    expect(canvas.threeD.getCameraState()).toEqual(state);
  });

  it("restores the camera target when navigation controls are disabled", async () => {
    const canvas = await canvasIn3D();
    const graph = last3D();
    graph.enableNavigationControls(false);
    const state = {
      position: { x: 120, y: -80, z: 450 },
      target: { x: 12, y: 34, z: -5 },
      up: { x: 0, y: 1, z: 0 },
    };

    canvas.threeD.setCameraState(state);

    expect(canvas.threeD.getCameraState()).toEqual(state);
  });

  it("clears pending TrackballControls motion before restoring a camera", async () => {
    const canvas = await canvasIn3D();
    const graph = last3D();
    const controls = new TrackballControls(graph.cameraObject);
    graph.controlsState = controls as unknown as typeof graph.controlsState;
    const motion = controls as unknown as {
      state: number;
      keyState: number;
      _movePrev: Vector2;
      _moveCurr: Vector2;
      _zoomStart: Vector2;
      _zoomEnd: Vector2;
      _panStart: Vector2;
      _panEnd: Vector2;
      _lastAngle: number;
      _lastAxis: Vector3;
      _lastRollAngle: number;
      _touchRollAngle: number;
      _touchRollPointerIds: string;
    };
    motion.state = 0;
    motion.keyState = 2;
    motion._movePrev.set(0, 0);
    motion._moveCurr.set(0.2, 0.1);
    motion._zoomStart.set(0, 0);
    motion._zoomEnd.set(0, 0.1);
    motion._panStart.set(0, 0);
    motion._panEnd.set(0.1, 0);
    motion._lastAngle = 0.25;
    motion._lastAxis.set(0, 1, 0);
    motion._lastRollAngle = 0.1;
    motion._touchRollAngle = 0.3;
    motion._touchRollPointerIds = "1,2";
    const state = {
      position: { x: 120, y: -80, z: 450 },
      target: { x: 12, y: 34, z: -5 },
      up: { x: 0.2, y: 0.9, z: 0.3 },
    };

    canvas.threeD.setCameraState(state);

    expect(motion.state).toBe(-1);
    expect(motion.keyState).toBe(-1);
    expect(motion._movePrev).toEqual(motion._moveCurr);
    expect(motion._zoomStart).toEqual(motion._zoomEnd);
    expect(motion._panStart).toEqual(motion._panEnd);
    expect(motion._lastAngle).toBe(0);
    expect(motion._lastRollAngle).toBe(0);
    expect(motion._touchRollAngle).toBe(0);
    expect(motion._touchRollPointerIds).toBe("");
    expect(canvas.threeD.getCameraState()).toEqual(state);
  });

  it("keeps an explicit camera restore after the initial pending fit completes", async () => {
    const canvas = await canvasIn3D();
    const nodes = canvas.getGraphData().nodes;
    Object.assign(nodes[0], { x: 0, y: 0, z: 0 });
    Object.assign(nodes[1], { x: 200, y: 100, z: 50 });
    const state = {
      position: { x: 900, y: -300, z: 700 },
      target: { x: 20, y: 30, z: 40 },
      up: { x: 0.1, y: 0.8, z: 0.2 },
    };

    canvas.threeD.setCameraState(state);
    last3D().callback("onEngineStop")();

    expect(canvas.threeD.getCameraState()).toEqual(state);
  });

  it("cancels a pending 2D fit when switching to and restoring a 3D camera", async () => {
    vi.useFakeTimers();
    try {
      const canvas = createCanvas();
      canvas.setData(DATA);
      await canvas.setDimension("3d");
      const state = {
        position: { x: 900, y: -300, z: 700 },
        target: { x: 20, y: 30, z: 40 },
        up: { x: 0.1, y: 0.8, z: 0.2 },
      };

      canvas.threeD.setCameraState(state);
      vi.advanceTimersByTime(100);

      expect(canvas.threeD.getCameraState()).toEqual(state);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes frustum visibility after restoring the camera", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { x: 10000, y: 0, z: 0 });
    const factory = last3D().props.get("nodeThreeObject") as (current: GraphNode) => Group;
    const group = factory(node);
    group.position.set(10000, 0, 0);
    last3D().scene().add(group);

    expect(group.visible).toBe(false);

    canvas.threeD.setCameraState({
      position: { x: 10000, y: 0, z: 1000 },
      target: { x: 10000, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    });

    expect(group.visible).toBe(true);
    expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(1);
  });

  it("refreshes frustum visibility when only the camera target changes", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { x: 10000, y: 0, z: 0 });
    const factory = last3D().props.get("nodeThreeObject") as (current: GraphNode) => Group;
    const group = factory(node);
    group.position.set(10000, 0, 0);
    last3D().scene().add(group);

    expect(group.visible).toBe(false);

    canvas.threeD.setCameraState({
      position: { x: 0, y: 0, z: 1000 },
      target: { x: 10000, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    });

    expect(group.visible).toBe(true);
    expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(1);
  });

  it("preserves camera state across dimension switches and reconnects", async () => {
    const canvas = await canvasIn3D();
    const state = {
      position: { x: 20, y: 30, z: 400 },
      target: { x: 1, y: 2, z: 3 },
      up: { x: 0, y: 0, z: -1 },
    };
    canvas.threeD.setCameraState(state);

    await canvas.setDimension("2d");
    await canvas.setDimension("3d");
    expect(canvas.threeD.getCameraState()).toEqual(state);

    canvas.remove();
    expect(canvas.threeD.getCameraState()).toEqual(state);
    document.body.appendChild(canvas);
    await vi.waitFor(() => expect(forceGraph3DMockState.instances).toHaveLength(3));
    expect(canvas.threeD.getCameraState()).toEqual(state);
  });

  it("does not restore a saved camera after a full data replacement in 2D", async () => {
    const canvas = await canvasIn3D();
    const savedCamera = {
      position: { x: 20, y: 30, z: 400 },
      target: { x: 1, y: 2, z: 3 },
      up: { x: 0, y: 0, z: -1 },
    };
    canvas.threeD.setCameraState(savedCamera);
    await canvas.setDimension("2d");

    canvas.setData({
      nodes: [{ id: 3, labels: ["C"], visible: true, color: "#0000ff", data: {} }],
      links: [],
    });
    await canvas.setDimension("3d");

    expect(canvas.threeD.getCameraState()).not.toEqual(savedCamera);
  });

  it("rejects camera operations outside the active 3D renderer", () => {
    const canvas = createCanvas();
    const state = {
      position: { x: 0, y: 0, z: 1 },
      target: { x: 0, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    };

    expect(() => canvas.threeD.getCameraState()).toThrow(/3D.*not active.*2D/i);
    expect(() => canvas.threeD.setCameraState(state)).toThrow(/3D.*not active.*2D/i);
  });
});

describe("3D rendering", () => {
  it("spaces linked nodes by their sizes plus the configured link distance", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ layoutOptions: { force: { linkDistance: 30 } } });

    const distance = last3D().linkForce.distanceAccessor as (link: GraphLink) => number;
    const link = canvas.getGraphData().links[0];

    expect(distance(link)).toBe(link.source.size + link.target.size + 60);
  });

  it("hands new data to the 3D renderer instead of creating a 2D one", async () => {
    const canvas = await canvasIn3D();

    canvas.setData({ nodes: [DATA.nodes[0]], links: [] });

    expect(forceGraphMockState.instances).toHaveLength(1);
    expect((last3D().data.nodes as GraphNode[]).map((n) => n.id)).toEqual([1]);
  });

  it("keeps the positions of nodes that stay on an incremental update", async () => {
    const canvas = await canvasIn3D();
    const kept = canvas.getGraphData().nodes[0] as GraphNode & { z?: number };
    Object.assign(kept, { x: 1, y: 2, z: 3 });

    canvas.setGraphData({
      nodes: [...DATA.nodes, { id: 3, labels: ["C"], visible: true, color: "#0000ff", data: {} }],
      links: DATA.links,
    });

    const shown = last3D().data.nodes as Array<GraphNode & { z?: number }>;
    expect(shown).toHaveLength(3);
    expect(shown.find((n) => n.id === 1)).toMatchObject({ x: 1, y: 2, z: 3 });
  });

  /** A root (1) with two children (2, 3); 2 has a child (4) and 3 has two (5, 6). */
  async function hierarchyIn3D(): Promise<CanvasTestElement> {
    const canvas = createCanvas();
    const link = (id: number, source: number, target: number) =>
      ({ id, relationship: "R", source, target, visible: true, color: "#888888", data: {} });
    canvas.setData({
      nodes: [1, 2, 3, 4, 5, 6].map((id) => ({ id, labels: ["A"], visible: true, color: "#ff0000", data: {} })),
      links: [link(10, 1, 2), link(11, 1, 3), link(12, 2, 4), link(13, 3, 5), link(14, 3, 6)],
    });
    await canvas.setDimension("3d");
    return canvas;
  }

  const LEVELS = [[1], [2, 3], [4, 5, 6]];

  function positions(canvas: CanvasTestElement) {
    const nodes = canvas.getGraphData().nodes as Array<GraphNode & { z?: number; fz?: number }>;
    return (id: number) => nodes.find((n) => n.id === id)!;
  }

  /** No two nodes closer, face-on, than the sum of their radii. */
  function expectNoOverlapFaceOn(canvas: CanvasTestElement) {
    const nodes = canvas.getGraphData().nodes;
    for (const a of nodes) {
      for (const b of nodes) {
        if (a.id >= b.id) continue;
        expect(Math.hypot(a.x! - b.x!, a.y! - b.y!)).toBeGreaterThanOrEqual(a.size + b.size);
      }
    }
  }

  it("places a tree as in 2D, a level further back per step down", async () => {
    const canvas = await hierarchyIn3D();

    canvas.setLayout("tree");

    // Not the library's DAG mode, which spreads each level with forces.
    expect(last3D().props.get("dagMode")).toBeUndefined();
    const node = positions(canvas);
    expectNoOverlapFaceOn(canvas);
    // Top-down: the root on top, then each level lower — and further back.
    LEVELS.forEach((level, depth) => {
      for (const id of level) {
        expect(node(id).y).toBeCloseTo(node(1).y! - depth * (node(1).y! - node(2).y!));
        expect(node(id).z).toBeCloseTo(node(1).z! - depth * (node(1).z! - node(2).z!));
      }
    });
    expect(node(2).z).toBeLessThan(node(1).z!);
    expect(node(4).z).toBeLessThan(node(2).z!);
    // Side-on, each level is one point: its nodes share height and depth.
    for (const level of LEVELS) {
      const points = new Set(level.map((id) => `${node(id).y!.toFixed(3)},${node(id).z!.toFixed(3)}`));
      expect(points.size).toBe(1);
    }
    // Pinned, so the simulation leaves the layout alone, and nothing to warm up.
    for (const n of canvas.getGraphData().nodes as Array<GraphNode & { z?: number; fz?: number }>) {
      expect([n.fx, n.fy, n.fz]).toEqual([n.x, n.y, n.z]);
    }
    expect(last3D().props.get("warmupTicks")).toBe(0);
  });

  it("steps a left-to-right tree back by level too", async () => {
    const canvas = await hierarchyIn3D();

    canvas.setLayoutOptions({ tree: { direction: "lr" } });
    canvas.setLayout("tree");

    const node = positions(canvas);
    expect(node(2).x).toBeGreaterThan(node(1).x!);
    expect(node(2).z).toBeLessThan(node(1).z!);
    expect(node(4).z).toBeLessThan(node(2).z!);
    expect(node(4).z).toBeCloseTo(node(5).z!);
  });

  it("places radial rings as in 2D, a level further back per ring from the root", async () => {
    const canvas = await hierarchyIn3D();

    canvas.setLayout("radial");

    const node = positions(canvas);
    const ring = (id: number) => Math.hypot(node(id).x!, node(id).y!);
    expectNoOverlapFaceOn(canvas);
    // Outward: the root in the middle and nearest; each ring wider and a level back.
    expect(ring(1)).toBeCloseTo(0);
    expect(node(1).z).toBeCloseTo(0);
    LEVELS.forEach((level, depth) => {
      for (const id of level) expect(node(id).z).toBeCloseTo(-depth * 80);
    });
    expect(ring(4)).toBeGreaterThan(ring(2));

    // Inward: the root is the outer ring, and still the nearest level.
    canvas.setLayoutOptions({ radial: { direction: "in" } });
    canvas.setLayout("radial");
    expect(ring(1)).toBeGreaterThan(ring(4));
    LEVELS.forEach((level, depth) => {
      for (const id of level) expect(node(id).z).toBeCloseTo(-depth * 80);
    });
  });

  it("settles the layout up front unless animation is on", async () => {
    const canvas = await canvasIn3D();
    expect(last3D().props.get("cooldownTicks")).toBe(0);
    expect(last3D().props.get("warmupTicks")).toBeGreaterThan(0);

    canvas.setAnimation(true);
    expect(last3D().props.get("cooldownTicks")).toBe(Infinity);

    canvas.setPinOnDragEnd(true);
    expect(last3D().props.get("cooldownTicks")).toBe(0);
  });

  it("restyles in place on config changes rather than recreating objects", async () => {
    const canvas = await canvasIn3D();
    const factorySets = last3D().callsTo("nodeThreeObject").length;
    const widthSets = last3D().callsTo("linkWidth").length;

    canvas.setConfig({ dimmed: true, isNodeDimmed: () => true, isLinkDimmed: () => true });

    expect(last3D().callsTo("nodeThreeObject")).toHaveLength(factorySets);
    expect(last3D().callsTo("linkWidth")).toHaveLength(widthSets);

    // A dimmed link is blended towards the background.
    const linkColor = last3D().props.get("linkColor") as (link: GraphLink) => string;
    const link = canvas.getGraphData().links[0];
    expect(linkColor(link)).not.toBe(link.color);
  });

  it("re-sets link widths only when the link selection changes", async () => {
    const canvas = await canvasIn3D();
    const widthSets = last3D().callsTo("linkWidth").length;

    canvas.setConfig({ isLinkSelected: (link) => link.id === 10 });
    expect(last3D().callsTo("linkWidth")).toHaveLength(widthSets + 1);

    canvas.setConfig({ isLinkSelected: (link) => link.id === 10 });
    expect(last3D().callsTo("linkWidth")).toHaveLength(widthSets + 1);

    const linkWidth = last3D().props.get("linkWidth") as (link: GraphLink) => number;
    expect(linkWidth(canvas.getGraphData().links[0])).toBeGreaterThan(0);
  });

  it("forwards pointer events to the configured handlers", async () => {
    const onNodeClick = vi.fn();
    const onBackgroundClick = vi.fn();
    const canvas = await canvasIn3D();
    canvas.setConfig({ eventHandlers: { onNodeClick, onBackgroundClick } });

    const node = canvas.getGraphData().nodes[0];
    const event = new MouseEvent("click");
    last3D().callback("onNodeClick")(node, event);
    last3D().callback("onBackgroundClick")(event);

    expect(onNodeClick).toHaveBeenCalledWith(node, event);
    expect(onBackgroundClick).toHaveBeenCalledWith(event);
  });

  it("pins a dragged node in place when pinning is on", async () => {
    const onNodeDragEnd = vi.fn();
    const canvas = await canvasIn3D();
    canvas.setConfig({ eventHandlers: { onNodeDragEnd } });
    canvas.setPinOnDragEnd(true);

    const node = canvas.getGraphData().nodes[0] as GraphNode & { z?: number; fz?: number };
    Object.assign(node, { x: 4, y: 5, z: 6 });
    delete node.fx;
    delete node.fy;
    delete node.fz;
    last3D().callback("onNodeDragEnd")(node, { x: 0, y: 0, z: 0 });

    expect(node).toMatchObject({ fx: 4, fy: 5, fz: 6 });
    expect(onNodeDragEnd).toHaveBeenCalledWith(node);
  });

  it("restores a previously pinned node after dragging when pinning is on", async () => {
    const onNodeDragEnd = vi.fn();
    const canvas = await canvasIn3D();
    canvas.setConfig({ eventHandlers: { onNodeDragEnd } });
    canvas.setPinOnDragEnd(true);

    const node = canvas.getGraphData().nodes[0] as GraphNode & {
      x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number;
    };
    Object.assign(node, { x: 4, y: 5, z: 6, fx: 4, fy: 5, fz: 6 });
    Object.assign(node, { x: 10, y: 14, z: 18, fx: 10, fy: 14, fz: 18 });
    last3D().callback("onNodeDragEnd")(node, { x: -6, y: -9, z: -12 });

    expect(node).toMatchObject({ x: 4, y: 5, z: 6, fx: 4, fy: 5, fz: 6 });
    expect(onNodeDragEnd).toHaveBeenCalledWith(node);
  });

  it("keeps an already-pinned node at its drop position when pinning is off", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0] as GraphNode & {
      x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number;
    };
    Object.assign(node, { x: 4, y: 5, z: 6, fx: 4, fy: 5, fz: 6 });
    Object.assign(node, { x: 10, y: 14, z: 18, fx: 10, fy: 14, fz: 18 });
    last3D().callback("onNodeDragEnd")(node, { x: -6, y: -9, z: -12 });

    expect(node).toMatchObject({ x: 10, y: 14, z: 18, fx: 10, fy: 14, fz: 18 });
  });

  it("treats a partially fixed node as unpinned and pins it at the drop point", async () => {
    const canvas = await canvasIn3D();
    canvas.setPinOnDragEnd(true);

    const node = canvas.getGraphData().nodes[0] as GraphNode & {
      x?: number; y?: number; z?: number; fx?: number; fy?: number; fz?: number;
    };
    Object.assign(node, { x: 4, y: 5, z: 6, fx: 4 });
    Object.assign(node, { x: 10, y: 14, z: 18, fx: 10 });
    delete node.fy;
    delete node.fz;
    expect([node.fx, node.fy, node.fz]).toEqual([10, undefined, undefined]);
    last3D().callback("onNodeDragEnd")(node, { x: -6, y: -9, z: -12 });

    expect(node).toMatchObject({ x: 10, y: 14, z: 18, fx: 10, fy: 14, fz: 18 });
  });

  it("expresses camera distance as a zoom factor", async () => {
    const canvas = await canvasIn3D();

    canvas.zoom(2);
    const zoomed = canvas.getZoom();
    expect(zoomed).toBeCloseTo(2);

    canvas.zoom(zoomed * 0.5);
    expect(canvas.getZoom()).toBeCloseTo(1);
  });

  it("moves what the camera looks at on centerAt, keeping its distance", async () => {
    const canvas = await canvasIn3D();
    const before = canvas.getZoom();

    canvas.centerAt(30, 40);

    expect(last3D().controlsState.target).toEqual({ x: 30, y: 40, z: 0 });
    expect(canvas.getZoom()).toBeCloseTo(before);
  });

  it("frames the visible nodes on zoomToFit, from their positions", async () => {
    const canvas = await canvasIn3D();
    last3D().callback("onEngineStop")();
    last3D().width(900);
    last3D().height(600);
    const [a, b] = canvas.getGraphData().nodes as Array<GraphNode & { z?: number }>;
    Object.assign(a, { x: -100, y: 0, z: 0 });
    Object.assign(b, { x: 100, y: 0, z: 0 });

    canvas.zoomToFit();

    expect(last3D().controlsState.target).toEqual({ x: 0, y: 0, z: 0 });
    const camera = last3D().cameraPos;
    const distance = Math.hypot(camera.x, camera.y, camera.z);
    // Far enough back for both nodes to be in view, not just their middle.
    expect(distance).toBeGreaterThan(100 / Math.tan((20 * Math.PI) / 180));

    // A hidden node is left out of the frame.
    b.visible = false;
    canvas.zoomToFit();
    expect(last3D().controlsState.target).toEqual({ x: -100, y: 0, z: 0 });
  });

  it("frames a new layout only once the library has applied it", async () => {
    const canvas = await canvasIn3D();
    const fits = () => last3D().callsTo("cameraPosition").length;
    canvas.getGraphData().nodes.forEach((node, i) => Object.assign(node, { x: i * 50, y: 0, z: 0 }));
    last3D().callback("onEngineStop")();
    const before = fits();

    // Before the engine reports, positions are still the starting cluster.
    canvas.setLayout("force");
    canvas.zoomToFit();
    expect(fits()).toBe(before);

    last3D().callback("onEngineTick")();
    expect(fits()).toBe(before + 1);

    // Later ticks are the simulation running, not a new layout.
    last3D().callback("onEngineTick")();
    expect(fits()).toBe(before + 1);
  });

  it("keeps a deferred fit's zoom multiplier, capped at zoomToFitMaxZoom", async () => {
    const canvas = await canvasIn3D();
    last3D().width(900);
    last3D().height(600);
    const place = () => canvas.getGraphData().nodes.forEach((node, i) => Object.assign(node, { x: i * 200, y: 0, z: 0 }));
    const distance = () => {
      const { cameraPos: c, controlsState: { target: t } } = last3D();
      return Math.hypot(c.x - t.x, c.y - t.y, c.z - t.z);
    };

    canvas.setLayout("force");
    place();
    canvas.zoomToFit();
    last3D().callback("onEngineStop")();
    const plain = distance();

    // Asked for while the layout is still landing: the multiplier waits with it.
    canvas.setLayout("force");
    place();
    canvas.zoomToFit(2);
    last3D().callback("onEngineStop")();
    expect(distance()).toBeCloseTo(plain / 2);

    // Never closer than zoomToFitMaxZoom allows (zoom k = 500 / distance).
    canvas.setConfig({ interaction: { zoomToFitMaxZoom: 1 } });
    canvas.zoomToFit(100);
    expect(distance()).toBeCloseTo(500);

    // Unset, it falls back to the 2D default of 8.
    canvas.setConfig({ interaction: { zoomToFitMaxZoom: undefined } });
    canvas.zoomToFit(100);
    expect(distance()).toBeCloseTo(500 / 8);
  });

  it("does not carry a layout's face-on reset over to a later fit when there was nothing to frame", async () => {
    const canvas = await canvasIn3D();
    last3D().width(900);
    last3D().height(600);
    const viewDirection = () => {
      const { cameraPos: c, controlsState: { target: t } } = last3D();
      const d = Math.hypot(c.x - t.x, c.y - t.y, c.z - t.z);
      return [(c.x - t.x) / d, (c.y - t.y) / d, (c.z - t.z) / d].map((v) => Math.round(v * 100) / 100);
    };

    // A layout lands with every node hidden: its fit has nothing to frame.
    canvas.setLayout("tree");
    for (const node of canvas.getGraphData().nodes) Object.assign(node, { x: 0, y: 0, z: 0, visible: false });
    last3D().callback("onEngineStop")();

    // The user turns the view and fits once nodes are visible again.
    canvas.getGraphData().nodes.forEach((node, i) => Object.assign(node, { x: i * 100, y: 0, z: 0, visible: true }));
    last3D().simulateDrag({ x: 300, y: 0, z: 0 }, { x: 50, y: 0, z: 0 });
    last3D().cameraObject.up.set(0, 0, 1);
    canvas.zoomToFit();

    // The angle and roll the user chose are kept.
    expect(viewDirection()).toEqual([1, 0, 0]);
    expect(last3D().cameraObject.up).toMatchObject({ x: 0, y: 0, z: 1 });
  });

  it("keeps the radial cone when switching to it from a tree layout", async () => {
    const canvas = await canvasIn3D();
    canvas.setLayout("tree");
    last3D().callback("onEngineStop")();

    canvas.setLayout("radial");
    // Nothing to simulate: the cone is placed.
    expect(last3D().props.get("warmupTicks")).toBe(0);

    // As the library applies the update, it drops the tree's level pins.
    const nodes = canvas.getGraphData().nodes as Array<GraphNode & { z?: number; fz?: number }>;
    const cone = nodes.map((n) => [n.x, n.y, n.z]);
    for (const n of nodes) delete n.fy;
    last3D().callback("onEngineStop")();

    // The cone is pinned again on all three axes, where it was placed.
    expect(nodes.map((n) => [n.x, n.y, n.z])).toEqual(cone);
    for (const n of nodes) expect([n.fx, n.fy, n.fz]).toEqual([n.x, n.y, n.z]);
  });

  it("keeps the radial cone pinned when pinning is turned off", async () => {
    const canvas = await canvasIn3D();
    canvas.setAnimation(true);
    canvas.setLayout("radial");
    canvas.setPinOnDragEnd(true);

    canvas.setPinOnDragEnd(false);

    const nodes = canvas.getGraphData().nodes as Array<GraphNode & { z?: number; fz?: number }>;
    for (const n of nodes) expect([n.fx, n.fy, n.fz]).toEqual([n.x, n.y, n.z]);
    // Nor does turning animation on set forces loose on it.
    canvas.setAnimation(false);
    canvas.setAnimation(true);
    expect(last3D().props.get("cooldownTicks")).toBe(0);
  });

  it("redraws 3D captions when their fonts or contrast change", async () => {
    const canvas = await canvasIn3D();
    const refreshes = () => last3D().callsTo("refresh").length;
    const before = refreshes();

    canvas.setConfig({ nodeStyle: { fontFamily: "Inter" } });
    canvas.setConfig({ linkStyle: { fontWeightUnselected: 500 } });
    canvas.setConfig({ interaction: { contrastThreshold: 0.6 } });

    expect(refreshes()).toBe(before + 3);
  });

  it("looks at a newly applied layout face-on and upright, wherever it was dragged", async () => {
    const canvas = await canvasIn3D();
    last3D().width(900);
    last3D().height(600);
    const place = () => canvas.getGraphData().nodes.forEach((node, i) => Object.assign(node, { x: i * 100, y: 0, z: 0 }));
    const viewDirection = () => {
      const { cameraPos: c, controlsState: { target: t } } = last3D();
      const d = Math.hypot(c.x - t.x, c.y - t.y, c.z - t.z);
      return [(c.x - t.x) / d, (c.y - t.y) / d, (c.z - t.z) / d].map((v) => Math.round(v * 100) / 100);
    };

    // The user drags the view round and rolls it.
    last3D().simulateDrag({ x: 300, y: 200, z: -100 }, { x: 0, y: 0, z: 0 });
    last3D().cameraObject.up.set(0.8, 0.4, -0.3);

    canvas.setLayout("tree");
    place();
    last3D().callback("onEngineStop")();

    expect(viewDirection()).toEqual([0, 0, 1]);
    expect(last3D().cameraObject.up).toMatchObject({ x: 0, y: 1, z: 0 });

    // Fitting on its own keeps whatever angle the user has chosen since.
    last3D().simulateDrag({ x: 300, y: 0, z: 0 }, { x: 50, y: 0, z: 0 });
    canvas.zoomToFit();
    expect(viewDirection()).toEqual([1, 0, 0]);
  });

  it("has no 2D viewport to report or restore", async () => {
    const canvas = await canvasIn3D();

    expect(() => canvas.twoD.getViewport()).toThrow(/2D renderer is not active.*3D/i);
    expect(() => canvas.twoD.setViewport({ zoom: 2, centerX: 0, centerY: 0 })).toThrow(/2D renderer is not active.*3D/i);
  });

  it("follows background colour and container size", async () => {
    const canvas = await canvasIn3D();

    canvas.setBackgroundColor("#123456");
    canvas.setWidth(640);
    canvas.setHeight(480);

    expect(last3D().props.get("backgroundColor")).toBe("#123456");
    expect(last3D().width()).toBe(640);
    expect(last3D().height()).toBe(480);
  });

  it("marks the engine as stopped when the 3D simulation stops", async () => {
    const onEngineStop = vi.fn();
    const canvas = await canvasIn3D();
    canvas.setConfig({ eventHandlers: { onEngineStop } });
    canvas.setAnimation(true);
    const element = canvas.shadowRoot!.querySelector("canvas")!;
    expect(element.getAttribute("data-engine-status")).toBe("running");

    last3D().callback("onEngineStop")();

    expect(element.getAttribute("data-engine-status")).toBe("stopped");
    expect(onEngineStop).toHaveBeenCalled();
  });

  it("destroys the 3D renderer when the element is removed", async () => {
    const canvas = await canvasIn3D();

    canvas.remove();

    expect(last3D().destroyed).toBe(true);
  });
});

describe("3D scene objects", () => {
  type Parts = {
    body: Mesh<BufferGeometry, MeshLambertMaterial>;
    outline: Mesh;
    selectedGlow: Mesh | undefined;
    caption: Sprite | undefined;
  };

  beforeAll(() => {
    // jsdom has no 2D context; captions only need text measured and drawn.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
      measureText: (text: string) => ({ width: text.length * 10 }),
      fillRect: () => {},
      fillText: () => {},
    }) as unknown as CanvasRenderingContext2D);
  });

  it("uses the configured link caption size in 3D while preserving link overrides", async () => {
    const canvas = await canvasIn3D();
    const link = canvas.getGraphData().links[0];
    expect(linkLabelFactory()(link).scale.y).toBeCloseTo(3.6);
    canvas.setConfig({ linkStyle: { fontSize: 10 } });
    expect(linkLabelFactory()(link).scale.y).toBeCloseTo(6);
    expect(linkLabelFactory()({ ...link, fontSize: 15 }).scale.y).toBeCloseTo(9);
    canvas.setConfig({ linkStyle: { fontSize: 4 } });
    expect(linkLabelFactory()(link).scale.y).toBeCloseTo(2.4);
  });

  it("renders link labels over their shafts", async () => {
    const canvas = await canvasIn3D();
    const label = linkLabelFactory()(canvas.getGraphData().links[0]);

    expect(label.material.depthTest).toBe(false);
    expect(label.renderOrder).toBeGreaterThan(0);
  });

  it("orders 3D links, nodes, glows, borders, captions, and titles in separate layers", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({
      isNodeSelected: node => node.id === 2,
      isLinkSelected: link => link.id === 10,
    });

    const node = nodeObject(canvas, 2);
    const link = canvas.getGraphData().links[0];
    const shaft = (last3D().props.get("linkThreeObject") as (link: GraphLink) => LinkShaft)(link);
    shaft.update(new Vector3(0, 0, 0), new Vector3(100, 0, 0), null, 0, 20);
    const linkBody = shaft.children.find(child => child instanceof Mesh)!;
    const linkGlow = shaft.getObjectByName("selected-link-glow")!;
    const title = shaft.label as Sprite;

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow")!;

    expect(linkBody.renderOrder).toBeLessThan(linkGlow.renderOrder);
    expect(linkGlow.renderOrder).toBeLessThan(node.body.renderOrder);
    expect(arrowGlow.renderOrder).toBeLessThan(node.body.renderOrder);
    expect(linkGlow.renderOrder).toBeLessThan(node.selectedGlow!.renderOrder);
    expect(node.selectedGlow!.renderOrder).toBeLessThan(node.outline.renderOrder);
    expect(node.outline.renderOrder).toBeLessThan(node.caption!.renderOrder);
    expect(node.caption!.renderOrder).toBeLessThan(title.renderOrder);
  });

  it("raises selected 3D nodes and links in selection order within their own types", async () => {
    const canvas = createCanvas();
    canvas.setData({
      nodes: structuredClone(DATA.nodes),
      links: [
        { ...DATA.links[0], id: 20 },
        { ...DATA.links[0], id: 10 },
      ],
    });
    canvas.setConfig({
      isNodeSelected: node => node.id === 2,
      isLinkSelected: link => link.id === 20,
    });
    await canvas.setDimension("3d");

    const node1 = nodeObject(canvas, 1).body;
    const node2 = nodeObject(canvas, 2).body;
    const linkFactory = last3D().props.get("linkThreeObject") as (link: GraphLink) => LinkShaft;
    const link10 = linkFactory(canvas.getGraphData().links.find(link => link.id === 10)!).children[0];
    const link20 = linkFactory(canvas.getGraphData().links.find(link => link.id === 20)!).children[0];

    canvas.setConfig({
      isNodeSelected: node => node.id === 2,
      isLinkSelected: link => link.id === 20,
    });
    expect(node1.renderOrder).toBeLessThan(node2.renderOrder);
    expect(link10.renderOrder).toBeLessThan(link20.renderOrder);

    canvas.setConfig({
      isNodeSelected: node => node.id === 1 || node.id === 2,
      isLinkSelected: link => link.id === 10 || link.id === 20,
    });

    const selectedNode1 = nodeObject(canvas, 1).body;
    const selectedNode2 = nodeObject(canvas, 2).body;
    const selectedLink10 = linkFactory(canvas.getGraphData().links.find(link => link.id === 10)!).children[0];
    const selectedLink20 = linkFactory(canvas.getGraphData().links.find(link => link.id === 20)!).children[0];

    expect(selectedNode2.renderOrder).toBeLessThan(selectedNode1.renderOrder);
    expect(selectedLink20.renderOrder).toBeLessThan(selectedLink10.renderOrder);
  });

  it("keeps 3D link-label background padding consistent across label sizes", async () => {
    const canvas = await canvasIn3D();
    const link = canvas.getGraphData().links[0];
    const getPaddingInWorldUnits = (label: Sprite) => {
      const texture = label.material.map!;
      return ((texture.image.width - link.relationship.length * 10) / 2) * label.scale.y / texture.image.height;
    };

    expect(getPaddingInWorldUnits(linkLabelFactory()(link))).toBeCloseTo(0.3, 1);
    expect(getPaddingInWorldUnits(linkLabelFactory()({ ...link, fontSize: 10 }))).toBeCloseTo(0.3, 1);

    canvas.setConfig({ twoD: { linkStyle: { labelBackgroundPadding: 0.9 } } });

    expect(getPaddingInWorldUnits(linkLabelFactory()(link))).toBeCloseTo(0.3, 1);
  });

  /** Build `id`'s scene object through the factory the canvas hands the library. */
  function nodeObject(canvas: CanvasTestElement, id: number): Parts {
    const factory = last3D().props.get("nodeThreeObject") as (node: GraphNode) => Group;
    const group = factory(canvas.getGraphData().nodes.find((n) => n.id === id)!);
    const body = group.children.find(child => child.name === "node-body") as Mesh<BufferGeometry, MeshLambertMaterial>;
    const outline = group.children.find(child => child.name === "node-outline") as Mesh;
    const selectedGlow = group.children.find(child => child.name === "selected-node-glow") as Mesh | undefined;
    const caption = group.children.find(child => child instanceof Sprite) as Sprite | undefined;
    return { body, outline, selectedGlow, caption };
  }

  it("invalidates caption textures when a font finishes loading", async () => {
    const canvas = await canvasIn3D();
    const link = canvas.getGraphData().links[0];
    const original = linkLabelFactory()(link).material.map!;
    const disposed = vi.spyOn(original, "dispose");
    const listeners = vi.mocked(document.fonts.addEventListener).mock.calls;
    const listener = listeners.filter(([event]) => event === "loadingdone").at(-1)?.[1];
    expect(typeof listener).toBe("function");
    if (typeof listener !== "function") throw new Error("Missing font-load callback");
    listener.call(document.fonts, new Event("loadingdone"));
    expect(disposed).toHaveBeenCalledOnce();
    expect(linkLabelFactory()(link).material.map).not.toBe(original);
  });

  it("draws a node in its colour, with its caption underneath", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ captionsKeys: ["name"] });

    const { body, outline, caption } = nodeObject(canvas, 1);

    expect(`#${body.material.color.getHexString()}`).toBe("#ff0000");
    expect(body.geometry).toBeInstanceOf(SphereGeometry);
    expect((body.geometry as SphereGeometry).parameters).toMatchObject({
      widthSegments: 48,
      heightSegments: 24,
    });
    expect(outline.visible).toBe(true);
    expect(outline.material.opacity).toBe(1);
    expect(body.parent!.children.some(child =>
      child.name === "selected-node-glow" || child.name === "expansion-node-glow",
    )).toBe(false);
    expect(caption).toBeInstanceOf(Sprite);
    expect(caption!.position.y).toBeLessThan(0);
  });

  it("uses the shared caption font size for 3D labels after a dimension switch", async () => {
    const canvas = createCanvas();
    canvas.setConfig({
      captionsKeys: ["name"],
      nodeStyle: { captionFontSize: 8 },
    });
    canvas.setData(structuredClone(DATA));
    canvas.getGraphData().nodes[0].size = 10;

    await canvas.setDimension("3d");

    expect(nodeObject(canvas, 1).caption?.scale.y).toBeCloseTo(8);
  });

  it("matches the 2D border opacity for unselected nodes and strengthens selected outlines", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.size = 20;
    const unselected = nodeObject(canvas, 1).outline;

    expect(unselected.visible).toBe(true);
    expect(unselected.scale.x).toBeCloseTo(20.5);
    expect(unselected.material.opacity).toBe(1);

    canvas.setConfig({ isNodeSelected: current => current.id === 1 });
    const { body, outline: selected, selectedGlow } = nodeObject(canvas, 1);
    expect(selected.visible).toBe(true);
    expect(selected.material).toBeInstanceOf(MeshBasicMaterial);
    expect(selected.scale.x).toBeCloseTo(21);
    expect(selectedGlow).toBeDefined();
    expect(selectedGlow!.scale.x).toBeCloseTo(63.0667, 3);
    expect((selectedGlow!.material as ShaderMaterial).uniforms.borderOpacity.value).toBe(0);
    expect((selectedGlow!.material as ShaderMaterial).uniforms.glowOpacity.value).toBeCloseTo(0.8);
    expect((selectedGlow!.material as ShaderMaterial).uniforms.bodyFacingThreshold.value).toBeCloseTo(0.948);
    expect((body.parent as Group).children
      .filter(child => child.name === "node-outline" || child.name === "selected-node-glow"))
      .toHaveLength(2);
  });

  it("scales the selected 3D node halo with node size across camera zoom", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.size = 10;
    canvas.setConfig({
      isNodeSelected: current => current.id === node.id,
      nodeStyle: { selectedGlowSpread: 10 },
    });

    const { body, selectedGlow } = nodeObject(canvas, node.id);
    expect(selectedGlow).toBeDefined();
    if (!selectedGlow) return;
    const measureHaloToNodeRatio = (
      parts: Parts,
      camera: PerspectiveCamera | OrthographicCamera,
    ) => {
      camera.updateMatrixWorld(true);
      const pixelsPerWorldUnit = camera instanceof PerspectiveCamera
        ? 600 * Math.abs(camera.projectionMatrix.elements[5]) / (2 * camera.position.distanceTo(new Vector3()))
        : 600 * Math.abs(camera.projectionMatrix.elements[5]) / 2;
      const haloRadiusPixels = parts.selectedGlow!.scale.x * pixelsPerWorldUnit;
      const bodyRadiusPixels = parts.body.scale.x * pixelsPerWorldUnit;
      return haloRadiusPixels / bodyRadiusPixels;
    };

    const perspective = new PerspectiveCamera(60, 800 / 600, 0.1, 100_000);
    const perspectiveRatios = [];
    for (const depth of [10_000, 1_000, 100]) {
      perspective.position.set(0, 0, depth);
      perspective.lookAt(0, 0, 0);
      perspective.updateMatrixWorld(true);
      perspectiveRatios.push(measureHaloToNodeRatio({ body, selectedGlow }, perspective));
    }
    expect(perspectiveRatios[0]).toBeCloseTo(perspectiveRatios[1], 3);
    expect(perspectiveRatios[1]).toBeCloseTo(perspectiveRatios[2], 3);

    const orthographic = new OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000);
    orthographic.position.set(0, 0, 1_000);
    orthographic.lookAt(0, 0, 0);
    const orthographicRatios = [];
    for (const zoom of [0.01, 1, 100]) {
      orthographic.zoom = zoom;
      orthographic.updateProjectionMatrix();
      orthographic.updateMatrixWorld(true);
      orthographicRatios.push(measureHaloToNodeRatio({ body, selectedGlow }, orthographic));
    }
    expect(orthographicRatios[0]).toBeCloseTo(orthographicRatios[1], 3);
    expect(orthographicRatios[1]).toBeCloseTo(orthographicRatios[2], 3);

    expect(body.scale.x).toBe(10);
    node.size = 20;
    const largerNodeParts = nodeObject(canvas, node.id);
    perspective.position.set(0, 0, 1_000);
    perspective.lookAt(0, 0, 0);
    perspective.updateMatrixWorld(true);
    expect(measureHaloToNodeRatio(largerNodeParts, perspective)).toBeCloseTo(
      perspectiveRatios[1],
      3,
    );
  });

  it("caps 3D selected-node glow response at 4x", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.size = 18;
    canvas.setConfig({
      isNodeSelected: current => current.id === node.id,
      nodeStyle: { selectedGlowSpread: 10 },
    });

    const { body, selectedGlow } = nodeObject(canvas, node.id);
    expect(selectedGlow).toBeDefined();
    if (!selectedGlow) return;
    const renderer = {
      getSize: (target: Vector2) => target.set(800, 600),
    } as WebGLRenderer;
    const graph = last3D();
    const renderAtDepth = (depth: number) => {
      const camera = new PerspectiveCamera(60, 800 / 600, 0.1, 2_000_000_000);
      camera.position.set(0, 0, depth);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      selectedGlow.onBeforeRender(
        renderer,
        graph.sceneObject,
        camera,
        selectedGlow.geometry,
        selectedGlow.material,
        new Group(),
      );
      return selectedGlow.scale.x;
    };

    const referenceDepth = 600 / (2 * Math.tan(Math.PI / 6) * 1.566);
    const reference = renderAtDepth(referenceDepth);
    const intermediate = renderAtDepth(10_000);
    const far = renderAtDepth(100_000_000);
    const beyondCap = renderAtDepth(1_000_000_000);
    const close = renderAtDepth(10);
    expect(reference).toBeCloseTo(51.26, 2);
    expect(intermediate).toBeGreaterThan(reference);
    expect(intermediate).toBeLessThan(133.76);
    expect(far).toBeCloseTo(133.76, 2);
    expect(beyondCap).toBeCloseTo(far, 2);
    expect(close).toBeCloseTo(reference, 2);
    expect(body.scale.x).toBe(18);
  });

  it("uses a quadratic halo falloff and a separate border core for selected nodes", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ isNodeSelected: current => current.id === 1 });

    const { outline, selectedGlow } = nodeObject(canvas, 1);

    expect(outline.material).toBeInstanceOf(MeshBasicMaterial);
    expect(selectedGlow).toBeDefined();
    expect((selectedGlow!.material as ShaderMaterial).uniforms.glowFalloffExponent.value).toBe(2);
    expect((selectedGlow!.material as ShaderMaterial).uniforms.borderCoreThreshold.value).toBe(0.5);
  });

  it("uses the independent expansion opacity for 3D pulses", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.expand = [true, new Date()];

    const root = nodeObject(canvas, 1).body.parent as Group;
    const pulse = root.children.find(child => child.name === "expansion-node-glow") as Mesh;
    const material = pulse.material as ShaderMaterial;

    expect(material).toBeInstanceOf(ShaderMaterial);
    expect(material.uniforms.glowFalloffExponent.value).toBe(2);
    expect(material.uniforms.glowOpacity.value).toBeCloseTo(0.9);
    expect(material.uniforms.glowColor.value.getHexString()).toBe("ffeaa7");
  });

  it("uses the configured spread scale for 3D expansion pulses", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ nodeStyle: { expansionGlow: { spread: 10, spreadScale: 0.8 } } });
    const node = canvas.getGraphData().nodes[0];
    node.expand = [true, new Date()];

    const { body } = nodeObject(canvas, 1);
    const root = body.parent as Group;
    const pulse = root.children.find(child => child.name === "expansion-node-glow") as Mesh;

    expect(pulse.scale.x).toBeCloseTo(node.size + 10 * 0.8);
  });

  it("draws an active expansion glow beneath the node outline", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.expand = [true, new Date()];

    const { body, outline } = nodeObject(canvas, 1);
    const root = body.parent as Group;
    const pulse = root.children.find(child => child.name === "expansion-node-glow") as Mesh;

    expect((outline.material as MeshBasicMaterial).transparent).toBe(true);
    expect(pulse.renderOrder).toBeLessThan(outline.renderOrder);
  });

  it("uses shared root stroke widths for 3D node borders", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.size = 20;
    canvas.setConfig({
      nodeStyle: { strokeWidthSelected: 2, strokeWidthUnselected: 0.25 },
      isNodeSelected: current => current.id === 1,
    });

    const { outline, selectedGlow } = nodeObject(canvas, 1);
    const outerRadius = (20 * 1.2 + 12 * (20 / 9) * 1.25) * 1.1;

    expect(outline.scale.x).toBeCloseTo(22);
    expect(selectedGlow).toBeDefined();
    expect(selectedGlow!.scale.x).toBeCloseTo(outerRadius);
    expect((selectedGlow!.material as ShaderMaterial).uniforms.borderOpacity.value).toBe(0);
  });

  it("keeps only the selected border when the configured 3D glow spread is zero", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.size = 20;
    canvas.setConfig({
      isNodeSelected: current => current.id === 1,
      nodeStyle: { selectedGlowSpread: 0 },
    });

    const { outline, selectedGlow } = nodeObject(canvas, 1);

    expect(outline.visible).toBe(true);
    expect(outline.scale.x).toBeCloseTo(21);
    expect(outline.material).toBeInstanceOf(MeshBasicMaterial);
    expect((outline.material as MeshBasicMaterial).opacity).toBe(1);
    expect(selectedGlow).toBeUndefined();
  });

  it("keeps the selected border without a halo when the configured glow opacity is zero", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.size = 20;
    canvas.setConfig({
      isNodeSelected: current => current.id === 1,
      nodeStyle: { selectedGlowOpacity: 0 },
    });

    const { outline, selectedGlow } = nodeObject(canvas, 1);

    expect(outline.visible).toBe(true);
    expect(outline.scale.x).toBeCloseTo(21);
    expect(outline.material).toBeInstanceOf(MeshBasicMaterial);
    expect(selectedGlow).toBeUndefined();
  });

  it("disposes a removed selected halo without disposing shared node geometry", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ isNodeSelected: current => current.id === 1 });
    const { body, selectedGlow } = nodeObject(canvas, 1);
    expect(selectedGlow).toBeDefined();
    if (!selectedGlow) return;

    const disposeMaterial = vi.spyOn(selectedGlow.material, "dispose");
    const disposeGeometry = vi.spyOn(selectedGlow.geometry, "dispose");
    canvas.setConfig({ isNodeSelected: () => false });

    expect(selectedGlow.parent).toBeNull();
    expect(disposeMaterial).toHaveBeenCalledOnce();
    expect(disposeGeometry).not.toHaveBeenCalled();
    expect(body.geometry).toBe(selectedGlow.geometry);
  });

  it("disposes per-node body and outline materials when their node is removed", async () => {
    const canvas = await canvasIn3D();
    const { body, outline } = nodeObject(canvas, 1);
    const disposeBodyMaterial = vi.spyOn(body.material, "dispose");
    const disposeOutlineMaterial = vi.spyOn(outline.material, "dispose");
    const disposeGeometry = vi.spyOn(body.geometry, "dispose");

    canvas.setData({ nodes: [], links: [] });
    finish3DLayout(last3D());

    expect(disposeBodyMaterial).toHaveBeenCalledOnce();
    expect(disposeOutlineMaterial).toHaveBeenCalledOnce();
    expect(disposeGeometry).not.toHaveBeenCalled();
  });

  it("does not render a 3D expansion pulse when the configured glow spread is zero", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.expand = [true, new Date()];
    canvas.setConfig({ nodeStyle: { expansionGlow: { spread: 0 } } });

    const root = nodeObject(canvas, 1).body.parent as Group;

    expect(root.children.some(child => child.name === "expansion-node-glow")).toBe(false);
  });

  it("suppresses the selected halo during a 3D expansion pulse and restores it afterward", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    const startedAt = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(startedAt);
    try {
      node.expand = [true, new Date(startedAt)];
      canvas.setConfig({
        isNodeSelected: () => true,
        dimmed: true,
        isNodeDimmed: () => true,
        dimOpacity: 0.2,
        nodeStyle: { strokeWidthSelected: 2 },
      });

      const root = nodeObject(canvas, 1).body.parent as Group;
      const outline = root.children.find(child => child.name === "node-outline") as Mesh;
      const material = outline.material as MeshBasicMaterial;
      const expansionGlow = root.children.find(child => child.name === "expansion-node-glow") as Mesh;

      expect(root.children.filter(child => child.name === "node-outline" || child.name === "selected-node-glow"))
        .toHaveLength(1);
      Reflect.apply(expansionGlow.onBeforeRender, expansionGlow, []);
      expect(outline.visible).toBe(true);
      expect(material.opacity).toBeCloseTo(0.2);
      expect(outline.scale.x).toBeCloseTo(node.size + 2);
      expect(material.transparent).toBe(true);
      expect(material.depthWrite).toBe(false);
      expect(expansionGlow.visible).toBe(true);
      const expansionMaterial = expansionGlow.material as ShaderMaterial;
      expect(expansionMaterial.uniforms.glowColor.value.getHexString()).toBe("ffeaa7");
      expect(expansionMaterial.uniforms.glowOpacity.value).toBeCloseTo(0.18, 2);
      expect(expansionGlow.renderOrder).toBeLessThan(outline.renderOrder);

      now.mockReturnValue(startedAt + 10001);
      Reflect.apply(expansionGlow.onBeforeRender, expansionGlow, []);
      const selectedGlow = root.children.find(child => child.name === "selected-node-glow") as Mesh;
      expect((selectedGlow.material as ShaderMaterial).uniforms.glowOpacity.value).toBeCloseTo(0.16);
      expect(expansionGlow.parent).toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("uses shared glow settings and preserves square node shape in 3D", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.shape = "square";
    canvas.setConfig({
      isNodeSelected: () => true,
      nodeStyle: {
        selectedGlowColor: [1, 2, 3],
        selectedGlowOpacity: 0.8,
        selectedGlowSpread: 20,
      },
    });

    const { outline, selectedGlow } = nodeObject(canvas, 1);

    expect(outline.geometry).toBeInstanceOf(BoxGeometry);
    expect(outline.scale.x).toBeCloseTo(node.size + 1);
    expect(selectedGlow).toBeDefined();
    expect(selectedGlow!.geometry).toBeInstanceOf(BoxGeometry);
    expect((selectedGlow!.material as ShaderMaterial).uniforms.glowColor.value.getHexString()).toBe("010203");
    expect((selectedGlow!.material as ShaderMaterial).uniforms.glowOpacity.value).toBeCloseTo(0.8);
    expect(selectedGlow!.scale.x).toBeCloseTo((node.size * 1.2 + 20 * 1.25) * 1.1);
  });

  it("fades the 3D expansion pulse across its configured duration", async () => {
    const canvas = await canvasIn3D();
    const startedAt = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(startedAt);
    try {
      const node = canvas.getGraphData().nodes[0];
      node.expand = [true, new Date(startedAt)];
      const root = nodeObject(canvas, 1).body.parent as Group;
      const pulse = root.children.find(child => child.name === "expansion-node-glow") as Mesh;
      Reflect.apply(pulse.onBeforeRender, pulse, []);
      const initialScale = pulse.scale.x;
      const initialOpacity = (pulse.material as ShaderMaterial).uniforms.glowOpacity.value;

      now.mockReturnValue(startedAt + 5000);
      Reflect.apply(pulse.onBeforeRender, pulse, []);
      expect(pulse.scale.x).toBeCloseTo(initialScale);
      expect((pulse.material as ShaderMaterial).uniforms.glowOpacity.value).toBeLessThan(initialOpacity);
    } finally {
      now.mockRestore();
    }
  });

  it("restores the selected halo and active expansion pulse across dimension switches", async () => {
    const startedAt = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(startedAt + 5000);
    try {
      const canvas = createCanvas();
      canvas.setConfig({ isNodeSelected: node => node.id === 1 });
      canvas.setData({
        nodes: [DATA.nodes[0]],
        links: [],
      });
      const node = canvas.getGraphData().nodes[0];
      node.expand = [true, new Date(startedAt)];

      const expect2DGlows = (active = true) => {
        const gradientStops: string[] = [];
        const context = new Proxy({
          strokeStyle: "#000",
          fillStyle: "#000",
          globalAlpha: 1,
          canvas: { width: 800, height: 600 },
          createRadialGradient: () => ({
            addColorStop(_offset: number, color: string) {
              gradientStops.push(color);
            },
          }),
          measureText: () => ({
            width: 10,
            actualBoundingBoxAscent: 2,
            actualBoundingBoxDescent: 1,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: 10,
          }),
        }, {
          get(target, property, receiver) {
            return property in target ? Reflect.get(target, property, receiver) : vi.fn();
          },
        }) as unknown as CanvasRenderingContext2D;
        const graph = forceGraphMockState.lastInstance!;
        graph.callbacks.onZoom?.({ k: 1, x: 0, y: 0 });
        graph.callbacks.nodeCanvasObject?.(node, context);

        expect(gradientStops.some(color => color.includes("59, 130, 246"))).toBe(!active);
        expect(gradientStops.some(color => color.includes("255, 234, 167"))).toBe(active);
      };

      expect2DGlows();
      await canvas.setDimension("3d");

      const expect3DGlows = (active = true) => {
        const { body, outline } = nodeObject(canvas, 1);
        const root = body.parent as Group;
        const selectedGlow = root.children.find(child => child.name === "selected-node-glow") as Mesh | undefined;
        const expansionGlow = root.children.find(child => child.name === "expansion-node-glow") as Mesh | undefined;
        if (expansionGlow) Reflect.apply(expansionGlow.onBeforeRender, expansionGlow, []);

        expect(outline.visible).toBe(true);
        expect(selectedGlow !== undefined).toBe(!active);
        expect(root.children.filter(child => child.name === "node-outline" || child.name === "selected-node-glow"))
          .toHaveLength(active ? 1 : 2);
        expect(expansionGlow !== undefined).toBe(active);
        if (active) {
          expect(expansionGlow!.visible).toBe(true);
          expect((expansionGlow!.material as ShaderMaterial).uniforms.glowOpacity.value).toBeCloseTo(0.45, 2);
        } else {
          expect((selectedGlow!.material as ShaderMaterial).uniforms.glowOpacity.value).toBeCloseTo(0.8);
        }
      };

      expect3DGlows();
      await canvas.setDimension("2d");
      expect(canvas.getGraphData().nodes[0].expand).toEqual([true, new Date(startedAt)]);
      expect2DGlows();
      await canvas.setDimension("3d");
      expect(canvas.getGraphData().nodes[0].expand).toEqual([true, new Date(startedAt)]);
      expect3DGlows();

      const activeRoot = nodeObject(canvas, 1).body.parent as Group;
      const activeGlow = activeRoot.children.find(child => child.name === "expansion-node-glow") as Mesh;
      now.mockReturnValue(startedAt + 10001);
      Reflect.apply(activeGlow.onBeforeRender, activeGlow, []);
      expect3DGlows(false);
      await canvas.setDimension("2d");
      expect2DGlows(false);
      await canvas.setDimension("3d");
      expect3DGlows(false);
    } finally {
      now.mockRestore();
    }
  });

  it("disposes an active 3D expansion pulse when its node is removed", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    node.expand = [true, new Date()];
    const { body } = nodeObject(canvas, 1);
    const pulse = (body.parent as Group).children.find(
      child => child.name === "expansion-node-glow",
    ) as Mesh;
    const disposed = vi.spyOn(pulse.material, "dispose");
    const graph = last3D();

    canvas.setGraphData({ nodes: [], links: [] });
    finish3DLayout(graph);

    expect(pulse.parent).toBeNull();
    expect(disposed).toHaveBeenCalledOnce();
  });

  it("keeps a selection halo visible when the node body is outside the frustum", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({
      isNodeSelected: () => true,
      nodeStyle: { selectedGlowSpread: 20 },
      largeGraph: { enabled: true, viewportPadding: 0 },
      threeD: { largeGraph: { maxLabeledElements: 0 } },
    });
    canvas.threeD.setCameraState({
      position: { x: 0, y: 0, z: 5_000 },
      target: { x: 0, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    });
    const node = canvas.getGraphData().nodes[0];
    const camera = last3D().cameraObject;
    const halfWidth = camera.position.z * Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    Object.assign(node, { x: halfWidth + 20, y: 0, z: 0 });

    const root = nodeObject(canvas, 1).body.parent as Group;
    root.position.set(node.x!, 0, node.z ?? 0);
    last3D().scene().add(root);
    const outline = root.children.find(child => child.name === "node-outline") as Mesh | undefined;
    const selectedGlow = root.children.find(child => child.name === "selected-node-glow") as Mesh | undefined;

    expect(root.visible).toBe(true);
    expect(outline?.visible).toBe(true);
    expect(selectedGlow?.visible).toBe(true);
    expect(selectedGlow?.material).toBeInstanceOf(ShaderMaterial);
    expect(selectedGlow!.scale.x).toBeGreaterThan(outline!.scale.x);
    expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(0);
  });

  it("uses the full square halo extent for large-graph culling", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({
      isNodeSelected: () => true,
      nodeStyle: { selectedGlowSpread: 20 },
      largeGraph: { enabled: true, viewportPadding: 0 },
    });
    canvas.threeD.setCameraState({
      position: { x: 1000, y: 0, z: 1000 },
      target: { x: 0, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    });
    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { size: 10, shape: "square" });
    const camera = last3D().cameraObject;
    const halfWidth = Math.hypot(camera.position.x, camera.position.z) *
      Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    const right = Math.SQRT1_2;
    Object.assign(node, {
      x: (halfWidth + 60) * right,
      y: 0,
      z: -(halfWidth + 60) * right,
    });

    const root = nodeObject(canvas, 1).body.parent as Group;
    root.position.set(node.x!, 0, node.z!);
    last3D().scene().add(root);

    expect(root.visible).toBe(true);
    expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(0);
  });

  it("includes the unselected outline width in large-graph culling bounds", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({
      largeGraph: { enabled: true, viewportPadding: 0 },
      nodeStyle: { strokeWidthUnselected: 60 },
      threeD: { largeGraph: { maxLabeledElements: 0 } },
    });
    canvas.threeD.setCameraState({
      position: { x: 0, y: 0, z: 5_000 },
      target: { x: 0, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    });
    const node = canvas.getGraphData().nodes[0];
    const camera = last3D().cameraObject;
    const halfWidth = camera.position.z * Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    Object.assign(node, { x: halfWidth + 30, y: 0, z: 0 });

    const root = nodeObject(canvas, 1).body.parent as Group;
    root.position.set(node.x!, 0, 0);
    last3D().scene().add(root);

    expect(root.visible).toBe(true);
    expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(0);
  });

  it("keeps an offscreen node when its deferred caption intersects the frustum", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({
      captionsKeys: ["name"],
      largeGraph: { enabled: true, viewportPadding: 0 },
    });
    canvas.threeD.setCameraState({
      position: { x: 0, y: 0, z: 5_000 },
      target: { x: 0, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    });
    const node = canvas.getGraphData().nodes[0];
    const camera = last3D().cameraObject;
    const halfWidth = camera.position.z * Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    Object.assign(node, { x: halfWidth + 15, y: 0, z: 0 });

    const root = nodeObject(canvas, 1).body.parent as Group;
    root.position.set(node.x!, 0, 0);
    last3D().scene().add(root);

    expect(root.visible).toBe(true);
    expect(root.children.find(child => child instanceof Sprite)).toBeInstanceOf(Sprite);
    expect(canvas.threeD.getCullingStats().frustumVisibleNodeBodies).toBe(0);
  });

  it("culls custom node visuals using their world-space bounds", async () => {
    const nodeObjectFactory = () => {
      const mesh = new Mesh(new BoxGeometry(2, 2, 2), new MeshBasicMaterial());
      mesh.name = "custom-node-visual";
      return mesh;
    };
    const canvas = await canvasIn3D();
    canvas.setConfig({
      largeGraph: { enabled: true, viewportPadding: 0 },
      threeD: { nodeObject: nodeObjectFactory, largeGraph: { maxLabeledElements: 0 } },
    });
    canvas.threeD.setCameraState({
      position: { x: 0, y: 0, z: 5_000 },
      target: { x: 0, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
    });
    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { x: 0, y: 0, z: 0 });
    const root = nodeObject(canvas, 1).body.parent as Group;
    const customVisual = root.getObjectByName("custom-node-visual") as Mesh;
    last3D().scene().add(root);
    const camera = last3D().cameraObject;
    const halfWidth = camera.position.z * Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    Object.assign(node, { x: halfWidth + 100 });
    root.position.x = node.x!;
    customVisual.position.x = -node.x!;
    last3D().callback("onEngineTick")();

    expect(root.visible).toBe(true);

    customVisual.position.x = 0;
    last3D().callback("onEngineTick")();

    expect(root.visible).toBe(false);
  });

  it("instances large opaque graphs while keeping outlines, transparent nodes and picking objects", async () => {
    const canvas = createCanvas();
    canvas.setData({
      nodes: Array.from({ length: 1001 }, (_, id) => ({
        ...DATA.nodes[0], id, data: { name: `n${id}` },
      })),
      links: [],
    });
    await canvas.setDimension("3d");
    const nodes = canvas.getGraphData().nodes;
    nodes.forEach(node => Object.assign(node, { x: 0, y: 0, z: 0 }));
    const first = nodeObject(canvas, 0);
    const second = nodeObject(canvas, 1);
    const third = nodeObject(canvas, 2);
    last3D().callback("onEngineStop")();
    const batches = () => last3D().scene().children.filter((object): object is InstancedMesh => object instanceof InstancedMesh);
    const outlineBatches = () => batches().filter(batch => batch.material instanceof MeshBasicMaterial);
    expect(batches()).toHaveLength(2);
    expect(batches()[0].count).toBe(3);
    expect(outlineBatches()[0].count).toBe(3);
    expect(outlineBatches()[0].renderOrder).toBeGreaterThan(batches()[0].renderOrder);
    expect((outlineBatches()[0].material as MeshBasicMaterial).transparent).toBe(true);
    expect(first.body.visible).toBe(false);
    expect(first.outline.visible).toBe(false);
    expect(first.body.parent).not.toBeNull();

    nodes[0].x = 40;
    last3D().callback("onEngineTick")();
    const matrix = new Matrix4();
    batches()[0].getMatrixAt(0, matrix);
    expect(new Vector3().setFromMatrixPosition(matrix).x).toBe(40);

    canvas.setConfig({
      isNodeSelected: node => node.id === 0,
      dimmed: true, isNodeDimmed: node => node.id === 1, dimOpacity: 0.2,
    });
    expect(first.outline.visible).toBe(true);
    expect(first.body.visible).toBe(true);
    expect(second.body.visible).toBe(true);
    expect(second.body.material.opacity).toBe(0.2);
    expect(batches()[0].count).toBe(1);
    expect(outlineBatches()[0].count).toBe(1);

    canvas.setConfig({ threeD: { largeGraph: { nodeInstancing: false } } });
    expect(batches()).toHaveLength(0);
    expect(first.body.visible).toBe(true);
    canvas.setConfig({ threeD: { largeGraph: { nodeInstancing: true } } });
    expect(batches()).toHaveLength(2);
    nodes[2].visible = false;
    last3D().controlsChanged();
    expect(batches()).toHaveLength(0);
    nodes[2].visible = true;
    last3D().controlsChanged();
    expect(batches()).toHaveLength(2);
    canvas.setConfig({ largeGraph: { enabled: false } });
    expect(batches()).toHaveLength(0);
    expect(first.body.visible).toBe(true);
    expect(third.body.visible).toBe(true);
  });

  it("keeps small graphs on the original node renderer", async () => {
    const canvas = await canvasIn3D();
    const { body } = nodeObject(canvas, 1);
    last3D().callback("onEngineStop")();
    expect(body.visible).toBe(true);
    expect(last3D().scene().children.some(object => object instanceof InstancedMesh)).toBe(false);
  });

  it("does not recompute captions or rewrite unchanged materials on selection restyling", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ captionsKeys: ["name"] });
    const node = canvas.getGraphData().nodes[0];
    const name = vi.fn(() => "n1");
    Object.defineProperty(node.data, "name", { get: name, configurable: true });
    const parts = nodeObject(canvas, 1);
    const reads = name.mock.calls.length;
    const bodyColor = vi.spyOn(parts.body.material.color, "set");
    const borderColor = vi.spyOn(parts.outline.material.color, "set");
    const colors = last3D().callsTo("linkColor").length;
    const arrows = last3D().callsTo("linkDirectionalArrowColor").length;

    canvas.setConfig({ isNodeSelected: item => item.id === 1 });
    canvas.setConfig({ isNodeSelected: () => false });

    expect(name).toHaveBeenCalledTimes(reads);
    expect(bodyColor).not.toHaveBeenCalled();
    expect(borderColor).not.toHaveBeenCalled();
    expect(last3D().callsTo("linkColor")).toHaveLength(colors);
    expect(last3D().callsTo("linkDirectionalArrowColor")).toHaveLength(arrows);
    expect(parts.outline.visible).toBe(true);
  });

  it("defers offscreen captions and selection work until the camera reveals the node", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ captionsKeys: ["name"], largeGraph: { lowZoomThreshold: 0 } });
    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { x: 10000, y: 0, z: 0 });
    const name = vi.fn(() => "offscreen");
    Object.defineProperty(node.data, "name", { get: name, configurable: true });
    const selected = vi.fn(() => true);
    const { body, caption } = nodeObject(canvas, 1);
    canvas.setConfig({ isNodeSelected: selected });

    expect(caption).toBeUndefined();
    expect(name).not.toHaveBeenCalled();
    expect(selected).not.toHaveBeenCalledWith(node);
    expect(canvas.getGraphData().nodes).toContain(node);
    expect(last3D().data.nodes).toContain(node);

    last3D().simulateDrag({ x: 10000, y: 0, z: 1000 }, { x: 10000, y: 0, z: 0 });
    last3D().controlsChanged();

    expect(body.parent!.children[2]).toBeInstanceOf(Sprite);
    expect(name).toHaveBeenCalled();
    expect(selected).toHaveBeenCalledWith(node);
    expect((body.parent!.children[1] as Mesh).visible).toBe(true);
  });

  it("applies deferred dimming and caption changes when a node moves back onscreen", async () => {
    const canvas = await canvasIn3D();
    last3D().callback("onEngineTick")();
    canvas.setConfig({ captionsKeys: ["name"], largeGraph: { lowZoomThreshold: 0 } });
    const node = canvas.getGraphData().nodes[0];
    const { body, caption } = nodeObject(canvas, 1);
    Object.assign(node, { x: 10000, y: 0, z: 0 });
    last3D().callback("onEngineTick")();
    expect(caption!.visible).toBe(false);
    const color = vi.spyOn(body.material.color, "set");
    node.color = "#0000ff";
    canvas.setConfig({
      dimmed: true, isNodeDimmed: () => true, dimOpacity: 0.2,
      captionsKeys: ["missing"],
    });
    expect(color).not.toHaveBeenCalled();
    expect(body.parent!.children[2]).toBe(caption);

    node.x = 0;
    last3D().callback("onEngineTick")();

    expect(color).toHaveBeenCalledWith("#0000ff");
    expect(body.material.opacity).toBe(0.2);
    expect(body.parent!.children[2]).not.toBe(caption);
    expect(body.parent!.children[2].visible).toBe(true);
  });

  it("culls behind the camera and restores captions when culling is disabled", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ largeGraph: { lowZoomThreshold: 0 } });
    const node = canvas.getGraphData().nodes[0];
    const { caption } = nodeObject(canvas, 1);
    Object.assign(node, { x: 0, y: 0, z: 10000 });
    last3D().controlsChanged();
    expect(caption!.visible).toBe(false);

    last3D().simulateDrag({ x: 0, y: 0, z: 1000 }, { x: 0, y: 0, z: 10000 });
    last3D().controlsChanged();
    expect(caption!.visible).toBe(true);
    last3D().simulateDrag({ x: 0, y: 0, z: 1000 }, { x: 0, y: 0, z: 0 });
    last3D().controlsChanged();
    expect(caption!.visible).toBe(false);

    canvas.setConfig({ largeGraph: { enabled: false } });
    expect(caption!.visible).toBe(true);
  });

  it("keeps edge captions and honors world-space viewport padding", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ largeGraph: { lowZoomThreshold: 0 } });
    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { x: 500, y: 0, z: 0 });
    const { caption } = nodeObject(canvas, 1);
    expect(caption).toBeInstanceOf(Sprite);

    node.x = 10000;
    last3D().controlsChanged();
    expect(caption!.visible).toBe(false);
    canvas.setConfig({ largeGraph: { viewportPadding: 10000 } });
    expect(caption!.visible).toBe(true);
  });

  it("culls link captions at their actual midpoint, not at their endpoints", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ largeGraph: { lowZoomThreshold: 0 } });
    const link = canvas.getGraphData().links[0];
    const factory = linkLabelFactory();
    const label = factory(link);
    const position = last3D().callback("linkPositionUpdate");
    position(label.parent, { start: { x: 9000, y: 0, z: 0 }, end: { x: 11000, y: 0, z: 0 } }, link);
    expect(label.visible).toBe(false);
    canvas.setConfig({ dimmed: true, isLinkDimmed: () => true, dimOpacity: 0.2 });
    expect(label.material.opacity).toBe(1);

    position(label.parent, { start: { x: -10000, y: 0, z: 0 }, end: { x: 10000, y: 0, z: 0 } }, link);
    expect(label.visible).toBe(true);
    expect(label.material.opacity).toBe(0.2);
    expect(last3D().data.links).toContain(link);
  });

  it("uses the curved link midpoint for caption culling", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ largeGraph: { lowZoomThreshold: 0 } });
    const link = canvas.getGraphData().links[0];
    const factory = linkLabelFactory();
    const label = factory(link);
    Object.assign(link, { __curve: new QuadraticBezierCurve3(new Vector3(-100, 0, 0), new Vector3(20000, 0, 0), new Vector3(100, 0, 0)) });

    last3D().callback("linkPositionUpdate")(label.parent, {
      start: { x: -100, y: 0, z: 0 }, end: { x: 100, y: 0, z: 0 },
    }, link);
    expect(label.visible).toBe(false);
    expect(label.position.x).toBe(10000);
  });

  it("reveals deferred captions when resizing widens the camera view", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ largeGraph: { lowZoomThreshold: 0 } });
    const node = canvas.getGraphData().nodes[0];
    Object.assign(node, { x: 2000, y: 0, z: 0 });
    const { body, caption } = nodeObject(canvas, 1);
    expect(caption).toBeUndefined();

    canvas.setWidth(10000);
    expect(body.parent!.children[2]).toBeInstanceOf(Sprite);
    expect(body.parent!.children[2].visible).toBe(true);
  });

  it("refreshes cached captions when data changes on an incremental update", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ captionsKeys: ["name"] });
    const { body, caption: previous } = nodeObject(canvas, 1);
    const group = body.parent!;

    canvas.setGraphData({ ...DATA, nodes: DATA.nodes.map(node => ({ ...node, data: { name: "updated" } })) });

    expect(group.children[2]).not.toBe(previous);
    expect(group.children).not.toContain(previous);
    expect(group.children[2]).toBeInstanceOf(Sprite);
  });

  it("reuses low-zoom detail settings in 3D without rebuilding link widths", async () => {
    const canvas = await canvasIn3D();
    const { caption } = nodeObject(canvas, 1);
    const link = canvas.getGraphData().links[0];
    const factory = linkLabelFactory();
    const linkLabel = factory(link);
    const widths = last3D().callsTo("linkWidth").length;

    canvas.zoom(2);
    expect(caption!.visible).toBe(true);
    expect(linkLabel.visible).toBe(true);
    expect(last3D().callback("linkDirectionalArrowLength")(link)).toBeGreaterThan(0);

    canvas.zoom(0.5);
    expect(caption!.visible).toBe(false);
    expect(linkLabel.visible).toBe(false);
    expect(last3D().callback("linkDirectionalArrowLength")(link)).toBe(0);
    expect(last3D().callsTo("linkWidth")).toHaveLength(widths);

    canvas.setConfig({ largeGraph: { skipLabelsAtLowZoom: false } });
    expect(caption!.visible).toBe(true);
    expect(linkLabel.visible).toBe(false);
    canvas.setConfig({ largeGraph: { enabled: false } });
    expect(linkLabel.visible).toBe(true);
    expect(last3D().callback("linkDirectionalArrowLength")(link)).toBeGreaterThan(0);
  });

  it("updates detail visibility when the camera is moved by controls", async () => {
    const canvas = await canvasIn3D();
    const { caption } = nodeObject(canvas, 1);
    last3D().simulateDrag({ x: 0, y: 0, z: 100 }, { x: 0, y: 0, z: 0 });
    last3D().controlsChanged();
    expect(caption!.visible).toBe(true);
    last3D().simulateDrag({ x: 0, y: 0, z: 2000 }, { x: 0, y: 0, z: 0 });
    last3D().controlsChanged();
    expect(caption!.visible).toBe(false);
  });

  it("outlines selected nodes and fades dimmed ones, in place", async () => {
    const canvas = await canvasIn3D();
    const parts = nodeObject(canvas, 1);

    canvas.setConfig({
      isNodeSelected: (node) => node.id === 1,
      dimmed: true,
      isNodeDimmed: (node) => node.id === 1,
      dimOpacity: 0.2,
    });

    expect(parts.outline.visible).toBe(true);
    expect(parts.body.material.opacity).toBe(0.2);
    expect(parts.body.material.transparent).toBe(true);
    expect((parts.caption!.material as SpriteMaterial).opacity).toBe(0.2);
  });

  it("redraws a caption in place when the caption keys change", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ captionsKeys: ["name"] });
    const { body, caption: before } = nodeObject(canvas, 1);
    const group = body.parent!;

    // No such property: the caption falls back to the node id.
    canvas.setConfig({ captionsKeys: ["missing"] });

    const after = group.children[2];
    expect(after).toBeInstanceOf(Sprite);
    expect(after).not.toBe(before);
    expect(group.children).not.toContain(before);
  });

  it("builds a square node as a cube", async () => {
    const canvas = createCanvas();
    canvas.setData({ nodes: [{ ...DATA.nodes[0], shape: "square" }], links: [] });
    await canvas.setDimension("3d");

    expect(nodeObject(canvas, 1).body.geometry).toBeInstanceOf(BoxGeometry);
  });

  it("shares smooth sphere geometry across different node sizes without sharing materials", async () => {
    const canvas = createCanvas();
    canvas.setData({
      nodes: [{ ...DATA.nodes[0], size: 10 }, { ...DATA.nodes[1], size: 30 }],
      links: [],
    });
    await canvas.setDimension("3d");
    const first = nodeObject(canvas, 1);
    const second = nodeObject(canvas, 2);

    expect(first.body.geometry).toBe(second.body.geometry);
    expect(first.body.geometry).toBe(first.outline.geometry);
    expect(first.body.geometry.getAttribute("position").count).toBe(1225);
    expect(first.body.scale.x).toBe(10);
    expect(second.body.scale.x).toBe(30);
    expect(first.outline.scale.x).toBe(10.5);
    expect(first.body.material).not.toBe(second.body.material);
  });

  it("reuses identical caption textures but keeps opacity independent", async () => {
    const canvas = createCanvas();
    canvas.setData({
      nodes: DATA.nodes.map(node => ({ ...node, data: { name: "shared" } })),
      links: [],
    });
    canvas.setConfig({ captionsKeys: ["name"] });
    await canvas.setDimension("3d");
    const first = nodeObject(canvas, 1);
    const second = nodeObject(canvas, 2);
    const texture = first.caption!.material.map!;
    const disposed = vi.spyOn(texture, "dispose");

    expect(second.caption!.material.map).toBe(texture);
    expect(second.caption!.material).not.toBe(first.caption!.material);
    canvas.setConfig({ dimmed: true, isNodeDimmed: node => node.id === 1, dimOpacity: 0.2 });
    expect(first.caption!.material.opacity).toBe(0.2);
    expect(second.caption!.material.opacity).toBe(1);
    canvas.setConfig({ captionsKeys: ["missing"] });
    expect(disposed).not.toHaveBeenCalled();
    await canvas.setDimension("2d");
    expect(disposed).toHaveBeenCalled();
    expect(last3D().contextLost).toBe(true);
  });

  it("shares relationship textures and caps unusually long captions", async () => {
    const canvas = await canvasIn3D();
    const factory = linkLabelFactory();
    const link = canvas.getGraphData().links[0];
    const first = factory(link);
    const second = factory({ ...link, id: 20 });
    expect(first.material.map).toBe(second.material.map);
    expect(first.material).not.toBe(second.material);
    const long = factory({ ...link, relationship: "x".repeat(10000) });
    expect(long.material.map!.image.width).toBe(2048);
  });

  it("shares shaft materials without leaking color changes across links", async () => {
    const canvas = await canvasIn3D();
    const factory = last3D().props.get("linkThreeObject") as (link: GraphLink) => LinkShaft;
    const link = canvas.getGraphData().links[0];
    const first = factory(link).children[0] as Mesh<BufferGeometry, LineBasicMaterial>;
    const second = factory({ ...link, id: 20 }).children[0] as Mesh<BufferGeometry, LineBasicMaterial>;
    expect(first.material).toBe(second.material);
    link.color = "#ff0000";
    canvas.setConfig({ dimmed: true, isLinkDimmed: () => false });
    expect(first.material).not.toBe(second.material);
    expect(first.material.color.getHex()).toBe(0xff0000);
    expect(second.material.color.getHex()).not.toBe(0xff0000);
    const disposed = vi.spyOn(first.material, "dispose");
    await canvas.setDimension("2d");
    expect(disposed).toHaveBeenCalled();
  });

  it("shows a configurable halo around a selected 3D link only", async () => {
    const canvas = await canvasIn3D();
    setThreeDConfig(canvas, { linkWidth: 2, linkWidthSelected: 4 });
    const link = canvas.getGraphData().links[0];
    const factory = last3D().props.get("linkThreeObject") as (current: GraphLink) => LinkShaft;
    const shaft = factory(link);

    expect(shaft.getObjectByName("selected-link-glow")).toBeUndefined();
    canvas.setConfig({
      isLinkSelected: current => current.id === link.id,
      linkStyle: {
        selectedGlowColor: [255, 0, 0],
        selectedGlowOpacity: 0.6,
        selectedGlowSpread: 4,
      },
    });
    const glow = shaft.getObjectByName("selected-link-glow") as Mesh;
    expect(glow.visible).toBe(false);
    const glowMaterial = glow.material as ShaderMaterial;
    expect(glowMaterial.uniforms.glowColor.value.getHex()).toBe(0xff0000);
    expect(glowMaterial.uniforms.glowOpacity.value).toBeCloseTo(0.6);
    canvas.setConfig({
      dimmed: true,
      isLinkDimmed: current => current.id === link.id,
      dimOpacity: 0.2,
    });
    expect(glowMaterial.uniforms.glowOpacity.value).toBeCloseTo(0.12);

    const update = last3D().props.get("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    update(shaft, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100, y: 0, z: 0 },
    }, link);
    expect(glow.visible).toBe(true);
    const shaftMesh = shaft.children[0] as Mesh;
    shaft.updateMatrixWorld(true);
    const glowBounds = new Box3().setFromObject(glow);
    const shaftBounds = new Box3().setFromObject(shaftMesh);
    const glowHeight = glowBounds.max.y - glowBounds.min.y;
    const shaftHeight = shaftBounds.max.y - shaftBounds.min.y;
    expect(glowHeight - shaftHeight).toBeGreaterThan(7);

    canvas.setConfig({ linkStyle: { selectedGlowSpread: 12 } });
    shaft.updateMatrixWorld(true);
    const updatedGlowBounds = new Box3().setFromObject(glow);
    const updatedGlowHeight = updatedGlowBounds.max.y - updatedGlowBounds.min.y;
    expect(updatedGlowHeight).toBeGreaterThan(glowHeight);

    canvas.setConfig({ isLinkSelected: () => false });
    expect(shaft.getObjectByName("selected-link-glow")).toBeUndefined();
  });

  it("uses node-style depth occlusion for selected link glow", async () => {
    const canvas = await canvasIn3D();
    const node = canvas.getGraphData().nodes[0];
    const link = canvas.getGraphData().links[0];
    canvas.setConfig({
      isNodeSelected: current => current.id === node.id,
      isLinkSelected: () => true,
      nodeStyle: {
        selectedGlowColor: [1, 2, 3],
        selectedGlowOpacity: 0.6,
        selectedGlowSpread: 10,
      },
      linkStyle: {
        selectedGlowColor: [4, 5, 6],
        selectedGlowOpacity: 0.4,
        selectedGlowSpread: 8,
      },
    });

    const nodeGlow = nodeObject(canvas, node.id).selectedGlow;
    expect(nodeGlow).toBeDefined();
    if (!nodeGlow) return;
    const nodeMaterial = nodeGlow.material as ShaderMaterial;
    const factory = last3D().props.get("linkThreeObject") as (current: GraphLink) => LinkShaft;
    const shaft = factory(link);
    const linkHalo = shaft.getObjectByName("selected-link-glow") as Mesh;
    const linkShader = linkHalo.material as ShaderMaterial;

    expect(nodeMaterial.uniforms.glowColor.value.getHex()).toBe(0x010203);
    expect(nodeMaterial.uniforms.glowOpacity.value).toBeCloseTo(0.6);
    expect(linkShader.uniforms.glowColor.value.getHex()).toBe(0x040506);
    expect(linkShader.uniforms.glowOpacity.value).toBeCloseTo(0.4);
    expect(linkShader.side).toBe(DoubleSide);
    expect(nodeMaterial.depthTest).toBe(true);
    expect(shaft.material.depthTest).toBe(true);
    expect(linkShader.depthTest).toBe(true);
    expect(linkShader.depthWrite).toBe(false);
  });

  it("keeps the selected 3D halo dashed like the rendered link", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkWidth: 2, linkDashPattern: () => [4, 6] });
    canvas.setData(DATA);
    canvas.setConfig({ isLinkSelected: () => true });
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => LinkShaft;
    const shaft = factory(link);
    const update = graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    update(shaft, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100, y: 0, z: 0 },
    }, link);

    const glow = shaft.getObjectByName("selected-link-glow") as Mesh;
    const dashedLink = shaft.getObjectByName("link-dash") as Mesh;
    expect(glow.material).toBeInstanceOf(ShaderMaterial);
    expect(glow.visible).toBe(true);
    expect(dashedLink.geometry.drawRange.count).toBeGreaterThan(0);
    expect(glow.geometry.getAttribute("position").count).toBeGreaterThan(0);

    const positions = glow.geometry.getAttribute("position");
    const indices = glow.geometry.getIndex()!;
    const bridgesDashGap = Array.from({ length: indices.count / 3 }, (_, triangle) => {
      const xs = [0, 1, 2].map(vertex => positions.getX(indices.getX(triangle * 3 + vertex)));
      return Math.min(...xs) < 16 && Math.max(...xs) > 21;
    }).some(Boolean);
    expect(bridgesDashGap).toBe(false);
  });

  it("uses one shader for the complete shaft and arrow halo", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ isLinkSelected: () => true });
    const link = canvas.getGraphData().links[0];
    const factory = last3D().props.get("linkThreeObject") as (current: GraphLink) => LinkShaft;
    const shaft = factory(link);
    const update = last3D().props.get("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    update(shaft, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100, y: 0, z: 0 },
    }, link);

    const glow = shaft.getObjectByName("selected-link-glow") as Mesh<BufferGeometry, ShaderMaterial>;
    expect(glow.material.uniforms.glowOpacity.value).toBeGreaterThan(0);
    expect(glow.material.uniforms.glowColor.value.getHex()).toBeGreaterThan(0);
    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(1);
    expect(shaft.getObjectByName("selected-link-arrow-glow")).toBeUndefined();
  });

  it("allocates 3D link glow layers only while selected", async () => {
    const canvas = await canvasIn3D();
    const link = canvas.getGraphData().links[0];
    const factory = last3D().props.get("linkThreeObject") as (current: GraphLink) => LinkShaft;
    const shaft = factory(link);

    expect(shaft.getObjectByName("selected-link-glow")).toBeUndefined();
    canvas.setConfig({ isLinkSelected: () => true });
    expect(shaft.getObjectByName("selected-link-glow")).toBeDefined();
    canvas.setConfig({ isLinkSelected: () => false });
    expect(shaft.getObjectByName("selected-link-glow")).toBeUndefined();
  });

  it("bounds retained shaft materials when link colors change", async () => {
    const canvas = await canvasIn3D();
    const factory = last3D().props.get("linkThreeObject") as (link: GraphLink) => LinkShaft;
    const link = canvas.getGraphData().links[0];
    const first = factory({ ...link }).children[0] as Mesh<BufferGeometry, LineBasicMaterial>;
    const disposed = vi.spyOn(first.material, "dispose");
    for (let id = 1; id <= 256; id++) {
      factory({ ...link, id, color: `#${id.toString(16).padStart(6, "0")}` });
    }
    canvas.setConfig({ isLinkSelected: () => false });
    expect(disposed).toHaveBeenCalled();
  });

  it("keeps 257 active shaft materials stable through unchanged restyles", async () => {
    const canvas = createCanvas();
    canvas.setData({
      nodes: DATA.nodes,
      links: Array.from({ length: 257 }, (_, id) => ({ ...DATA.links[0], id, color: `#${id.toString(16).padStart(6, "0")}` })),
    });
    await canvas.setDimension("3d");
    const factory = last3D().props.get("linkThreeObject") as (link: GraphLink) => LinkShaft;
    const shafts = canvas.getGraphData().links.map(factory);
    const materials = shafts.map(shaft => shaft.material);
    const disposals = materials.map(material => vi.spyOn(material, "dispose"));
    for (let i = 0; i < 3; i++) canvas.setConfig({ isLinkSelected: () => false });
    expect(shafts.map(shaft => shaft.material)).toEqual(materials);
    for (const disposal of disposals) expect(disposal).not.toHaveBeenCalled();
  });

  it("updates shaft geometry on selection and disposes replacements and removed links", async () => {
    const canvas = await canvasIn3D();
    finish3DLayout();
    const link = canvas.getGraphData().links[0];
    const factory = last3D().props.get("linkThreeObject") as (link: GraphLink) => LinkShaft;
    const first = factory(link);
    const original = first.children[0] as Mesh;
    const disposed = vi.spyOn(original.geometry, "dispose");
    canvas.setConfig({ isLinkSelected: () => true });
    expect(first.children[0].type).toBe("Mesh");
    expect(disposed).toHaveBeenCalledOnce();
    canvas.setConfig({ isLinkSelected: () => false });
    expect(first.children[0].type).toBe("Line");
    const old = vi.spyOn((first.children[0] as Mesh).geometry, "dispose");
    const replacement = factory(link);
    expect(old).toHaveBeenCalledOnce();
    const removed = vi.spyOn((replacement.children[0] as Mesh).geometry, "dispose");
    canvas.setData({ nodes: DATA.nodes, links: [] });
    finish3DLayout();
    expect(removed).toHaveBeenCalledOnce();
  });

  it("keeps repeated relationship captions cached after many unique node captions", async () => {
    const canvas = createCanvas();
    canvas.setData({
      nodes: Array.from({ length: 300 }, (_, id) => ({ ...DATA.nodes[0], id, data: { name: `Node ${id}` } })),
      links: DATA.links,
    });
    canvas.setConfig({ captionsKeys: ["name"] });
    await canvas.setDimension("3d");
    for (let id = 0; id < 300; id++) nodeObject(canvas, id);

    const factory = linkLabelFactory();
    const link = canvas.getGraphData().links[0];
    const first = factory(link);
    const second = factory({ ...link, id: 20 });
    expect(first.material.map).toBe(second.material.map);
  });

  it("bounds retained caption pixels even when captions are wide", async () => {
    const canvas = await canvasIn3D();
    const factory = linkLabelFactory();
    const link = canvas.getGraphData().links[0];
    const first = factory({ ...link, relationship: "x".repeat(10000) });
    const disposed = vi.spyOn(first.material.map!, "dispose");
    for (let id = 1; id <= 8; id++) {
      factory({ ...link, id, relationship: `${id}${"x".repeat(10000)}` });
    }
    // At 2048 * 64 pixels each, at most eight wide textures fit in the cache.
    expect(disposed).toHaveBeenCalled();
  });

  it("disposes shared geometry and releases the WebGL context on unmount", async () => {
    const canvas = await canvasIn3D();
    const { body } = nodeObject(canvas, 1);
    const disposed = vi.spyOn(body.geometry, "dispose");
    const graph = last3D();
    canvas.remove();
    expect(disposed).toHaveBeenCalled();
    expect(graph.destroyed).toBe(true);
    expect(graph.contextLost).toBe(true);
  });

  it("labels links with their relationship, faded when dimmed", async () => {
    const canvas = await canvasIn3D();
    canvas.setConfig({ dimmed: true, isLinkDimmed: () => true, dimOpacity: 0.3 });

    const factory = linkLabelFactory();
    const label = factory(canvas.getGraphData().links[0]);

    expect(label).toBeInstanceOf(Sprite);
    expect(label.material.opacity).toBe(0.3);
  });

  it("does not add a solid link label as its own child", async () => {
    const canvas = await canvasIn3D();
    const add = vi.spyOn(Object3D.prototype, "add");
    const factory = last3D().props.get("linkThreeObject") as (link: GraphLink) => Object3D;

    factory(canvas.getGraphData().links[0]);

    expect(add.mock.contexts.some((parent, index) => add.mock.calls[index][0] === parent)).toBe(false);
    add.mockRestore();
  });

  it("places link labels halfway along the link", async () => {
    await canvasIn3D();
    const update = last3D().props.get("linkPositionUpdate") as (obj: Object3D, coords: object, link: object) => void;
    const label = new Object3D();
    const shaft = new LinkShaft(label, 0, new LineBasicMaterial({ color: "#888888" }));

    update(shaft, { start: { x: 0, y: 0, z: 0 }, end: { x: 10, y: 20, z: 30 } }, { target: { size: 10 } });

    expect(label.position.toArray()).toEqual([5, 10, 15]);
  });

  it("rebuilds every object on refresh, for size and shape changes", async () => {
    const canvas = await canvasIn3D();
    const refreshes = last3D().callsTo("refresh").length;

    canvas.refresh();

    expect(last3D().callsTo("refresh")).toHaveLength(refreshes + 1);
  });
});

describe("3D idle rendering", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  it("pauses settled scenes and wakes for style, resize and camera changes", async () => {
    const canvas = await canvasIn3D();
    vi.useFakeTimers();
    const graph = last3D();
    graph.callback("onEngineStop")();
    await vi.advanceTimersByTimeAsync(200);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(1);

    canvas.setConfig({ isNodeSelected: () => true });
    expect(graph.callsTo("resumeAnimation")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(2);

    canvas.setWidth(700);
    expect(graph.callsTo("resumeAnimation")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(200);
    canvas.zoom(2);
    expect(graph.callsTo("resumeAnimation")).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(150);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(200);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(4);
  });

  it("does not pause simulation or a held pointer and wakes on subsequent pointer motion", async () => {
    const canvas = await canvasIn3D();
    vi.useFakeTimers();
    const graph = last3D();
    canvas.setAnimation(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(0);

    graph.container.dispatchEvent(new Event("pointerdown"));
    graph.callback("onEngineStop")();
    await vi.advanceTimersByTimeAsync(500);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(0);
    window.dispatchEvent(new Event("pointerup"));
    await vi.advanceTimersByTimeAsync(200);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(1);

    graph.container.dispatchEvent(new Event("pointermove"));
    expect(graph.callsTo("resumeAnimation")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(2);
    canvas.setAnimation(false);
    canvas.setAnimation(true);
    expect(graph.callsTo("resumeAnimation")).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(2);
  });

  it("waits for control damping to settle before sleeping", async () => {
    await canvasIn3D();
    vi.useFakeTimers();
    const graph = last3D();
    graph.callback("onEngineStop")();
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(100);
      graph.controlsChanged();
    }
    expect(graph.callsTo("pauseAnimation")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(1);
  });

  it("keeps a drag-reheated local simulation awake until its next engine stop", async () => {
    await canvasIn3D();
    vi.useFakeTimers();
    const graph = last3D();
    graph.callback("onEngineStop")();
    await vi.advanceTimersByTimeAsync(200);
    const pauses = graph.callsTo("pauseAnimation").length;
    graph.container.dispatchEvent(new Event("pointerdown"));
    graph.callback("onEngineTick")();
    window.dispatchEvent(new Event("pointerup"));
    await vi.advanceTimersByTimeAsync(500);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(pauses);
    graph.callback("onEngineStop")();
    await vi.advanceTimersByTimeAsync(200);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(pauses + 1);
  });

  it("removes activity listeners and cancels pending idle work on disconnect", async () => {
    const canvas = await canvasIn3D();
    vi.useFakeTimers();
    const graph = last3D();
    graph.callback("onEngineStop")();
    canvas.remove();
    const pauses = graph.callsTo("pauseAnimation").length;
    const resumes = graph.callsTo("resumeAnimation").length;
    graph.container.dispatchEvent(new Event("pointermove"));
    graph.controlsChanged();
    window.dispatchEvent(new Event("pointerup"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(graph.callsTo("pauseAnimation")).toHaveLength(pauses);
    expect(graph.callsTo("resumeAnimation")).toHaveLength(resumes);
    expect(graph.destroyed).toBe(true);
  });
});

describe("3D custom renderers and links", () => {
  type RenderState = { selected: boolean; dimmed: boolean; opacity: number };
  type Coordinates = { start: { x: number; y: number; z: number }; end: { x: number; y: number; z: number } };

  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
      measureText: (text: string) => ({ width: text.length * 10 }),
      fillRect: () => {},
      fillText: () => {},
    }) as unknown as CanvasRenderingContext2D);
  });

  it("recreates custom node visuals with current state on visual and data changes", async () => {
    const nodeObject = vi.fn((_node: GraphNode, _state: RenderState) => new Group());
    const canvas = createCanvas();
    setThreeDConfig(canvas, { nodeObject });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("nodeThreeObject") as (node: GraphNode) => Object3D;
    const node = canvas.getGraphData().nodes[0];
    factory(node);
    expect(nodeObject).toHaveBeenCalledTimes(1);
    expect(nodeObject).toHaveBeenLastCalledWith(node, { selected: false, dimmed: false, opacity: 1 });

    canvas.setConfig({ foregroundColor: "#ffffff" });
    expect(nodeObject).toHaveBeenCalledTimes(1);

    canvas.setConfig({
      isNodeSelected: (current) => current.id === node.id,
      dimmed: true,
      isNodeDimmed: (current) => current.id === node.id,
      dimOpacity: 0.25,
    });

    expect(nodeObject).toHaveBeenCalledTimes(2);
    expect(nodeObject).toHaveBeenLastCalledWith(node, { selected: true, dimmed: true, opacity: 0.25 });

    canvas.setGraphData({
      nodes: DATA.nodes.map((current) => ({ ...current, data: { name: `${current.data.name}-updated` } })),
      links: DATA.links,
    });

    expect(nodeObject).toHaveBeenCalledTimes(3);
    expect(nodeObject).toHaveBeenLastCalledWith(node, { selected: true, dimmed: true, opacity: 0.25 });
    expect(nodeObject.mock.calls.at(-1)?.[0].data.name).toBe("n1-updated");
  });

  it("retains shared custom resources across removals and disposes them after the final visual is released", async () => {
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const nodeObject = vi.fn(() => new Mesh(geometry, material));
    const disposeGeometry = vi.spyOn(geometry, "dispose");
    const canvas = createCanvas();
    setThreeDConfig(canvas, { nodeObject });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("nodeThreeObject") as (node: GraphNode) => Group;
    const [firstNode, secondNode] = canvas.getGraphData().nodes;
    const firstVisual = factory(firstNode).children.find((child) => child instanceof Mesh && child.geometry === geometry)!;
    const secondVisual = factory(secondNode).children.find((child) => child instanceof Mesh && child.geometry === geometry)!;

    canvas.setGraphData({ nodes: [DATA.nodes[0]], links: [] });
    finish3DLayout(graph);

    expect(secondVisual.parent).toBeNull();
    expect(disposeGeometry).not.toHaveBeenCalled();

    await canvas.setDimension("2d");

    expect(firstVisual.parent).toBeNull();
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
  });

  it("passes current endpoints and link data to the custom link position updater", async () => {
    const linkObject = vi.fn((_link: GraphLink, _state: RenderState) => new Group());
    const updatePosition = vi.fn();
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkObject, linkObjectPositionUpdate: updatePosition });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const coordinates: Coordinates = {
      start: { x: 1, y: 2, z: 3 },
      end: { x: 10, y: 20, z: 30 },
    };
    const update = graph.callback("linkPositionUpdate") as (object: Object3D, coordinates: Coordinates, link: GraphLink) => void;

    update(object, coordinates, link);

    expect(linkObject).toHaveBeenCalledWith(link, { selected: false, dimmed: false, opacity: 1 });
    expect(updatePosition).toHaveBeenCalledWith(linkObject.mock.results[0].value, coordinates, link);
    expect(linkObject).toHaveBeenCalledTimes(1);

    canvas.setConfig({
      isLinkSelected: (current) => current.id === link.id,
      dimmed: true,
      isLinkDimmed: (current) => current.id === link.id,
      dimOpacity: 0.2,
    });

    expect(linkObject).toHaveBeenLastCalledWith(link, { selected: true, dimmed: true, opacity: 0.2 });
  });

  it("reconciles resource ownership when a custom link updater replaces geometry", async () => {
    const previousGeometry = new BoxGeometry();
    const replacementGeometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposePrevious = vi.spyOn(previousGeometry, "dispose");
    const disposeReplacement = vi.spyOn(replacementGeometry, "dispose");
    const linkObject = () => new Mesh(previousGeometry, material);
    const updatePosition = (object: Object3D) => {
      (object as Mesh).geometry = replacementGeometry;
    };
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkObject, linkObjectPositionUpdate: updatePosition });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const object = (graph.callback("linkThreeObject") as (current: GraphLink) => Object3D)(link);
    const update = graph.callback("linkPositionUpdate") as (object: Object3D, coordinates: Coordinates, link: GraphLink) => void;
    update(object, {
      start: { x: 1, y: 2, z: 3 },
      end: { x: 10, y: 20, z: 30 },
    }, link);

    expect(disposePrevious).toHaveBeenCalledTimes(1);
    expect(disposeReplacement).not.toHaveBeenCalled();

    await canvas.setDimension("2d");

    expect(disposeReplacement).toHaveBeenCalledTimes(1);
  });

  it("releases custom link resources when their links are removed", async () => {
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const linkObject = vi.fn(() => new Mesh(geometry, material));
    const disposeGeometry = vi.spyOn(geometry, "dispose");
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkObject });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("linkThreeObject") as (link: GraphLink) => Group;
    const customVisual = factory(canvas.getGraphData().links[0]).children.find(
      (child) => child instanceof Mesh && child.geometry === geometry,
    )!;

    canvas.setGraphData({ nodes: [], links: [] });
    finish3DLayout(graph);

    expect(customVisual.parent).toBeNull();
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
  });

  it("keeps shared link resources leased until replacement links acquire them", async () => {
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(geometry, "dispose");
    const disposeMaterial = vi.spyOn(material, "dispose");
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkObject: () => new Mesh(geometry, material) });
    canvas.setData(structuredClone(DATA));
    await canvas.setDimension("3d");

    const graph = last3D();
    finish3DLayout(graph);
    const factory = graph.callback("linkThreeObject") as (link: GraphLink) => Object3D;
    factory(canvas.getGraphData().links[0]);
    canvas.setData({
      nodes: structuredClone(DATA.nodes),
      links: [{ ...DATA.links[0], id: 11 }],
    });

    expect(disposeGeometry).not.toHaveBeenCalled();
    expect(disposeMaterial).not.toHaveBeenCalled();
    expect(() => factory(canvas.getGraphData().links[0])).not.toThrow();
    finish3DLayout(graph);
    expect(disposeGeometry).not.toHaveBeenCalled();
    expect(disposeMaterial).not.toHaveBeenCalled();

    canvas.setGraphData({ nodes: DATA.nodes, links: [] });
    finish3DLayout(graph);
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
    expect(disposeMaterial).toHaveBeenCalledTimes(1);
  });

  it("keeps link resources leased until same-id replacement visuals acquire them", async () => {
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(geometry, "dispose");
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkObject: () => new Mesh(geometry, material) });
    canvas.setData(structuredClone(DATA));
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("linkThreeObject") as (link: GraphLink) => Object3D;
    factory(canvas.getGraphData().links[0]);
    canvas.setGraphData(structuredClone(DATA));

    expect(disposeGeometry).not.toHaveBeenCalled();
    expect(() => factory(canvas.getGraphData().links[0])).not.toThrow();
    expect(disposeGeometry).not.toHaveBeenCalled();

    await canvas.setDimension("2d");
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
  });

  it("keeps replaced link resources alive until all incoming link factories run", async () => {
    const sharedGeometry = new BoxGeometry();
    const replacementGeometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(sharedGeometry, "dispose");
    let incoming = false;
    const canvas = createCanvas();
    setThreeDConfig(canvas, {
      linkObject: (link) => new Mesh(incoming && link.id === 10 ? replacementGeometry : sharedGeometry, material),
    });
    canvas.setData({ nodes: DATA.nodes, links: [DATA.links[0]] });
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("linkThreeObject") as (link: GraphLink) => Object3D;
    factory(canvas.getGraphData().links[0]);
    incoming = true;
    canvas.setData({
      nodes: DATA.nodes,
      links: [DATA.links[0], { ...DATA.links[0], id: 11 }],
    });

    const [replacedLink, sharedLink] = canvas.getGraphData().links;
    factory(replacedLink);
    expect(() => factory(sharedLink)).not.toThrow();
    expect(disposeGeometry).not.toHaveBeenCalled();

    finish3DLayout(graph);
    expect(disposeGeometry).not.toHaveBeenCalled();

    canvas.setGraphData({ nodes: [], links: [] });
    finish3DLayout(graph);
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
  });

  it("keeps shared link resources alive across a restyle pass", async () => {
    const sharedGeometry = new BoxGeometry();
    const otherGeometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(sharedGeometry, "dispose");
    const canvas = createCanvas();
    setThreeDConfig(canvas, {
      linkObject: (_link, state) => new Mesh(state.selected ? sharedGeometry : otherGeometry, material),
    });
    canvas.setConfig({ isLinkSelected: (link) => link.id === 10 });
    canvas.setData({
      nodes: DATA.nodes,
      links: [DATA.links[0], { ...DATA.links[0], id: 11 }],
    });
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("linkThreeObject") as (link: GraphLink) => Object3D;
    for (const link of canvas.getGraphData().links) factory(link);

    expect(() => canvas.setConfig({ isLinkSelected: (link) => link.id === 11 })).not.toThrow();
    expect(disposeGeometry).not.toHaveBeenCalled();

    await canvas.setDimension("2d");
    expect(disposeGeometry).toHaveBeenCalledOnce();
  });

  it("releases the current link visual after a same-id replacement following restyle", async () => {
    const geometries = [new BoxGeometry(), new BoxGeometry(), new BoxGeometry()];
    const disposeGeometries = geometries.map((geometry) => vi.spyOn(geometry, "dispose"));
    let geometryIndex = 0;
    const linkObject = vi.fn(() => new Mesh(geometries[geometryIndex++], new MeshBasicMaterial()));
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkObject });
    canvas.setData(structuredClone(DATA));
    await canvas.setDimension("3d");

    const graph = last3D();
    finish3DLayout(graph);
    const factory = graph.callback("linkThreeObject") as (link: GraphLink) => Object3D;
    const link = canvas.getGraphData().links[0];
    factory(link);
    canvas.setConfig({ isLinkSelected: () => true });
    expect(linkObject).toHaveBeenCalledTimes(2);

    factory(link);
    expect(disposeGeometries[1]).toHaveBeenCalledTimes(1);

    await canvas.setDimension("2d");
    expect(disposeGeometries[2]).toHaveBeenCalledTimes(1);
  });

  it("releases removed node leases after full replacements while preserving same-id resources", async () => {
    const removedGeometry = new BoxGeometry();
    const retainedGeometry = new BoxGeometry();
    const disposeRemovedGeometry = vi.spyOn(removedGeometry, "dispose");
    const disposeRetainedGeometry = vi.spyOn(retainedGeometry, "dispose");
    const canvas = createCanvas();
    setThreeDConfig(canvas, {
      nodeObject: (node) => new Mesh(node.id === 1 ? removedGeometry : retainedGeometry, new MeshBasicMaterial()),
    });
    canvas.setData(structuredClone(DATA));
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("nodeThreeObject") as (node: GraphNode) => Group;
    for (const node of canvas.getGraphData().nodes) factory(node);

    canvas.setData({ nodes: [DATA.nodes[1]], links: [] });
    finish3DLayout(graph);
    expect(disposeRemovedGeometry).toHaveBeenCalledTimes(1);
    expect(disposeRetainedGeometry).not.toHaveBeenCalled();

    expect(() => factory(canvas.getGraphData().nodes[0])).not.toThrow();
    await canvas.setDimension("2d");
    expect(disposeRetainedGeometry).toHaveBeenCalledTimes(1);
  });

  it("keeps shared node resources leased until replacement IDs acquire them", async () => {
    const geometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(geometry, "dispose");
    const disposeMaterial = vi.spyOn(material, "dispose");
    const canvas = createCanvas();
    setThreeDConfig(canvas, { nodeObject: () => new Mesh(geometry, material) });
    canvas.setData(structuredClone(DATA));
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("nodeThreeObject") as (node: GraphNode) => Group;
    factory(canvas.getGraphData().nodes[0]);
    canvas.setData({
      nodes: [{ id: 3, labels: ["C"], visible: true, color: "#0000ff", data: {} }],
      links: [],
    });

    expect(disposeGeometry).not.toHaveBeenCalled();
    expect(disposeMaterial).not.toHaveBeenCalled();
    expect(() => factory(canvas.getGraphData().nodes[0])).not.toThrow();
    finish3DLayout(graph);
    expect(disposeGeometry).not.toHaveBeenCalled();
    expect(disposeMaterial).not.toHaveBeenCalled();

    canvas.setGraphData({ nodes: [], links: [] });
    finish3DLayout(graph);
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
    expect(disposeMaterial).toHaveBeenCalledTimes(1);
  });

  it("keeps replaced node resources alive until all incoming node factories run", async () => {
    const sharedGeometry = new BoxGeometry();
    const replacementGeometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(sharedGeometry, "dispose");
    let incoming = false;
    const canvas = createCanvas();
    setThreeDConfig(canvas, {
      nodeObject: (node) => new Mesh(incoming && node.id === 1 ? replacementGeometry : sharedGeometry, material),
    });
    canvas.setData({ nodes: [DATA.nodes[0]], links: [] });
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("nodeThreeObject") as (node: GraphNode) => Group;
    factory(canvas.getGraphData().nodes[0]);
    incoming = true;
    canvas.setData({ nodes: DATA.nodes, links: [] });

    const [replacedNode, sharedNode] = canvas.getGraphData().nodes;
    factory(replacedNode);
    expect(() => factory(sharedNode)).not.toThrow();
    expect(disposeGeometry).not.toHaveBeenCalled();

    finish3DLayout(graph);
    expect(disposeGeometry).not.toHaveBeenCalled();

    canvas.setGraphData({ nodes: [], links: [] });
    finish3DLayout(graph);
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
  });

  it("keeps shared node resources alive across a restyle pass", async () => {
    const sharedGeometry = new BoxGeometry();
    const otherGeometry = new BoxGeometry();
    const material = new MeshBasicMaterial();
    const disposeGeometry = vi.spyOn(sharedGeometry, "dispose");
    const canvas = createCanvas();
    setThreeDConfig(canvas, {
      nodeObject: (_node, state) => new Mesh(state.selected ? sharedGeometry : otherGeometry, material),
    });
    canvas.setConfig({ isNodeSelected: (node) => node.id === 1 });
    canvas.setData({ nodes: DATA.nodes, links: [] });
    await canvas.setDimension("3d");

    const graph = last3D();
    const factory = graph.callback("nodeThreeObject") as (node: GraphNode) => Group;
    for (const node of canvas.getGraphData().nodes) factory(node);

    expect(() => canvas.setConfig({ isNodeSelected: (node) => node.id === 2 })).not.toThrow();
    expect(disposeGeometry).not.toHaveBeenCalled();

    await canvas.setDimension("2d");
    expect(disposeGeometry).toHaveBeenCalledOnce();
  });

  it("does not release replaced node resources on an engine tick before refresh factories run", async () => {
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    try {
      const sharedGeometry = new BoxGeometry();
      const replacementGeometry = new BoxGeometry();
      const material = new MeshBasicMaterial();
      const disposeGeometry = vi.spyOn(sharedGeometry, "dispose");
      let refreshed = false;
      const canvas = createCanvas();
      setThreeDConfig(canvas, {
        nodeObject: (node) => new Mesh(
          refreshed && node.id === 1 ? replacementGeometry : sharedGeometry,
          material,
        ),
      });
      canvas.setData({ nodes: [DATA.nodes[0]], links: [] });
      await canvas.setDimension("3d");

      const graph = last3D();
      const factory = graph.callback("nodeThreeObject") as (node: GraphNode) => Group;
      factory(canvas.getGraphData().nodes[0]);
      refreshed = true;
      const secondNode = { ...DATA.nodes[1] };
      canvas.getGraphData().nodes.push(secondNode);
      canvas.refresh();

      graph.callback("onEngineTick")();
      factory(canvas.getGraphData().nodes[0]);
      expect(() => factory(secondNode)).not.toThrow();
      expect(disposeGeometry).not.toHaveBeenCalled();

      frame?.(0);
      expect(disposeGeometry).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("retains node labels, selection outlines, visibility, and ray picking around custom visuals", async () => {
    const customMesh = new Mesh(new BoxGeometry(4, 4, 4), new MeshBasicMaterial());
    const nodeObject = vi.fn(() => customMesh);
    const canvas = createCanvas();
    setThreeDConfig(canvas, { nodeObject });
    canvas.setConfig({ captionsKeys: ["name"], isNodeSelected: (node) => node.id === 1 });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const node = canvas.getGraphData().nodes[0];
    const factory = graph.callback("nodeThreeObject") as (current: GraphNode) => Group;
    const root = factory(node);
    const outline = root.children.find((child) => child.name === "node-outline") as Mesh | undefined;
    const selectedGlow = root.children.find((child) => child.name === "selected-node-glow") as Mesh | undefined;
    const label = root.children.find((child) => child instanceof Sprite);
    const nodeLabel = graph.callback("nodeLabel") as (current: GraphNode) => string;
    const raycaster = new Raycaster(new Vector3(0, 0, 10), new Vector3(0, 0, -1));
    raycaster.camera = graph.cameraObject;

    root.updateMatrixWorld(true);

    expect(root.children).toContain(customMesh);
    expect(outline?.visible).toBe(true);
    expect(outline?.material).toBeInstanceOf(MeshBasicMaterial);
    expect(selectedGlow?.material).toBeInstanceOf(ShaderMaterial);
    expect(label).toBeInstanceOf(Sprite);
    expect(nodeLabel(node)).toBe("n1");
    expect(graph.props.get("nodeVisibility")).toBe("visible");
    expect(raycaster.intersectObject(root, true).some(({ object }) => object === customMesh)).toBe(true);
  });

  it("applies world-unit dash patterns to straight and curved links while keeping solid links native", async () => {
    const dashPattern = vi.fn((link: GraphLink) => link.relationship === "DASH" ? [4, 2] : []);
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkDashPattern: dashPattern });
    canvas.setData({
      nodes: DATA.nodes,
      links: [{ ...DATA.links[0], relationship: "DASH" }],
    });
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0] as GraphLink & { __curve?: QuadraticBezierCurve3 };
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const line = object.getObjectByProperty("type", "LineSegments") as LineSegments;
    const update = graph.callback("linkPositionUpdate") as (object: Object3D, coordinates: Coordinates, link: GraphLink) => void;
    const coordinates: Coordinates = {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 34, y: 0, z: 0 },
    };

    expect(line).toBeInstanceOf(LineSegments);
    expect(graph.props.get("linkThreeObjectExtend")).toBe(false);
    const patternCalls = dashPattern.mock.calls.length;
    update(object, coordinates, link);
    update(object, coordinates, link);
    expect(dashPattern).toHaveBeenCalledTimes(patternCalls);
    expect(Array.from(line.geometry.getAttribute("position").array)).toEqual([
      11.5, 0, 0, 15.5, 0, 0, 17.5, 0, 0, 21.5, 0, 0,
    ]);

    link.__curve = new QuadraticBezierCurve3(
      new Vector3(0, 0, 0),
      new Vector3(17, 17, 0),
      new Vector3(34, 0, 0),
    );
    update(object, coordinates, link);
    const curvedPositions = Array.from(line.geometry.getAttribute("position").array);
    expect(curvedPositions.some((_, index) => index % 3 === 1 && curvedPositions[index] !== 0)).toBe(true);

    const solidLink = { ...link, id: 11, relationship: "SOLID", __curve: undefined };
    const solidObject = factory(solidLink);
    expect(solidObject.getObjectByProperty("type", "LineSegments")).toBeUndefined();

    const refreshes = graph.callsTo("refresh").length;
    canvas.setGraphData({
      nodes: DATA.nodes,
      links: [{ ...DATA.links[0], relationship: "SOLID" }],
    });
    expect(graph.callsTo("refresh")).toHaveLength(refreshes + 1);
  });

  it("recomputes a cached dash pattern after refresh", async () => {
    let pattern: number[] = [];
    const dashPattern = vi.fn(() => pattern);
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkDashPattern: dashPattern });
    canvas.setData({
      nodes: DATA.nodes,
      links: [{ ...DATA.links[0], relationship: "DASH" }],
    });
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const initial = factory(link);
    expect(initial.getObjectByProperty("type", "LineSegments")).toBeUndefined();

    pattern = [4, 2];
    canvas.refresh();
    const refreshed = factory(link);

    expect(refreshed.getObjectByProperty("type", "LineSegments")).toBeInstanceOf(LineSegments);
    expect(dashPattern).toHaveBeenCalledTimes(2);
  });

  it("reuses dashed mesh buffers until growth requires disposing the old GPU buffers", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkWidth: 2, linkDashPattern: () => [4, 2] });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const update = graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    const coordinates: Coordinates = {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100, y: 0, z: 0 },
    };

    update(object, coordinates, link);
    const mesh = object.children.find((child) =>
      child instanceof Mesh && child.geometry.getAttribute("position")?.count > 0
    ) as Mesh;
    const geometry = mesh.geometry;
    const position = geometry.getAttribute("position");
    const index = geometry.getIndex()!;
    const disposeGeometry = vi.spyOn(geometry, "dispose");

    update(object, coordinates, link);
    expect(geometry.getAttribute("position")).toBe(position);
    expect(geometry.getIndex()).toBe(index);
    expect(disposeGeometry).not.toHaveBeenCalled();

    update(object, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100000, y: 0, z: 0 },
    }, link);
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
  });

  it("releases dashed line buffers before replacing them on growth", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkDashPattern: () => [4, 2] });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const line = object.getObjectByProperty("type", "LineSegments") as LineSegments;
    const update = graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    const coordinates: Coordinates = {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100, y: 0, z: 0 },
    };

    update(object, coordinates, link);
    const geometry = line.geometry;
    const position = geometry.getAttribute("position");
    const disposeGeometry = vi.spyOn(geometry, "dispose");
    update(object, coordinates, link);
    expect(geometry.getAttribute("position")).toBe(position);
    expect(disposeGeometry).not.toHaveBeenCalled();

    update(object, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100000, y: 0, z: 0 },
    }, link);
    expect(disposeGeometry).toHaveBeenCalledTimes(1);
  });

  it("trims dashed links before target nodes and arrowheads, including curved and low-zoom paths", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkDashPattern: () => [200, 1] });
    canvas.setConfig({ largeGraph: { lowZoomThreshold: 0 }, linkStyle: { edgeGap: 4 } });
    canvas.setData(structuredClone(DATA));
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0] as GraphLink & { __curve?: QuadraticBezierCurve3 };
    link.source.size = 6;
    link.target.size = 10;
    link.arrowSize = 5;
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const line = object.getObjectByProperty("type", "LineSegments") as LineSegments;
    const update = graph.callback("linkPositionUpdate") as (object: Object3D, coordinates: Coordinates, link: GraphLink) => void;
    const coordinates: Coordinates = {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100, y: 0, z: 0 },
    };

    update(object, coordinates, link);
    const straightPositions = line.geometry.getAttribute("position").array;
    expect(straightPositions.slice(0, 3)).toEqual(new Float32Array([10.5, 0, 0]));
    expect(straightPositions.slice(-3)).toEqual(new Float32Array([80.5, 0, 0]));

    const curve = new QuadraticBezierCurve3(
      new Vector3(0, 0, 0),
      new Vector3(0, 0, 0),
      new Vector3(100, 0, 0),
    );
    link.__curve = curve;
    update(object, coordinates, link);
    const curvedPositions = line.geometry.getAttribute("position").array;
    const shaft = new LinkShaft(new Object3D(), 0, new LineBasicMaterial());
    shaft.update(new Vector3(0, 0, 0), new Vector3(100, 0, 0), curve, 10.5, 5, 6.5, 4);
    const shaftLine = shaft.getObjectByProperty("type", "Line") as Line;
    const shaftEnd = shaftLine.geometry.getAttribute("position").array.slice(-3);
    const dashedEnd = curvedPositions.slice(-3);

    expect(dashedEnd).toEqual(shaftEnd);
    expect(dashedEnd[0]).toBeCloseTo(80.4994);
    expect(curvedPositions[curvedPositions.length - 3]).toBeGreaterThan(curvedPositions[curvedPositions.length - 6]);
    shaft.dispose();
    shaft.material.dispose();

    canvas.setConfig({ largeGraph: { lowZoomThreshold: 1000, skipArrowsAtLowZoom: true } });
    link.__curve = undefined;
    const refreshedObject = factory(link);
    const refreshedLine = refreshedObject.getObjectByProperty("type", "LineSegments") as LineSegments;
    update(refreshedObject, coordinates, link);
    const lowZoomPositions = refreshedLine.geometry.getAttribute("position").array;
    expect(lowZoomPositions.slice(0, 3)).toEqual(new Float32Array([10.5, 0, 0]));
    expect(lowZoomPositions.slice(-3)).toEqual(new Float32Array([85.5, 0, 0]));
  });

  it("applies the shared edge gap to both ends of a built-in 3D shaft", async () => {
    const canvas = createCanvas();
    canvas.setConfig({ linkStyle: { edgeGap: 4 } });
    canvas.setData(structuredClone(DATA));
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    link.source.size = 6;
    link.target.size = 10;
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const update = graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    update(object, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100, y: 0, z: 0 },
    }, link);
    const shaft = object as LinkShaft;
    const line = shaft.children.find(child => child instanceof Line) as Line;
    const positions = line.geometry.getAttribute("position");

    expect(positions.getX(0)).toBeCloseTo(10.5);
    expect(positions.getX(1)).toBeCloseTo(85.5);
  });

  it.each([false, true])("keeps the shaft against the arrow tail and the gap after its tip (curved: %s)", async curved => {
    const canvas = createCanvas();
    const edgeGap = 4;
    const targetStrokeWidth = 0.5;
    canvas.setConfig({
      largeGraph: { enabled: false },
      linkStyle: { edgeGap },
      nodeStyle: { strokeWidthUnselected: targetStrokeWidth },
    });
    canvas.setData(structuredClone(DATA));
    await canvas.setDimension("3d");
    canvas.zoom(2);

    const graph = last3D();
    const link = canvas.getGraphData().links[0] as GraphLink & { __curve?: QuadraticBezierCurve3 };
    link.source.size = 6;
    link.target.size = 10;
    link.arrowSize = 5;
    Object.assign(link.source, { x: 0, y: 0, z: 0 });
    Object.assign(link.target, { x: 100, y: 0, z: 0 });
    const curve = curved
      ? new QuadraticBezierCurve3(new Vector3(0, 0, 0), new Vector3(50, 45, 0), new Vector3(100, 0, 0))
      : null;
    link.__curve = curve ?? undefined;

    const arrowRelPos = graph.props.get("linkDirectionalArrowRelPos");
    expect(typeof arrowRelPos).toBe("function");
    const relativePosition = (arrowRelPos as (current: GraphLink) => number)(link);
    const arrowLength = (graph.callback("linkDirectionalArrowLength") as (current: GraphLink) => number)(link);
    const pathLength = curve?.getLength() ?? 100;
    expect(arrowLength).toBeGreaterThan(0);
    const nativeNodeRadii = link.source.size + link.target.size;
    const availableLength = pathLength - nativeNodeRadii - arrowLength;
    const arrowHeadDistance = link.source.size + arrowLength + availableLength * relativePosition;

    expect(pathLength - arrowHeadDistance).toBeCloseTo(link.target.size + targetStrokeWidth + edgeGap);

    const object = (graph.callback("linkThreeObject") as (current: GraphLink) => Object3D)(link);
    (graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void)(object, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 100, y: 0, z: 0 },
    }, link);
    const shaft = object as LinkShaft;
    shaft.setGlowStyle([59, 130, 246], 0.6, 6, true);
    const line = shaft.children.find(child => child instanceof Line) as Line;
    const positions = line.geometry.getAttribute("position");
    const arrowTailParameter = (arrowHeadDistance - arrowLength) / pathLength;
    const arrowTail = curve?.getPointAt(arrowTailParameter) ?? new Vector3(arrowTailParameter * 100, 0, 0);
    const shaftEnd = new Vector3().fromBufferAttribute(positions, positions.count - 1);

    expect(shaftEnd.distanceTo(arrowTail)).toBeLessThan(0.00001);

    const arrowTip = curve?.getPointAt(arrowHeadDistance / pathLength)
      ?? new Vector3(arrowHeadDistance, 0, 0);
    const glow = shaft.getObjectByName("selected-link-glow") as Mesh;
    const glowBounds = new Box3().setFromBufferAttribute(glow.geometry.getAttribute("position"));
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as Mesh;
    const arrowGlowBounds = new Box3().setFromBufferAttribute(arrowGlow.geometry.getAttribute("position"));
    expect(glowBounds.containsPoint(arrowTail)).toBe(true);
    expect(glowBounds.containsPoint(arrowTip)).toBe(false);
    expect(arrowGlowBounds.containsPoint(arrowTail)).toBe(true);
    expect(arrowGlowBounds.containsPoint(arrowTip)).toBe(true);
    expect(shaft.getObjectByName("selected-link-arrow-glow")).toBeUndefined();
  });

  it("applies configured and selected world-unit widths to dashed links", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkWidth: 2, linkDashPattern: () => [4, 2] });
    canvas.setConfig({ isLinkSelected: () => false });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const update = graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    const renderWidth = (visual: Object3D, current: GraphLink) => {
      update(visual, {
        start: { x: 0, y: 0, z: 0 },
        end: { x: 100, y: 0, z: 0 },
      }, current);
      const mesh = visual.getObjectByName("link-dash") as Mesh;
      expect(mesh).toBeDefined();
      mesh.geometry.computeBoundingBox();
      return mesh.geometry.boundingBox!.max.y - mesh.geometry.boundingBox!.min.y;
    };

    expect(renderWidth(object, link)).toBeCloseTo(2 * Math.sqrt(3) / 2);
    const dashedMesh = object.children.find((child) =>
      child instanceof Mesh && child.geometry.getAttribute("position")?.count > 0
    ) as Mesh;
    const disposeSharedMaterial = vi.spyOn(dashedMesh.material, "dispose");

    canvas.setConfig({ threeD: { linkWidth: 4 } });
    expect(disposeSharedMaterial).not.toHaveBeenCalled();
    expect(renderWidth(object, link)).toBeCloseTo(4 * Math.sqrt(3) / 2);

    canvas.setConfig({ isLinkSelected: () => true });
    expect(renderWidth(object, link)).toBeCloseTo(6 * Math.sqrt(3) / 2);
  });

  it("preserves straight dash lengths when the actual pattern spans fit the cap", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkDashPattern: () => [10, 0.001] });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const line = object.getObjectByProperty("type", "LineSegments") as LineSegments;
    const update = graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    update(object, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 1000, y: 0, z: 0 },
    }, link);

    expect(Array.from(line.geometry.getAttribute("position").array).slice(0, 6)).toEqual([
      11.5, 0, 0, 21.5, 0, 0,
    ]);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("preserves curved dash lengths when curve tessellation fits the cap", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkDashPattern: () => [100, 50] });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0] as GraphLink & { __curve?: QuadraticBezierCurve3 };
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const line = object.getObjectByProperty("type", "LineSegments") as LineSegments;
    const update = graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    const curve = new QuadraticBezierCurve3(
      new Vector3(0, 0, 0),
      new Vector3(2500, 600, 0),
      new Vector3(5000, 0, 0),
    );
    link.__curve = curve;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    update(object, {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 5000, y: 0, z: 0 },
    }, link);

    const positions = line.geometry.getAttribute("position").array;
    const firstDashEnd = new Vector3(positions[297], positions[298], positions[299]);
    expect(firstDashEnd.distanceTo(curve.getPointAt(111.5 / curve.getLength()))).toBeLessThan(0.5);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("scales over-limit dash patterns while keeping curved links within the segment cap", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkDashPattern: () => [0.0001, 0.0001] });
    canvas.setData({
      nodes: DATA.nodes,
      links: [{ ...DATA.links[0], relationship: "DASH" }],
    });
    await canvas.setDimension("3d");

    const graph = last3D();
    const link = canvas.getGraphData().links[0];
    const factory = graph.callback("linkThreeObject") as (current: GraphLink) => Object3D;
    const object = factory(link);
    const update = graph.callback("linkPositionUpdate") as (
      object: Object3D,
      coordinates: Coordinates,
      link: GraphLink,
    ) => void;
    const line = object.getObjectByProperty("type", "LineSegments") as LineSegments;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    link.__curve = new QuadraticBezierCurve3(
      new Vector3(0, 0, 0),
      new Vector3(5000, 5000, 0),
      new Vector3(10000, 0, 0),
    );
    const coordinates: Coordinates = {
      start: { x: 0, y: 0, z: 0 },
      end: { x: 10000, y: 0, z: 0 },
    };

    expect(() => update(object, coordinates, link)).not.toThrow();
    expect(line.geometry.drawRange.count / 2).toBeLessThanOrEqual(4096);
    expect(line.geometry.getAttribute("position").count).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalledTimes(1);

    update(object, coordinates, link);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("uses configured unselected width while keeping selected links emphasized", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkWidth: 3 });
    canvas.setConfig({ isLinkSelected: (link) => link.id === 10 });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const graph = last3D();
    const width = graph.callback("linkWidth") as (link: GraphLink) => number;
    const selected = canvas.getGraphData().links[0];
    const unselected = { ...selected, id: 11 };

    expect(width(unselected)).toBe(3);
    expect(width(selected)).toBeGreaterThan(width(unselected));
  });

  it("uses an explicit selected 3D link width when configured", async () => {
    const canvas = createCanvas();
    setThreeDConfig(canvas, { linkWidth: 3, linkWidthSelected: 5 });
    canvas.setConfig({ isLinkSelected: link => link.id === 10 });
    canvas.setData(DATA);
    await canvas.setDimension("3d");

    const width = last3D().callback("linkWidth") as (link: GraphLink) => number;
    const selected = canvas.getGraphData().links[0];
    const unselected = { ...selected, id: 11 };

    expect(width(unselected)).toBe(3);
    expect(width(selected)).toBe(5);
  });
});

describe("3D hidden links", () => {
  const THREE_NODES = {
    nodes: [
      { id: 1, labels: ["A"], visible: true, color: "#ff0000", data: {} },
      { id: 2, labels: ["B"], visible: true, color: "#00ff00", data: {} },
      { id: 3, labels: ["C"], visible: true, color: "#0000ff", data: {} },
    ],
    links: [
      { id: 10, relationship: "REL", source: 1, target: 2, visible: true, color: "#888888", data: {} },
      { id: 11, relationship: "REL", source: 2, target: 3, visible: false, color: "#888888", data: {} },
    ],
  };

  const boundIds = () => last3D().linkForce.linkSet!.map((link) => link.id);

  it("keeps a hidden link out of the simulation", async () => {
    const canvas = createCanvas();
    canvas.setData(THREE_NODES);
    await canvas.setDimension("3d");

    expect(boundIds()).toEqual([10]);
  });

  it("drops a link hidden in place when refresh() is called", async () => {
    const canvas = createCanvas();
    canvas.setData({ ...THREE_NODES, links: THREE_NODES.links.map((link) => ({ ...link, visible: true })) });
    await canvas.setDimension("3d");
    expect(boundIds()).toEqual([10, 11]);

    // getGraphData() hands back the live links, so this is an in-place change.
    canvas.getGraphData().links[1].visible = false;
    canvas.refresh();

    expect(boundIds()).toEqual([10]);
  });
});
