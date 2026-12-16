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

  it("orders the canvas-owned shaft, glow, and label without changing custom children", () => {
    const shaft = createGlowTestShaft();
    const shaftBody = shaft.children.find(child => child instanceof THREE.Mesh)!;
    const glow = shaft.getObjectByName("selected-link-glow")!;
    const customChild = new THREE.Group();
    customChild.renderOrder = 17;
    shaft.add(customChild);

    shaft.setRenderOrder(4, 8, 12);

    expect(shaftBody.renderOrder).toBe(4);
    expect(glow.renderOrder).toBe(8);
    expect(shaft.label.renderOrder).toBe(12);
    expect(customChild.renderOrder).toBe(17);
    shaft.dispose();
  });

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

  const maximumCameraFacingAlignment = (mesh: THREE.Mesh, camera: THREE.Camera) => {
    const positions = mesh.geometry.getAttribute("position");
    const centers = mesh.geometry.getAttribute("ribbonCenter");
    const sides = mesh.geometry.getAttribute("ribbonSide");
    const capEnds = mesh.geometry.getAttribute("ribbonCapEnd");
    const viewDirection = camera.getWorldDirection(new THREE.Vector3()).normalize();
    let maximumAlignment = 0;
    let crossSectionCount = 0;

    for (let index = 0; index < positions.count; index++) {
      if (sides.getX(index) !== 1 || (capEnds && capEnds.getX(index) !== 0)) continue;
      const center = new THREE.Vector3().fromBufferAttribute(centers, index).applyMatrix4(mesh.matrixWorld);
      const position = new THREE.Vector3().fromBufferAttribute(positions, index).applyMatrix4(mesh.matrixWorld);
      const offset = position.sub(center);
      if (offset.lengthSq() < 1e-8) continue;
      maximumAlignment = Math.max(maximumAlignment, Math.abs(offset.normalize().dot(viewDirection)));
      crossSectionCount++;
    }

    return { maximumAlignment, crossSectionCount };
  };

  it("keeps the shaft glow in a camera-facing plane", () => {
    const shaft = createGlowTestShaft();
    const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000);
    camera.position.set(100, 0, 1000);
    camera.lookAt(100, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    updateGlowForCamera(shaft, camera, createTestRenderer());

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const result = maximumCameraFacingAlignment(glow, camera);

    expect(result.crossSectionCount).toBeGreaterThan(0);
    expect(result.maximumAlignment).toBeLessThan(1e-4);
    shaft.dispose();
  });

  it("keeps the arrow glow in a camera-facing plane", () => {
    const shaft = createGlowTestShaft();
    const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000);
    camera.position.set(100, 0, 1000);
    camera.lookAt(100, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    updateGlowForCamera(shaft, camera, createTestRenderer());

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const result = maximumCameraFacingAlignment(arrowGlow, camera);

    expect(result.crossSectionCount).toBeGreaterThan(0);
    expect(result.maximumAlignment).toBeLessThan(1e-4);
    shaft.dispose();
  });

  const measureProjectedSpread = (
    mesh: THREE.Mesh,
    camera: THREE.Camera,
    viewportHeight: number,
    targetX: number,
  ) => {
    const positions = mesh.geometry.getAttribute("position");
    const centers = mesh.geometry.getAttribute("ribbonCenter");
    const sides = mesh.geometry.getAttribute("ribbonSide");
    const innerRadii = mesh.geometry.getAttribute("ribbonInnerRadius");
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

    const centerIndex = Array.from({ length: positions.count }, (_, index) => index)
      .find(index =>
        sides.getX(index) === 0
        && new THREE.Vector3().fromBufferAttribute(centers, index).distanceToSquared(
          new THREE.Vector3().fromBufferAttribute(centers, selectedIndex),
        ) < 1e-8);
    if (centerIndex === undefined) throw new Error("Expected a center vertex for the glow cross-section.");
    const center = new THREE.Vector3()
      .fromBufferAttribute(positions, centerIndex)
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
    return projectedRadius - innerRadii.getX(selectedIndex) * pixelsPerWorldUnit;
  };

  it("caps projected shaft and arrow spread against reference length across perspective depths", () => {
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
      const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
      const referenceSpaceSpreadCap = 190 * glowReferencePixelsPerWorldUnit * 0.1;
      const expectedSpread = Math.min(
        glowSpread * glowReferencePixelsPerWorldUnit * response,
        referenceSpaceSpreadCap,
        glowSpread * glowReferencePixelsPerWorldUnit * 1.5,
      );

      expect(
        measureProjectedSpread(shaftGlow, camera, 600, 85),
      ).toBeCloseTo(expectedSpread, 1);
      expect(
        measureProjectedSpread(arrowGlow, camera, 600, 170),
      ).toBeCloseTo(expectedSpread, 1);
      shaft.dispose();
    }
  });

  it("caps short-link glow spread at 10% of reference length across camera zoom", () => {
    const shortEnd = new THREE.Vector3(20, 0, 0);
    const referenceDepth = 600 / (2 * Math.tan(Math.PI / 6) * glowReferencePixelsPerWorldUnit);
    const perspectiveCameras = [10_000, referenceDepth].map(depth => {
      const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 100_000);
      camera.position.set(10, 0, depth);
      camera.lookAt(10, 0, 0);
      camera.updateMatrixWorld(true);
      return camera;
    });
    const orthographicCamera = new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000);
    orthographicCamera.position.set(10, 0, 1_000);
    orthographicCamera.lookAt(10, 0, 0);
    orthographicCamera.updateMatrixWorld(true);
    const cameras = [
      ...perspectiveCameras,
      ...[1, 100].map(zoom => {
        orthographicCamera.zoom = zoom;
        orthographicCamera.updateProjectionMatrix();
        orthographicCamera.updateMatrixWorld(true);
        return orthographicCamera.clone();
      }),
    ];
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, shortEnd, null, 0, 0);
    const expectedSpread = 20 * glowReferencePixelsPerWorldUnit * 0.1;

    for (const camera of cameras) {
      updateGlowForCamera(shaft, camera, createTestRenderer());
      const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
      expect(measureProjectedSpread(glow, camera, 600, 10)).toBeCloseTo(expectedSpread, 1);
    }

    shaft.dispose();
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
    const innerRadii = glow.geometry.getAttribute("ribbonInnerRadius");
    const crossSections: Array<{ center: THREE.Vector3; outer: THREE.Vector3; innerRadius: number }> = [];
    for (let index = 0; index + 2 < positions.count; index += 3) {
      if (sides.getX(index) !== -1 || sides.getX(index + 1) !== 0 || sides.getX(index + 2) !== 1) break;
      crossSections.push({
        center: new THREE.Vector3().fromBufferAttribute(centers, index + 1),
        outer: new THREE.Vector3().fromBufferAttribute(positions, index + 2),
        innerRadius: innerRadii.getX(index + 1),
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
      const innerRadius = THREE.MathUtils.lerp(
        crossSections[lower].innerRadius,
        crossSections[upper].innerRadius,
        ratio,
      );
      return projectedRadius - innerRadius * pixelsPerWorldUnit;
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
      const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;

      expect(
        measureProjectedSpread(shaftGlow, camera, 600, 85),
      ).toBeCloseTo(glowSpread * glowReferencePixelsPerWorldUnit * response, 1);
      expect(
        measureProjectedSpread(arrowGlow, camera, 600, 170),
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

  it("extends the selected glow beyond link endpoints without changing shaft gaps", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const endpointX = (geometry: THREE.BufferGeometry, capEnd: -1 | 1, capFraction: number) => {
      const positions = geometry.getAttribute("position");
      const sides = geometry.getAttribute("ribbonSide");
      const capEnds = geometry.getAttribute("ribbonCapEnd");
      const capFractions = geometry.getAttribute("ribbonCapFraction");
      const tipIndex = Array.from({ length: positions.count }, (_, index) => index)
        .find(index => capEnds.getX(index) === capEnd
          && sides.getX(index) === 0
          && Math.abs(capFractions.getX(index) - capFraction) < 1e-6);
      if (tipIndex === undefined) throw new Error(`Missing ${capEnd < 0 ? "source" : "target"} glow endpoint.`);
      return positions.getX(tipIndex);
    };

    const shaftBody = shaft.children[0] as THREE.Mesh;
    shaftBody.geometry.computeBoundingBox();
    expect(shaftBody.geometry.boundingBox?.min.x).toBeCloseTo(10);
    expect(shaftBody.geometry.boundingBox?.max.x).toBeCloseTo(166);
    expect(endpointX(glow.geometry, -1, 0)).toBeCloseTo(3);
    expect(endpointX(arrowGlow.geometry, 1, 0)).toBeCloseTo(192);
    shaft.dispose();
  });

  it("keeps outward cap extension stable across perspective distances", () => {
    const measureEndpointExtensions = (depth: number) => {
      const shaft = createGlowTestShaft();
      const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 100_000);
      camera.position.set(100, 0, depth);
      camera.lookAt(100, 0, 0);
      camera.updateMatrixWorld(true);
      updateGlowForCamera(shaft, camera, createTestRenderer());

      const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
      const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
      const extensions = (
        mesh: THREE.Mesh,
        capEnd: -1 | 1,
        endpointX: number,
        capFraction: number,
      ) => {
        const positions = mesh.geometry.getAttribute("position");
        const sides = mesh.geometry.getAttribute("ribbonSide");
        const capEnds = mesh.geometry.getAttribute("ribbonCapEnd");
        const capFractions = mesh.geometry.getAttribute("ribbonCapFraction");
        const apexIndex = Array.from({ length: positions.count }, (_, index) => index)
          .find(index => capEnds.getX(index) === capEnd
            && sides.getX(index) === 0
            && Math.abs(capFractions.getX(index) - capFraction) < 1e-6);
        if (apexIndex === undefined) throw new Error("Missing glow endpoint.");

        const capApex = new THREE.Vector3()
          .fromBufferAttribute(positions, apexIndex)
          .applyMatrix4(mesh.matrixWorld)
          .project(camera);
        const endpoint = new THREE.Vector3(endpointX, 0, 0).project(camera);
        return Math.hypot((capApex.x - endpoint.x) * 400, (capApex.y - endpoint.y) * 300);
      };
      const result = {
        source: extensions(glow, -1, 0, 0),
        target: extensions(arrowGlow, 1, 190, 0),
      };
      shaft.dispose();
      return result;
    };

    const far = measureEndpointExtensions(10_000);
    const close = measureEndpointExtensions(500);
    expect(far.source / close.source).toBeGreaterThan(0.75);
    expect(far.source / close.source).toBeLessThan(1.25);
    expect(far.target / close.target).toBeGreaterThan(0.75);
    expect(far.target / close.target).toBeLessThan(1.25);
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

  it("keeps shaft and arrow glow connected at the native arrow base", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    shaft.updateMatrixWorld(true);
    const shaftBounds = new THREE.Box3().setFromObject(shaftGlow);
    const arrowBounds = new THREE.Box3().setFromObject(arrowGlow);

    expect(shaftBounds.min.x).toBeCloseTo(3);
    expect(shaftBounds.max.x).toBeCloseTo(166);
    expect(arrowBounds.min.x).toBeCloseTo(166);
    expect(arrowBounds.max.x).toBeCloseTo(192);
    expect(connectedComponentCount(shaftGlow.geometry)).toBe(1);
    expect(connectedComponentCount(arrowGlow.geometry)).toBe(1);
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
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const capFractions = geometry.getAttribute("ribbonCapFraction");
    const points = Array.from({ length: positions.count }, (_, index) => ({
      x: positions.getX(index),
      y: positions.getY(index),
      centerX: centers.getX(index),
      side: sides.getX(index),
      falloff: falloffs.getX(index),
      capEnd: capEnds.getX(index),
      capFraction: capFractions.getX(index),
    }));
    const startCap = points.filter(point => point.falloff === 1
      && point.capEnd === -1 && point.capFraction < 1);
    const endCap = points.filter(point => point.falloff === 1
      && point.capEnd === 1 && point.capFraction < 1);

    expect(startCap.length).toBe(11);
    expect(endCap.length).toBe(11);
    for (const point of startCap) expect(point.x ** 2 + point.y ** 2).toBeCloseTo(49, 3);
    for (const point of endCap) expect((point.x - 200) ** 2 + point.y ** 2).toBeCloseTo(49, 3);
    expect(points.some(point => point.centerX === 0 && point.side === 0)).toBe(true);
    expect(points.some(point => point.centerX === 200 && point.side === 0)).toBe(true);
    expect(connectedComponentCount(geometry)).toBe(1);
    shaft.dispose();
  });

  it("rounds the exposed tip of a solid arrow halo without a flat runout", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20);

    const geometry = (shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh).geometry;
    const positions = geometry.getAttribute("position");
    const sides = geometry.getAttribute("ribbonSide");
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const capFractions = geometry.getAttribute("ribbonCapFraction");
    const tipApex = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && sides.getX(index) === 0);
    const flatTipVertices = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && sides.getX(index) !== 0);

    expect(tipApex).toHaveLength(1);
    expect(positions.getX(tipApex[0])).toBeCloseTo(196);
    expect(flatTipVertices).toHaveLength(0);
    expect(connectedComponentCount(geometry)).toBe(1);
    shaft.dispose();
  });

  it("does not extend the arrow halo behind its base", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20);

    const geometry = (shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh).geometry;
    const positions = geometry.getAttribute("position");
    const centers = geometry.getAttribute("ribbonCenter");
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const minimumX = Math.min(...Array.from({ length: positions.count }, (_, index) => positions.getX(index)));
    const minimumCenterX = Math.min(...Array.from({ length: centers.count }, (_, index) => centers.getX(index)));

    expect(minimumX).toBeGreaterThanOrEqual(170 - 1e-4);
    expect(minimumCenterX).toBeCloseTo(170);
    expect(Array.from(capEnds.array)).toContain(1);
    shaft.dispose();
  });

  it("has a straight base edge flush with the arrow", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20);

    const geometry = (shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh).geometry;
    const positions = geometry.getAttribute("position");
    const centers = geometry.getAttribute("ribbonCenter");
    const sides = geometry.getAttribute("ribbonSide");
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const minimumCenterX = Math.min(...Array.from({ length: centers.count }, (_, index) => centers.getX(index)));
    const baseVertices = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => Math.abs(centers.getX(index) - 170) < 1e-6);
    const basePositionBySide = new Map(
      baseVertices.map(index => [
        sides.getX(index),
        new THREE.Vector3().fromBufferAttribute(positions, index),
      ] as const),
    );
    const baseLeft = basePositionBySide.get(-1);
    const baseCenter = basePositionBySide.get(0);
    const baseRight = basePositionBySide.get(1);

    expect(minimumCenterX).toBeCloseTo(170);
    expect(baseVertices).toHaveLength(3);
    expect(baseVertices.map(index => sides.getX(index))).toEqual([-1, 0, 1]);
    expect(baseVertices.every(index => Math.abs(positions.getX(index) - 170) < 1e-6)).toBe(true);
    expect(baseLeft).toBeDefined();
    expect(baseCenter).toBeDefined();
    expect(baseRight).toBeDefined();
    if (baseLeft && baseCenter && baseRight) {
      const midpoint = baseLeft.clone().add(baseRight).multiplyScalar(0.5);
      expect(baseCenter.distanceTo(midpoint)).toBeLessThan(1e-6);
    }
    expect(Array.from(capEnds.array)).not.toContain(-1);
    shaft.dispose();
  });

  it("covers the flat arrow base with a straight flush glow", () => {
    const shaft = createGlowTestShaft();
    const baseGlow = shaft.getObjectByName("selected-link-arrow-base-glow") as THREE.Mesh | undefined;

    expect(baseGlow).toBeDefined();
    if (!baseGlow) {
      shaft.dispose();
      return;
    }

    const geometry = baseGlow.geometry;
    const positions = geometry.getAttribute("position");
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const baseVertices = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => Math.abs(positions.getX(index) - 170) < 1e-6);
    const baseYZ = new Set(baseVertices.map(index =>
      `${positions.getY(index).toFixed(6)},${positions.getZ(index).toFixed(6)}`));
    const indices = geometry.getIndex();
    let hasSurfaceTriangle = false;
    let hasStraightBaseCap = false;
    if (indices) {
      for (let index = 0; index < indices.count; index += 3) {
        const triangleIndices = [indices.getX(index), indices.getX(index + 1), indices.getX(index + 2)];
        const a = new THREE.Vector3().fromBufferAttribute(positions, triangleIndices[0]);
        const b = new THREE.Vector3().fromBufferAttribute(positions, triangleIndices[1]);
        const c = new THREE.Vector3().fromBufferAttribute(positions, triangleIndices[2]);
        if (b.sub(a).cross(c.sub(a)).lengthSq() > 1e-10) {
          hasSurfaceTriangle = true;
        }
        const baseY = triangleIndices
          .filter(vertexIndex => Math.abs(positions.getX(vertexIndex) - 170) < 1e-6)
          .map(vertexIndex => positions.getY(vertexIndex));
        const hasForwardVertex = triangleIndices.some(vertexIndex => positions.getX(vertexIndex) > 170 + 1e-6);
        if (hasForwardVertex && Math.min(...baseY) < 0 && Math.max(...baseY) > 0) {
          hasStraightBaseCap = true;
        }
      }
    }
    const material = baseGlow.material as THREE.ShaderMaterial;

    expect(Math.min(...Array.from({ length: positions.count }, (_, index) => positions.getX(index))))
      .toBeCloseTo(170);
    expect(Math.max(...Array.from({ length: positions.count }, (_, index) => positions.getX(index))))
      .toBeGreaterThan(170);
    expect(baseYZ.size).toBeGreaterThanOrEqual(2);
    expect(hasSurfaceTriangle).toBe(true);
    expect(hasStraightBaseCap).toBe(true);
    expect(capEnds ? Array.from(capEnds.array) : []).not.toContain(-1);
    expect(material.depthTest).toBe(true);
    expect(material.uniforms.glowMaskCore?.value).toBe(1);
    shaft.dispose();
  });

  it("keeps the arrow base glow camera-facing from side and end-on views", () => {
    const shaft = createGlowTestShaft();
    const renderer = createTestRenderer();
    const cameras = [
      new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000),
      new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000),
    ];
    cameras[0].position.set(100, 0, 1000);
    cameras[1].position.set(1000, 0, 20);
    for (const camera of cameras) {
      camera.lookAt(100, 0, 0);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      updateGlowForCamera(shaft, camera, renderer);

      const baseGlow = shaft.getObjectByName("selected-link-arrow-base-glow") as THREE.Mesh | undefined;
      expect(baseGlow).toBeDefined();
      if (!baseGlow) continue;

      const geometry = baseGlow.geometry;
      const positions = geometry.getAttribute("position");
      const indices = geometry.getIndex();
      expect(indices).toBeDefined();
      if (!indices) continue;
      const viewDirection = camera.getWorldDirection(new THREE.Vector3()).normalize();
      const a = new THREE.Vector3().fromBufferAttribute(positions, indices.getX(0));
      const b = new THREE.Vector3().fromBufferAttribute(positions, indices.getX(1));
      const c = new THREE.Vector3().fromBufferAttribute(positions, indices.getX(2));
      const normal = b.sub(a).cross(c.sub(a)).normalize();

      expect(Math.abs(normal.dot(viewDirection))).toBeCloseTo(1, 4);
    }
    shaft.dispose();
  });

  it("removes the arrow base glow when glow or arrow rendering is inactive", () => {
    const shaft = createGlowTestShaft();

    expect(shaft.getObjectByName("selected-link-arrow-base-glow")).toBeDefined();
    shaft.setGlowStyle([59, 130, 246], 0, glowSpread, true);
    expect(shaft.getObjectByName("selected-link-arrow-base-glow")).toBeUndefined();

    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 0);
    expect(shaft.getObjectByName("selected-link-arrow-base-glow")).toBeUndefined();
    shaft.dispose();
  });

  it("shows rear-side arrow glow without painting over the arrow core", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20);

    const frontGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const centers = rearGlow.geometry.getAttribute("ribbonCenter");
    const positions = rearGlow.geometry.getAttribute("position");
    const material = rearGlow.material as THREE.ShaderMaterial;

    expect(frontGlow.material.depthTest).toBe(true);
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.uniforms.glowMaskCore?.value).toBe(1);
    expect(centers).toBeDefined();
    expect(Math.min(...Array.from({ length: centers.count }, (_, index) => centers.getX(index))))
      .toBeGreaterThanOrEqual(159 - 1e-4);
    expect(Math.max(...Array.from({ length: centers.count }, (_, index) => centers.getX(index))))
      .toBeLessThanOrEqual(196 + 1e-4);
    expect(Math.max(...Array.from({
      length: frontGlow.geometry.getAttribute("ribbonCenter").count,
    }, (_, index) => frontGlow.geometry.getAttribute("ribbonCenter").getX(index))))
      .toBeLessThanOrEqual(170 + 1e-4);
    expect(positions.count).toBeGreaterThan(0);
    expect(material.fragmentShader).toContain("vGlowCoreRatio");
    expect(material.fragmentShader).toContain("vGlowFalloff");
    expect(material.fragmentShader).toContain("discard");
    shaft.dispose();
  });

  it("keeps the camera-facing rear halo after the shaft glow", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20);
    shaft.setRenderOrder(1, 10, 20);
    shaft.updateMatrixWorld(true);

    const frontGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const camera = new THREE.PerspectiveCamera(60, 800 / 600, 0.1, 1000);
    camera.position.set(100, 0, 500);
    camera.lookAt(100, 0, 0);
    camera.updateMatrixWorld(true);
    rearGlow.onBeforeRender(
      createTestRenderer(),
      new THREE.Scene(),
      camera,
      rearGlow.geometry,
      rearGlow.material,
      new THREE.Group(),
    );

    const rearCenters = rearGlow.geometry.getAttribute("ribbonCenter");
    const rearSides = rearGlow.geometry.getAttribute("ribbonSide");
    const rearPositions = rearGlow.geometry.getAttribute("position");
    const centerIndex = Array.from({ length: rearCenters.count }, (_, index) => index)
      .find(index =>
        rearSides.getX(index) === 0
        && rearCenters.getX(index) >= 170
        && rearCenters.getX(index) <= 190);
    expect(centerIndex).toBeDefined();
    const rearCenter = new THREE.Vector3()
      .fromBufferAttribute(rearCenters, centerIndex!)
      .applyMatrix4(rearGlow.matrixWorld);
    const rearPosition = new THREE.Vector3()
      .fromBufferAttribute(rearPositions, centerIndex!)
      .applyMatrix4(rearGlow.matrixWorld);
    const towardCamera = camera.getWorldDirection(new THREE.Vector3()).negate().normalize();
    const material = rearGlow.material as THREE.ShaderMaterial;
    const frontCenters = frontGlow.geometry.getAttribute("ribbonCenter");

    expect(rearPosition.clone().sub(rearCenter).dot(towardCamera)).toBeCloseTo(0, 3);
    expect(Math.max(...Array.from({ length: frontCenters.count }, (_, index) => frontCenters.getX(index))))
      .toBeCloseTo(170);
    expect(material.depthTest).toBe(true);
    expect(material.uniforms.glowMaskCore?.value).toBe(1);
    expect(frontGlow.renderOrder).toBe(10);
    expect(rearGlow.renderOrder).toBe(10.5);
    shaft.dispose();
  });

  it("keeps the rounded dashed arrow tip separate from shaft dash gaps", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20, 0, 0, [20, 0, 0, 40, 0, 0]);

    const geometry = (shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh).geometry;
    const shaftGeometry = (shaft.getObjectByName("selected-link-glow") as THREE.Mesh).geometry;
    const positions = geometry.getAttribute("position");
    const centers = geometry.getAttribute("ribbonCenter");
    const sides = geometry.getAttribute("ribbonSide");
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const capFractions = geometry.getAttribute("ribbonCapFraction");
    const falloffs = geometry.getAttribute("glowFalloff");
    const arrowTipCapVertices = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && falloffs.getX(index) === 1
        && centers.getX(index) > 160);
    const shaftPositions = shaftGeometry.getAttribute("position");
    const shaftXValues = Array.from(
      { length: shaftPositions.count },
      (_, index) => shaftPositions.getX(index),
    );

    expect(arrowTipCapVertices.filter(index => sides.getX(index) !== 0)).toHaveLength(0);
    expect(arrowTipCapVertices.filter(index => sides.getX(index) === 0)).toHaveLength(1);
    expect(arrowTipCapVertices.every(index => Math.abs(positions.getX(index) - 196) < 1e-5)).toBe(true);
    expect(shaftXValues.every(x => x <= 40 + 1e-5)).toBe(true);
    expect(connectedComponentCount(geometry)).toBe(1);
    shaft.dispose();
  });

  it("keeps dashed rear-side arrow glow separate from dash gaps", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(
      start,
      end,
      null,
      10,
      20,
      6,
      4,
      [20, 0, 0, 40, 0, 0, 45, 0, 0, 65, 0, 0],
    );

    const linkGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const centers = rearGlow.geometry.getAttribute("ribbonCenter");

    expect(connectedComponentCount(linkGlow.geometry)).toBe(2);
    expect(connectedComponentCount(rearGlow.geometry)).toBe(1);
    expect(Math.min(...Array.from({ length: centers.count }, (_, index) => centers.getX(index))))
      .toBeGreaterThanOrEqual(166 - 1e-4);
    expect(Math.max(...Array.from({ length: centers.count }, (_, index) => centers.getX(index))))
      .toBeLessThanOrEqual(192 + 1e-4);
    shaft.dispose();
  });

  it("keeps a short source cap round when the visible shaft is shorter than its radius", () => {
    const shortEnd = new THREE.Vector3(50, 0, 0);
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, shortEnd, null, 10, 20, 6, 4);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const positions = glow.geometry.getAttribute("position");
    const capEnds = glow.geometry.getAttribute("ribbonCapEnd");
    const capFractions = glow.geometry.getAttribute("ribbonCapFraction");
    const cap = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === -1 && capFractions.getX(index) < 1)
      .map(index => ({
        x: positions.getX(index),
        y: positions.getY(index),
      }));

    expect(cap).toHaveLength(11);
    for (const point of cap) {
      expect((point.x - 10) ** 2 + point.y ** 2).toBeCloseTo(49, 3);
    }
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

  it("wraps the arrow silhouette in a camera-facing halo with a rounded tip", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    shaft.updateMatrixWorld(true);
    const positions = arrowGlow.geometry.getAttribute("position");
    const centers = arrowGlow.geometry.getAttribute("ribbonCenter");
    const sides = arrowGlow.geometry.getAttribute("ribbonSide");
    const radii = arrowGlow.geometry.getAttribute("ribbonRadius");
    const capEnds = arrowGlow.geometry.getAttribute("ribbonCapEnd");
    const capFractions = arrowGlow.geometry.getAttribute("ribbonCapFraction");
    const arrowBounds = new THREE.Box3();
    for (let index = 0; index < positions.count; index++) {
      if (centers.getX(index) >= 166 - 1e-5) {
        arrowBounds.expandByPoint(new THREE.Vector3().fromBufferAttribute(positions, index));
      }
    }
    const boundsSize = arrowBounds.getSize(new THREE.Vector3());
    expect(centers).toBeDefined();
    expect(sides).toBeDefined();
    expect(radii).toBeDefined();
    if (!centers || !sides || !radii) {
      shaft.dispose();
      return;
    }
    const tipCap = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6);
    const tipRadii = tipCap
      .filter(index => sides.getX(index) !== 0)
      .map(index => Math.hypot(positions.getY(index), positions.getZ(index)));
    const tipCenterRadii = tipCap
      .filter(index => sides.getX(index) === 0)
      .map(index => Math.hypot(positions.getY(index), positions.getZ(index)));

    expect(arrowBounds.min.x).toBeCloseTo(166);
    expect(arrowBounds.max.x).toBeCloseTo(192);
    expect(boundsSize.y).toBeCloseTo(22);
    expect(boundsSize.z).toBeCloseTo(0);
    expect(tipCap).toHaveLength(1);
    expect(tipCap.map(index => sides.getX(index))).toEqual([0]);
    expect(tipRadii).toHaveLength(0);
    expect(Math.max(...tipCenterRadii)).toBeCloseTo(0);
    expect(Math.max(...Array.from({ length: radii.count }, (_, index) => radii.getX(index)))).toBeCloseTo(11);
    shaft.dispose();
  });

  it("keeps the shaft core bright and fades the halo outside it", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const sides = glow.geometry.getAttribute("ribbonSide");
    const radii = glow.geometry.getAttribute("ribbonRadius");
    const innerRadii = glow.geometry.getAttribute("ribbonInnerRadius");
    const coreRatios = glow.geometry.getAttribute("glowCoreRatio");
    expect(coreRatios).toBeDefined();
    if (!centers || !sides || !radii || !innerRadii || !coreRatios) {
      shaft.dispose();
      return;
    }

    const shaftOuterIndex = Array.from({ length: centers.count }, (_, index) => index)
      .find(index => centers.getX(index) < 166 && sides.getX(index) === 1);
    expect(shaftOuterIndex).toBeDefined();
    if (shaftOuterIndex === undefined) {
      shaft.dispose();
      return;
    }
    expect(coreRatios.getX(shaftOuterIndex))
      .toBeCloseTo(innerRadii.getX(shaftOuterIndex) / radii.getX(shaftOuterIndex));
    expect(coreRatios.getX(shaftOuterIndex)).toBeCloseTo(1 / 7);
    const shader = (glow.material as THREE.ShaderMaterial).fragmentShader;
    expect(shader).toContain("vGlowCoreRatio");
    expect(shader).toContain("(vGlowFalloff - coreRatio)");
    expect(shader).toContain("pow(1.0 - radialProgress, 2.0)");
    shaft.dispose();
  });

  it("keeps the arrow halo around the full tapered arrow silhouette", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const glow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const sides = glow.geometry.getAttribute("ribbonSide");
    const radii = glow.geometry.getAttribute("ribbonRadius");
    const capEnds = glow.geometry.getAttribute("ribbonCapEnd");
    const capFractions = glow.geometry.getAttribute("ribbonCapFraction");
    expect(radii).toBeDefined();
    if (!centers || !sides || !radii) {
      shaft.dispose();
      return;
    }

    const tipOuterRadii = Array.from({ length: centers.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index) - 1) < 1e-6
        && sides.getX(index) !== 0)
      .map(index => radii.getX(index));
    expect(tipOuterRadii.length).toBeGreaterThan(0);
    expect(Math.max(...tipOuterRadii)).toBeCloseTo(6, 3);
    expect(glow.geometry.getAttribute("glowTipFalloff")).toBeUndefined();
    const shader = (glow.material as THREE.ShaderMaterial).fragmentShader;
    expect(shader).toContain("glowOpacity * radialFalloff");
    expect(shader).not.toContain("tipFalloff");
    shaft.dispose();
  });

  it.each(["side", "top", "end-on"] as const)(
    "keeps the arrow halo flat and at a stable spread from a %s camera",
    view => {
      const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
      shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
      shaft.update(start, end, null, 10, 20, 6, 4);

      const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
      const positions = glow.geometry.getAttribute("position");
      const centers = glow.geometry.getAttribute("ribbonCenter");
      const sides = glow.geometry.getAttribute("ribbonSide");
      const radii = glow.geometry.getAttribute("ribbonRadius");
      const capEnds = glow.geometry.getAttribute("ribbonCapEnd");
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
      glow.onBeforeRender(
        createTestRenderer(),
        new THREE.Scene(),
        camera,
        glow.geometry,
        glow.material,
        new THREE.Group(),
      );

      for (let index = 0; index < positions.count; index++) {
        if (centers.getX(index) < 166 - 1e-5 || capEnds.getX(index) !== 0) continue;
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

  it("keeps the shaft and arrow glow in separate meshes to avoid double painting", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const sides = glow.geometry.getAttribute("ribbonSide");
    const innerRadii = glow.geometry.getAttribute("ribbonInnerRadius");
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const arrowCenters = arrowGlow.geometry.getAttribute("ribbonCenter");
    const arrowSides = arrowGlow.geometry.getAttribute("ribbonSide");
    const arrowInnerRadii = arrowGlow.geometry.getAttribute("ribbonInnerRadius");
    const capEnds = arrowGlow.geometry.getAttribute("ribbonCapEnd");
    const capFractions = arrowGlow.geometry.getAttribute("ribbonCapFraction");
    expect(centers).toBeDefined();
    expect(sides).toBeDefined();
    expect(innerRadii).toBeDefined();
    if (!centers || !sides || !innerRadii) {
      shaft.dispose();
      return;
    }
    const shaftRadii = Array.from({ length: centers.count }, (_, index) => index)
      .filter(index => sides.getX(index) === 0 && centers.getX(index) < 165)
      .map(index => innerRadii.getX(index));
    const shaftBaseRadii = Array.from({ length: centers.count }, (_, index) => index)
      .filter(index => sides.getX(index) === 0 && Math.abs(centers.getX(index) - 166) < 1e-4)
      .map(index => innerRadii.getX(index));
    const arrowBaseRadii = Array.from({ length: arrowCenters.count }, (_, index) => index)
      .filter(index => arrowSides.getX(index) === 0 && Math.abs(arrowCenters.getX(index) - 166) < 1e-4)
      .map(index => arrowInnerRadii.getX(index));
    const arrowTipCap = Array.from({ length: arrowCenters.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6);

    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(3);
    expect(shaft.getObjectByName("selected-link-arrow-glow")).toBeUndefined();
    expect(connectedComponentCount(glow.geometry)).toBe(1);
    expect(shaftRadii.length).toBeGreaterThan(0);
    expect(shaftRadii.every(radius => Math.abs(radius - 1) < 1e-4)).toBe(true);
    expect(shaftBaseRadii).toContain(1);
    expect(arrowBaseRadii).toContain(5);
    expect(arrowTipCap).toHaveLength(1);
    expect(arrowTipCap.map(index => arrowSides.getX(index))).toEqual([0]);
    expect(connectedComponentCount(arrowGlow.geometry)).toBe(1);
    shaft.dispose();
  });

  it("joins the glow shaft and arrow at the native arrow base", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const sides = glow.geometry.getAttribute("ribbonSide");
    const innerRadii = glow.geometry.getAttribute("ribbonInnerRadius");
    const shaftBaseRadii = Array.from({ length: centers.count }, (_, index) => index)
      .filter(index => sides.getX(index) === 0 && Math.abs(centers.getX(index) - 170) < 1e-4)
      .map(index => innerRadii.getX(index));
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const arrowCenters = arrowGlow.geometry.getAttribute("ribbonCenter");
    const arrowSides = arrowGlow.geometry.getAttribute("ribbonSide");
    const arrowInnerRadii = arrowGlow.geometry.getAttribute("ribbonInnerRadius");
    const arrowBaseRadii = Array.from({ length: arrowCenters.count }, (_, index) => index)
      .filter(index => arrowSides.getX(index) === 0 && Math.abs(arrowCenters.getX(index) - 170) < 1e-4)
      .map(index => arrowInnerRadii.getX(index));

    expect(shaftBaseRadii).toContain(1);
    expect(arrowBaseRadii).toContain(5);
    shaft.dispose();
  });

  it("keeps arrow glow in the same mesh without bridging dashed gaps", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(
      start,
      end,
      null,
      10,
      20,
      6,
      4,
      [20, 0, 0, 40, 0, 0, 45, 0, 0, 65, 0, 0],
    );

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const dashedGapCenters = Array.from({ length: centers.count }, (_, index) => index)
      .filter(index => centers.getX(index) > 40 && centers.getX(index) < 45);
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const arrowCenters = arrowGlow.geometry.getAttribute("ribbonCenter");
    const capEnds = arrowGlow.geometry.getAttribute("ribbonCapEnd");
    const capFractions = arrowGlow.geometry.getAttribute("ribbonCapFraction");
    const arrowTip = Array.from({ length: arrowCenters.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && arrowCenters.getX(index) > 180);

    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(3);
    expect(connectedComponentCount(glow.geometry)).toBe(2);
    expect(connectedComponentCount(
      arrowGlow.geometry,
    )).toBe(1);
    expect(dashedGapCenters).toHaveLength(0);
    expect(arrowTip).toHaveLength(1);
    shaft.dispose();
  });

  it("updates rear-side arrow glow to face each camera angle", () => {
    const shaft = createGlowTestShaft();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const renderForCamera = (position: THREE.Vector3, up: THREE.Vector3) => {
      camera.position.copy(position);
      camera.up.copy(up);
      camera.lookAt(180, 0, 0);
      camera.updateMatrixWorld(true);
      updateGlowForCamera(shaft, camera, createTestRenderer());
      rearGlow.geometry.computeBoundingBox();
      return rearGlow.geometry.boundingBox!;
    };

    const sideView = renderForCamera(new THREE.Vector3(180, 0, 100), new THREE.Vector3(0, 1, 0));
    const sidePositions = Array.from(rearGlow.geometry.getAttribute("position").array);
    expect(sideView.max.z - sideView.min.z).toBeLessThan(0.0001);

    const topView = renderForCamera(new THREE.Vector3(180, 100, 0), new THREE.Vector3(0, 0, 1));
    const topPositions = Array.from(rearGlow.geometry.getAttribute("position").array);
    expect(topView.max.y - topView.min.y).toBeLessThan(0.0001);
    expect(topView.max.z - topView.min.z).toBeGreaterThan(4);
    expect(topPositions).not.toEqual(sidePositions);
    shaft.dispose();
  });

  it("preserves camera-facing spread with an orthographic camera", () => {
    const camera = new THREE.OrthographicCamera(-150, 150, 112.5, -112.5, 0.1, 1000);
    camera.position.set(100, 0, 500);
    camera.lookAt(100, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    const shaft = createGlowTestShaft();
    updateGlowForCamera(shaft, camera, createTestRenderer());
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const shaftSpread = measureProjectedSpread(glow, camera, 600, 85);
    const arrowSpread = measureProjectedSpread(arrowGlow, camera, 600, 170);

    expect(shaftSpread).toBeGreaterThan(0);
    expect(arrowSpread).toBeGreaterThan(0);
    expect(arrowSpread).toBeCloseTo(shaftSpread, 1);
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

    const glow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const target = curve.getPoint(0.9);
    const nearestDistance = Math.min(...Array.from({ length: centers.count }, (_, index) =>
      new THREE.Vector3().fromBufferAttribute(centers, index).distanceTo(target)));
    expect(nearestDistance).toBeLessThan(4);
    shaft.dispose();
  });

  it("depth-tests link halos and the base patch while masking the arrow core", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(glow.material.side).toBe(THREE.DoubleSide);
    expect(glow.material.depthTest).toBe(true);
    expect(glow.material.depthWrite).toBe(false);
    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const baseGlow = shaft.getObjectByName("selected-link-arrow-base-glow") as THREE.Mesh;
    expect(rearGlow.material.depthTest).toBe(true);
    expect(rearGlow.material.depthWrite).toBe(false);
    expect((rearGlow.material as THREE.ShaderMaterial).uniforms.glowMaskCore?.value).toBe(1);
    expect(rearGlow.renderOrder).toBeGreaterThan(glow.renderOrder);
    expect(baseGlow.material.depthTest).toBe(true);
    expect(baseGlow.material.depthWrite).toBe(false);
    expect((baseGlow.material as THREE.ShaderMaterial).uniforms.glowMaskCore?.value).toBe(1);
    expect(baseGlow.renderOrder).toBeGreaterThan(rearGlow.renderOrder);
    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(3);
    shaft.dispose();
  });

  it("does not add a rounded cap behind the arrow base", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const capEnds = rearGlow.geometry.getAttribute("ribbonCapEnd");

    expect(Array.from(capEnds.array)).not.toContain(-1);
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

    expect(firstBounds.max.x - firstBounds.min.x).toBeGreaterThan(2);
    expect(firstBounds.max.x - firstBounds.min.x).toBeLessThan(20);
    expect(firstBounds.max.z - firstBounds.min.z).toBeGreaterThan(100);
    expect(Array.from(positions.array).every(Number.isFinite)).toBe(true);
    expect(secondBounds.max.x - secondBounds.min.x).toBeCloseTo(firstBounds.max.x - firstBounds.min.x);
    expect(Array.from(positions.array)).toEqual(Array.from(firstPositions));
    shaft.dispose();
  });

  it("uses the node silhouette shader for the depth-tested link halo", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const positions = glow.geometry.getAttribute("position");
    expect(positions).toBeDefined();
    if (!positions) throw new Error("Missing link glow positions.");
    expect(Array.from(positions.array).every(Number.isFinite)).toBe(true);

    const material = glow.material as THREE.ShaderMaterial;
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.uniforms.glowOpacity?.value).toBeCloseTo(0.72);
    expect(material.uniforms.glowColor?.value.getHexString()).toBe("3b82f6");
    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(3);
    expect(shaft.getObjectByName("selected-link-arrow-glow")).toBeUndefined();
    expect(shaft.material.depthTest).toBe(true);
    const nodeMaterial = createGlowMaterial();
    expect(nodeMaterial.depthTest).toBe(true);
    expect(material.fragmentShader).not.toBe(nodeMaterial.fragmentShader);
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
    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const rearGeometryDisposed = vi.spyOn(rearGlow.geometry, "dispose");
    const rearMaterialDisposed = vi.spyOn(rearGlow.material, "dispose");
    expect(shaft.getObjectByName("selected-link-glow")).toBeDefined();

    shaft.setGlowStyle([59, 130, 246], 0, 6, true);
    expect(shaft.getObjectByName("selected-link-glow")).toBeUndefined();
    expect(shaft.getObjectByName("selected-link-arrow-rear-glow")).toBeUndefined();
    expect(rearGeometryDisposed).toHaveBeenCalledOnce();
    expect(rearMaterialDisposed).toHaveBeenCalledOnce();

    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.setGlowStyle([59, 130, 246], 0.72, 0, true);
    expect(shaft.getObjectByName("selected-link-glow")).toBeUndefined();
    shaft.dispose();
  });

  it("updates the link halo tangent when a curved path changes", () => {
    const curve = new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(100, 100, 0), end);
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, curve, 10, 20);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const initialGeometry = glow.geometry;
    const initialPositions = Array.from(initialGeometry.getAttribute("position").array);
    curve.v1.y -= 80;
    curve.updateArcLengths();
    shaft.update(start, end, curve, 10, 20);
    const updatedPositions = Array.from(glow.geometry.getAttribute("position").array);

    expect(glow.geometry).not.toBe(initialGeometry);
    expect(updatedPositions.some((position, index) => Math.abs(position - initialPositions[index]) > 1e-6)).toBe(true);
  });

  it("keeps a plain shaft profile when native arrows are disabled", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 0);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const innerRadii = glow.geometry.getAttribute("ribbonInnerRadius");
    expect(glow.visible).toBe(true);
    expect(Math.max(...Array.from({ length: centers.count }, (_, index) => centers.getX(index))))
      .toBeCloseTo(197);
    expect(Array.from({ length: innerRadii.count }, (_, index) => innerRadii.getX(index))
      .every(radius => radius === 1)).toBe(true);
    expect(shaft.getObjectByName("selected-link-arrow-rear-glow")).toBeUndefined();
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
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const geometry = glow.geometry;
    const geometryDispose = vi.spyOn(geometry, "dispose");
    const materialDispose = vi.spyOn(glow.material, "dispose");

    for (let i = 0; i < 20; i++) shaft.update(start, end, null, 10, 20);
    expect(glow.geometry).toBe(geometry);
    expect(geometryDispose).not.toHaveBeenCalled();

    shaft.dispose();
    shaft.dispose();
    expect(geometryDispose).toHaveBeenCalledOnce();
    expect(materialDispose).toHaveBeenCalledOnce();
    expect(glow.parent).toBeNull();
  });

  it("updates glow uniforms without rebuilding unchanged geometry", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const geometry = glow.geometry;
    const dispose = vi.spyOn(geometry, "dispose");

    shaft.setGlowStyle([255, 0, 0], 0.4, 6, true);

    expect(glow.geometry).toBe(geometry);
    expect(dispose).not.toHaveBeenCalled();
    expect(glow.material.uniforms.glowOpacity.value).toBe(0.4);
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

  it("keeps the link halo centered as spread grows toward the target", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const initialX = glow.position.x;
    const initialBounds = new THREE.Box3().setFromObject(glow);

    shaft.setGlowStyle([59, 130, 246], 0.72, 10, true);

    const updatedBounds = new THREE.Box3().setFromObject(glow);
    expect(glow.position.x).toBeCloseTo(initialX);
    expect(updatedBounds.max.y).toBeGreaterThan(initialBounds.max.y);
  });

  it("rebuilds the radial halo when the link width changes", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const initialGeometry = shaftGlow.geometry;
    const initialCenters = initialGeometry.getAttribute("ribbonCenter");
    const initialSides = initialGeometry.getAttribute("ribbonSide");
    const initialRadii = initialGeometry.getAttribute("ribbonRadius");
    const initialBodyRadii = Array.from({ length: initialRadii.count }, (_, index) => index)
      .filter(index => initialSides.getX(index) === 1 && initialCenters.getX(index) < 150)
      .map(index => initialRadii.getX(index));

    shaft.setStyle(8, new THREE.MeshLambertMaterial());

    const updatedCenters = shaftGlow.geometry.getAttribute("ribbonCenter");
    const updatedSides = shaftGlow.geometry.getAttribute("ribbonSide");
    const updatedRadii = shaftGlow.geometry.getAttribute("ribbonRadius");
    const updatedBodyRadii = Array.from({ length: updatedRadii.count }, (_, index) => index)
      .filter(index => updatedSides.getX(index) === 1 && updatedCenters.getX(index) < 150)
      .map(index => updatedRadii.getX(index));
    expect(shaftGlow.geometry).not.toBe(initialGeometry);
    expect(Math.max(...updatedBodyRadii)).toBeGreaterThan(Math.max(...initialBodyRadii));
    shaft.dispose();
  });

  it("restores the halo after a degenerate update", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 3, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);
    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;

    shaft.update(start, start, null, 10, 20);
    expect(shaftGlow.visible).toBe(false);
    expect(shaft.getObjectByName("selected-link-glow")?.visible).toBe(false);

    shaft.setGlowStyle([255, 0, 0], 0.4, 6, true);
    expect(shaftGlow.visible).toBe(false);

    shaft.update(start, end, null, 10, 20);
    expect(shaftGlow.visible).toBe(true);
  });
});
