import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { LinkShaft } from "../src/link-shaft";
import { createGlowMaterial } from "../src/glow-material";

describe("3D edge shaft", () => {
  const start = new THREE.Vector3(0, 0, 0);
  const end = new THREE.Vector3(200, 0, 0);
  const glowSpread = 6;
  const glowReferencePixelsPerWorldUnit = 1.566;

  const createTestRenderer = (viewportHeight = 600) => ({
    getSize: (target: THREE.Vector2) => target.set(800, viewportHeight),
  } as THREE.WebGLRenderer);

  const createGlowTestShaft = () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(
      start,
      end,
      new THREE.LineCurve3(start, end),
      10,
      20,
    );
    return shaft;
  };

  const updateGlowForCamera = (
    shaft: LinkShaft,
    camera: THREE.Camera,
    renderer: THREE.WebGLRenderer,
  ) => {
    shaft.updateMatrixWorld(true);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    glow.onBeforeRender(
      renderer,
      new THREE.Scene(),
      camera,
      glow.geometry,
      glow.material,
      new THREE.Group(),
    );
  };

  const measureProjectedSpread = (
    mesh: THREE.Mesh,
    camera: THREE.Camera,
    viewportHeight: number,
    targetX: number,
    innerRadius: number,
  ) => {
    const positions = mesh.geometry.getAttribute("position");
    const centers = mesh.geometry.getAttribute("ribbonCenter");
    const sides = mesh.geometry.getAttribute("ribbonSide");
    const falloffs = mesh.geometry.getAttribute("glowFalloff");
    let selectedIndex = -1;
    let nearestDistance = Infinity;

    for (let index = 0; index < positions.count; index++) {
      if (sides.getX(index) !== 1 || falloffs.getX(index) !== 1) continue;
      const centerX = centers.getX(index);
      const distance = Math.abs(centerX - targetX);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        selectedIndex = index;
      }
    }
    if (selectedIndex < 0) throw new Error("Expected an outer selected-link glow vertex.");

    const center = new THREE.Vector3()
      .fromBufferAttribute(centers, selectedIndex)
      .applyMatrix4(mesh.matrixWorld);
    const position = new THREE.Vector3()
      .fromBufferAttribute(positions, selectedIndex)
      .applyMatrix4(mesh.matrixWorld);
    const centerScreen = center.clone().project(camera);
    const positionScreen = position.clone().project(camera);
    const projectedRadius = Math.hypot(
      (positionScreen.x - centerScreen.x) * 400,
      (positionScreen.y - centerScreen.y) * viewportHeight / 2,
    );
    const viewDepth = -center.clone().applyMatrix4(camera.matrixWorldInverse).z;
    const projectionScale = Math.abs(camera.projectionMatrix.elements[5]);
    const pixelsPerWorldUnit = camera instanceof THREE.PerspectiveCamera
      ? viewportHeight * projectionScale / (2 * viewDepth)
      : viewportHeight * projectionScale / 2;
    return projectedRadius - innerRadius * pixelsPerWorldUnit;
  };

  it("caps projected shaft and arrow spread across perspective depths", () => {
    const referenceDepth = 600 / (2 * Math.tan(Math.PI / 6) * glowReferencePixelsPerWorldUnit);
    const cases = [
      { depth: 10_000, response: 1.25 },
      { depth: referenceDepth, response: 1.25 },
      { depth: 500, response: Math.max(1.25, (referenceDepth / 500) ** 0.15) },
      { depth: 10, response: 1.5 },
    ];

    for (const { depth, response } of cases) {
      const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 100_000);
      camera.position.set(100, 0, depth);
      camera.lookAt(100, 0, 0);
      camera.updateMatrixWorld(true);

      const shaft = createGlowTestShaft();
      updateGlowForCamera(shaft, camera, createTestRenderer());
      const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
      const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;

      expect(
        measureProjectedSpread(shaftGlow, camera, 600, 85, 1),
      ).toBeCloseTo(glowSpread * glowReferencePixelsPerWorldUnit * response, 1);
      expect(
        measureProjectedSpread(arrowGlow, camera, 600, 170, 5),
      ).toBeCloseTo(glowSpread * glowReferencePixelsPerWorldUnit * response, 1);
      shaft.dispose();
    }
  });

  it("keeps projected glow spread even through a depth-varying straight link", () => {
    const pathStart = new THREE.Vector3(-300, -150, -400);
    const pathEnd = new THREE.Vector3(300, 150, 500);
    const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 100_000);
    camera.position.set(0, 0, 600);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);

    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(pathStart, pathEnd, null, 10, 20);
    updateGlowForCamera(shaft, camera, createTestRenderer());

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const positions = glow.geometry.getAttribute("position");
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const sides = glow.geometry.getAttribute("ribbonSide");
    const crossSections: Array<{ center: THREE.Vector3; outer: THREE.Vector3 }> = [];
    for (let index = 0; index + 2 < positions.count; index += 3) {
      if (sides.getX(index) !== -1 || sides.getX(index + 1) !== 0 || sides.getX(index + 2) !== 1) break;
      crossSections.push({
        center: new THREE.Vector3().fromBufferAttribute(centers, index + 1),
        outer: new THREE.Vector3().fromBufferAttribute(positions, index + 2),
      });
    }
    if (crossSections.length < 2) throw new Error("Expected straight-link glow cross sections.");

    const measureSpreadAtProgress = (progress: number) => {
      const sample = progress * (crossSections.length - 1);
      const lower = Math.floor(sample);
      const upper = Math.min(lower + 1, crossSections.length - 1);
      const ratio = sample - lower;
      const center = crossSections[lower].center.clone().lerp(crossSections[upper].center, ratio)
        .applyMatrix4(glow.matrixWorld);
      const outer = crossSections[lower].outer.clone().lerp(crossSections[upper].outer, ratio)
        .applyMatrix4(glow.matrixWorld);
      const projectedCenter = center.clone().project(camera);
      const projectedOuter = outer.clone().project(camera);
      const projectedRadius = Math.hypot(
        (projectedOuter.x - projectedCenter.x) * 400,
        (projectedOuter.y - projectedCenter.y) * 300,
      );
      const viewDepth = -center.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const pixelsPerWorldUnit = 600 * Math.abs(camera.projectionMatrix.elements[5]) / (2 * viewDepth);
      return projectedRadius - pixelsPerWorldUnit;
    };

    const spreads = [0.1, 0.5, 0.9].map(measureSpreadAtProgress);
    const maximum = Math.max(...spreads);
    const minimum = Math.min(...spreads);
    expect(maximum - minimum).toBeLessThanOrEqual(maximum * 0.05);
    shaft.dispose();
  });

  it("updates projected glow after projection or viewport changes without replacing geometry", () => {
    const referenceDepth = 600 / (2 * Math.tan(Math.PI / 6) * glowReferencePixelsPerWorldUnit);
    const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 100_000);
    camera.position.set(100, 0, referenceDepth);
    camera.lookAt(100, 0, 0);
    camera.updateMatrixWorld(true);

    let viewportHeight = 600;
    const renderer = {
      getSize: (target: THREE.Vector2) => target.set(800, viewportHeight),
    } as THREE.WebGLRenderer;
    const shaft = createGlowTestShaft();
    updateGlowForCamera(shaft, camera, renderer);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const geometry = glow.geometry;
    const index = geometry.index;
    const initialSpread = measureProjectedSpread(glow, camera, viewportHeight, 85, 1);

    camera.zoom = 10;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    updateGlowForCamera(shaft, camera, renderer);
    const projectedSpread = measureProjectedSpread(glow, camera, viewportHeight, 85, 1);

    expect(projectedSpread).toBeCloseTo(
      glowSpread * glowReferencePixelsPerWorldUnit * 10 ** 0.15,
      1,
    );
    expect(projectedSpread).toBeGreaterThan(initialSpread);
    expect(glow.geometry).toBe(geometry);
    expect(glow.geometry.index).toBe(index);

    viewportHeight = 900;
    updateGlowForCamera(shaft, camera, renderer);
    const resizedSpread = measureProjectedSpread(glow, camera, viewportHeight, 85, 1);

    expect(resizedSpread).toBeCloseTo(
      glowSpread * glowReferencePixelsPerWorldUnit * 15 ** 0.15,
      1,
    );
    expect(glow.geometry).toBe(geometry);
    expect(glow.geometry.index).toBe(index);
    shaft.dispose();
  });

  it("caps projected shaft and arrow spread across orthographic zoom", () => {
    const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000);
    camera.position.set(100, 0, 1_000);
    camera.lookAt(100, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    const shaft = createGlowTestShaft();

    for (const { zoom, response } of [
      { zoom: 1, response: 1.25 },
      { zoom: 100, response: 1.5 },
    ]) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      updateGlowForCamera(shaft, camera, createTestRenderer());
      const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
      const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;

      expect(
        measureProjectedSpread(shaftGlow, camera, 600, 85, 1),
      ).toBeCloseTo(glowSpread * glowReferencePixelsPerWorldUnit * response, 1);
      expect(
        measureProjectedSpread(arrowGlow, camera, 600, 170, 5),
      ).toBeCloseTo(glowSpread * glowReferencePixelsPerWorldUnit * response, 1);
    }

    shaft.dispose();
  });

  it("keeps projected glow finite when a perspective link crosses the camera plane", () => {
    const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1_000);
    camera.position.set(100, 0, 0);
    camera.lookAt(100, 0, -1);
    camera.updateMatrixWorld(true);
    const shaft = createGlowTestShaft();
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;

    expect(() => updateGlowForCamera(shaft, camera, createTestRenderer())).not.toThrow();
    expect(Array.from(glow.geometry.getAttribute("position").array).every(Number.isFinite)).toBe(true);
    shaft.dispose();
  });

  const connectedComponentCount = (geometry: THREE.BufferGeometry) => {
    const index = geometry.getIndex();
    if (!index) throw new Error("Expected indexed glow geometry.");
    const parents = Array.from({ length: geometry.getAttribute("position").count }, (_, vertex) => vertex);
    const find = (vertex: number): number => {
      while (parents[vertex] !== vertex) {
        parents[vertex] = parents[parents[vertex]];
        vertex = parents[vertex];
      }
      return vertex;
    };
    const union = (first: number, second: number) => {
      const firstRoot = find(first);
      const secondRoot = find(second);
      if (firstRoot !== secondRoot) parents[secondRoot] = firstRoot;
    };

    for (let offset = 0; offset < index.count; offset += 3) {
      union(index.getX(offset), index.getX(offset + 1));
      union(index.getX(offset + 1), index.getX(offset + 2));
    }

    const roots = new Set<number>();
    for (let offset = 0; offset < index.count; offset++) roots.add(find(index.getX(offset)));
    return roots.size;
  };

  it.each([0, 3])("stops a straight shaft at the arrow's back, width %s", width => {
    const shaft = new LinkShaft(new THREE.Object3D(), width, width ? new THREE.MeshLambertMaterial() : new THREE.LineBasicMaterial());
    shaft.update(start, end, null, 10, 20);
    const body = shaft.children[0] as THREE.Line | THREE.Mesh;
    const positions = body.geometry.getAttribute("position");
    const xs = Array.from({ length: positions.count }, (_, i) => positions.getX(i));
    expect(Math.max(...xs)).toBeCloseTo(170);
    expect(Math.min(...xs)).toBeCloseTo(0);
  });

  it("trims both endpoints by node radius and shared edge gap", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 0, new THREE.LineBasicMaterial());
    shaft.update(start, end, null, 10, 20, 6, 4);
    const body = shaft.children[0] as THREE.Line;
    const positions = body.geometry.getAttribute("position");

    expect(positions.getX(0)).toBeCloseTo(10);
    expect(positions.getX(1)).toBeCloseTo(166);
  });

  it.each([
    new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(100, 150, 30), end),
    new THREE.CubicBezierCurve3(start, new THREE.Vector3(100, 100, 0), new THREE.Vector3(-100, 100, 0), start),
  ])("trims curves and self-loops at the native arrow parameter", curve => {
    const shaft = new LinkShaft(new THREE.Object3D(), 0, new THREE.LineBasicMaterial());
    shaft.update(start, end, curve, 10, 20);
    const body = shaft.children[0] as THREE.Line;
    const positions = body.geometry.getAttribute("position");
    const tail = curve.getPoint(1 - 30 / curve.getLength());
    const endpoint = new THREE.Vector3().fromBufferAttribute(positions, positions.count - 1);
    expect(endpoint.distanceTo(tail)).toBeLessThan(0.00001);
    expect(positions.count).toBe(31);
  });

  it("reuses line buffers and restores the full shaft to the node when arrows hide", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 0, new THREE.LineBasicMaterial());
    shaft.update(start, end, null, 10, 20);
    const body = shaft.children[0] as THREE.Line;
    const positions = body.geometry.getAttribute("position");
    shaft.update(start, end, null, 10, 0);
    expect(body.geometry.getAttribute("position")).toBe(positions);
    expect(positions.getX(1)).toBe(190);
    shaft.update(start, end, null, 10, 40);
    expect(positions.getX(1)).toBe(150);
  });

  it("keeps the glow on the clipped shaft path as one connected ribbon", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    shaft.updateMatrixWorld(true);
    const shaftBounds = new THREE.Box3().setFromObject(shaftGlow);

    expect(shaftBounds.min.x).toBeCloseTo(10);
    expect(shaftBounds.max.x).toBeCloseTo(166);
    expect(connectedComponentCount(shaftGlow.geometry)).toBe(1);
    shaft.dispose();
  });

  it("rounds the exposed ends of a solid selected-link shaft", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 0, 0);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const geometry = shaftGlow.geometry;
    const positions = geometry.getAttribute("position");
    const centers = geometry.getAttribute("ribbonCenter");
    const sides = geometry.getAttribute("ribbonSide");
    const falloffs = geometry.getAttribute("glowFalloff");
    const points = Array.from({ length: positions.count }, (_, index) => ({
      x: positions.getX(index),
      y: positions.getY(index),
      centerX: centers.getX(index),
      side: sides.getX(index),
      falloff: falloffs.getX(index),
    }));
    const startCap = points.filter(point => point.falloff === 1 && point.x < 7 - 1e-5);
    const endCap = points.filter(point => point.falloff === 1 && point.x > 193 + 1e-5);

    expect(startCap.length).toBe(11);
    expect(endCap.length).toBe(11);
    for (const point of startCap) expect((point.x - 7) ** 2 + point.y ** 2).toBeCloseTo(49, 3);
    for (const point of endCap) expect((point.x - 193) ** 2 + point.y ** 2).toBeCloseTo(49, 3);
    expect(points.some(point => point.centerX === 0 && point.side === 0)).toBe(true);
    expect(points.some(point => point.centerX === 200 && point.side === 0)).toBe(true);
    expect(connectedComponentCount(geometry)).toBe(1);
    shaft.dispose();
  });

  it("rounds each dashed glow end without bridging the gap", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 0, 0, 0, 0, [20, 0, 0, 40, 0, 0, 45, 0, 0, 65, 0, 0]);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const geometry = shaftGlow.geometry;
    const positions = geometry.getAttribute("position");
    const falloffs = geometry.getAttribute("glowFalloff");
    const points = Array.from({ length: positions.count }, (_, index) => ({
      x: positions.getX(index),
      y: positions.getY(index),
      falloff: falloffs.getX(index),
    }));
    const assertCap = (baseX: number, endpointX: number) => {
      const cap = points.filter(point => point.falloff === 1
        && (endpointX < baseX
          ? point.x >= endpointX - 1e-5 && point.x < baseX - 1e-5
          : point.x > baseX + 1e-5 && point.x <= endpointX + 1e-5));
      expect(cap.length).toBe(11);
      for (const point of cap) expect((point.x - baseX) ** 2 + point.y ** 2).toBeCloseTo(49, 3);
      expect(cap.some(point => Math.abs(point.x - endpointX) < 1e-5 && Math.abs(point.y) < 1e-5)).toBe(true);
    };

    assertCap(27, 20);
    assertCap(33, 40);
    assertCap(52, 45);
    assertCap(58, 65);
    expect(points.every(point =>
      (point.x >= 20 - 1e-5 && point.x <= 40 + 1e-5)
      || (point.x >= 45 - 1e-5 && point.x <= 65 + 1e-5))).toBe(true);
    expect(connectedComponentCount(geometry)).toBe(2);
    shaft.dispose();
  });

  it("keeps curved link glow vertices finite and on the curved path", () => {
    const curve = new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(100, 150, 30), end);
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, curve, 0, 0);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const positions = shaftGlow.geometry.getAttribute("position");
    const vertices = Array.from({ length: positions.count }, (_, index) =>
      new THREE.Vector3().fromBufferAttribute(positions, index));

    expect(vertices.every(vertex => vertex.toArray().every(Number.isFinite))).toBe(true);
    expect(Math.max(...vertices.map(vertex => vertex.y))).toBeGreaterThan(50);
    expect(connectedComponentCount(shaftGlow.geometry)).toBe(1);
    shaft.dispose();
  });

  it("keeps dashed link glow entirely inside each visible dash", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 0, 0, 0, 0, [20, 0, 0, 40, 0, 0, 45, 0, 0, 65, 0, 0]);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const positions = shaftGlow.geometry.getAttribute("position");
    const xValues = Array.from({ length: positions.count }, (_, vertex) => positions.getX(vertex));

    expect(connectedComponentCount(shaftGlow.geometry)).toBe(2);
    expect(xValues.some(x => x > 40 && x < 45)).toBe(false);
    shaft.dispose();
  });

  it("keeps consecutive curve samples in one continuous rounded dash shell", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 0, 0, 0, 0, [20, 0, 0, 40, 0, 0, 40, 0, 0, 60, 20, 0]);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(connectedComponentCount(shaftGlow.geometry)).toBe(1);
    shaft.dispose();
  });

  it("keeps rounded dashed geometry below the vertex budget", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    const dashes = Array.from({ length: 32 }, (_, index) => {
      const startX = index * 50;
      return [startX, 0, 0, startX + 20, 0, 0];
    }).flat();
    shaft.update(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1600, 0, 0), null, 0, 0, 0, 0, dashes);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(shaftGlow.geometry.getAttribute("position").count).toBeLessThan(14_000);
    expect(connectedComponentCount(shaftGlow.geometry)).toBe(32);
    shaft.dispose();
  });

  it("wraps the arrow silhouette in a camera-facing halo with a soft tip", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    shaft.updateMatrixWorld(true);
    const arrowBounds = new THREE.Box3().setFromObject(arrowGlow);
    const boundsSize = arrowBounds.getSize(new THREE.Vector3());
    const positions = arrowGlow.geometry.getAttribute("position");
    const centers = arrowGlow.geometry.getAttribute("ribbonCenter");
    const sides = arrowGlow.geometry.getAttribute("ribbonSide");
    const radii = arrowGlow.geometry.getAttribute("ribbonRadius");
    expect(centers).toBeDefined();
    expect(sides).toBeDefined();
    expect(radii).toBeDefined();
    if (!centers || !sides || !radii) {
      shaft.dispose();
      return;
    }
    const tipRadii = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => centers.getX(index) > 186 - 1e-5 && sides.getX(index) !== 0)
      .map(index => Math.hypot(positions.getY(index), positions.getZ(index)));
    const tipCenterRadii = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => centers.getX(index) > 186 - 1e-5 && sides.getX(index) === 0)
      .map(index => Math.hypot(positions.getY(index), positions.getZ(index)));

    expect(arrowBounds.min.x).toBeCloseTo(166);
    expect(arrowBounds.max.x).toBeCloseTo(186);
    expect(boundsSize.y).toBeCloseTo(22);
    expect(boundsSize.z).toBeCloseTo(0);
    expect(tipRadii.length).toBeGreaterThan(0);
    expect(Math.max(...tipRadii)).toBeCloseTo(6);
    expect(Math.max(...tipCenterRadii)).toBeCloseTo(0);
    expect(Math.max(...Array.from({ length: radii.count }, (_, index) => radii.getX(index)))).toBeCloseTo(11);
    shaft.dispose();
  });

  it("uses a tapered arrow silhouette with a shared radial falloff profile", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    expect(connectedComponentCount(arrowGlow.geometry)).toBe(1);
    const arrowFalloff = arrowGlow.geometry.getAttribute("glowFalloff");
    const arrowTipFalloff = arrowGlow.geometry.getAttribute("glowTipFalloff");
    const arrowRadii = arrowGlow.geometry.getAttribute("ribbonRadius");
    const shaftTipFalloff = shaftGlow.geometry.getAttribute("glowTipFalloff");

    expect(arrowTipFalloff).toBeDefined();
    expect(shaftTipFalloff).toBeDefined();
    expect(Array.from({ length: arrowFalloff.count }, (_, index) => arrowFalloff.getX(index))
      .every(falloff => falloff === 0 || falloff === 1)).toBe(true);
    expect(arrowFalloff.count).toBeLessThanOrEqual(600);
    expect(Array.from({ length: arrowTipFalloff.count }, (_, index) => arrowTipFalloff.getX(index))
      .every(falloff => falloff === 0)).toBe(true);
    expect(Math.min(...Array.from({ length: arrowRadii.count }, (_, index) => arrowRadii.getX(index)))).toBeCloseTo(0);
    expect(Math.max(...Array.from({ length: arrowRadii.count }, (_, index) => arrowRadii.getX(index)))).toBeCloseTo(11);
    expect(Array.from({ length: shaftTipFalloff.count }, (_, index) => shaftTipFalloff.getX(index))
      .every(falloff => falloff === 0)).toBe(true);

    const shader = (arrowGlow.material as THREE.ShaderMaterial).fragmentShader;
    expect(shader).toContain("glowOpacity * radialFalloff * tipFalloff");
    shaft.dispose();
  });

  it.each(["side", "top", "end-on"] as const)(
    "keeps the arrow halo flat and at a stable spread from a %s camera",
    view => {
      const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
      shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
      shaft.update(start, end, null, 10, 20, 6, 4);

      const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
      const positions = arrowGlow.geometry.getAttribute("position");
      const centers = arrowGlow.geometry.getAttribute("ribbonCenter");
      const sides = arrowGlow.geometry.getAttribute("ribbonSide");
      const radii = arrowGlow.geometry.getAttribute("ribbonRadius");
      expect(centers).toBeDefined();
      expect(sides).toBeDefined();
      expect(radii).toBeDefined();
      if (!centers || !sides || !radii) {
        shaft.dispose();
        return;
      }

      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
      const cameraPositions = {
        side: new THREE.Vector3(50, 0, 100),
        top: new THREE.Vector3(50, 100, 0),
        "end-on": new THREE.Vector3(250, 0, 0),
      };
      camera.position.copy(cameraPositions[view]);
      if (view === "top") camera.up.set(0, 0, 1);
      camera.lookAt(50, 0, 0);
      camera.updateMatrixWorld(true);
      arrowGlow.onBeforeRender(
        createTestRenderer(),
        new THREE.Scene(),
        camera,
        arrowGlow.geometry,
        arrowGlow.material,
        new THREE.Group(),
      );

      for (let index = 0; index < positions.count; index++) {
        const center = new THREE.Vector3().fromBufferAttribute(centers, index);
        const position = new THREE.Vector3().fromBufferAttribute(positions, index);
        const viewDirection = camera.position.clone().sub(center).normalize();
        const offset = position.sub(center);
        expect(Math.abs(offset.dot(viewDirection))).toBeLessThan(1e-4);
        expect(offset.length()).toBeCloseTo(Math.abs(sides.getX(index)) * radii.getX(index), 4);
      }
      shaft.dispose();
    },
  );

  it("joins the shaft and arrow halos at the same path point", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    const shaftCenters = shaftGlow.geometry.getAttribute("ribbonCenter");
    const shaftSides = shaftGlow.geometry.getAttribute("ribbonSide");
    const arrowCenters = arrowGlow.geometry.getAttribute("ribbonCenter");
    const shaftRadii = shaftGlow.geometry.getAttribute("ribbonRadius");
    const arrowRadii = arrowGlow.geometry.getAttribute("ribbonRadius");
    expect(shaftCenters).toBeDefined();
    expect(shaftSides).toBeDefined();
    expect(arrowCenters).toBeDefined();
    expect(shaftRadii).toBeDefined();
    expect(arrowRadii).toBeDefined();
    if (!shaftCenters || !shaftSides || !arrowCenters || !shaftRadii || !arrowRadii) {
      shaft.dispose();
      return;
    }
    let lastShaftVertex = -1;
    for (let index = 0; index < shaftCenters.count; index++) {
      if (shaftSides.getX(index) === 0
        && (lastShaftVertex === -1 || shaftCenters.getX(index) > shaftCenters.getX(lastShaftVertex))) {
        lastShaftVertex = index;
      }
    }
    const shaftEnd = new THREE.Vector3().fromBufferAttribute(shaftCenters, lastShaftVertex);
    const arrowStart = new THREE.Vector3().fromBufferAttribute(arrowCenters, 0);

    expect(shaftEnd.distanceTo(arrowStart)).toBeCloseTo(0);
    expect(shaftRadii.getX(lastShaftVertex)).toBeGreaterThan(0);
    expect(arrowRadii.getX(0)).toBeGreaterThan(shaftRadii.getX(lastShaftVertex));
    shaft.dispose();
  });

  it("keeps the curved arrow halo centered on its path", () => {
    const curve = new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(100, 120, 35), end);
    const spread = 6;
    const targetRadius = 10;
    const arrowLength = 20;
    const sourceRadius = 6;
    const edgeGap = 4;
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, spread, true);
    shaft.update(start, end, curve, targetRadius, arrowLength, sourceRadius, edgeGap);

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    const positions = arrowGlow.geometry.getAttribute("position");
    const center = new THREE.Vector3();
    for (let index = 0; index < positions.count; index++) {
      center.add(new THREE.Vector3().fromBufferAttribute(positions, index));
    }
    center.divideScalar(positions.count);
    expect(center.distanceTo(curve.getPoint(0.8))).toBeLessThan(40);
    shaft.dispose();
  });

  it("renders shaft and arrow halos as double-sided depth-tested meshes", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    for (const mesh of [shaftGlow, arrowGlow]) {
      expect(mesh.material.side).toBe(THREE.DoubleSide);
      expect(mesh.material.depthTest).toBe(true);
      expect(mesh.material.depthWrite).toBe(false);
    }
    shaft.dispose();
  });

  it("keeps a selected link ribbon in the camera plane without changing its depth", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 0, 0), null, 0, 0);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    const renderForCamera = (position: THREE.Vector3, up: THREE.Vector3) => {
      camera.position.copy(position);
      camera.up.copy(up);
      camera.lookAt(50, 0, 0);
      camera.updateMatrixWorld(true);
      glow.onBeforeRender(
        createTestRenderer(),
        new THREE.Scene(),
        camera,
        glow.geometry,
        glow.material,
        new THREE.Group(),
      );
      glow.geometry.computeBoundingBox();
      return glow.geometry.boundingBox!;
    };

    const sideView = renderForCamera(new THREE.Vector3(50, 0, 100), new THREE.Vector3(0, 1, 0));
    expect(sideView.max.y - sideView.min.y).toBeGreaterThan(4);
    expect(sideView.max.z - sideView.min.z).toBeLessThan(0.0001);

    const topView = renderForCamera(new THREE.Vector3(50, 100, 0), new THREE.Vector3(0, 0, 1));
    expect(topView.max.z - topView.min.z).toBeGreaterThan(4);
    expect(topView.max.y - topView.min.y).toBeLessThan(0.0001);
    shaft.dispose();
  });

  it("keeps end-on ribbon offsets finite, deterministic, and depth-coincident", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(new THREE.Vector3(0, 0, -50), new THREE.Vector3(0, 0, 50), null, 0, 0);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    camera.position.set(0, 0, 100);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    const render = () => {
      glow.onBeforeRender(
        createTestRenderer(),
        new THREE.Scene(),
        camera,
        glow.geometry,
        glow.material,
        new THREE.Group(),
      );
      glow.geometry.computeBoundingBox();
      return glow.geometry.boundingBox!;
    };

    const firstBounds = render();
    const firstPositions = glow.geometry.getAttribute("position").array.slice();
    const secondBounds = render();
    const positions = glow.geometry.getAttribute("position");

    expect(firstBounds.max.x - firstBounds.min.x).toBeGreaterThan(5);
    expect(firstBounds.max.z - firstBounds.min.z).toBeCloseTo(100, 3);
    expect(Array.from(positions.array).every(Number.isFinite)).toBe(true);
    expect(secondBounds.max.x - secondBounds.min.x).toBeCloseTo(firstBounds.max.x - firstBounds.min.x);
    expect(Array.from(positions.array)).toEqual(Array.from(firstPositions));
    shaft.dispose();
  });

  it("uses one link-only falloff material for shaft and arrow while preserving node material", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);
    const glowMeshes = [
      shaft.getObjectByName("selected-link-glow") as THREE.Mesh,
      shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh,
    ];

    for (const mesh of glowMeshes) {
      const positions = mesh.geometry.getAttribute("position");
      expect(positions).toBeDefined();
      if (!positions) throw new Error("Missing link glow positions.");
      expect(Array.from(positions.array).every(Number.isFinite)).toBe(true);

      const material = mesh.material as THREE.ShaderMaterial;
      expect(material.depthTest).toBe(true);
      expect(material.depthWrite).toBe(false);
      expect(material.uniforms.glowOpacity?.value).toBeCloseTo(0.72);
      expect(material.uniforms.glowColor?.value.getHexString()).toBe("3b82f6");
    }

    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(2);
    const nodeMaterial = createGlowMaterial();
    expect((glowMeshes[0].material as THREE.ShaderMaterial).fragmentShader).not.toBe(nodeMaterial.fragmentShader);
    nodeMaterial.dispose();
    shaft.dispose();
  });

  it("keeps solid and dashed ribbon geometry within the vertex budget", () => {
    const solidShaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    solidShaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    solidShaft.update(start, end, null, 0, 0);
    const solidGlow = solidShaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(solidGlow.geometry.getAttribute("position").count).toBeLessThan(512);
    solidShaft.dispose();

    const dashedShaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    dashedShaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    dashedShaft.update(start, end, null, 0, 0, 0, 0, [20, 0, 0, 40, 0, 0]);
    const dashedGlow = dashedShaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(dashedGlow.geometry.getAttribute("position").count).toBeLessThan(512);
    dashedShaft.dispose();
  });

  it("keeps dashed link glow confined to visible segments", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(
      start,
      end,
      null,
      0,
      0,
      0,
      0,
      [20, 0, 0, 40, 0, 0, 80, 0, 0, 100, 0, 0],
    );
    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const positions = shaftGlow.geometry.getAttribute("position");

    expect(positions.count).toBeGreaterThan(0);
    expect(Array.from({ length: positions.count }, (_, index) => positions.getX(index))
      .some(x => x > 47 && x < 73)).toBe(false);
    shaft.dispose();
  });

  it("removes link glow meshes when opacity or spread reaches zero", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    expect(shaft.getObjectByName("selected-link-glow")).toBeDefined();

    shaft.setGlowStyle([59, 130, 246], 0, 6, true);
    expect(shaft.getObjectByName("selected-link-glow")).toBeUndefined();
    expect(shaft.getObjectByName("selected-link-arrow-glow")).toBeUndefined();

    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.setGlowStyle([59, 130, 246], 0.72, 0, true);
    expect(shaft.getObjectByName("selected-link-glow")).toBeUndefined();
    expect(shaft.getObjectByName("selected-link-arrow-glow")).toBeUndefined();
    shaft.dispose();
  });

  it("updates arrow halo tangent when a curved link path changes", () => {
    const curve = new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(100, 100, 0), end);
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, curve, 10, 20);

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    const initialGeometry = arrowGlow.geometry;
    const initialPositions = Array.from(initialGeometry.getAttribute("position").array);
    curve.v1.y -= 80;
    curve.updateArcLengths();
    shaft.update(start, end, curve, 10, 20);
    const updatedPositions = Array.from(arrowGlow.geometry.getAttribute("position").array);

    expect(arrowGlow.geometry).not.toBe(initialGeometry);
    expect(updatedPositions.some((position, index) => Math.abs(position - initialPositions[index]) > 1e-6)).toBe(true);
  });

  it("omits the arrow halo when native arrows are disabled", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 0);

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    expect(arrowGlow.visible).toBe(false);
    expect(arrowGlow.geometry.getAttribute("position")).toBeUndefined();
  });

  it("hides degenerate/overlapping shafts without invalid vertices", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 0, new THREE.LineBasicMaterial());
    shaft.update(start, start, null, 10, 20);
    expect(shaft.children[0].visible).toBe(false);
    shaft.update(start, new THREE.Vector3(15, 0, 0), null, 10, 20);
    expect(shaft.children[0].visible).toBe(false);
    shaft.update(start, end, null, 10, 20);
    expect(shaft.children[0].visible).toBe(true);
  });

  it("updates color and releases replaced selected-shaft geometry", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.update(start, end, null, 10, 20);
    const body = shaft.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    const disposed = vi.spyOn(body.geometry, "dispose");
    shaft.update(start, end, null, 10, 40);
    expect(disposed).toHaveBeenCalledOnce();
    const material = new THREE.MeshLambertMaterial({ color: "#ff0000" });
    shaft.setMaterial(material);
    expect(body.material).toBe(material);
    expect(body.material.color.getHex()).toBe(0xff0000);
    expect(body.geometry.getAttribute("position").array.every(Number.isFinite)).toBe(true);
  });

  it("reuses selected geometry for camera-only updates and rebuilds for a mutated curve", () => {
    const curve = new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(100, 150, 30), end);
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.update(start, end, curve, 10, 20);
    const body = shaft.children[0] as THREE.Mesh;
    const geometry = body.geometry;
    const disposed = vi.spyOn(geometry, "dispose");
    for (let i = 0; i < 20; i++) shaft.update(start, end, curve, 10, 20);
    expect(body.geometry).toBe(geometry);
    expect(disposed).not.toHaveBeenCalled();
    curve.v1.y += 50;
    curve.updateArcLengths();
    shaft.update(start, end, curve, 10, 20);
    expect(body.geometry).not.toBe(geometry);
    expect(disposed).toHaveBeenCalledOnce();
    const retired = vi.spyOn(body.geometry, "dispose");
    shaft.dispose();
    shaft.dispose();
    expect(retired).toHaveBeenCalledOnce();
  });

  it("reuses glow geometry across unchanged updates and releases it on disposal", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    const shaftGeometry = shaftGlow.geometry;
    const arrowGeometry = arrowGlow.geometry;
    const shaftGeometryDispose = vi.spyOn(shaftGeometry, "dispose");
    const arrowGeometryDispose = vi.spyOn(arrowGeometry, "dispose");
    const shaftMaterialDispose = vi.spyOn(shaftGlow.material, "dispose");
    const arrowMaterialDispose = vi.spyOn(arrowGlow.material, "dispose");

    for (let i = 0; i < 20; i++) shaft.update(start, end, null, 10, 20);
    expect(shaftGlow.geometry).toBe(shaftGeometry);
    expect(arrowGlow.geometry).toBe(arrowGeometry);
    expect(shaftGeometryDispose).not.toHaveBeenCalled();
    expect(arrowGeometryDispose).not.toHaveBeenCalled();

    shaft.dispose();
    shaft.dispose();
    expect(shaftGeometryDispose).toHaveBeenCalledOnce();
    expect(arrowGeometryDispose).toHaveBeenCalledOnce();
    expect(shaftMaterialDispose).toHaveBeenCalledOnce();
    expect(arrowMaterialDispose).toHaveBeenCalledOnce();
    expect(shaftGlow.parent).toBeNull();
    expect(arrowGlow.parent).toBeNull();
  });

  it("updates glow uniforms without rebuilding unchanged geometry", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    const shaftGeometry = shaftGlow.geometry;
    const arrowGeometry = arrowGlow.geometry;
    const shaftDispose = vi.spyOn(shaftGeometry, "dispose");
    const arrowDispose = vi.spyOn(arrowGeometry, "dispose");

    shaft.setGlowStyle([255, 0, 0], 0.4, 6, true);

    expect(shaftGlow.geometry).toBe(shaftGeometry);
    expect(arrowGlow.geometry).toBe(arrowGeometry);
    expect(shaftDispose).not.toHaveBeenCalled();
    expect(arrowDispose).not.toHaveBeenCalled();
    expect(shaftGlow.material.uniforms.glowOpacity.value).toBe(0.4);
    expect(arrowGlow.material.uniforms.glowOpacity.value).toBe(0.4);
  });

  it("rebuilds dashed glow geometry when rendered dash segments change", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 0, 0, [0, 0, 0, 80, 0, 0]);
    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const initialGeometry = shaftGlow.geometry;

    shaft.update(start, end, null, 10, 20, 0, 0, [0, 0, 0, 120, 0, 0]);

    expect(shaftGlow.geometry).not.toBe(initialGeometry);
  });

  it("keeps the arrow halo centered as spread grows toward the target", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    const initialX = arrowGlow.position.x;
    const initialBounds = new THREE.Box3().setFromObject(arrowGlow);

    shaft.setGlowStyle([59, 130, 246], 0.72, 10, true);

    const updatedBounds = new THREE.Box3().setFromObject(arrowGlow);
    expect(arrowGlow.position.x).toBeCloseTo(initialX);
    expect(updatedBounds.max.y).toBeGreaterThan(initialBounds.max.y);
  });

  it("rebuilds the radial halo when the link width changes", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const initialGeometry = shaftGlow.geometry;
    const initialBounds = new THREE.Box3().setFromObject(shaftGlow);

    shaft.setStyle(8, new THREE.MeshLambertMaterial());

    const updatedBounds = new THREE.Box3().setFromObject(shaftGlow);
    expect(shaftGlow.geometry).not.toBe(initialGeometry);
    expect(updatedBounds.min.y).toBeLessThan(initialBounds.min.y);
    shaft.dispose();
  });

  it("restores the halo after a degenerate update", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;

    shaft.update(start, start, null, 10, 20);
    expect(shaftGlow.visible).toBe(false);
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    expect(arrowGlow.visible).toBe(false);

    shaft.setGlowStyle([255, 0, 0], 0.4, 6, true);
    expect(shaftGlow.visible).toBe(false);
    expect(arrowGlow.visible).toBe(false);

    shaft.update(start, end, null, 10, 20);
    expect(shaftGlow.visible).toBe(true);
    expect(arrowGlow.visible).toBe(true);
  });
});
