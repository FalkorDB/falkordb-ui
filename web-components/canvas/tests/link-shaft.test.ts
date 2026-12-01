import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { LinkShaft } from "../src/link-shaft";
import { createGlowMaterial } from "../src/glow-material";

describe("3D edge shaft", () => {
  const start = new THREE.Vector3(0, 0, 0);
  const end = new THREE.Vector3(200, 0, 0);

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

  it("rounds the halo at the source edge while extending it over the arrow", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    shaft.updateMatrixWorld(true);
    const shaftBounds = new THREE.Box3().setFromObject(shaftGlow);
    const arrowBounds = new THREE.Box3().setFromObject(arrowGlow);

    expect(shaftBounds.min.x).toBeCloseTo(3);
    expect(shaftBounds.max.x).toBeCloseTo(166);
    expect(arrowGlow.position.x).toBeCloseTo(176);
    expect(arrowGlow.position.y).toBeCloseTo(0);
    expect(arrowBounds.min.x).toBeLessThan(166);
    expect(arrowBounds.max.x).toBeCloseTo(189);
  });

  it("shifts a curved arrow halo toward the target along its cone axis", () => {
    const curve = new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(100, 120, 35), end);
    const spread = 6;
    const targetRadius = 10;
    const arrowLength = 20;
    const sourceRadius = 6;
    const edgeGap = 4;
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, spread, true);
    shaft.update(start, end, curve, targetRadius, arrowLength, sourceRadius, edgeGap);

    const length = curve.getLength();
    const startT = THREE.MathUtils.clamp((sourceRadius + edgeGap) / length, 0, 1);
    const shaftEnd = THREE.MathUtils.clamp(1 - (targetRadius + arrowLength + edgeGap) / length, startT, 1);
    const arrowStart = THREE.MathUtils.clamp(shaftEnd - spread / length, startT, 1);
    const arrowEnd = THREE.MathUtils.clamp(1 - (targetRadius + edgeGap) / length, startT, 1);
    const expectedCenter = curve.getPoint(arrowStart).add(curve.getPoint(arrowEnd)).multiplyScalar(0.5);
    const axis = curve.getPoint(arrowEnd).sub(curve.getPoint(arrowStart)).normalize();
    expectedCenter.addScaledVector(axis, spread / 2);

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    expect(arrowGlow.position.distanceTo(expectedCenter)).toBeCloseTo(0);
    shaft.dispose();
  });

  it("renders the 3D link halo from both sides", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);

    const shaftGlow = shaft.getObjectByName("selected-link-glow") as THREE.Mesh;
    expect(shaftGlow.material.side).toBe(THREE.DoubleSide);
  });

  it("uses one continuous shader falloff for selected link and arrow glow", () => {
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, null, 10, 20, 6, 4);
    const glowMeshes = [
      shaft.getObjectByName("selected-link-glow") as THREE.Mesh,
      shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh,
    ];

    for (const mesh of glowMeshes) {
      const positions = mesh.geometry.getAttribute("position");
      expect(mesh.geometry.getAttribute("glowBandOpacity")).toBeUndefined();
      expect(positions).toBeDefined();
      if (!positions) throw new Error("Missing link glow positions.");
      expect(mesh.geometry.getAttribute("normal")).toBeDefined();
      expect(Array.from(positions.array).every(Number.isFinite)).toBe(true);

      const material = mesh.material as THREE.ShaderMaterial;
      expect(material.depthTest).toBe(true);
      expect(material.depthWrite).toBe(false);
      expect(material.side).toBe(THREE.DoubleSide);
      expect(material.vertexShader).toContain("vOutlineNormal");
      expect(material.fragmentShader).toContain("glowVisibilityFloor");
      expect(material.uniforms.glowVisibilityFloor?.value).toBeGreaterThan(0);
    }

    expect(shaft.children.filter(child => child.name.startsWith("selected-link-"))).toHaveLength(2);
    const nodeMaterial = createGlowMaterial();
    expect(nodeMaterial.fragmentShader).toContain("vOutlineNormal");
    nodeMaterial.dispose();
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
      .some(x => x > 45 && x < 75)).toBe(false);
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

  it("updates arrow halo orientation when a curved link tangent changes", () => {
    const curve = new THREE.QuadraticBezierCurve3(start, new THREE.Vector3(100, 100, 0), end);
    const shaft = new LinkShaft(new THREE.Object3D(), 2, new THREE.MeshLambertMaterial());
    shaft.setGlowStyle([59, 130, 246], 0.72, 6, true);
    shaft.update(start, end, curve, 10, 20);

    const arrowGlow = shaft.getObjectByName("selected-link-arrow-glow") as THREE.Mesh;
    const initialRotation = arrowGlow.quaternion.clone();
    curve.v1.y -= 80;
    curve.updateArcLengths();
    shaft.update(start, end, curve, 10, 20);

    expect(arrowGlow.quaternion.equals(initialRotation)).toBe(false);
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
    expect(updatedBounds.max.x).toBeGreaterThan(initialBounds.max.x);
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
