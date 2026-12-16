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

  const countGlowAngularSectors = (mesh: THREE.Mesh, target: THREE.Vector3) => {
    const positions = mesh.geometry.getAttribute("position");
    const centers = mesh.geometry.getAttribute("ribbonCenter");
    const tangents = mesh.geometry.getAttribute("ribbonTangent");
    const falloffs = mesh.geometry.getAttribute("glowFalloff");
    let nearestIndex = -1;
    let nearestDistance = Infinity;

    for (let index = 0; index < centers.count; index++) {
      const center = new THREE.Vector3().fromBufferAttribute(centers, index);
      const distance = center.distanceToSquared(target);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    }
    if (nearestIndex < 0) throw new Error("Expected glow geometry around the requested path point.");

    const center = new THREE.Vector3().fromBufferAttribute(centers, nearestIndex);
    const tangent = new THREE.Vector3().fromBufferAttribute(tangents, nearestIndex).normalize();
    const reference = Math.abs(tangent.x) < 0.9
      ? new THREE.Vector3(1, 0, 0)
      : new THREE.Vector3(0, 1, 0);
    const axisA = new THREE.Vector3().crossVectors(tangent, reference).normalize();
    const axisB = new THREE.Vector3().crossVectors(tangent, axisA).normalize();
    const sectors = new Set<number>();

    for (let index = 0; index < centers.count; index++) {
      const candidateCenter = new THREE.Vector3().fromBufferAttribute(centers, index);
      if (candidateCenter.distanceToSquared(center) > 1e-8 || falloffs.getX(index) !== 1) continue;

      const offset = new THREE.Vector3().fromBufferAttribute(positions, index).sub(center);
      offset.addScaledVector(tangent, -offset.dot(tangent));
      if (offset.lengthSq() < 1e-8) continue;
      const angle = Math.atan2(offset.dot(axisB), offset.dot(axisA));
      sectors.add(Math.floor(((angle + Math.PI) / (Math.PI * 2)) * 8) % 8);
    }

    return sectors.size;
  };

  const maximumGlowSpread = (mesh: THREE.Mesh) => {
    const radii = mesh.geometry.getAttribute("ribbonRadius");
    const innerRadii = mesh.geometry.getAttribute("ribbonInnerRadius");
    return Math.max(...Array.from(
      { length: radii.count },
      (_, index) => radii.getX(index) - innerRadii.getX(index),
    ));
  };

  it("wraps the selected shaft glow around every side of a straight link", () => {
    const shaft = createGlowTestShaft();
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;

    expect(countGlowAngularSectors(glow, new THREE.Vector3(85, 0, 0))).toBeGreaterThanOrEqual(8);
    shaft.dispose();
  });

  it("wraps the selected arrow glow around every side of the arrow", () => {
    const shaft = createGlowTestShaft();
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;

    expect(countGlowAngularSectors(arrowGlow, new THREE.Vector3(180, 0, 0))).toBeGreaterThanOrEqual(8);
    shaft.dispose();
  });

  it("preserves selected-link glow spread when the camera looks along the link", () => {
    const shaft = createGlowTestShaft();
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000);
    camera.position.set(100, 0, 1000);
    camera.lookAt(100, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    updateGlowForCamera(shaft, camera, createTestRenderer());
    const faceOnSpread = maximumGlowSpread(glow);

    camera.position.set(1000, 0, 0);
    camera.lookAt(100, 0, 0);
    camera.updateMatrixWorld(true);
    updateGlowForCamera(shaft, camera, createTestRenderer());
    const alongLinkSpread = maximumGlowSpread(glow);

    expect(faceOnSpread).toBeGreaterThan(0);
    expect(alongLinkSpread).toBeGreaterThan(0);
    expect(alongLinkSpread).toBeCloseTo(faceOnSpread, 3);
    shaft.dispose();
  });

  it("extends the arrow glow behind its base with a full-width rear cap", () => {
    const shaft = createGlowTestShaft();
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const positions = arrowGlow.geometry.getAttribute("position");
    const capEnds = arrowGlow.geometry.getAttribute("ribbonCapEnd");
    const capFractions = arrowGlow.geometry.getAttribute("ribbonCapFraction");
    const capRadialFactors = arrowGlow.geometry.getAttribute("ribbonCapRadialFactor");
    const rearCapRing = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === -1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && Math.abs(capRadialFactors.getX(index) - 1) < 1e-6);

    expect(rearCapRing).toHaveLength(24);
    expect(rearCapRing.every(index => positions.getX(index) === 159)).toBe(true);
    shaft.dispose();
  });

  it("wraps curved and dashed link glow around each radial cross-section", () => {
    const curve = new THREE.QuadraticBezierCurve3(
      start,
      new THREE.Vector3(100, 120, 35),
      end,
    );
    const curvedShaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    curvedShaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    curvedShaft.update(start, end, curve, 0, 0);
    const curvedGlow = curvedShaft.getObjectByName("selected-link-glow") as THREE.Mesh;

    const dashedShaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    dashedShaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    dashedShaft.update(
      start,
      end,
      null,
      0,
      0,
      0,
      0,
      [20, 0, 0, 40, 0, 0, 45, 0, 0, 65, 0, 0],
    );
    const dashedGlow = dashedShaft.getObjectByName("selected-link-glow") as THREE.Mesh;

    expect(countGlowAngularSectors(curvedGlow, curve.getPoint(0.5))).toBeGreaterThanOrEqual(8);
    expect(countGlowAngularSectors(dashedGlow, new THREE.Vector3(30, 0, 0))).toBeGreaterThanOrEqual(8);
    expect(connectedComponentCount(dashedGlow.geometry)).toBe(2);
    curvedShaft.dispose();
    dashedShaft.dispose();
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
    const capEnds = mesh.geometry.getAttribute("ribbonCapEnd");
    const capFractions = mesh.geometry.getAttribute("ribbonCapFraction");
    const innerRadii = mesh.geometry.getAttribute("ribbonInnerRadius");
    let centerIndex = -1;
    let nearestDistance = Infinity;

    for (let index = 0; index < positions.count; index++) {
      if (sides.getX(index) !== 0) continue;
      const centerX = centers.getX(index);
      const distance = Math.abs(centerX - targetX);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        centerIndex = index;
      }
    }
    if (centerIndex < 0) throw new Error("Expected a center vertex for the glow cross-section.");
    const centerPathPoint = new THREE.Vector3().fromBufferAttribute(centers, centerIndex);
    const center = new THREE.Vector3()
      .fromBufferAttribute(positions, centerIndex)
      .applyMatrix4(mesh.matrixWorld);
    const centerScreen = center.clone().project(camera);
    let projectedRadius = 0;
    for (let index = 0; index < positions.count; index++) {
      if (
        sides.getX(index) !== 1
        || capEnds.getX(index) !== capEnds.getX(centerIndex)
        || Math.abs(capFractions.getX(index) - capFractions.getX(centerIndex)) >= 1e-8
        || new THREE.Vector3().fromBufferAttribute(centers, index).distanceToSquared(centerPathPoint) >= 1e-8
      ) continue;
      const position = new THREE.Vector3()
        .fromBufferAttribute(positions, index)
        .applyMatrix4(mesh.matrixWorld);
      const positionScreen = position.project(camera);
      projectedRadius = Math.max(projectedRadius, Math.hypot(
        (positionScreen.x - centerScreen.x) * 400,
        (positionScreen.y - centerScreen.y) * viewportHeight / 2,
      ));
    }
    const viewDepth = -center.clone().applyMatrix4(camera.matrixWorldInverse).z;
    const projectionScale = Math.abs(camera.projectionMatrix.elements[5]);
    const pixelsPerWorldUnit = camera instanceof THREE.PerspectiveCamera
      ? viewportHeight * projectionScale / (2 * viewDepth)
      : viewportHeight * projectionScale / 2;
    return projectedRadius - innerRadii.getX(centerIndex) * pixelsPerWorldUnit;
  };

  const measureReferenceSpaceSpread = (
    mesh: THREE.Mesh,
    camera: THREE.Camera,
    viewportHeight: number,
    targetX: number,
  ) => {
    const positions = mesh.geometry.getAttribute("position");
    const centers = mesh.geometry.getAttribute("ribbonCenter");
    const sides = mesh.geometry.getAttribute("ribbonSide");
    const capEnds = mesh.geometry.getAttribute("ribbonCapEnd");
    const capFractions = mesh.geometry.getAttribute("ribbonCapFraction");
    const radii = mesh.geometry.getAttribute("ribbonRadius");
    const innerRadii = mesh.geometry.getAttribute("ribbonInnerRadius");
    let centerIndex = -1;
    let nearestDistance = Infinity;

    for (let index = 0; index < positions.count; index++) {
      if (sides.getX(index) !== 0) continue;
      const distance = Math.abs(centers.getX(index) - targetX);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        centerIndex = index;
      }
    }
    if (centerIndex < 0) throw new Error("Expected a center vertex for the glow cross-section.");

    const centerPathPoint = new THREE.Vector3().fromBufferAttribute(centers, centerIndex);
    const center = new THREE.Vector3()
      .fromBufferAttribute(positions, centerIndex)
      .applyMatrix4(mesh.matrixWorld);
    let spreadWorldUnits = 0;
    for (let index = 0; index < positions.count; index++) {
      if (
        sides.getX(index) !== 1
        || capEnds.getX(index) !== capEnds.getX(centerIndex)
        || Math.abs(capFractions.getX(index) - capFractions.getX(centerIndex)) >= 1e-8
        || new THREE.Vector3().fromBufferAttribute(centers, index).distanceToSquared(centerPathPoint) >= 1e-8
      ) continue;
      spreadWorldUnits = Math.max(
        spreadWorldUnits,
        radii.getX(index) - innerRadii.getX(index),
      );
    }

    const viewDepth = -center.clone().applyMatrix4(camera.matrixWorldInverse).z;
    const projectionScale = Math.abs(camera.projectionMatrix.elements[5]);
    const pixelsPerWorldUnit = camera instanceof THREE.PerspectiveCamera
      ? viewportHeight * projectionScale / (2 * viewDepth)
      : viewportHeight * projectionScale / 2;
    return spreadWorldUnits * pixelsPerWorldUnit;
  };

  it("caps the radial shaft and arrow spread against reference length across perspective depths", () => {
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
        measureReferenceSpaceSpread(shaftGlow, camera, 600, 85),
      ).toBeCloseTo(expectedSpread, 1);
      expect(
        measureReferenceSpaceSpread(arrowGlow, camera, 600, 170),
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
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const sides = glow.geometry.getAttribute("ribbonSide");
    const radii = glow.geometry.getAttribute("ribbonRadius");
    const innerRadii = glow.geometry.getAttribute("ribbonInnerRadius");
    const capEnds = glow.geometry.getAttribute("ribbonCapEnd");
    const falloffs = glow.geometry.getAttribute("glowFalloff");
    const crossSections: Array<{ center: THREE.Vector3; spread: number }> = [];
    for (let index = 0; index < centers.count; index++) {
      if (sides.getX(index) !== 0 || capEnds.getX(index) !== 0 || falloffs.getX(index) !== 0) continue;
      const center = new THREE.Vector3().fromBufferAttribute(centers, index);
      const previous = crossSections[crossSections.length - 1];
      if (previous && previous.center.distanceToSquared(center) < 1e-8) continue;
      let spread = 0;
      for (let radialIndex = 0; radialIndex < centers.count; radialIndex++) {
        if (
          sides.getX(radialIndex) !== 1
          || new THREE.Vector3().fromBufferAttribute(centers, radialIndex).distanceToSquared(center) >= 1e-8
        ) continue;
        spread = Math.max(spread, radii.getX(radialIndex) - innerRadii.getX(radialIndex));
      }
      crossSections.push({ center, spread });
    }
    if (crossSections.length < 2) throw new Error("Expected straight-link glow cross sections.");

    const measureSpreadAtProgress = (progress: number) => {
      const sample = progress * (crossSections.length - 1);
      const lower = Math.floor(sample);
      const upper = Math.min(lower + 1, crossSections.length - 1);
      const ratio = sample - lower;
      const center = crossSections[lower].center.clone()
        .lerp(crossSections[upper].center, ratio)
        .applyMatrix4(glow.matrixWorld);
      const viewDepth = -center.clone().applyMatrix4(camera.matrixWorldInverse).z;
      const pixelsPerWorldUnit = 600 * Math.abs(camera.projectionMatrix.elements[5]) / (2 * viewDepth);
      const spread = THREE.MathUtils.lerp(
        crossSections[lower].spread,
        crossSections[upper].spread,
        ratio,
      );
      return spread * pixelsPerWorldUnit;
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
      const capEnds = geometry.getAttribute("ribbonCapEnd");
      const capFractions = geometry.getAttribute("ribbonCapFraction");
      const tipIndex = Array.from({ length: positions.count }, (_, index) => index)
        .find(index => capEnds.getX(index) === capEnd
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
        const capEnds = mesh.geometry.getAttribute("ribbonCapEnd");
        const capFractions = mesh.geometry.getAttribute("ribbonCapFraction");
        const apexIndex = Array.from({ length: positions.count }, (_, index) => index)
          .find(index => capEnds.getX(index) === capEnd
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
    expect(arrowBounds.min.x).toBeCloseTo(155);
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
    const falloffs = geometry.getAttribute("glowFalloff");
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const capFractions = geometry.getAttribute("ribbonCapFraction");
    const capCenters = new Map<number, THREE.Vector3>([[-1, new THREE.Vector3(0, 0, 0)], [1, new THREE.Vector3(200, 0, 0)]]);
    const points = Array.from({ length: positions.count }, (_, index) => ({
      position: new THREE.Vector3().fromBufferAttribute(positions, index),
      falloff: falloffs.getX(index),
      capEnd: capEnds.getX(index),
      capFraction: capFractions.getX(index),
    }));
    const startCap = points.filter(point => point.falloff === 1
      && point.capEnd === -1 && point.capFraction < 1);
    const endCap = points.filter(point => point.falloff === 1
      && point.capEnd === 1 && point.capFraction < 1);

    expect(startCap.length).toBe(169);
    expect(endCap.length).toBe(169);
    for (const point of startCap) expect(point.position.distanceTo(capCenters.get(-1)!)).toBeCloseTo(7, 3);
    for (const point of endCap) expect(point.position.distanceTo(capCenters.get(1)!)).toBeCloseTo(7, 3);
    expect(points.some(point => point.capEnd === -1 && point.capFraction === 1)).toBe(true);
    expect(points.some(point => point.capEnd === 1 && point.capFraction === 1)).toBe(true);
    expect(connectedComponentCount(geometry)).toBe(1);
    shaft.dispose();
  });

  it("extends the exposed tip of a solid arrow halo with a flat end", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20);

    const geometry = (shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh).geometry;
    const positions = geometry.getAttribute("position");
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const capFractions = geometry.getAttribute("ribbonCapFraction");
    const capRadialFactors = geometry.getAttribute("ribbonCapRadialFactor");
    const capVertices = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && Math.abs(capRadialFactors.getX(index) - 1) < 1e-6);

    expect(capVertices).toHaveLength(24);
    expect(capVertices.every(index => Math.abs(positions.getX(index) - 196) < 1e-5)).toBe(true);
    expect(capVertices.every(index => Math.abs(Math.hypot(
      positions.getY(index),
      positions.getZ(index),
    ) - 6) < 1e-5)).toBe(true);
    expect(connectedComponentCount(geometry)).toBe(1);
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
      .toBeLessThanOrEqual(190 + 1e-4);
    expect(Math.max(...Array.from({
      length: frontGlow.geometry.getAttribute("ribbonCenter").count,
    }, (_, index) => frontGlow.geometry.getAttribute("ribbonCenter").getX(index))))
      .toBeLessThanOrEqual(170 + 1e-4);
    expect(positions.count).toBeGreaterThan(0);
    expect(rearGlow.geometry.getAttribute("normal").count).toBe(positions.count);
    expect(material.uniforms.glowMaskCore?.value).toBe(1);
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

  it("extends the exposed tip of a dashed arrow halo without bridging the gap", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, glowSpread, true);
    shaft.update(start, end, null, 10, 20, 0, 0, [20, 0, 0, 40, 0, 0]);

    const geometry = (shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh).geometry;
    const shaftGeometry = (shaft.getObjectByName("selected-link-glow") as THREE.Mesh).geometry;
    const positions = geometry.getAttribute("position");
    const centers = geometry.getAttribute("ribbonCenter");
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const capFractions = geometry.getAttribute("ribbonCapFraction");
    const capRadialFactors = geometry.getAttribute("ribbonCapRadialFactor");
    const falloffs = geometry.getAttribute("glowFalloff");
    const arrowTipCapVertices = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && falloffs.getX(index) === 1
        && Math.abs(capRadialFactors.getX(index) - 1) < 1e-6
        && centers.getX(index) > 160);
    const shaftPositions = shaftGeometry.getAttribute("position");
    const shaftXValues = Array.from(
      { length: shaftPositions.count },
      (_, index) => shaftPositions.getX(index),
    );

    expect(arrowTipCapVertices).toHaveLength(24);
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
      .toBeGreaterThanOrEqual(155 - 1e-4);
    expect(Math.max(...Array.from({ length: centers.count }, (_, index) => centers.getX(index))))
      .toBeLessThanOrEqual(186 + 1e-4);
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
      .map(index => new THREE.Vector3().fromBufferAttribute(positions, index));

    expect(cap).toHaveLength(169);
    for (const point of cap) expect(point.distanceTo(new THREE.Vector3(10, 0, 0))).toBeCloseTo(7, 3);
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
    const capEnds = geometry.getAttribute("ribbonCapEnd");
    const capFractions = geometry.getAttribute("ribbonCapFraction");
    const points = Array.from({ length: positions.count }, (_, index) => ({
      position: new THREE.Vector3().fromBufferAttribute(positions, index),
      falloff: falloffs.getX(index),
      capEnd: capEnds.getX(index),
      capFraction: capFractions.getX(index),
    }));
    const assertCap = (baseX: number, endpointX: number) => {
      const cap = points.filter(point => point.falloff === 1
        && point.capEnd === (endpointX < baseX ? -1 : 1)
        && point.capFraction < 1
        && Math.abs(point.position.x - endpointX) <= 7 + 1e-5);
      expect(cap.length).toBe(169);
      for (const point of cap) {
        expect(point.position.distanceTo(new THREE.Vector3(baseX, 0, 0))).toBeCloseTo(7, 3);
        expect(point.capEnd).toBe(endpointX < baseX ? -1 : 1);
      }
      expect(cap.some(point => Math.abs(point.position.x - endpointX) < 1e-5
        && Math.abs(point.position.y) < 1e-5
        && Math.abs(point.position.z) < 1e-5)).toBe(true);
    };

    assertCap(27, 20);
    assertCap(33, 40);
    assertCap(52, 45);
    assertCap(58, 65);
    expect(points.every(point =>
      (point.position.x >= 20 - 1e-5 && point.position.x <= 40 + 1e-5)
      || (point.position.x >= 45 - 1e-5 && point.position.x <= 65 + 1e-5))).toBe(true);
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

  it("wraps the tapered arrow in radial glow and extends the tip", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    shaft.updateMatrixWorld(true);
    const positions = arrowGlow.geometry.getAttribute("position");
    const centers = arrowGlow.geometry.getAttribute("ribbonCenter");
    const radii = arrowGlow.geometry.getAttribute("ribbonRadius");
    const capEnds = arrowGlow.geometry.getAttribute("ribbonCapEnd");
    const capFractions = arrowGlow.geometry.getAttribute("ribbonCapFraction");
    const capRadialFactors = arrowGlow.geometry.getAttribute("ribbonCapRadialFactor");
    const arrowBounds = new THREE.Box3();
    for (let index = 0; index < positions.count; index++) {
      if (centers.getX(index) >= 166 - 1e-5) {
        arrowBounds.expandByPoint(new THREE.Vector3().fromBufferAttribute(positions, index));
      }
    }
    const boundsSize = arrowBounds.getSize(new THREE.Vector3());
    expect(centers).toBeDefined();
    expect(radii).toBeDefined();
    if (!centers || !radii) {
      shaft.dispose();
      return;
    }
    const tipCap = Array.from({ length: positions.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && Math.abs(capRadialFactors.getX(index) - 1) < 1e-6);

    expect(arrowBounds.min.x).toBeCloseTo(155);
    expect(arrowBounds.max.x).toBeCloseTo(192);
    expect(boundsSize.y).toBeCloseTo(22);
    expect(boundsSize.z).toBeCloseTo(22);
    expect(tipCap).toHaveLength(24);
    expect(tipCap.every(index => Math.abs(positions.getX(index) - 192) < 1e-5)).toBe(true);
    expect(tipCap.every(index => Math.abs(Math.hypot(
      positions.getY(index),
      positions.getZ(index),
    ) - 6) < 1e-5)).toBe(true);
    expect(Math.max(...Array.from({ length: radii.count }, (_, index) => radii.getX(index)))).toBeCloseTo(11);
    shaft.dispose();
  });

  it("tracks the shaft core radius for radial halo shading", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const sides = glow.geometry.getAttribute("ribbonSide");
    const radii = glow.geometry.getAttribute("ribbonRadius");
    const innerRadii = glow.geometry.getAttribute("ribbonInnerRadius");
    const coreRatios = glow.geometry.getAttribute("glowCoreRatio");
    const normals = glow.geometry.getAttribute("normal");
    const tangents = glow.geometry.getAttribute("ribbonTangent");
    expect(coreRatios).toBeDefined();
    if (!centers || !sides || !radii || !innerRadii || !coreRatios || !normals || !tangents) {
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
    const surfaceNormal = new THREE.Vector3().fromBufferAttribute(normals, shaftOuterIndex);
    const tangent = new THREE.Vector3().fromBufferAttribute(tangents, shaftOuterIndex);
    expect(surfaceNormal.length()).toBeCloseTo(1);
    expect(Math.abs(surfaceNormal.dot(tangent))).toBeCloseTo(0);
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
        && Math.abs(capFractions.getX(index)) < 1e-6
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
    const capRadialFactors = arrowGlow.geometry.getAttribute("ribbonCapRadialFactor");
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
        && Math.abs(capFractions.getX(index)) < 1e-6
        && Math.abs(capRadialFactors.getX(index) - 1) < 1e-6);

    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(2);
    expect(shaft.getObjectByName("selected-link-arrow-glow")).toBeUndefined();
    expect(connectedComponentCount(glow.geometry)).toBe(1);
    expect(shaftRadii.length).toBeGreaterThan(0);
    expect(shaftRadii.every(radius => Math.abs(radius - 1) < 1e-4)).toBe(true);
    expect(shaftBaseRadii).toContain(1);
    expect(arrowBaseRadii).toContain(5);
    expect(arrowTipCap).toHaveLength(24);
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
    const capRadialFactors = arrowGlow.geometry.getAttribute("ribbonCapRadialFactor");
    const arrowTip = Array.from({ length: arrowCenters.count }, (_, index) => index)
      .filter(index => capEnds.getX(index) === 1
        && Math.abs(capFractions.getX(index)) < 1e-6
        && Math.abs(capRadialFactors.getX(index) - 1) < 1e-6
        && arrowCenters.getX(index) > 180);

    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(2);
    expect(connectedComponentCount(glow.geometry)).toBe(2);
    expect(connectedComponentCount(
      arrowGlow.geometry,
    )).toBe(1);
    expect(dashedGapCenters).toHaveLength(0);
    expect(arrowTip).toHaveLength(24);
    shaft.dispose();
  });

  it("keeps link and arrow shells unchanged across orthographic camera angles", () => {
    const shaft = createGlowTestShaft();
    const camera = new THREE.OrthographicCamera(-400, 400, 300, -300, 0.1, 10_000);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const renderForCamera = (position: THREE.Vector3, up: THREE.Vector3) => {
      camera.position.copy(position);
      camera.up.copy(up);
      camera.lookAt(180, 0, 0);
      camera.updateMatrixWorld(true);
      updateGlowForCamera(shaft, camera, createTestRenderer());
      return {
        shaft: Array.from(glow.geometry.getAttribute("position").array),
        arrow: Array.from(rearGlow.geometry.getAttribute("position").array),
      };
    };

    const sidePositions = renderForCamera(new THREE.Vector3(180, 0, 1000), new THREE.Vector3(0, 1, 0));
    const topPositions = renderForCamera(new THREE.Vector3(180, 1000, 0), new THREE.Vector3(0, 0, 1));
    const endOnPositions = renderForCamera(new THREE.Vector3(1000, 0, 0), new THREE.Vector3(0, 1, 0));

    expect(sidePositions.shaft).toEqual(topPositions.shaft);
    expect(topPositions.shaft).toEqual(endOnPositions.shaft);
    expect(sidePositions.arrow).toEqual(topPositions.arrow);
    expect(topPositions.arrow).toEqual(endOnPositions.arrow);
    shaft.dispose();
  });

  it("preserves radial halo spread across orthographic camera angles", () => {
    const camera = new THREE.OrthographicCamera(-150, 150, 112.5, -112.5, 0.1, 1000);
    camera.position.set(100, 0, 500);
    camera.lookAt(100, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    const shaft = createGlowTestShaft();
    updateGlowForCamera(shaft, camera, createTestRenderer());
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const sideShaftSpread = measureProjectedSpread(glow, camera, 600, 85);
    const sideArrowSpread = measureProjectedSpread(arrowGlow, camera, 600, 170);
    camera.position.set(500, 0, 0);
    camera.lookAt(100, 0, 0);
    camera.updateMatrixWorld(true);
    updateGlowForCamera(shaft, camera, createTestRenderer());
    const endOnShaftSpread = measureProjectedSpread(glow, camera, 600, 85);
    const endOnArrowSpread = measureProjectedSpread(arrowGlow, camera, 600, 170);

    expect(sideShaftSpread).toBeGreaterThan(0);
    expect(sideArrowSpread).toBeGreaterThan(0);
    expect(endOnShaftSpread).toBeCloseTo(sideShaftSpread, 3);
    expect(endOnArrowSpread).toBeCloseTo(sideArrowSpread, 3);
    expect(sideArrowSpread).toBeCloseTo(sideShaftSpread, 1);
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

  it("depth-tests both link glows and masks the rear arrow core", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(glow.material.side).toBe(THREE.DoubleSide);
    expect(glow.material.depthTest).toBe(true);
    expect(glow.material.depthWrite).toBe(false);
    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    expect(rearGlow.material.depthTest).toBe(true);
    expect(rearGlow.material.depthWrite).toBe(false);
    expect((rearGlow.material as THREE.ShaderMaterial).uniforms.glowMaskCore?.value).toBe(1);
    expect(rearGlow.renderOrder).toBeGreaterThan(glow.renderOrder);
    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(2);
    shaft.dispose();
  });

  it("extends the rear arrow halo behind the arrow base", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const rearGlow = shaft.getObjectByName("selected-link-arrow-rear-glow") as THREE.Mesh;
    const capEnds = rearGlow.geometry.getAttribute("ribbonCapEnd");

    expect(Array.from(capEnds.array)).toContain(-1);
    shaft.dispose();
  });

  it("keeps the selected link halo radial when the camera rotates around the link", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 0, 0), null, 0, 0);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const camera = new THREE.OrthographicCamera(-150, 150, 112.5, -112.5, 0.1, 1000);
    const renderForCamera = (position: THREE.Vector3, up: THREE.Vector3) => {
      camera.position.copy(position);
      camera.up.copy(up);
      camera.lookAt(50, 0, 0);
      camera.updateMatrixWorld(true);
      updateGlowForCamera(shaft, camera, createTestRenderer());
      glow.geometry.computeBoundingBox();
      return {
        bounds: glow.geometry.boundingBox!.clone(),
        positions: Array.from(glow.geometry.getAttribute("position").array),
      };
    };

    const sideView = renderForCamera(new THREE.Vector3(50, 0, 500), new THREE.Vector3(0, 1, 0));
    const topView = renderForCamera(new THREE.Vector3(50, 500, 0), new THREE.Vector3(0, 0, 1));

    expect(sideView.bounds.max.y - sideView.bounds.min.y).toBeGreaterThan(4);
    expect(sideView.bounds.max.z - sideView.bounds.min.z).toBeGreaterThan(4);
    expect(topView.bounds.max.y - topView.bounds.min.y).toBeGreaterThan(4);
    expect(topView.bounds.max.z - topView.bounds.min.z).toBeGreaterThan(4);
    expect(topView.positions).toEqual(sideView.positions);
    shaft.dispose();
  });

  it("keeps end-on glow finite, deterministic, and radially visible", () => {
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

    expect(firstBounds.max.x - firstBounds.min.x).toBeGreaterThan(4);
    expect(firstBounds.max.y - firstBounds.min.y).toBeGreaterThan(4);
    expect(firstBounds.max.z - firstBounds.min.z).toBeGreaterThan(100);
    expect(Array.from(positions.array).every(Number.isFinite)).toBe(true);
    expect(secondBounds.max.x - secondBounds.min.x).toBeCloseTo(firstBounds.max.x - firstBounds.min.x);
    expect(Array.from(positions.array)).toEqual(Array.from(firstPositions));
    shaft.dispose();
  });

  it("uses surface normals and core ratios for the depth-tested link halo", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const positions = glow.geometry.getAttribute("position");
    const normals = glow.geometry.getAttribute("normal");
    const coreRatios = glow.geometry.getAttribute("glowCoreRatio");
    expect(positions).toBeDefined();
    expect(normals).toBeDefined();
    expect(coreRatios).toBeDefined();
    if (!positions || !normals || !coreRatios) throw new Error("Missing radial link-glow geometry attributes.");
    expect(Array.from(positions.array).every(Number.isFinite)).toBe(true);
    expect(Array.from(normals.array).some(value => Math.abs(value) > 0.9)).toBe(true);
    expect(Array.from(coreRatios.array).some(value => value > 0 && value < 1)).toBe(true);

    const material = glow.material as THREE.ShaderMaterial;
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.uniforms.glowOpacity?.value).toBeCloseTo(0.72);
    expect(material.uniforms.glowColor?.value.getHexString()).toBe("3b82f6");
    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(2);
    expect(shaft.getObjectByName("selected-link-arrow-glow")).toBeUndefined();
    expect(shaft.material.depthTest).toBe(true);
    const nodeMaterial = createGlowMaterial();
    expect(nodeMaterial.depthTest).toBe(true);
    expect(material.fragmentShader).not.toBe(nodeMaterial.fragmentShader);
    nodeMaterial.dispose();
    shaft.dispose();
  });

  it("keeps solid and dashed radial shell geometry within the vertex budget", () => {
    const solidShaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    solidShaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    solidShaft.update(start, end, null, 0, 0);
    const solidGlow = solidShaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(solidGlow.geometry.getAttribute("position").count).toBeLessThan(1024);
    solidShaft.dispose();

    const dashedShaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    dashedShaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    dashedShaft.update(start, end, null, 0, 0, 0, 0, [20, 0, 0, 40, 0, 0]);
    const dashedGlow = dashedShaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(dashedGlow.geometry.getAttribute("position").count).toBeLessThan(1024);
    dashedShaft.dispose();
  });

  it("keeps the selected link path depth unchanged when the halo wraps around it", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 0, 0), null, 0, 0);
    const glow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const camera = new THREE.OrthographicCamera(-150, 150, 112.5, -112.5, 0.1, 1000);
    camera.position.set(50, 0, 500);
    camera.lookAt(50, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    updateGlowForCamera(shaft, camera, createTestRenderer());
    const positions = glow.geometry.getAttribute("position");
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const bounds = new THREE.Box3().setFromBufferAttribute(positions as THREE.BufferAttribute);
    expect(bounds.max.y - bounds.min.y).toBeGreaterThan(4);
    expect(bounds.max.z - bounds.min.z).toBeGreaterThan(4);
    expect(centers.getZ(0)).toBeCloseTo(0);
    shaft.dispose();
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
    const positions = glow.geometry.getAttribute("position");
    const centers = glow.geometry.getAttribute("ribbonCenter");
    const innerRadii = glow.geometry.getAttribute("ribbonInnerRadius");
    expect(glow.visible).toBe(true);
    expect(Math.max(...Array.from({ length: positions.count }, (_, index) => positions.getX(index))))
      .toBeCloseTo(197);
    expect(Math.max(...Array.from({ length: centers.count }, (_, index) => centers.getX(index))))
      .toBeCloseTo(190);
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
