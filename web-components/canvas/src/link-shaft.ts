import * as THREE from "three";
import { createLinkGlowMaterial } from "./glow-material.js";
import {
  SELECTED_GLOW_MAX_RESPONSE,
  THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT,
} from "./canvas-utils.js";
import { getThreeDGlowSpreadWorldUnits, getThreeDPixelsPerWorldUnit } from "./three-d-glow-utils.js";

const ARROW_GLOW_EXTENSION_RATIO = 1;
const GLOW_RADIAL_SEGMENTS = 24;
const GLOW_CAP_SEGMENTS = 8;
const GLOW_CAP_RADIAL_SEGMENTS = 4;

type RibbonCapGroup = {
  totalLength: number;
  startIndex: number | null;
  endIndex: number | null;
  startTip: THREE.Vector3 | null;
  startAxis: THREE.Vector3 | null;
  endTip: THREE.Vector3 | null;
  endAxis: THREE.Vector3 | null;
  startBaseRadius: number;
  endBaseRadius: number;
  startRadius: number;
  endRadius: number;
  startExtends: boolean;
  endExtends: boolean;
  scale: number;
};

type RibbonPath = {
  points: THREE.Vector3[];
  innerRadii: number[];
  capStart?: boolean;
  capEnd?: boolean;
  extendStartCap?: boolean;
  extendEndCap?: boolean;
  flatStartExtensionRatio?: number;
  flatEndExtensionRatio?: number;
};

class TrimmedCurve extends THREE.Curve<THREE.Vector3> {
  constructor(private readonly curve: THREE.Curve<THREE.Vector3>, private readonly start: number, private readonly end: number) {
    super();
  }

  getPoint(t: number, target = new THREE.Vector3()) {
    return this.curve.getPoint(this.start + t * (this.end - this.start), target);
  }
}

/** Builds the custom shaft and selected halo; three-forcegraph draws the native arrow. */
export class LinkShaft extends THREE.Group {
  private shaft: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial | THREE.MeshLambertMaterial> |
    THREE.Mesh<THREE.BufferGeometry, THREE.LineBasicMaterial | THREE.MeshLambertMaterial>;

  private points = new Float64Array(0);

  private readonly point = new THREE.Vector3();

  private readonly centerWorld = new THREE.Vector3();

  private readonly previousCenterWorld = new THREE.Vector3();

  private readonly viewPoint = new THREE.Vector3();

  private readonly capAxisWorld = new THREE.Vector3();

  private readonly offsetWorld = new THREE.Vector3();

  private readonly offsetLocal = new THREE.Vector3();

  private readonly inverseWorldMatrix = new THREE.Matrix4();

  private readonly lastCameraMatrix = new THREE.Matrix4();

  private readonly lastProjectionMatrix = new THREE.Matrix4();

  private readonly lastObjectMatrix = new THREE.Matrix4();

  private readonly rendererSize = new THREE.Vector2();

  private hasGlowCamera = false;

  private lastViewportHeight = 0;

  private glowMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;

  private arrowRearGlowMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;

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

  setRenderOrder(shaftOrder: number, glowOrder: number, labelOrder: number) {
    this.shaft.renderOrder = shaftOrder;
    if (this.glowMesh) this.glowMesh.renderOrder = glowOrder;
    if (this.arrowRearGlowMesh) this.arrowRearGlowMesh.renderOrder = glowOrder + 0.5;
    this.label.renderOrder = labelOrder;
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
      if (this.glowMesh) this.add(this.glowMesh);
      if (this.arrowRearGlowMesh) this.add(this.arrowRearGlowMesh);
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
    this.ensureGlowMesh();
    this.updateGlowMaterial(this.glowMesh!.material);
    if (this.arrowRearGlowMesh) this.updateGlowMaterial(this.arrowRearGlowMesh.material);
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

  private ensureGlowMesh() {
    if (!this.glowMesh) {
      this.glowMesh = this.createGlowMesh("selected-link-glow");
      this.add(this.glowMesh);
    }
  }

  private ensureArrowRearGlowMesh() {
    if (!this.arrowRearGlowMesh) {
      this.arrowRearGlowMesh = this.createGlowMesh(
        "selected-link-arrow-rear-glow",
        { depthTest: true, maskCore: true },
      );
      this.arrowRearGlowMesh.renderOrder = (this.glowMesh?.renderOrder ?? -1) + 0.5;
      this.add(this.arrowRearGlowMesh);
    }
  }

  private createGlowMesh(
    name: string,
    options: { depthTest?: boolean; maskCore?: boolean } = {},
  ) {
    const mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      createLinkGlowMaterial({ depthTest: options.depthTest ?? true, maskCore: options.maskCore }),
    );
    mesh.name = name;
    mesh.renderOrder = -1;
    mesh.visible = false;
    mesh.onBeforeRender = (renderer, _scene, camera) => this.updateGlowForCamera(renderer, camera);
    return mesh;
  }

  private clearGlowMeshes() {
    for (const mesh of [this.glowMesh, this.arrowRearGlowMesh]) {
      if (!mesh) continue;
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.glowMesh = null;
    this.arrowRearGlowMesh = null;
  }

  private clearArrowRearGlowMesh() {
    if (!this.arrowRearGlowMesh) return;
    this.arrowRearGlowMesh.removeFromParent();
    this.arrowRearGlowMesh.geometry.dispose();
    this.arrowRearGlowMesh.material.dispose();
    this.arrowRearGlowMesh = null;
  }

  private updateGlowMaterial(material: THREE.ShaderMaterial) {
    const [red, green, blue] = this.glowColor;
    material.uniforms.glowColor.value.setRGB(red / 255, green / 255, blue / 255, THREE.SRGBColorSpace);
    material.uniforms.glowOpacity.value = this.glowOpacity;
  }

  private updateGlowGeometry() {
    this.hasGlowCamera = false;
    if (!this.glowVisible || !this.glowMesh) return;
    if (!this.lastPath) return;
    if (!this.lastPathValid) {
      this.glowMesh.visible = false;
      this.clearArrowRearGlowMesh();
      return;
    }
    this.updateGlowMaterial(this.glowMesh.material);
    const shaftStart = this.lastPath.getPoint(this.glowStart);
    const shaftEnd = this.lastPath.getPoint(this.glowShaftEnd);
    const shaftLength = shaftStart.distanceTo(shaftEnd);
    const shaftVisible = this.glowDashSegments === null
      ? shaftLength > 0
      : this.glowDashSegments.length > 0;
    const arrowVisible = this.lastArrowLength > 0 &&
      this.lastPath.getPoint(this.glowShaftEnd).distanceToSquared(this.lastPath.getPoint(this.glowArrowEnd)) > 0;
    this.glowMesh.visible = shaftVisible;
    if (arrowVisible) {
      this.ensureArrowRearGlowMesh();
      this.arrowRearGlowMesh!.visible = true;
      this.updateGlowMaterial(this.arrowRearGlowMesh!.material);
      this.replaceGlowGeometry(this.arrowRearGlowMesh!, this.createArrowRearGlowGeometry());
    } else {
      this.clearArrowRearGlowMesh();
    }
    const geometry = this.glowDashSegments === null
      ? this.createSolidGlowGeometry()
      : this.createDashedGlowGeometry(this.glowDashSegments);
    this.replaceGlowGeometry(this.glowMesh, geometry);
  }

  private createArrowGlowPath(): RibbonPath | null {
    if (!this.lastPath) return null;
    const arrowCurve = new TrimmedCurve(this.lastPath, this.glowShaftEnd, this.glowArrowEnd);
    const arrowLength = arrowCurve.getLength();
    if (this.lastArrowLength <= 0 || arrowLength <= 0) return null;

    const sampleCount = Math.max(
      this.lastCurved ? 15 : 9,
      Math.ceil(arrowLength / Math.max(this.glowSpread * 1.5, 1)) + 1,
    );
    const points = Array.from({ length: sampleCount }, (_, index) =>
      arrowCurve.getPointAt(index / (sampleCount - 1)));
    return {
      points,
      innerRadii: points.map((_, index) =>
        this.glowArrowRadius * (1 - index / (sampleCount - 1))),
      capStart: true,
      capEnd: true,
      extendStartCap: true,
      extendEndCap: true,
      flatStartExtensionRatio: ARROW_GLOW_EXTENSION_RATIO,
      flatEndExtensionRatio: ARROW_GLOW_EXTENSION_RATIO,
    };
  }

  private createArrowRearGlowGeometry() {
    const arrowPath = this.createArrowGlowPath();
    return this.createRibbonGeometry(arrowPath ? [arrowPath] : []);
  }

  private createSolidGlowGeometry() {
    const shaftCurve = new TrimmedCurve(this.lastPath!, this.glowStart, this.glowShaftEnd);
    const shaftSampleCount = this.lastCurved ? 31 : 17;
    const points = Array.from({ length: shaftSampleCount - 1 }, (_, index) =>
      shaftCurve.getPointAt(index / (shaftSampleCount - 1)));
    const innerRadii = points.map(() => this.width / 2);
    const arrowPath = this.createArrowGlowPath();
    points.push(shaftCurve.getPointAt(1));
    innerRadii.push(this.width / 2);
    return this.createRibbonGeometry([{
      points,
      innerRadii,
      capStart: true,
      capEnd: !arrowPath,
      extendStartCap: true,
      extendEndCap: !arrowPath,
    }]);
  }

  private createDashedGlowGeometry(segments: number[]) {
    const paths: THREE.Vector3[][] = [];
    for (let index = 0; index < segments.length; index += 6) {
      const start = new THREE.Vector3(segments[index], segments[index + 1], segments[index + 2]);
      const end = new THREE.Vector3(segments[index + 3], segments[index + 4], segments[index + 5]);
      if (start.distanceToSquared(end) === 0) continue;
      const previousPath = paths[paths.length - 1];
      if (previousPath && previousPath[previousPath.length - 1].distanceToSquared(start) <= 1e-10) {
        previousPath.push(end);
      } else {
        paths.push([start, end]);
      }
    }
    const ribbonPaths: RibbonPath[] = paths.map(points => ({
      points,
      innerRadii: points.map(() => this.width / 2),
      capStart: true,
      capEnd: true,
    }));
    return this.createRibbonGeometry(ribbonPaths);
  }

  private createRibbonGeometry(paths: RibbonPath[]) {
    const centers: number[] = [];
    const tangents: number[] = [];
    const radialDirections: number[] = [];
    const normals: number[] = [];
    const sides: number[] = [];
    const radii: number[] = [];
    const innerRadii: number[] = [];
    const coreRatios: number[] = [];
    const capGroupsByVertex: number[] = [];
    const capEnds: number[] = [];
    const capFractions: number[] = [];
    const capRadialFactors: number[] = [];
    const falloffs: number[] = [];
    const indices: number[] = [];
    const capGroups: RibbonCapGroup[] = [];
    let vertexCount = 0;
    const zero = new THREE.Vector3();

    const appendVertex = (
      center: THREE.Vector3,
      tangent: THREE.Vector3,
      radial: THREE.Vector3,
      normal: THREE.Vector3,
      side: number,
      innerRadius: number,
      falloff: number,
      capGroup = -1,
      capEnd = 0,
      capFraction = 0,
      capRadialFactor = 0,
    ) => {
      const index = vertexCount++;
      centers.push(center.x, center.y, center.z);
      tangents.push(tangent.x, tangent.y, tangent.z);
      radialDirections.push(radial.x, radial.y, radial.z);
      normals.push(normal.x, normal.y, normal.z);
      sides.push(side);
      radii.push(innerRadius + this.glowSpread * falloff);
      innerRadii.push(innerRadius);
      coreRatios.push(0);
      capGroupsByVertex.push(capGroup);
      capEnds.push(capEnd);
      capFractions.push(capFraction);
      capRadialFactors.push(capRadialFactor);
      falloffs.push(falloff);
      return index;
    };

    const connectRings = (first: number[], second: number[]) => {
      for (let side = 0; side < GLOW_RADIAL_SEGMENTS; side++) {
        const nextSide = (side + 1) % GLOW_RADIAL_SEGMENTS;
        const firstCurrent = first[side];
        const firstNext = first[nextSide];
        const secondCurrent = second[side];
        const secondNext = second[nextSide];
        indices.push(
          firstCurrent, secondCurrent, firstNext,
          firstNext, secondCurrent, secondNext,
        );
      }
    };

    const preparedPaths = paths.flatMap(path => {
      if (path.points.length < 2) return [];
      const distances = [0];
      for (let pointIndex = 1; pointIndex < path.points.length; pointIndex++) {
        distances.push(distances[pointIndex - 1] + path.points[pointIndex].distanceTo(path.points[pointIndex - 1]));
      }
      const totalLength = distances[distances.length - 1];
      if (totalLength < 1e-10) return [];

      const requestedStartCap = path.capStart ? path.innerRadii[0] + this.glowSpread : 0;
      const requestedEndCap = path.capEnd ? path.innerRadii[path.innerRadii.length - 1] + this.glowSpread : 0;
      const inPathCapLength = (path.extendStartCap ? 0 : requestedStartCap)
        + (path.extendEndCap ? 0 : requestedEndCap);
      const capScale = inPathCapLength > totalLength
        ? totalLength / inPathCapLength
        : 1;
      const startCapLength = requestedStartCap * capScale;
      const endCapLength = requestedEndCap * capScale;
      const startDistance = path.extendStartCap ? 0 : startCapLength;
      const endDistance = path.extendEndCap ? totalLength : totalLength - endCapLength;
      const pointAtDistance = (distance: number) => {
        for (let index = 1; index < distances.length; index++) {
          if (distance > distances[index]) continue;
          const segmentLength = distances[index] - distances[index - 1];
          const amount = segmentLength === 0 ? 0 : (distance - distances[index - 1]) / segmentLength;
          return {
            point: path.points[index - 1].clone().lerp(path.points[index], amount),
            innerRadius: THREE.MathUtils.lerp(path.innerRadii[index - 1], path.innerRadii[index], amount),
          };
        }
        return {
          point: path.points[path.points.length - 1].clone(),
          innerRadius: path.innerRadii[path.innerRadii.length - 1],
        };
      };
      const preparedPoints = [pointAtDistance(startDistance)];
      for (let index = 1; index < path.points.length - 1; index++) {
        if (distances[index] > startDistance + 1e-8 && distances[index] < endDistance - 1e-8) {
          preparedPoints.push({
            point: path.points[index],
            innerRadius: path.innerRadii[index],
          });
        }
      }
      const endPoint = pointAtDistance(endDistance);
      if (preparedPoints[preparedPoints.length - 1].point.distanceToSquared(endPoint.point) > 1e-16) {
        preparedPoints.push(endPoint);
      }

      return [{
        points: preparedPoints.map(item => item.point),
        innerRadii: preparedPoints.map(item => item.innerRadius),
        totalLength,
        startCap: path.capStart && startCapLength > 1e-10
          ? {
            tip: path.points[0],
            radius: requestedStartCap,
            extends: path.extendStartCap ?? false,
            flatExtensionRatio: path.flatStartExtensionRatio ?? 0,
          }
          : null,
        endCap: path.capEnd && endCapLength > 1e-10
          ? {
            tip: path.points[path.points.length - 1],
            radius: requestedEndCap,
            extends: path.extendEndCap ?? false,
            flatExtensionRatio: path.flatEndExtensionRatio ?? 0,
          }
          : null,
      }];
    });

    for (const path of preparedPaths) {
      if (path.points.length < 1) continue;
      const capGroupIndex = path.startCap || path.endCap ? capGroups.length : -1;
      const pathTangents: THREE.Vector3[] = [];
      const frameNormals: THREE.Vector3[] = [];
      const frameBinormals: THREE.Vector3[] = [];
      const fallbackTangent = path.points[path.points.length - 1].clone().sub(path.points[0]);
      if (fallbackTangent.lengthSq() < 1e-10) fallbackTangent.set(1, 0, 0);
      fallbackTangent.normalize();
      for (let pointIndex = 0; pointIndex < path.points.length; pointIndex++) {
        const point = path.points[pointIndex];
        const previous = path.points[Math.max(0, pointIndex - 1)];
        const next = path.points[Math.min(path.points.length - 1, pointIndex + 1)];
        const tangent = next.clone().sub(previous);
        if (tangent.lengthSq() < 1e-10) tangent.subVectors(next, point);
        if (tangent.lengthSq() < 1e-10) tangent.subVectors(point, previous);
        if (tangent.lengthSq() < 1e-10) tangent.copy(fallbackTangent);
        tangent.normalize();
        pathTangents.push(tangent.clone());

        const frameNormal = new THREE.Vector3();
        if (pointIndex === 0) {
          const reference = Math.abs(tangent.y) < 0.9
            ? new THREE.Vector3(0, 1, 0)
            : new THREE.Vector3(1, 0, 0);
          frameNormal.crossVectors(tangent, reference).normalize();
        } else {
          const previousTangent = pathTangents[pointIndex - 1];
          frameNormal.copy(frameNormals[pointIndex - 1])
            .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(previousTangent, tangent));
          frameNormal.addScaledVector(tangent, -frameNormal.dot(tangent)).normalize();
          if (frameNormal.lengthSq() < 1e-10) {
            frameNormal.crossVectors(tangent, new THREE.Vector3(0, 1, 0)).normalize();
          }
        }
        frameNormals.push(frameNormal);
        frameBinormals.push(new THREE.Vector3().crossVectors(tangent, frameNormal).normalize());
      }

      if (capGroupIndex >= 0) {
        const startAxis = path.startCap ? pathTangents[0].clone().negate() : null;
        const endAxis = path.endCap ? pathTangents[pathTangents.length - 1].clone() : null;
        capGroups.push({
          totalLength: path.totalLength,
          startIndex: null,
          endIndex: null,
          startTip: path.startCap?.tip.clone() ?? null,
          startAxis,
          endTip: path.endCap?.tip.clone() ?? null,
          endAxis,
          startBaseRadius: path.startCap ? path.startCap.radius - this.glowSpread : 0,
          endBaseRadius: path.endCap ? path.endCap.radius - this.glowSpread : 0,
          startRadius: 0,
          endRadius: 0,
          startExtends: path.startCap?.extends ?? false,
          endExtends: path.endCap?.extends ?? false,
          scale: 1,
        });
      }

      const pathRings: number[][] = [];
      for (let pointIndex = 0; pointIndex < path.points.length; pointIndex++) {
        const point = path.points[pointIndex];
        const tangent = pathTangents[pointIndex];
        const innerRadius = path.innerRadii[pointIndex];
        const capEnd = pointIndex === 0 && path.startCap
          ? -1
          : pointIndex === path.points.length - 1 && path.endCap
            ? 1
            : 0;
        const vertexCapGroup = capEnd === 0 ? -1 : capGroupIndex;
        appendVertex(
          point, tangent, zero, zero, 0, innerRadius, 0,
          vertexCapGroup, capEnd, capEnd === 0 ? 0 : 1, 0,
        );
        const ring: number[] = [];
        for (let side = 0; side < GLOW_RADIAL_SEGMENTS; side++) {
          const angle = side * Math.PI * 2 / GLOW_RADIAL_SEGMENTS;
          const radial = frameNormals[pointIndex].clone().multiplyScalar(Math.cos(angle))
            .addScaledVector(frameBinormals[pointIndex], Math.sin(angle))
            .normalize();
          ring.push(appendVertex(
            point, tangent, radial, radial, 1, innerRadius, 1,
            vertexCapGroup, capEnd, capEnd === 0 ? 0 : 1, capEnd === 0 ? 0 : 1,
          ));
        }
        pathRings.push(ring);
        if (capEnd === -1 && capGroupIndex >= 0) capGroups[capGroupIndex].startIndex = ring[0];
        if (capEnd === 1 && capGroupIndex >= 0) capGroups[capGroupIndex].endIndex = ring[0];
      }

      for (let pointIndex = 0; pointIndex < pathRings.length - 1; pointIndex++) {
        connectRings(pathRings[pointIndex], pathRings[pointIndex + 1]);
      }

      const addRadialRing = (
        point: THREE.Vector3,
        tangent: THREE.Vector3,
        frameNormal: THREE.Vector3,
        frameBinormal: THREE.Vector3,
        innerRadius: number,
        capEnd: -1 | 1,
        capFraction: number,
        capRadialFactor: number,
      ) => {
        const axis = tangent.clone().multiplyScalar(capEnd);
        const ring: number[] = [];
        for (let side = 0; side < GLOW_RADIAL_SEGMENTS; side++) {
          const angle = side * Math.PI * 2 / GLOW_RADIAL_SEGMENTS;
          const radial = frameNormal.clone().multiplyScalar(Math.cos(angle))
            .addScaledVector(frameBinormal, Math.sin(angle))
            .normalize();
          const normal = radial.clone().multiplyScalar(capRadialFactor)
            .addScaledVector(axis, 1 - capFraction)
            .normalize();
          ring.push(appendVertex(
            point, tangent, radial, normal, 1, innerRadius, 1,
            capGroupIndex, capEnd, capFraction, capRadialFactor,
          ));
        }
        return ring;
      };

      const addRoundedCap = (
        cap: { tip: THREE.Vector3; radius: number },
        endpointIndex: number,
        tangent: THREE.Vector3,
        capEnd: -1 | 1,
      ) => {
        const capAxis = tangent.clone().multiplyScalar(capEnd < 0 ? -1 : 1).normalize();
        const innerRadius = path.innerRadii[endpointIndex];
        const apex = appendVertex(
          cap.tip, tangent, zero, capAxis, 1, innerRadius, 1,
          capGroupIndex, capEnd, 0, 0,
        );
        let previousRing: number[] | null = null;
        for (let step = 1; step < GLOW_CAP_SEGMENTS; step++) {
          const angle = step * Math.PI / (2 * GLOW_CAP_SEGMENTS);
          const fraction = 1 - Math.cos(angle);
          const radialFactor = Math.sin(angle);
          const ring = addRadialRing(
            cap.tip,
            tangent,
            frameNormals[endpointIndex],
            frameBinormals[endpointIndex],
            innerRadius,
            capEnd,
            fraction,
            radialFactor,
          );
          if (previousRing) {
            connectRings(previousRing, ring);
          } else {
            for (let side = 0; side < GLOW_RADIAL_SEGMENTS; side++) {
              const nextSide = (side + 1) % GLOW_RADIAL_SEGMENTS;
              indices.push(apex, ring[side], ring[nextSide]);
            }
          }
          previousRing = ring;
        }
        if (previousRing) connectRings(previousRing, pathRings[endpointIndex]);
      };

      const addFlatCapExtension = (
        endpointIndex: number,
        tangent: THREE.Vector3,
        ratio: number,
        capEnd: -1 | 1,
      ) => {
        const endpoint = path.points[endpointIndex];
        const innerRadius = path.innerRadii[endpointIndex];
        const fraction = 1 - ratio;
        const extensionRing: number[] = [];
        const axis = tangent.clone().multiplyScalar(capEnd);
        for (let side = 0; side < GLOW_RADIAL_SEGMENTS; side++) {
          const angle = side * Math.PI * 2 / GLOW_RADIAL_SEGMENTS;
          const radial = frameNormals[endpointIndex].clone().multiplyScalar(Math.cos(angle))
            .addScaledVector(frameBinormals[endpointIndex], Math.sin(angle))
            .normalize();
          extensionRing.push(appendVertex(
            endpoint, tangent, radial, radial, 1, innerRadius, 1,
            capGroupIndex, capEnd, fraction, 1,
          ));
        }
        connectRings(pathRings[endpointIndex], extensionRing);

        const diskCenter = appendVertex(
          endpoint, tangent, zero, axis, 0, innerRadius, 0,
          capGroupIndex, capEnd, fraction, 0,
        );
        let previousRing: number[] = [];
        for (let step = 1; step <= GLOW_CAP_RADIAL_SEGMENTS; step++) {
          const radialFactor = step / GLOW_CAP_RADIAL_SEGMENTS;
          const ring = step === GLOW_CAP_RADIAL_SEGMENTS
            ? extensionRing
            : addRadialRing(
              endpoint,
              tangent,
              frameNormals[endpointIndex],
              frameBinormals[endpointIndex],
              innerRadius,
              capEnd,
              fraction,
              radialFactor,
            );
          if (previousRing.length === 0) {
            for (let side = 0; side < GLOW_RADIAL_SEGMENTS; side++) {
              const nextSide = (side + 1) % GLOW_RADIAL_SEGMENTS;
              indices.push(diskCenter, ring[side], ring[nextSide]);
            }
          } else {
            connectRings(previousRing, ring);
          }
          previousRing = ring;
        }
      };

      if (path.startCap) {
        if (path.startCap.flatExtensionRatio > 0) {
          addFlatCapExtension(0, pathTangents[0], path.startCap.flatExtensionRatio, -1);
        } else {
          addRoundedCap(path.startCap, 0, pathTangents[0], -1);
        }
      }
      if (path.endCap) {
        const endpointIndex = path.points.length - 1;
        if (path.endCap.flatExtensionRatio > 0) {
          addFlatCapExtension(endpointIndex, pathTangents[endpointIndex], path.endCap.flatExtensionRatio, 1);
        } else {
          addRoundedCap(path.endCap, endpointIndex, pathTangents[endpointIndex], 1);
        }
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(vertexCount * 3), 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute("ribbonCenter", new THREE.Float32BufferAttribute(centers, 3));
    geometry.setAttribute("ribbonTangent", new THREE.Float32BufferAttribute(tangents, 3));
    geometry.setAttribute("ribbonRadial", new THREE.Float32BufferAttribute(radialDirections, 3));
    geometry.setAttribute("ribbonSide", new THREE.Float32BufferAttribute(sides, 1));
    geometry.setAttribute("ribbonRadius", new THREE.Float32BufferAttribute(radii, 1));
    geometry.setAttribute("ribbonInnerRadius", new THREE.Float32BufferAttribute(innerRadii, 1));
    geometry.setAttribute("glowCoreRatio", new THREE.Float32BufferAttribute(coreRatios, 1));
    geometry.setAttribute("ribbonCapGroup", new THREE.Float32BufferAttribute(capGroupsByVertex, 1));
    geometry.setAttribute("ribbonCapEnd", new THREE.Float32BufferAttribute(capEnds, 1));
    geometry.setAttribute("ribbonCapFraction", new THREE.Float32BufferAttribute(capFractions, 1));
    geometry.setAttribute("ribbonCapRadialFactor", new THREE.Float32BufferAttribute(capRadialFactors, 1));
    geometry.setAttribute("glowFalloff", new THREE.Float32BufferAttribute(falloffs, 1));
    geometry.setIndex(indices);
    geometry.userData.ribbonCapGroups = capGroups;
    this.updateRibbonPositions(geometry, null);
    return geometry;
  }

  private replaceGlowGeometry(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, geometry: THREE.BufferGeometry) {
    mesh.geometry.dispose();
    mesh.geometry = geometry;
  }

  private updateGlowForCamera(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    if (!this.glowVisible || !this.glowMesh) return;
    this.updateWorldMatrix(true, false);
    camera.updateWorldMatrix(true, false);
    renderer.getSize(this.rendererSize);
    const viewportHeight = this.rendererSize.y;
    if (viewportHeight <= 0) return;
    if (
      this.hasGlowCamera
      && this.lastCameraMatrix.equals(camera.matrixWorld)
      && this.lastProjectionMatrix.equals(camera.projectionMatrix)
      && this.lastObjectMatrix.equals(this.matrixWorld)
      && this.lastViewportHeight === viewportHeight
    ) return;

    this.updateRibbonPositions(this.glowMesh.geometry, camera, viewportHeight);
    if (this.arrowRearGlowMesh) {
      this.updateRibbonPositions(this.arrowRearGlowMesh.geometry, camera, viewportHeight);
    }
    this.lastCameraMatrix.copy(camera.matrixWorld);
    this.lastProjectionMatrix.copy(camera.projectionMatrix);
    this.lastObjectMatrix.copy(this.matrixWorld);
    this.lastViewportHeight = viewportHeight;
    this.hasGlowCamera = true;
  }

  private getReferenceGlowPathLength() {
    if (!this.lastPath) return 0;
    const sampleCount = this.lastCurved ? 31 : 17;
    let pathLength = 0;
    let hasPreviousPoint = false;
    for (let index = 0; index < sampleCount; index++) {
      const progress = index / (sampleCount - 1);
      this.centerWorld.copy(
        this.lastPath.getPoint(this.glowStart + progress * (this.glowArrowEnd - this.glowStart)),
      ).applyMatrix4(this.matrixWorld);
      if (hasPreviousPoint) {
        pathLength += this.previousCenterWorld.distanceTo(this.centerWorld);
      }
      this.previousCenterWorld.copy(this.centerWorld);
      hasPreviousPoint = true;
    }
    return pathLength * THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT;
  }

  private getCappedGlowSpread(
    camera: THREE.Camera,
    worldPoint: THREE.Vector3,
    viewportHeight: number,
    maximumSpreadPixels: number,
  ) {
    const spread = getThreeDGlowSpreadWorldUnits(
      this.glowSpread, camera, worldPoint, viewportHeight, this.viewPoint,
    );
    const pixelsPerWorldUnit = getThreeDPixelsPerWorldUnit(
      camera, worldPoint, viewportHeight, this.viewPoint,
    );
    return Math.min(spread, maximumSpreadPixels / pixelsPerWorldUnit);
  }

  private updateRibbonPositions(
    geometry: THREE.BufferGeometry,
    camera: THREE.Camera | null,
    viewportHeight = 0,
  ) {
    const positions = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    const centers = geometry.getAttribute("ribbonCenter") as THREE.BufferAttribute | undefined;
    const radialDirections = geometry.getAttribute("ribbonRadial") as THREE.BufferAttribute | undefined;
    const sides = geometry.getAttribute("ribbonSide") as THREE.BufferAttribute | undefined;
    const radii = geometry.getAttribute("ribbonRadius") as THREE.BufferAttribute | undefined;
    const innerRadii = geometry.getAttribute("ribbonInnerRadius") as THREE.BufferAttribute | undefined;
    const coreRatios = geometry.getAttribute("glowCoreRatio") as THREE.BufferAttribute | undefined;
    const falloffs = geometry.getAttribute("glowFalloff") as THREE.BufferAttribute | undefined;
    const capGroupsByVertex = geometry.getAttribute("ribbonCapGroup") as THREE.BufferAttribute | undefined;
    const capEnds = geometry.getAttribute("ribbonCapEnd") as THREE.BufferAttribute | undefined;
    const capFractions = geometry.getAttribute("ribbonCapFraction") as THREE.BufferAttribute | undefined;
    const capRadialFactors = geometry.getAttribute("ribbonCapRadialFactor") as THREE.BufferAttribute | undefined;
    if (
      !positions || !centers || !radialDirections || !sides || !radii || !innerRadii || !coreRatios
      || !falloffs || !capGroupsByVertex || !capEnds || !capFractions || !capRadialFactors
    ) return;

    if (camera) this.inverseWorldMatrix.copy(this.matrixWorld).invert();

    const maximumSpreadPixels = camera
      ? Math.min(
        this.getReferenceGlowPathLength() * 0.1,
        this.glowSpread * THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT * SELECTED_GLOW_MAX_RESPONSE,
      )
      : Number.POSITIVE_INFINITY;
    const capGroups = geometry.userData.ribbonCapGroups as RibbonCapGroup[] | undefined;
    if (capGroups) {
      for (const capGroup of capGroups) {
        capGroup.startRadius = 0;
        capGroup.endRadius = 0;
        if (capGroup.startIndex !== null && capGroup.startTip) {
          this.centerWorld.copy(capGroup.startTip);
          if (camera) this.centerWorld.applyMatrix4(this.matrixWorld);
          const spread = camera
            ? this.getCappedGlowSpread(camera, this.centerWorld, viewportHeight, maximumSpreadPixels)
            : this.glowSpread;
          capGroup.startRadius = capGroup.startBaseRadius + spread;
        }
        if (capGroup.endIndex !== null && capGroup.endTip) {
          this.centerWorld.copy(capGroup.endTip);
          if (camera) this.centerWorld.applyMatrix4(this.matrixWorld);
          const spread = camera
            ? this.getCappedGlowSpread(camera, this.centerWorld, viewportHeight, maximumSpreadPixels)
            : this.glowSpread;
          capGroup.endRadius = capGroup.endBaseRadius + spread;
        }
        const requestedCapLength = (capGroup.startExtends ? 0 : capGroup.startRadius)
          + (capGroup.endExtends ? 0 : capGroup.endRadius);
        capGroup.scale = requestedCapLength > capGroup.totalLength
          ? capGroup.totalLength / requestedCapLength
          : 1;
      }
    }

    for (let index = 0; index < positions.count; index++) {
      const capGroupIndex = capGroupsByVertex.getX(index);
      const capEnd = capEnds.getX(index);
      const capGroup = capGroupIndex >= 0 ? capGroups?.[capGroupIndex] : undefined;
      let capRadius = 0;
      this.centerWorld.fromBufferAttribute(centers, index);
      if (camera) this.centerWorld.applyMatrix4(this.matrixWorld);
      if (capGroup && capEnd !== 0) {
        const capTip = capEnd < 0 ? capGroup.startTip : capGroup.endTip;
        const capAxis = capEnd < 0 ? capGroup.startAxis : capGroup.endAxis;
        capRadius = capEnd < 0 ? capGroup.startRadius : capGroup.endRadius;
        if (!capTip || !capAxis) continue;
        this.centerWorld.copy(capTip);
        this.capAxisWorld.copy(capAxis);
        if (camera) {
          this.centerWorld.applyMatrix4(this.matrixWorld);
          this.capAxisWorld.transformDirection(this.matrixWorld);
        }
        const capExtends = capEnd < 0 ? capGroup.startExtends : capGroup.endExtends;
        const capFraction = capFractions.getX(index);
        this.centerWorld.addScaledVector(
          this.capAxisWorld,
          capRadius * capGroup.scale * (capExtends ? 1 - capFraction : -capFraction),
        );
      }

      const spread = camera
        ? this.getCappedGlowSpread(camera, this.centerWorld, viewportHeight, maximumSpreadPixels)
        : this.glowSpread;
      const innerRadius = innerRadii.getX(index);
      const capRadialFactor = capRadialFactors.getX(index);
      const radius = capGroup && capEnd !== 0
        ? capRadius * capGroup.scale * capRadialFactor
        : sides.getX(index) === 0
          ? 0
          : innerRadius + spread * falloffs.getX(index);
      const outerRadius = innerRadius + spread;
      coreRatios.setX(index, outerRadius > 0 ? innerRadius / outerRadius : 1);
      radii.setX(index, radius);
      this.offsetWorld.copy(this.centerWorld);
      this.offsetLocal.fromBufferAttribute(radialDirections, index);
      if (camera) this.offsetLocal.transformDirection(this.matrixWorld);
      this.offsetWorld.addScaledVector(this.offsetLocal, radius);
      this.offsetLocal.copy(this.offsetWorld);
      if (camera) this.offsetLocal.applyMatrix4(this.inverseWorldMatrix);
      positions.setXYZ(index, this.offsetLocal.x, this.offsetLocal.y, this.offsetLocal.z);
    }

    positions.needsUpdate = true;
    radii.needsUpdate = true;
    coreRatios.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }

}
