import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createGlowMaterial } from "./glow-material.js";

const GLOW_RADIAL_SEGMENTS = 32;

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
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), createGlowMaterial(THREE.BackSide));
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
    material.uniforms.glowColor.value.setRGB(red / 255, green / 255, blue / 255, THREE.SRGBColorSpace);
    material.uniforms.glowOpacity.value = this.glowOpacity;
    material.uniforms.borderColor.value.copy(material.uniforms.glowColor.value);
    material.uniforms.borderOpacity.value = 0;
    material.uniforms.glowVisibilityFloor.value = 0.04;
    material.uniforms.glowMaskCore.value = 1;
    const outerRadius = coreRadius + this.glowSpread;
    const coreRadiusRatio = outerRadius > 0 ? Math.min(1, coreRadius / outerRadius) : 0;
    material.uniforms.bodyFacingThreshold.value = Math.sqrt(1 - coreRadiusRatio ** 2);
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
    this.arrowCenter.addScaledVector(this.arrowDirection, this.glowSpread / 2);
    const geometry = new THREE.ConeGeometry(this.glowArrowRadius + this.glowSpread, arrowLength, GLOW_RADIAL_SEGMENTS);
    geometry.rotateX(Math.PI / 2);
    this.glowArrow.geometry.dispose();
    this.glowArrow.geometry = geometry;
    this.glowArrow.position.copy(this.arrowCenter);
    this.glowArrow.quaternion.copy(this.arrowRotation);
  }

  private createSolidGlowGeometry() {
    const shaftCurve = new TrimmedCurve(this.lastPath!, this.glowStart, this.glowShaftEnd);
    const radius = this.width / 2 + this.glowSpread;
    return this.createCapsuleGeometry(shaftCurve, radius, radius, radius, this.lastCurved ? 30 : 1);
  }

  private createDashedGlowGeometry(segments: number[]) {
    const dashes: Array<{
      path: THREE.CurvePath<THREE.Vector3>;
      start: THREE.Vector3;
      end: THREE.Vector3;
      segmentCount: number;
    }> = [];
    for (let index = 0; index < segments.length; index += 6) {
      const start = new THREE.Vector3(segments[index], segments[index + 1], segments[index + 2]);
      const end = new THREE.Vector3(segments[index + 3], segments[index + 4], segments[index + 5]);
      if (start.distanceToSquared(end) === 0) continue;
      const previousDash = dashes[dashes.length - 1];
      if (previousDash && previousDash.end.distanceToSquared(start) <= 1e-10) {
        previousDash.path.add(new THREE.LineCurve3(previousDash.end, end));
        previousDash.end = end;
        previousDash.segmentCount++;
      } else {
        const path = new THREE.CurvePath<THREE.Vector3>();
        path.add(new THREE.LineCurve3(start, end));
        dashes.push({ path, start, end, segmentCount: 1 });
      }
    }

    if (dashes.length === 0) return new THREE.BufferGeometry();
    const radius = this.width / 2 + this.glowSpread;
    const geometries = dashes.map((dash, index) => {
      const previousGap = index === 0
        ? radius
        : Math.max(0, dash.start.distanceTo(dashes[index - 1].end));
      const nextGap = index === dashes.length - 1
        ? radius
        : Math.max(0, dash.end.distanceTo(dashes[index + 1].start));
      const startCapLength = index === 0 ? radius : Math.min(radius, previousGap / 4);
      const endCapLength = index === dashes.length - 1 ? radius : Math.min(radius, nextGap / 4);
      return this.createCapsuleGeometry(dash.path, radius, startCapLength, endCapLength, dash.segmentCount);
    });
    return geometries.length === 1 ? geometries[0] : this.mergeGlowGeometries(geometries);
  }

  private createCapsuleGeometry(
    path: THREE.Curve<THREE.Vector3>,
    radius: number,
    startCapLength: number,
    endCapLength: number,
    tubularSegments: number,
  ) {
    const radialSegments = GLOW_RADIAL_SEGMENTS;
    const hemisphereSegments = 4;
    const frames = path.computeFrenetFrames(tubularSegments, false);
    const rings: Array<{
      center: THREE.Vector3;
      tangent: THREE.Vector3;
      normal: THREE.Vector3;
      binormal: THREE.Vector3;
      radiusScale: number;
      axialOffset: number;
      axialNormal: number;
      radialNormal: number;
    }> = [];
    const start = path.getPointAt(0);
    const end = path.getPointAt(1);

    const addTubeRing = (index: number, center: THREE.Vector3) => {
      rings.push({
        center,
        tangent: frames.tangents[index],
        normal: frames.normals[index],
        binormal: frames.binormals[index],
        radiusScale: 1,
        axialOffset: 0,
        axialNormal: 0,
        radialNormal: 1,
      });
    };

    if (startCapLength > 0) {
      for (let step = 0; step <= hemisphereSegments; step++) {
        const angle = step * Math.PI / (2 * hemisphereSegments);
        rings.push({
          center: start,
          tangent: frames.tangents[0],
          normal: frames.normals[0],
          binormal: frames.binormals[0],
          radiusScale: Math.sin(angle),
          axialOffset: -startCapLength * Math.cos(angle),
          axialNormal: -Math.cos(angle) / startCapLength,
          radialNormal: Math.sin(angle) / radius,
        });
      }
    } else {
      addTubeRing(0, start);
    }

    for (let index = 1; index <= tubularSegments; index++) {
      addTubeRing(index, path.getPointAt(index / tubularSegments));
    }

    if (endCapLength > 0) {
      for (let step = 1; step <= hemisphereSegments; step++) {
        const angle = Math.PI / 2 - step * Math.PI / (2 * hemisphereSegments);
        rings.push({
          center: end,
          tangent: frames.tangents[tubularSegments],
          normal: frames.normals[tubularSegments],
          binormal: frames.binormals[tubularSegments],
          radiusScale: Math.sin(angle),
          axialOffset: endCapLength * Math.cos(angle),
          axialNormal: Math.cos(angle) / endCapLength,
          radialNormal: Math.sin(angle) / radius,
        });
      }
    }

    const verticesPerRing = radialSegments + 1;
    const positions = new Float32Array(rings.length * verticesPerRing * 3);
    const normals = new Float32Array(rings.length * verticesPerRing * 3);
    const indices = new Uint32Array((rings.length - 1) * radialSegments * 6);
    let indexOffset = 0;

    rings.forEach((ring, ringIndex) => {
      const vertexBase = ringIndex * verticesPerRing;
      for (let radialIndex = 0; radialIndex <= radialSegments; radialIndex++) {
        const angle = 2 * Math.PI * radialIndex / radialSegments;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const radialX = ring.normal.x * cos + ring.binormal.x * sin;
        const radialY = ring.normal.y * cos + ring.binormal.y * sin;
        const radialZ = ring.normal.z * cos + ring.binormal.z * sin;
        const vertex = vertexBase + radialIndex;
        const offset = vertex * 3;
        positions[offset] = ring.center.x + ring.tangent.x * ring.axialOffset + radius * ring.radiusScale * radialX;
        positions[offset + 1] = ring.center.y + ring.tangent.y * ring.axialOffset + radius * ring.radiusScale * radialY;
        positions[offset + 2] = ring.center.z + ring.tangent.z * ring.axialOffset + radius * ring.radiusScale * radialZ;
        const normalX = ring.tangent.x * ring.axialNormal + radialX * ring.radialNormal;
        const normalY = ring.tangent.y * ring.axialNormal + radialY * ring.radialNormal;
        const normalZ = ring.tangent.z * ring.axialNormal + radialZ * ring.radialNormal;
        const normalLength = Math.sqrt(normalX * normalX + normalY * normalY + normalZ * normalZ);
        normals[offset] = normalX / normalLength;
        normals[offset + 1] = normalY / normalLength;
        normals[offset + 2] = normalZ / normalLength;
      }
    });

    for (let ring = 0; ring < rings.length - 1; ring++) {
      const firstRing = ring * verticesPerRing;
      const secondRing = firstRing + verticesPerRing;
      for (let radial = 0; radial < radialSegments; radial++) {
        const first = firstRing + radial;
        const second = secondRing + radial;
        indices[indexOffset++] = first;
        indices[indexOffset++] = first + 1;
        indices[indexOffset++] = second;
        indices[indexOffset++] = first + 1;
        indices[indexOffset++] = second + 1;
        indices[indexOffset++] = second;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  private mergeGlowGeometries(geometries: THREE.BufferGeometry[]) {
    const merged = mergeGeometries(geometries, false);
    geometries.forEach(geometry => geometry.dispose());
    if (!merged) throw new Error("Unable to merge 3D link glow geometry.");
    return merged;
  }
}
