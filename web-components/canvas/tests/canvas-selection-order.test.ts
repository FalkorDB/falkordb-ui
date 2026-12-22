import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  forceGraphMockState,
  resetForceGraphMockState,
} from "./mocks/force-graph";

vi.mock("force-graph", async () => import("./mocks/force-graph"));

import "../src/canvas";
import type { CanvasTestElement } from "./test-types";

type CanvasElement = CanvasTestElement;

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

afterEach(() => {
  document.body.innerHTML = "";
  resetForceGraphMockState();
});

function createCanvas(): CanvasElement {
  const canvas = document.createElement("falkordb-canvas") as CanvasElement;
  document.body.appendChild(canvas);
  return canvas;
}

function makeData(nodeIds: number[], linkIds: number[] = []) {
  return {
    nodes: nodeIds.map((id) => ({
      id,
      labels: ["Node"],
      visible: true,
      color: "#888",
      data: { name: String(id) },
    })),
    links: linkIds.map((id) => ({
      id,
      relationship: "CONNECTS",
      source: nodeIds[0],
      target: nodeIds[nodeIds.length - 1],
      visible: true,
      color: "#888",
      data: {},
    })),
  };
}

function orderedIds(canvas: CanvasElement, getterName: "getOrderedNodes" | "getOrderedLinks"): number[] {
  const getter = Reflect.get(canvas, getterName) as () => readonly { id: number }[];
  expect(getter).toBeTypeOf("function");
  return getter.call(canvas).map((item) => item.id);
}

function observeSelections(
  canvas: CanvasElement,
  getterName: "observeNodeSelections" | "observeLinkSelections",
  items: readonly { id: number }[],
) {
  const observer = Reflect.get(canvas, getterName) as (items: readonly { id: number }[]) => void;
  expect(observer).toBeTypeOf("function");
  observer.call(canvas, items);
}

describe("Canvas selection order invalidation", () => {
  it("refreshes independent node and link queues on configuration changes without polling on reads", () => {
    const canvas = createCanvas();
    const selectedNodes = new Set([2]);
    const selectedLinks = new Set([9]);
    const isNodeSelected = vi.fn((node: { id: number }) => selectedNodes.has(node.id));
    const isLinkSelected = vi.fn((link: { id: number }) => selectedLinks.has(link.id));
    canvas.setConfig({ isNodeSelected, isLinkSelected });
    canvas.setData(makeData([3, 1, 2], [9, 3]));

    const graphData = canvas.getGraphData();
    expect(isNodeSelected).not.toHaveBeenCalled();
    expect(isLinkSelected).not.toHaveBeenCalled();
    observeSelections(canvas, "observeNodeSelections", graphData.nodes);
    observeSelections(canvas, "observeLinkSelections", graphData.links);
    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([1, 3, 2]);
    expect(orderedIds(canvas, "getOrderedLinks")).toEqual([3, 9]);
    const nodeCallCount = isNodeSelected.mock.calls.length;
    const linkCallCount = isLinkSelected.mock.calls.length;
    orderedIds(canvas, "getOrderedNodes");
    orderedIds(canvas, "getOrderedLinks");
    expect(isNodeSelected).toHaveBeenCalledTimes(nodeCallCount);
    expect(isLinkSelected).toHaveBeenCalledTimes(linkCallCount);

    selectedNodes.add(3);
    selectedLinks.add(3);
    canvas.setConfig({ width: 900 });
    observeSelections(canvas, "observeNodeSelections", graphData.nodes);
    observeSelections(canvas, "observeLinkSelections", graphData.links);
    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([1, 2, 3]);
    expect(orderedIds(canvas, "getOrderedLinks")).toEqual([9, 3]);
  });

  it("resets ranks for full replacements and retains only surviving ranks for incremental updates", () => {
    const canvas = createCanvas();
    const selectedNodes = new Set([2]);
    canvas.setConfig({ isNodeSelected: (node) => selectedNodes.has(node.id) });
    canvas.setData(makeData([3, 2, 1]));
    observeSelections(canvas, "observeNodeSelections", canvas.getGraphData().nodes);

    selectedNodes.add(1);
    canvas.setConfig({ width: 900 });
    observeSelections(canvas, "observeNodeSelections", canvas.getGraphData().nodes);
    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([3, 2, 1]);

    canvas.setData(makeData([2, 3, 1]));
    observeSelections(canvas, "observeNodeSelections", canvas.getGraphData().nodes);
    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([3, 1, 2]);

    canvas.setGraphData(makeData([3, 1]));
    observeSelections(canvas, "observeNodeSelections", canvas.getGraphData().nodes);
    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([3, 1]);
    canvas.setGraphData(makeData([2, 1, 3]));
    observeSelections(canvas, "observeNodeSelections", canvas.getGraphData().nodes);
    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([3, 1, 2]);
  });

  it("refreshes selection order on click-triggered redraws", () => {
    const canvas = createCanvas();
    const selectedNodes = new Set<number>();
    canvas.setConfig({ isNodeSelected: (node) => selectedNodes.has(node.id) });
    canvas.setData(makeData([2, 1]));
    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([1, 2]);

    selectedNodes.add(1);
    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([1, 2]);
    forceGraphMockState.lastInstance!.callbacks.onNodeClick?.({ id: 1 }, new MouseEvent("click"));
    observeSelections(canvas, "observeNodeSelections", canvas.getGraphData().nodes);

    expect(orderedIds(canvas, "getOrderedNodes")).toEqual([2, 1]);
  });
});
