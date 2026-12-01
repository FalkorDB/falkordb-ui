import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createGlowMaterial } from "./glow-material.js";

class TrimmedCurve extends THREE.Curve<THREE.Vector3> {
  constructor(private readonly curve: THREE.Curve<THREE.Vector3>, private readonly start: number, private readonly end: number) {
    super();
  }

  getPoint(t: number, target = new THREE.Vector3()) {
    return this.curve.getPoint(this.start + t * (this.end - this.start), target);
  }
}

/** Custom shaft only; three-forcegraph still positions and draws the arrow. */
export class LinkShaft extends THREE.Group {
  private shaft: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial | THREE.MeshLambertMaterial> |
    THREE.Mesh<THREE.BufferGeometry, THREE.LineBasicMaterial | THREE.MeshLambertMaterial>;

  private points = new Float64Array(0);

  private readonly point = new THREE.Vector3();

  private readonly arrowDirection = new THREE.Vector3();

  private readonly arrowRotation = new THREE.Quaternion();

  private readonly arrowCenter = new THREE.Vector3();

  private glowShaft: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;

  private glowArrow: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;

  private glowColor: [number, number, number] = [59, 130, 246];

  private glowOpacity = 0;

  private glowSpread = 0;

  private glowVisible = false;

  private lastPath: THREE.Curve<THREE.Vector3> | null = null;

  private lastPathValid = false;

  private lastCurved = false;

  private lastArrowLength = 0;

  private glowStart = 0;

  private glowShaftEnd = 1;

  private glowArrowStart = 1;

  private glowArrowEnd = 1;

  private glowDashSegments: number[] | null = null;

  private disposed = false;

  constructor(public readonly label: THREE.Object3D, private width: number,
    material: THREE.LineBasicMaterial | THREE.MeshLambertMaterial) {
    super();
    this.shaft = width > 0
      ? new THREE.Mesh(new THREE.BufferGeometry(), material)
      : new THREE.Line(new THREE.BufferGeometry(), material);
    this.add(this.shaft, label);
  }

  setMaterial(material: THREE.LineBasicMaterial | THREE.MeshLambertMaterial) {
    this.shaft.material = material;
  }

  setShaftVisible(visible: boolean) {
    this.shaft.visible = visible;
  }

  get material() {
    return this.shaft.material;
  }

  setStyle(width: number, material: THREE.LineBasicMaterial | THREE.MeshLambertMaterial) {
    if (width !== this.width) {
      this.width = width;
      this.shaft.geometry.dispose();
      this.shaft.removeFromParent();
      this.shaft = width > 0
        ? new THREE.Mesh(new THREE.BufferGeometry(), material)
        : new THREE.Line(new THREE.BufferGeometry(), material);
      this.label.removeFromParent();
      this.add(this.shaft);
      if (this.glowShaft) this.add(this.glowShaft);
      if (this.glowArrow) this.add(this.glowArrow);
      this.add(this.label);
      this.points = new Float64Array(0);
    }
    this.setMaterial(material);
  }

  setGlowStyle(color: [number, number, number], opacity: number, spread: number, visible: boolean) {
    if (this.disposed) return;
    const active = visible && opacity > 0 && spread > 0;
    if (!active) {
      this.glowVisible = false;
      this.clearGlowMeshes();
      return;
    }
    const needsGeometry = !this.glowVisible || this.glowSpread !== spread;
    this.glowColor = color;
    this.glowOpacity = opacity;
    this.glowSpread = spread;
    this.glowVisible = true;
    if (needsGeometry && this.lastPath && this.lastPathValid) {
      const length = this.lastPath.getLength();
      this.glowArrowStart = this.lastArrowLength > 0
        ? THREE.MathUtils.clamp(this.glowShaftEnd - spread / length, this.glowStart, 1)
        : this.glowShaftEnd;
    }
    this.ensureGlowMeshes();
    this.glowShaft!.visible = true;
    this.glowArrow!.visible = true;
    this.updateGlowMaterial(this.glowShaft!.material, this.width / 2);
    this.updateGlowMaterial(this.glowArrow!.material, this.glowArrowRadius);
    if (needsGeometry) this.updateGlowGeometry();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.shaft.geometry.dispose();
    this.clearGlowMeshes();
    // Caption textures and shaft materials belong to the renderer's caches.
    if (this.label instanceof THREE.Sprite) this.label.material.dispose();
  }

  update(
    start: THREE.Vector3,
    end: THREE.Vector3,
    curve: THREE.Curve<THREE.Vector3> | null,
    targetRadius: number,
    arrowLength: number,
    sourceRadius = 0,
    edgeGap = 0,
    glowDashSegments: number[] | null = null,
  ) {
    if (this.disposed) return;
    const dashSegmentsChanged = !this.sameDashSegments(this.glowDashSegments, glowDashSegments);
    if (dashSegmentsChanged) this.glowDashSegments = glowDashSegments?.slice() ?? null;
    const path = curve ?? new THREE.LineCurve3(start, end);
    const length = path.getLength();
    const nextArrowLength = Math.max(0, arrowLength);
    const arrowLengthChanged = this.lastArrowLength !== nextArrowLength;
    const previousGlowStart = this.glowStart;
    const previousGlowShaftEnd = this.glowShaftEnd;
    const previousGlowArrowStart = this.glowArrowStart;
    const previousGlowArrowEnd = this.glowArrowEnd;
    const previousCurved = this.lastCurved;
    const previousPathValid = this.lastPathValid;
    this.lastArrowLength = nextArrowLength;
    if (length <= 0) {
      this.lastPath = path;
      this.lastPathValid = false;
      this.shaft.visible = false;
      this.updateGlowGeometry();
      return;
    }

    const startT = THREE.MathUtils.clamp((sourceRadius + edgeGap) / length, 0, 1);
    const endT = THREE.MathUtils.clamp(1 - (targetRadius + arrowLength + edgeGap) / length, 0, 1);
    this.shaft.visible = endT > startT;
    this.lastPath = path;
    this.lastPathValid = endT > startT;
    this.lastCurved = !!curve;
    this.glowStart = startT;
    this.glowShaftEnd = THREE.MathUtils.clamp(1 - (targetRadius + arrowLength + edgeGap) / length, startT, 1);
    this.glowArrowStart = arrowLength > 0
      ? THREE.MathUtils.clamp(this.glowShaftEnd - this.glowSpread / length, startT, 1)
      : this.glowShaftEnd;
    this.glowArrowEnd = THREE.MathUtils.clamp(1 - (targetRadius + edgeGap) / length, startT, 1);
    if (!this.lastPathValid) {
      this.points = new Float64Array(0);
      this.updateGlowGeometry();
      return;
    }

    const trimmed = new TrimmedCurve(path, startT, endT);
    const count = curve ? 31 : 2;
    let changed = this.points.length !== count * 3;
    if (changed) this.points = new Float64Array(count * 3);
    // Sample the live curve, not its identity: native curves can mutate in place.
    for (let i = 0; i < count; i++) {
      trimmed.getPoint(i / (count - 1), this.point);
      const offset = i * 3;
      if (this.points[offset] !== this.point.x || this.points[offset + 1] !== this.point.y || this.points[offset + 2] !== this.point.z) changed = true;
      this.points[offset] = this.point.x;
      this.points[offset + 1] = this.point.y;
      this.points[offset + 2] = this.point.z;
    }
    if (changed) {
      if (this.shaft instanceof THREE.Line) {
        let positions = this.shaft.geometry.getAttribute("position");
        if (!positions || positions.count !== count) {
          positions = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3);
          this.shaft.geometry.setAttribute("position", positions);
        }
        for (let i = 0; i < count; i++) {
          positions.setXYZ(i, this.points[i * 3], this.points[i * 3 + 1], this.points[i * 3 + 2]);
        }
        positions.needsUpdate = true;
        this.shaft.geometry.computeBoundingSphere();
      } else {
        const geometry = new THREE.TubeGeometry(trimmed, curve ? 30 : 1, Math.ceil(this.width * 10) / 20, 6, false);
        this.shaft.geometry.dispose();
        this.shaft.geometry = geometry;
      }
    }
    const clippingChanged = previousGlowStart !== this.glowStart ||
      previousGlowShaftEnd !== this.glowShaftEnd ||
      previousGlowArrowStart !== this.glowArrowStart ||
      previousGlowArrowEnd !== this.glowArrowEnd ||
      previousCurved !== this.lastCurved ||
      previousPathValid !== this.lastPathValid;
    if (changed || dashSegmentsChanged || arrowLengthChanged || clippingChanged) this.updateGlowGeometry();
  }

  private sameDashSegments(current: number[] | null, next: number[] | null) {
    if (current === next) return true;
    if (!current || !next || current.length !== next.length) return false;
    return current.every((segment, index) => segment === next[index]);
  }

  private get glowArrowRadius() {
    return this.arrowLength * 0.25;
  }

  private get arrowLength() {
    return this.lastArrowLength;
  }

  private ensureGlowMeshes() {
    if (!this.glowShaft) {
      this.glowShaft = this.createGlowMesh("selected-link-glow");
      this.add(this.glowShaft);
    }
    if (!this.glowArrow) {
      this.glowArrow = this.createGlowMesh("selected-link-arrow-glow");
      this.add(this.glowArrow);
    }
  }

  private createGlowMesh(name: string) {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), createGlowMaterial(THREE.DoubleSide));
    mesh.name = name;
    mesh.renderOrder = -1;
    mesh.visible = false;
    return mesh;
  }

  private clearGlowMeshes() {
    for (const mesh of [this.glowShaft, this.glowArrow]) {
      if (!mesh) continue;
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.glowShaft = null;
    this.glowArrow = null;
  }

  private updateGlowMaterial(material: THREE.ShaderMaterial, coreRadius: number) {
    const [red, green, blue] = this.glowColor;
    material.uniforms.borderColor.value.setRGB(red / 255, green / 255, blue / 255, THREE.SRGBColorSpace);
    material.uniforms.glowColor.value.setRGB(red / 255, green / 255, blue / 255, THREE.SRGBColorSpace);
    material.uniforms.borderOpacity.value = 0;
    material.uniforms.glowOpacity.value = this.glowOpacity;
    material.uniforms.bodyFacingThreshold.value = Math.sqrt(
      Math.max(0, 1 - (coreRadius / Math.max(coreRadius + this.glowSpread, 0.001)) ** 2),
    );
    material.uniforms.borderFacingThreshold.value = 0;
    material.uniforms.borderCoreThreshold.value = 1;
  }

  private updateGlowGeometry() {
    if (!this.glowVisible || !this.glowShaft || !this.glowArrow) return;
    if (!this.lastPath) return;
    if (!this.lastPathValid) {
      this.glowShaft.visible = false;
      this.glowArrow.visible = false;
      return;
    }
    this.updateGlowMaterial(this.glowShaft.material, this.width / 2);
    this.updateGlowMaterial(this.glowArrow.material, this.glowArrowRadius);
    const shaftStart = this.lastPath.getPoint(this.glowStart);
    const shaftEnd = this.lastPath.getPoint(this.glowShaftEnd);
    const shaftLength = shaftStart.distanceTo(shaftEnd);
    const shaftVisible = this.glowDashSegments === null
      ? shaftLength > 0
      : this.glowDashSegments.length > 0;
    this.glowShaft.visible = shaftVisible;
    if (shaftVisible) {
      const geometry = this.glowDashSegments === null
        ? this.createSolidGlowGeometry()
        : this.createDashedGlowGeometry(this.glowDashSegments);
      this.glowShaft.geometry.dispose();
      this.glowShaft.geometry = geometry;
    } else {
      this.glowShaft.geometry.dispose();
      this.glowShaft.geometry = new THREE.BufferGeometry();
    }

    const arrowStart = this.lastPath.getPoint(this.glowArrowStart);
    const arrowEnd = this.lastPath.getPoint(this.glowArrowEnd);
    this.arrowDirection.subVectors(arrowEnd, arrowStart);
    const arrowLength = this.arrowDirection.length();
    this.glowArrow.visible = this.lastArrowLength > 0 && arrowLength > 0;
    if (!this.glowArrow.visible) {
      this.glowArrow.geometry.dispose();
      this.glowArrow.geometry = new THREE.BufferGeometry();
      return;
    }
    this.arrowDirection.normalize();
    this.arrowRotation.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.arrowDirection);
    this.arrowCenter.copy(arrowStart).add(arrowEnd).multiplyScalar(0.5);
    const geometry = new THREE.ConeGeometry(
      Math.max(0, this.arrowLength * 0.25 + this.glowSpread),
      arrowLength,
      12,
    );
    geometry.rotateX(Math.PI / 2);
    this.glowArrow.geometry.dispose();
    this.glowArrow.geometry = geometry;
    this.glowArrow.position.copy(this.arrowCenter);
    this.glowArrow.quaternion.copy(this.arrowRotation);
  }

  private createSolidGlowGeometry() {
    const shaftCurve = new TrimmedCurve(this.lastPath!, this.glowStart, this.glowShaftEnd);
    const tube = new THREE.TubeGeometry(
      shaftCurve,
      this.lastCurved ? 30 : 1,
      Math.max(0, this.width / 2 + this.glowSpread),
      12,
      false,
    );
    const start = this.lastPath!.getPoint(this.glowStart);
    return this.mergeGlowGeometries([tube, this.createGlowCap(start)]);
  }

  private createDashedGlowGeometry(segments: number[]) {
    const radius = Math.max(0, this.width / 2 + this.glowSpread);
    const geometries: THREE.BufferGeometry[] = [];
    let startCap: THREE.Vector3 | null = null;
    for (let index = 0; index < segments.length; index += 6) {
      const start = new THREE.Vector3(segments[index], segments[index + 1], segments[index + 2]);
      const end = new THREE.Vector3(segments[index + 3], segments[index + 4], segments[index + 5]);
      if (start.distanceToSquared(end) === 0) continue;
      if (!startCap) startCap = start.clone();
      geometries.push(new THREE.TubeGeometry(new THREE.LineCurve3(start, end), 1, radius, 12, false));
    }

    if (!startCap) return new THREE.BufferGeometry();
    geometries.push(this.createGlowCap(startCap));
    return this.mergeGlowGeometries(geometries);
  }

  private createGlowCap(position: THREE.Vector3) {
    const cap = new THREE.SphereGeometry(Math.max(0, this.width / 2 + this.glowSpread), 12, 8);
    cap.translate(position.x, position.y, position.z);
    return cap;
  }

  private mergeGlowGeometries(geometries: THREE.BufferGeometry[]) {
    const merged = mergeGeometries(geometries, false);
    geometries.forEach(geometry => geometry.dispose());
    if (!merged) throw new Error("Unable to merge 3D link glow geometry.");
    return merged;
  }
}
