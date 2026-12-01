import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createLinkGlowMaterial } from "./glow-material.js";

const GLOW_RADIAL_BANDS = 8;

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
      this.updateGlowGeometry();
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
    this.updateGlowMaterial(this.glowShaft!.material);
    this.updateGlowMaterial(this.glowArrow!.material);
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
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), createLinkGlowMaterial(THREE.DoubleSide));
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

  private updateGlowMaterial(material: THREE.ShaderMaterial) {
    const [red, green, blue] = this.glowColor;
    material.uniforms.glowColor.value.setRGB(red / 255, green / 255, blue / 255, THREE.SRGBColorSpace);
    material.uniforms.glowOpacity.value = this.glowOpacity;
  }

  private updateGlowGeometry() {
    if (!this.glowVisible || !this.glowShaft || !this.glowArrow) return;
    if (!this.lastPath) return;
    if (!this.lastPathValid) {
      this.glowShaft.visible = false;
      this.glowArrow.visible = false;
      return;
    }
    this.updateGlowMaterial(this.glowShaft.material);
    this.updateGlowMaterial(this.glowArrow.material);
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
    const geometries = this.createGlowBandProfiles(this.glowArrowRadius).map(({ radius, opacity }) => {
      const geometry = new THREE.ConeGeometry(Math.max(0, radius), arrowLength, 12);
      geometry.rotateX(Math.PI / 2);
      return this.setGlowBandOpacity(geometry, opacity);
    });
    this.glowArrow.geometry.dispose();
    this.glowArrow.geometry = this.mergeGlowGeometries(geometries);
    this.glowArrow.position.copy(this.arrowCenter);
    this.glowArrow.quaternion.copy(this.arrowRotation);
  }

  private createSolidGlowGeometry() {
    const shaftCurve = new TrimmedCurve(this.lastPath!, this.glowStart, this.glowShaftEnd);
    const start = this.lastPath!.getPoint(this.glowStart);
    const geometries: THREE.BufferGeometry[] = [];
    for (const { radius, opacity } of this.createGlowBandProfiles(this.width / 2)) {
      const tube = new THREE.TubeGeometry(shaftCurve, this.lastCurved ? 30 : 1, radius, 12, false);
      geometries.push(this.setGlowBandOpacity(tube, opacity));
      geometries.push(this.setGlowBandOpacity(this.createGlowCap(start, radius), opacity));
    }
    return this.mergeGlowGeometries(geometries);
  }

  private createDashedGlowGeometry(segments: number[]) {
    const preparedSegments: Array<{
      start: THREE.Vector3;
      end: THREE.Vector3;
      radialA: THREE.Vector3;
      radialB: THREE.Vector3;
    }> = [];
    for (let index = 0; index < segments.length; index += 6) {
      const start = new THREE.Vector3(segments[index], segments[index + 1], segments[index + 2]);
      const end = new THREE.Vector3(segments[index + 3], segments[index + 4], segments[index + 5]);
      const direction = new THREE.Vector3().subVectors(end, start);
      if (direction.lengthSq() === 0) continue;
      direction.normalize();
      const reference = Math.abs(direction.y) < 0.9
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);
      const radialA = new THREE.Vector3().crossVectors(direction, reference).normalize();
      const radialB = new THREE.Vector3().crossVectors(direction, radialA).normalize();
      preparedSegments.push({ start, end, radialA, radialB });
    }

    if (preparedSegments.length === 0) return new THREE.BufferGeometry();
    const geometries: THREE.BufferGeometry[] = [];
    for (const { radius, opacity } of this.createGlowBandProfiles(this.width / 2)) {
      geometries.push(this.createDashedGlowBandGeometry(preparedSegments, radius, opacity));
      geometries.push(this.setGlowBandOpacity(this.createGlowCap(preparedSegments[0].start, radius), opacity));
    }

    return this.mergeGlowGeometries(geometries);
  }

  private createDashedGlowBandGeometry(
    segments: Array<{
      start: THREE.Vector3;
      end: THREE.Vector3;
      radialA: THREE.Vector3;
      radialB: THREE.Vector3;
    }>,
    radius: number,
    opacity: number,
  ) {
    const radialSegments = 12;
    const verticesPerSegment = (radialSegments + 1) * 2;
    const indicesPerSegment = radialSegments * 6;
    const positions = new Float32Array(segments.length * verticesPerSegment * 3);
    const opacities = new Float32Array(segments.length * verticesPerSegment).fill(opacity);
    const indices = new Uint32Array(segments.length * indicesPerSegment);
    let indexOffset = 0;

    segments.forEach(({ start, end, radialA, radialB }, segmentIndex) => {
      const vertexBase = segmentIndex * verticesPerSegment;
      for (let ring = 0; ring < 2; ring++) {
        const center = ring === 0 ? start : end;
        for (let radialIndex = 0; radialIndex <= radialSegments; radialIndex++) {
          const angle = 2 * Math.PI * radialIndex / radialSegments;
          const offset = (vertexBase + ring * (radialSegments + 1) + radialIndex) * 3;
          positions[offset] = center.x + radius * (radialA.x * Math.cos(angle) + radialB.x * Math.sin(angle));
          positions[offset + 1] = center.y + radius * (radialA.y * Math.cos(angle) + radialB.y * Math.sin(angle));
          positions[offset + 2] = center.z + radius * (radialA.z * Math.cos(angle) + radialB.z * Math.sin(angle));
        }
      }

      for (let radialIndex = 0; radialIndex < radialSegments; radialIndex++) {
        const startVertex = vertexBase + radialIndex;
        const endVertex = vertexBase + radialSegments + 1 + radialIndex;
        indices[indexOffset++] = startVertex;
        indices[indexOffset++] = startVertex + 1;
        indices[indexOffset++] = endVertex;
        indices[indexOffset++] = startVertex + 1;
        indices[indexOffset++] = endVertex + 1;
        indices[indexOffset++] = endVertex;
      }
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("glowBandOpacity", new THREE.BufferAttribute(opacities, 1));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  private createGlowCap(position: THREE.Vector3, radius: number) {
    const cap = new THREE.SphereGeometry(Math.max(0, radius), 12, 8);
    cap.translate(position.x, position.y, position.z);
    return cap;
  }

  private createGlowBandProfiles(coreRadius: number) {
    const profiles: Array<{ radius: number; opacity: number }> = [];
    let previousOpacity = 0;
    for (let step = GLOW_RADIAL_BANDS; step >= 1; step--) {
      const progress = step / GLOW_RADIAL_BANDS;
      const targetOpacity = (1 - progress) ** 2;
      const opacity = (targetOpacity - previousOpacity) / (1 - previousOpacity);
      profiles.push({
        radius: Math.max(0, coreRadius + this.glowSpread * progress),
        opacity,
      });
      previousOpacity = targetOpacity;
    }
    return profiles;
  }

  private setGlowBandOpacity(geometry: THREE.BufferGeometry, opacity: number) {
    const positions = geometry.getAttribute("position");
    const values = new Float32Array(positions.count).fill(opacity);
    geometry.deleteAttribute("normal");
    geometry.deleteAttribute("uv");
    geometry.setAttribute("glowBandOpacity", new THREE.BufferAttribute(values, 1));
    return geometry;
  }

  private mergeGlowGeometries(geometries: THREE.BufferGeometry[]) {
    const merged = mergeGeometries(geometries, false);
    geometries.forEach(geometry => geometry.dispose());
    if (!merged) throw new Error("Unable to merge 3D link glow geometry.");
    return merged;
  }
}
