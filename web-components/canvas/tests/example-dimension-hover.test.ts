import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

const example = new DOMParser().parseFromString(
  readFileSync(resolve("examples/falkordb-canvas.example.html"), "utf8"),
  "text/html",
);

function getModuleScript() {
  return [...example.querySelectorAll('script[type="module"]')]
    .map((script) => script.textContent ?? "")
    .join("\n");
}

function extractFunction(source: string, name: string) {
  const start = source.indexOf(`function ${name}(`);
  expect(start, `Expected example to define ${name}`).toBeGreaterThanOrEqual(0);

  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index++) {
    if (source[index] === "{") depth++;
    if (source[index] === "}" && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Could not find end of ${name}`);
}

function extractWindowHandlerBody(source: string, name: string) {
  const start = source.indexOf(`window.${name} = () => {`);
  expect(start, `Expected example to define window.${name}`).toBeGreaterThanOrEqual(0);

  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index++) {
    if (source[index] === "{") depth++;
    if (source[index] === "}" && --depth === 0) return source.slice(bodyStart + 1, index);
  }
  throw new Error(`Could not find end of window.${name}`);
}

function extractEventHandlerBody(source: string, name: string, parameter: string) {
  const start = source.indexOf(`${name}: (${parameter}) => {`);
  expect(start, `Expected example to define ${name}`).toBeGreaterThanOrEqual(0);

  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index++) {
    if (source[index] === "{") depth++;
    if (source[index] === "}" && --depth === 0) return source.slice(bodyStart + 1, index);
  }
  throw new Error(`Could not find end of ${name}`);
}

function createSelectionHarness(initialGraphData = { nodes: [], links: [] }) {
  const moduleScript = getModuleScript();
  const functions = [
    "isLink",
    "getEndpointId",
    "getSelectedNodes",
    "getSelectedLinks",
    "updateSelection",
    "selectElement",
    "clearPendingNodeClick",
    "flushPendingNodeClick",
    "updateDeleteButtons",
    "updateSelectionStyles",
    "updateInteractionInfo",
    "toggleNodeExpansion",
    "handleNodeClick",
    "handleLinkClick",
    "handleBackgroundClick",
    "deleteSelectedNode",
    "deleteSelectedLink",
    "deleteSelection",
  ].map((name) => extractFunction(moduleScript, name)).join("\n");
  const hoverHandlers = `
    function handleNodeHover(node) {${extractEventHandlerBody(moduleScript, "onNodeHover", "node")}}
    function handleLinkHover(link) {${extractEventHandlerBody(moduleScript, "onLinkHover", "link")}}
  `;
  const footer = {
    children: [] as Array<{ className: string; textContent: string }>,
    textContent: "",
    replaceChildren(...children: Array<{ className: string; textContent: string }>) {
      this.children = children;
      this.textContent = children.map(child => child.textContent).join("");
    },
  };
  const buttons = {
    "delete-separator": { style: { display: "none" } },
    "btn-delete-node": { style: { display: "none" } },
    "btn-delete-link": { style: { display: "none" } },
    "selected-info": footer,
  };
  const documentStub = {
    body: { style: { cursor: "default" } },
    getElementById: (id: keyof typeof buttons) => buttons[id] ?? null,
    createElement: () => ({ className: "", textContent: "" }),
  };
  const canvas = {
    configuration: {},
    setConfig(config: Record<string, unknown>) {
      this.configuration = { ...this.configuration, ...config };
    },
    getData: () => initialGraphData,
    getGraphData: () => initialGraphData,
    setGraphData: vi.fn(),
    refresh: vi.fn(),
  };
  const example = new Function(
    "canvas",
    "document",
    `let selectedElements = [];
     let hoveredNode = null;
     let hoveredLink = null;
     let pendingNodeClick = null;
     const NODE_CLICK_DELAY_MS = 300;
     ${functions}
     ${hoverHandlers}
     return {
       toggleNodeExpansion,
       handleNodeClick,
       handleLinkClick,
       handleBackgroundClick,
       handleNodeHover,
       handleLinkHover,
       deleteSelectedNode,
       deleteSelectedLink,
       deleteSelection,
       getSelectedElements: () => selectedElements.slice(),
       getCanvasConfig: () => canvas.configuration,
       getFooterText: () => footerText(),
       getRefreshCount: () => canvas.refresh.mock.calls.length,
       getGraphData: () => canvas.getData(),
       getButtonDisplay: (id) => document.getElementById(id).style.display,
     };
     function footerText() {
       const info = document.getElementById("selected-info");
       return info.children.length > 0
         ? info.children.map((item) => item.textContent).join("\\n")
         : info.textContent;
     }`,
  )(canvas, documentStub) as {
    handleNodeClick: (node: TestNode, event: { ctrlKey?: boolean; shiftKey?: boolean; timeStamp: number }) => void;
    handleLinkClick: (link: TestLink, event: { ctrlKey?: boolean; shiftKey?: boolean }) => void;
    handleBackgroundClick: (event: { ctrlKey?: boolean; shiftKey?: boolean }) => void;
    deleteSelectedNode: () => void;
    deleteSelectedLink: () => void;
    deleteSelection: () => void;
    getSelectedElements: () => (TestNode | TestLink)[];
    getCanvasConfig: () => {
      isNodeSelected: (node: TestNode) => boolean;
      isLinkSelected: (link: TestLink) => boolean;
    };
    getFooterText: () => string;
    getRefreshCount: () => number;
    getGraphData: () => { nodes: TestNode[]; links: TestLink[] };
    getButtonDisplay: (id: string) => string;
  };

  return example;
}

type TestNode = {
  id: number;
  data: { name: string };
  labels: string[];
  expand: [boolean, Date];
};

type TestLink = {
  id: number;
  source: number | TestNode;
  target: number | TestNode;
  relationship: string;
};

function makeNode(id: number): TestNode {
  return { id, data: { name: `Node ${id}` }, labels: ["Person"], expand: [false, new Date(0)] };
}

function makeLink(id: number, source: number, target: number): TestLink {
  return { id, source, target, relationship: `LINK_${id}` };
}

describe("interactive example dimensions and hover", () => {
  it("offers 2D and 3D switching with browser import mappings", () => {
    const dimension = example.querySelector<HTMLSelectElement>("#dimension-select");
    const importMap = JSON.parse(example.querySelector('script[type="importmap"]')?.textContent ?? "{}");
    const moduleScript = [...example.querySelectorAll('script[type="module"]')]
      .map((script) => script.textContent ?? "")
      .join("\n");

    expect([...dimension?.options ?? []].map((option) => option.value)).toEqual(["2d", "3d"]);
    expect(importMap.imports).toMatchObject({
      "3d-force-graph": expect.any(String),
      three: expect.any(String),
      "three/webgpu": expect.any(String),
      "three/tsl": expect.any(String),
      "three/addons/": expect.any(String),
      "three/examples/": expect.any(String),
    });
    expect(moduleScript).toContain("await canvas.setDimension(dimension)");
  });

  it("visually emphasizes nodes and links while they are hovered", () => {
    const node = makeNode(1);
    const link = makeLink(1, 1, 2);
    const harness = createSelectionHarness({ nodes: [node], links: [link] });

    harness.handleNodeHover(node);
    expect(harness.getCanvasConfig().isNodeSelected(node)).toBe(true);
    expect(harness.getCanvasConfig().isLinkSelected(link)).toBe(false);

    harness.handleLinkHover(link);
    expect(harness.getCanvasConfig().isNodeSelected(node)).toBe(false);
    expect(harness.getCanvasConfig().isLinkSelected(link)).toBe(true);

    harness.handleLinkHover(null);
    expect(harness.getCanvasConfig().isLinkSelected(link)).toBe(false);
  });

  it("toggles the existing node expansion state and refreshes the glow", () => {
    const node = { data: { name: "Node A" }, expand: [false, new Date(0)] as [boolean, Date] };
    const example = createSelectionHarness({ nodes: [node], links: [] });

    example.toggleNodeExpansion(node);
    expect(node.expand[0]).toBe(true);
    expect(node.expand[1].getTime()).toBeGreaterThan(0);
    expect(example.getRefreshCount()).toBe(1);
    expect(example.getFooterText()).toBe("Expanded: Node A");

    example.toggleNodeExpansion(node);
    expect(node.expand[0]).toBe(false);
    expect(example.getRefreshCount()).toBe(2);
    expect(example.getFooterText()).toBe(
      "Select a link crossing a node; compare glow occlusion in 2D and 3D.",
    );
  });

  it("toggles Ctrl/Shift selections and replaces mixed selections on ordinary clicks", () => {
    vi.useFakeTimers();
    try {
      const node = makeNode(1);
      const example = createSelectionHarness({ nodes: [node], links: [] });
      const link = makeLink(1, 1, 2);

      example.handleNodeClick(node, { ctrlKey: true, timeStamp: 100 });
      example.handleLinkClick(link, { shiftKey: true });

      expect(example.getSelectedElements()).toEqual([node, link]);
      expect(example.getFooterText()).toBe(
        "Selected: Node 1, LINK_1\nPaint order: link glows → links/arrows → node glows → node bodies → borders → captions → titles; later selections rise only within their own type.",
      );
      expect(example.getCanvasConfig().isNodeSelected(node)).toBe(true);
      expect(example.getCanvasConfig().isLinkSelected(link)).toBe(true);

      example.handleNodeClick(node, { ctrlKey: true, timeStamp: 700 });
      vi.advanceTimersByTime(300);
      expect(example.getSelectedElements()).toEqual([link]);

      example.handleNodeClick(node, { timeStamp: 1300 });
      vi.advanceTimersByTime(300);
      expect(example.getSelectedElements()).toEqual([node]);

      example.handleLinkClick(link, {});
      expect(example.getSelectedElements()).toEqual([link]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves selection on modified background clicks and clears it on ordinary background clicks", () => {
    const example = createSelectionHarness();
    const node = makeNode(1);
    example.handleNodeClick(node, { timeStamp: 100 });

    example.handleBackgroundClick({ ctrlKey: true });
    expect(example.getSelectedElements()).toEqual([node]);

    example.handleBackgroundClick({ shiftKey: true });
    expect(example.getSelectedElements()).toEqual([node]);

    example.handleBackgroundClick({});
    expect(example.getSelectedElements()).toEqual([]);
  });

  it("deletes all selected nodes, their incident links, and prunes their selection", () => {
    const node1 = makeNode(1);
    const node2 = makeNode(2);
    const node3 = makeNode(3);
    const incidentLink = makeLink(10, 1, 3);
    const otherIncidentLink = makeLink(11, 2, 3);
    const remainingLink = makeLink(12, 3, 4);
    const example = createSelectionHarness({
      nodes: [node1, node2, node3],
      links: [incidentLink, otherIncidentLink, remainingLink],
    });

    example.handleNodeClick(node1, { ctrlKey: true, timeStamp: 100 });
    example.handleNodeClick(node2, { ctrlKey: true, timeStamp: 700 });
    example.handleLinkClick(incidentLink, { ctrlKey: true });
    example.handleLinkClick(remainingLink, { ctrlKey: true });

    example.deleteSelectedNode();

    expect(example.getGraphData()).toEqual({
      nodes: [node3],
      links: [remainingLink],
    });
    expect(example.getSelectedElements()).toEqual([remainingLink]);
    expect(example.getButtonDisplay("btn-delete-node")).toBe("none");
    expect(example.getButtonDisplay("btn-delete-link")).toBe("");
  });

  it("clears selected links with resolved endpoints when deleting an incident node", () => {
    const node1 = makeNode(1);
    const node2 = makeNode(2);
    const graphLink = makeLink(10, node1.id, node2.id);
    const clickedLink = { ...graphLink, source: node1, target: node2 };
    const example = createSelectionHarness({
      nodes: [node1, node2],
      links: [graphLink],
    });

    example.handleNodeClick(node1, { ctrlKey: true, timeStamp: 100 });
    example.handleLinkClick(clickedLink, { ctrlKey: true });
    example.deleteSelectedNode();

    expect(example.getGraphData()).toEqual({
      nodes: [node2],
      links: [],
    });
    expect(example.getSelectedElements()).toEqual([]);
    expect(example.getButtonDisplay("btn-delete-node")).toBe("none");
    expect(example.getButtonDisplay("btn-delete-link")).toBe("none");
  });

  it("deletes all selected links while preserving selected nodes", () => {
    const node = makeNode(1);
    const link1 = makeLink(10, 1, 2);
    const link2 = makeLink(11, 2, 3);
    const remainingLink = makeLink(12, 3, 4);
    const example = createSelectionHarness({
      nodes: [node],
      links: [link1, link2, remainingLink],
    });

    example.handleNodeClick(node, { ctrlKey: true, timeStamp: 100 });
    example.handleLinkClick(link1, { ctrlKey: true });
    example.handleLinkClick(link2, { shiftKey: true });
    example.deleteSelectedLink();

    expect(example.getGraphData().links).toEqual([remainingLink]);
    expect(example.getSelectedElements()).toEqual([node]);
    expect(example.getButtonDisplay("btn-delete-node")).toBe("");
    expect(example.getButtonDisplay("btn-delete-link")).toBe("none");
  });

  it("deletes a mixed selection together and keeps unselected graph elements", () => {
    const node1 = makeNode(1);
    const node2 = makeNode(2);
    const incidentLink = makeLink(10, 1, 2);
    const selectedLink = makeLink(11, 2, 3);
    const remainingLink = makeLink(12, 3, 4);
    const example = createSelectionHarness({
      nodes: [node1, node2],
      links: [incidentLink, selectedLink, remainingLink],
    });

    example.handleNodeClick(node1, { ctrlKey: true, timeStamp: 100 });
    example.handleLinkClick(selectedLink, { shiftKey: true });
    example.deleteSelection();

    expect(example.getGraphData()).toEqual({
      nodes: [node2],
      links: [remainingLink],
    });
    expect(example.getSelectedElements()).toEqual([]);
    expect(example.getButtonDisplay("btn-delete-node")).toBe("none");
    expect(example.getButtonDisplay("btn-delete-link")).toBe("none");
  });

  it("delays ordinary node selection until the 300 ms window expires", () => {
    vi.useFakeTimers();
    try {
      const example = createSelectionHarness();
      const node = makeNode(1);

      example.handleNodeClick(node, { timeStamp: 100 });
      expect(example.getSelectedElements()).toEqual([]);

      vi.advanceTimersByTime(299);
      expect(example.getSelectedElements()).toEqual([]);

      vi.advanceTimersByTime(1);
      expect(example.getSelectedElements()).toEqual([node]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("expands on a second same-node click before timeout without selecting it", () => {
    vi.useFakeTimers();
    try {
      const existingSelection = makeNode(1);
      const expandedNode = makeNode(2);
      const example = createSelectionHarness();

      example.handleNodeClick(existingSelection, { timeStamp: 0 });
      vi.advanceTimersByTime(300);
      example.handleNodeClick(expandedNode, { timeStamp: 400 });
      expect(example.getSelectedElements()).toEqual([existingSelection]);

      example.handleNodeClick(expandedNode, { timeStamp: 500 });

      expect(expandedNode.expand[0]).toBe(true);
      expect(example.getSelectedElements()).toEqual([existingSelection]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows a later single click to select an already-expanded node", () => {
    vi.useFakeTimers();
    try {
      const node = makeNode(1);
      const example = createSelectionHarness({ nodes: [node], links: [] });

      example.handleNodeClick(node, { timeStamp: 100 });
      example.handleNodeClick(node, { timeStamp: 200 });
      expect(node.expand[0]).toBe(true);
      expect(example.getSelectedElements()).toEqual([]);

      example.handleNodeClick(node, { timeStamp: 600 });
      vi.advanceTimersByTime(300);

      expect(node.expand[0]).toBe(true);
      expect(example.getSelectedElements()).toEqual([node]);
      expect(example.getFooterText()).toBe("Selected: Node 1\nExpanded: Node 1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("flushes a pending selection when another node or link is clicked", () => {
    vi.useFakeTimers();
    try {
      const firstNode = makeNode(1);
      const secondNode = makeNode(2);
      const link = makeLink(10, 1, 2);
      const example = createSelectionHarness();

      example.handleNodeClick(firstNode, { timeStamp: 100 });
      example.handleNodeClick(secondNode, { timeStamp: 200 });
      expect(example.getSelectedElements()).toEqual([firstNode]);

      vi.advanceTimersByTime(300);
      expect(example.getSelectedElements()).toEqual([secondNode]);

      const linkExample = createSelectionHarness();
      linkExample.handleNodeClick(firstNode, { timeStamp: 600 });
      linkExample.handleLinkClick(link, { ctrlKey: true });
      expect(linkExample.getSelectedElements()).toEqual([firstNode, link]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps Ctrl and Shift node selections additive after their pending clicks commit", () => {
    vi.useFakeTimers();
    try {
      const node1 = makeNode(1);
      const node2 = makeNode(2);
      const example = createSelectionHarness();

      example.handleNodeClick(node1, { ctrlKey: true, timeStamp: 100 });
      expect(example.getSelectedElements()).toEqual([]);
      vi.advanceTimersByTime(300);
      expect(example.getSelectedElements()).toEqual([node1]);

      example.handleNodeClick(node2, { shiftKey: true, timeStamp: 500 });
      expect(example.getSelectedElements()).toEqual([node1]);
      vi.advanceTimersByTime(300);
      expect(example.getSelectedElements()).toEqual([node1, node2]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("resolves pending node clicks on modified and ordinary background clicks", () => {
    vi.useFakeTimers();
    try {
      const node1 = makeNode(1);
      const node2 = makeNode(2);
      const example = createSelectionHarness();

      example.handleNodeClick(node1, { timeStamp: 100 });
      example.handleBackgroundClick({ ctrlKey: true });
      expect(example.getSelectedElements()).toEqual([node1]);

      example.handleNodeClick(node2, { ctrlKey: true, timeStamp: 500 });
      expect(example.getSelectedElements()).toEqual([node1]);
      example.handleBackgroundClick({ shiftKey: true });
      expect(example.getSelectedElements()).toEqual([node1, node2]);

      example.handleNodeClick(node2, { timeStamp: 900 });
      expect(example.getSelectedElements()).toEqual([node1, node2]);
      example.handleBackgroundClick({});
      vi.advanceTimersByTime(300);
      expect(example.getSelectedElements()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders hover, selected, and expanded elements as separate footer items", () => {
    const moduleScript = getModuleScript();
    const isLink = extractFunction(moduleScript, "isLink");
    const getSelectedNodes = extractFunction(moduleScript, "getSelectedNodes");
    const getSelectedLinks = extractFunction(moduleScript, "getSelectedLinks");
    const source = extractFunction(moduleScript, "updateInteractionInfo");
    const node1 = makeNode(1);
    const node2 = makeNode(2);
    const node3 = { ...makeNode(3), expand: [true, new Date(0)] as [boolean, Date] };
    const link = makeLink(10, 1, 2);
    const footer = {
      children: [] as Array<{ className: string; textContent: string }>,
      textContent: "",
      replaceChildren(...children: Array<{ className: string; textContent: string }>) {
        this.children = children;
        this.textContent = children.map(child => child.textContent).join("");
      },
    };
    const canvas = { getGraphData: () => ({ nodes: [node1, node2, node3], links: [link] }) };
    const updateInteractionInfo = new Function(
      "document",
      "canvas",
      "node1",
      "node2",
      "link",
      `let expansionStatus = "Node Node 3 expanded";
       let hoveredNode = node2;
       let hoveredLink = null;
       let selectedElements = [node1, link];
       ${isLink}
       ${getSelectedNodes}
       ${getSelectedLinks}
       ${source}
       return updateInteractionInfo;`,
    )(
      {
        getElementById: (id: string) => id === "selected-info" ? footer : null,
        createElement: () => ({ className: "", textContent: "" }),
      },
      canvas,
      node1,
      node2,
      link,
    ) as () => void;

    updateInteractionInfo();

    expect(footer.children.map(item => item.textContent)).toEqual([
      "Hovered node: Node 2",
      "Selected: Node 1, LINK_10",
      "Paint order: link glows → links/arrows → node glows → node bodies → borders → captions → titles; later selections rise only within their own type.",
      "Expanded: Node 3",
    ]);
    node3.expand[0] = false;
    updateInteractionInfo();
    expect(footer.children.map(item => item.textContent)).toEqual([
      "Hovered node: Node 2",
      "Selected: Node 1, LINK_10",
      "Paint order: link glows → links/arrows → node glows → node bodies → borders → captions → titles; later selections rise only within their own type.",
    ]);

    const emptyFooter = {
      children: [] as Array<{ className: string; textContent: string }>,
      textContent: "",
      replaceChildren(...children: Array<{ className: string; textContent: string }>) {
        this.children = children;
        this.textContent = children.map(child => child.textContent).join("");
      },
    };
    const emptyStateUpdate = new Function(
      "document",
      "canvas",
      `let expansionStatus = null;
       let hoveredNode = null;
       let hoveredLink = null;
       let selectedElements = [];
       ${isLink}
       ${getSelectedNodes}
       ${getSelectedLinks}
       ${source}
       return updateInteractionInfo;`,
    )(
      {
        getElementById: (id: string) => id === "selected-info" ? emptyFooter : null,
        createElement: () => ({ className: "", textContent: "" }),
      },
      { getGraphData: () => ({ nodes: [], links: [] }) },
    ) as () => void;
    emptyStateUpdate();
    expect(emptyFooter.children.map(item => item.textContent)).toEqual([
      "Select a link crossing a node; compare glow occlusion in 2D and 3D.",
    ]);
  });

  it("keeps interaction items when a separate footer action message changes", () => {
    const moduleScript = getModuleScript();
    const setFooterMessage = extractFunction(moduleScript, "setFooterMessage");
    const activeStatus = { textContent: "Hovered node: Node 2" };
    const messageStatus = { textContent: "" };
    const setMessage = new Function(
      "document",
      `${setFooterMessage}; return setFooterMessage;`,
    )({
      getElementById: (id: string) => id === "footer-message" ? messageStatus : activeStatus,
    }) as (message: string) => void;

    setMessage("Showing 3D");

    expect(messageStatus.textContent).toBe("Showing 3D");
    expect(activeStatus.textContent).toBe("Hovered node: Node 2");
  });

  it("lays out footer interaction items in a wrapping row", () => {
    const styles = [...example.querySelectorAll("style")]
      .map(style => style.textContent ?? "")
      .join("\n");

    expect(styles).toMatch(/#selected-info\s*\{[^}]*display:\s*flex;[^}]*flex-flow:\s*row wrap;/s);
  });

  it("does not select a new node on a Ctrl double-click", () => {
    vi.useFakeTimers();
    try {
      const node = makeNode(1);
      const example = createSelectionHarness({ nodes: [node], links: [] });

      example.handleNodeClick(node, { ctrlKey: true, timeStamp: 100 });
      example.handleNodeClick(node, { ctrlKey: true, timeStamp: 200 });

      expect(example.getSelectedElements()).toEqual([]);
      expect(node.expand[0]).toBe(true);
      expect(example.getFooterText()).toBe("Expanded: Node 1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("can keep a selected node expanded on a subsequent double-click", () => {
    vi.useFakeTimers();
    try {
    const node = { ...makeNode(1), data: { name: "Node A" } };
    const example = createSelectionHarness({ nodes: [node], links: [] });

    example.handleNodeClick(node, { timeStamp: 100 });
    expect(example.getSelectedElements()).toEqual([]);
    expect(node.expand[0]).toBe(false);
    vi.advanceTimersByTime(300);
    expect(example.getSelectedElements()).toEqual([node]);

    example.handleNodeClick(node, { timeStamp: 500 });
    example.handleNodeClick(node, { timeStamp: 600 });
    expect(node.expand[0]).toBe(true);
    expect(example.getSelectedElements()).toEqual([node]);
    expect(example.getRefreshCount()).toBe(1);
    expect(example.getFooterText()).toBe("Selected: Node A\nExpanded: Node A");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps caption side controls disabled when outside captions are off", () => {
    const moduleScript = [...example.querySelectorAll('script[type="module"]')]
      .map((script) => script.textContent ?? "")
      .join("\n");

    expect(moduleScript).toContain("const captionOptionsEnabled = isTwoD && captionPositionToggle.checked");
    expect(moduleScript).toContain("control.disabled = !captionOptionsEnabled");
  });

  it("places user controls over the graph and groups configuration by scope", () => {
    const graphControls = example.querySelector(".graph-container .canvas-controls");
    const sidebar = example.querySelector(".sidebar");
    const scopeLabels = [...(sidebar?.querySelectorAll(".sidebar-scope-label") ?? [])]
      .map((label) => label.textContent?.trim());

    expect(graphControls?.querySelector("#dimension-select")).not.toBeNull();
    expect(graphControls?.querySelector("#layout-select")).not.toBeNull();
    expect(graphControls?.querySelector("#animation-toggle")).not.toBeNull();
    expect(graphControls?.querySelector("#caption-position-toggle")).not.toBeNull();
    expect(graphControls?.querySelector("#caption-side")).not.toBeNull();
    expect(graphControls?.querySelector("#caption-gap")).not.toBeNull();
    expect(example.querySelector<HTMLInputElement>("#caption-position-toggle")?.checked).toBe(true);
    expect(sidebar?.querySelector("#dimension-select")).toBeNull();
    expect(sidebar?.querySelector("#layout-select")).toBeNull();
    expect(sidebar?.querySelector("#query-input")).not.toBeNull();
    expect(sidebar?.querySelector("#node-shape")).not.toBeNull();
    expect(scopeLabels).toEqual(["Shared / Root", "2D", "3D"]);
    expect(sidebar?.querySelector("#ns-selectedGlowColor")).not.toBeNull();
    expect(sidebar?.querySelector("#ns-selectedGlowOpacity")).not.toBeNull();
    expect(sidebar?.querySelector("#ns-selectedGlowSpread")).not.toBeNull();
    expect(sidebar?.querySelector("#ns-expansionGlowColor")).not.toBeNull();
    expect(sidebar?.querySelector("#ns-expansionGlowOpacity")).not.toBeNull();
    expect(sidebar?.querySelector("#ns-expansionGlowSpread")).not.toBeNull();
    expect(sidebar?.querySelector("#ns-expansionGlowSpreadScale")).not.toBeNull();
    expect(sidebar?.querySelector("#td-linkWidth")).not.toBeNull();
    expect(sidebar?.querySelector("#lg-enabled")).not.toBeNull();
  });

  it("distinguishes shared styles from 2D- and 3D-specific controls", () => {
    const sectionTitleFor = (selector: string) => example
      .querySelector(selector)
      ?.closest("details")
      ?.querySelector("summary")
      ?.textContent
      ?.trim();

    expect(sectionTitleFor("#ns-fontFamily")).toBe("Shared Node Style");
    expect(sectionTitleFor("#ns-expansionGlowSpreadScale")).toBe("Shared Node Style");
    expect(sectionTitleFor("#ns-fontSize")).toBe("2D Node Rendering");
    expect(sectionTitleFor("#ls-fontFamily")).toBe("Shared Link Style");
    expect(sectionTitleFor("#ls-arrowWidthRatio")).toBe("2D Link Geometry");
    expect(sectionTitleFor("#int-tooltipFontSize")).toBe("Shared Interaction");
    expect(sectionTitleFor("#int-linkHitWidth")).toBe("2D Interaction");
    expect(sectionTitleFor("#td-linkWidth")).toBe("3D Link Rendering & Large Graph");
  });

  it("allows applying the default shared link halo opacity", () => {
    const opacity = example.querySelector<HTMLInputElement>("#ls-selectedGlowOpacity");

    expect(opacity?.checkValidity()).toBe(true);
  });

  it("uses matching controls for node and link selected glow", () => {
    for (const suffix of ["Color", "Opacity", "Spread"]) {
      const nodeId = `ns-selectedGlow${suffix}`;
      const linkId = `ls-selectedGlow${suffix}`;
      const nodeLabel = example.querySelector(`label[for="${nodeId}"]`)?.textContent?.trim();
      const linkLabel = example.querySelector(`label[for="${linkId}"]`)?.textContent?.trim();
      const nodeInput = example.querySelector<HTMLInputElement>(`#${nodeId}`);
      const linkInput = example.querySelector<HTMLInputElement>(`#${linkId}`);

      expect(linkLabel).toBe(nodeLabel);
      expect(linkInput?.type).toBe(nodeInput?.type);
    }
  });

  it("applies node and link glow controls to independent shared settings", () => {
    const moduleScript = getModuleScript();
    const updates: Array<Record<string, unknown>> = [];
    const canvas = { setConfig: (config: Record<string, unknown>) => updates.push(config) };
    const hexToRgb = (value: string) => [
      Number.parseInt(value.slice(1, 3), 16),
      Number.parseInt(value.slice(3, 5), 16),
      Number.parseInt(value.slice(5, 7), 16),
    ];
    const applyNodeStyle = new Function(
      "canvas",
      "document",
      "hexToRgb",
      `return () => {${extractWindowHandlerBody(moduleScript, "applyNodeStyle")}}`,
    )(canvas, example, hexToRgb) as () => void;
    const applyLinkStyle = new Function(
      "canvas",
      "document",
      "hexToRgb",
      `return () => {${extractWindowHandlerBody(moduleScript, "applyLinkStyle")}}`,
    )(canvas, example, hexToRgb) as () => void;

    example.querySelector<HTMLInputElement>("#ns-selectedGlowColor")!.value = "#ff0000";
    example.querySelector<HTMLInputElement>("#ns-selectedGlowOpacity")!.value = "0.4";
    example.querySelector<HTMLInputElement>("#ns-selectedGlowSpread")!.value = "7";
    example.querySelector<HTMLInputElement>("#ns-expansionGlowColor")!.value = "#ffff00";
    example.querySelector<HTMLInputElement>("#ns-expansionGlowOpacity")!.value = "0.7";
    example.querySelector<HTMLInputElement>("#ns-expansionGlowSpread")!.value = "8";
    example.querySelector<HTMLInputElement>("#ns-expansionGlowSpreadScale")!.value = "65";
    example.querySelector<HTMLInputElement>("#ns-expansionGlowDuration")!.value = "6000";
    example.querySelector<HTMLInputElement>("#ls-selectedGlowColor")!.value = "#00ff00";
    example.querySelector<HTMLInputElement>("#ls-selectedGlowOpacity")!.value = "0.6";
    example.querySelector<HTMLInputElement>("#ls-selectedGlowSpread")!.value = "5";

    applyNodeStyle();
    applyLinkStyle();

    expect(updates[0]).toMatchObject({
      nodeStyle: {
        selectedGlowColor: [255, 0, 0],
        selectedGlowOpacity: 0.4,
        selectedGlowSpread: 7,
        expansionGlow: {
          color: [255, 255, 0],
          opacity: 0.7,
          spread: 8,
          spreadScale: 0.65,
          duration: 6000,
        },
      },
    });
    expect(updates[0].linkStyle).toBeUndefined();
    expect(updates[1]).toMatchObject({
      linkStyle: {
        selectedGlowColor: [0, 255, 0],
        selectedGlowOpacity: 0.6,
        selectedGlowSpread: 5,
      },
    });
    expect(updates[1].nodeStyle).toBeUndefined();
  });
});
