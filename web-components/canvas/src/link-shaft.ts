import * as THREE from "three";
import { createLinkGlowMaterial } from "./glow-material.js";
import {
  SELECTED_GLOW_MAX_RESPONSE,
  THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT,
} from "./canvas-utils.js";
import { getThreeDGlowSpreadWorldUnits, getThreeDPixelsPerWorldUnit } from "./three-d-glow-utils.js";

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

  private readonly cameraPosition = new THREE.Vector3();

  private readonly cameraDirection = new THREE.Vector3();

  private readonly cameraUp = new THREE.Vector3();

  private readonly centerWorld = new THREE.Vector3();

  private readonly previousCenterWorld = new THREE.Vector3();

  private readonly segmentMidpointWorld = new THREE.Vector3();

  private readonly viewPoint = new THREE.Vector3();

  private readonly tangentWorld = new THREE.Vector3();

  private readonly capAxisWorld = new THREE.Vector3();

  private readonly viewDirection = new THREE.Vector3();

  private readonly facingSide = new THREE.Vector3();

  private readonly screenTangent = new THREE.Vector3();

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

  private arrowBaseGlowMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;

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
    if (this.arrowBaseGlowMesh) this.arrowBaseGlowMesh.renderOrder = glowOrder + 0.75;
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
      if (this.arrowBaseGlowMesh) this.add(this.arrowBaseGlowMesh);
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

  private ensureArrowBaseGlowMesh() {
    if (!this.arrowBaseGlowMesh) {
      this.arrowBaseGlowMesh = this.createGlowMesh(
        "selected-link-arrow-base-glow",
        { depthTest: true, maskCore: true },
      );
      this.arrowBaseGlowMesh.renderOrder = (this.arrowRearGlowMesh?.renderOrder ?? -0.5) + 0.25;
      this.add(this.arrowBaseGlowMesh);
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
    for (const mesh of [this.glowMesh, this.arrowRearGlowMesh, this.arrowBaseGlowMesh]) {
      if (!mesh) continue;
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.glowMesh = null;
    this.arrowRearGlowMesh = null;
    this.arrowBaseGlowMesh = null;
  }

  private clearArrowRearGlowMesh() {
    for (const mesh of [this.arrowRearGlowMesh, this.arrowBaseGlowMesh]) {
      if (!mesh) continue;
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.arrowRearGlowMesh = null;
    this.arrowBaseGlowMesh = null;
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
      this.ensureArrowBaseGlowMesh();
      this.arrowRearGlowMesh!.visible = true;
      this.arrowBaseGlowMesh!.visible = true;
      this.updateGlowMaterial(this.arrowRearGlowMesh!.material);
      this.updateGlowMaterial(this.arrowBaseGlowMesh!.material);
      this.replaceGlowGeometry(this.arrowRearGlowMesh!, this.createArrowRearGlowGeometry());
      this.replaceGlowGeometry(this.arrowBaseGlowMesh!, this.createArrowBaseGlowGeometry());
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
      capEnd: true,
      extendEndCap: true,
    };
  }

  private createArrowRearGlowGeometry() {
    const arrowPath = this.createArrowGlowPath();
    return this.createRibbonGeometry(arrowPath ? [arrowPath] : []);
  }

  private createArrowBaseGlowGeometry() {
    const vertexCount = 12;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(vertexCount * 3), 3));
    geometry.setAttribute("glowFalloff", new THREE.Float32BufferAttribute(new Float32Array(vertexCount), 1));
    geometry.setAttribute("glowCoreRatio", new THREE.Float32BufferAttribute(new Float32Array(vertexCount), 1));
    geometry.setIndex([
      0, 4, 1, 1, 4, 5,
      2, 6, 3, 3, 6, 7,
      0, 4, 2, 2, 4, 6,
      4, 8, 6, 6, 8, 10,
      4, 8, 5, 5, 8, 9,
      6, 10, 7, 7, 10, 11,
    ]);
    this.updateArrowBaseGlowPositions(geometry, null);
    return geometry;
  }

  private updateArrowBaseGlowPositions(geometry: THREE.BufferGeometry, camera: THREE.Camera | null) {
    if (!this.lastPath) return;
    const positions = geometry.getAttribute("position");
    const falloffs = geometry.getAttribute("glowFalloff");
    const coreRatios = geometry.getAttribute("glowCoreRatio");
    if (!positions || !falloffs || !coreRatios) return;

    this.updateWorldMatrix(true, false);
    this.inverseWorldMatrix.copy(this.matrixWorld).invert();
    this.centerWorld.copy(this.lastPath.getPoint(this.glowShaftEnd)).applyMatrix4(this.matrixWorld);
    this.tangentWorld.copy(this.lastPath.getTangent(this.glowShaftEnd)).transformDirection(this.matrixWorld);

    if (camera) {
      camera.getWorldPosition(this.cameraPosition);
      camera.getWorldDirection(this.cameraDirection);
      this.viewDirection.copy(camera instanceof THREE.PerspectiveCamera
        ? this.cameraPosition.sub(this.centerWorld)
        : this.cameraDirection.negate());
      this.cameraUp.set(0, 1, 0).transformDirection(camera.matrixWorld);
    } else {
      this.viewDirection.set(0, 0, 1);
      this.cameraUp.set(0, 1, 0);
    }
    if (this.viewDirection.lengthSq() < 1e-10) this.viewDirection.set(0, 0, 1);
    this.viewDirection.normalize();
    this.screenTangent.copy(this.tangentWorld)
      .addScaledVector(this.viewDirection, -this.tangentWorld.dot(this.viewDirection));
    if (this.screenTangent.lengthSq() < 1e-10) {
      this.screenTangent.copy(this.cameraUp)
        .addScaledVector(this.viewDirection, -this.cameraUp.dot(this.viewDirection));
    }
    if (this.screenTangent.lengthSq() < 1e-10) {
      this.screenTangent.set(1, 0, 0)
        .addScaledVector(this.viewDirection, -this.viewDirection.x);
    }
    this.screenTangent.normalize();
    this.facingSide.crossVectors(this.screenTangent, this.viewDirection).normalize();

    const arrowLength = Math.max(this.lastArrowLength, 1e-10);
    const arrowPathLength = new TrimmedCurve(this.lastPath, this.glowShaftEnd, this.glowArrowEnd).getLength();
    const patchLength = Math.min(this.glowSpread, arrowPathLength * 0.2);
    for (let section = 0; section < 3; section++) {
      const progress = patchLength / arrowLength * section / 2;
      this.offsetWorld.copy(this.centerWorld).addScaledVector(this.screenTangent, patchLength * section / 2);
      const innerRadius = this.glowArrowRadius * (1 - progress);
      const coreRatio = innerRadius / (innerRadius + this.glowSpread);
      const innerFalloff = coreRatio + (1 - coreRatio) * 0.2;
      for (let sideIndex = 0; sideIndex < 2; sideIndex++) {
        const side = sideIndex === 0 ? -1 : 1;
        const innerVertex = section * 4 + sideIndex * 2;
        for (let edge = 0; edge < 2; edge++) {
          const index = innerVertex + edge;
          const falloff = edge === 0 ? innerFalloff : 1;
          this.offsetLocal.copy(this.offsetWorld)
            .addScaledVector(this.facingSide, side * (innerRadius + this.glowSpread * falloff))
            .applyMatrix4(this.inverseWorldMatrix);
          positions.setXYZ(index, this.offsetLocal.x, this.offsetLocal.y, this.offsetLocal.z);
          falloffs.setX(index, falloff);
          coreRatios.setX(index, coreRatio);
        }
      }
    }

    positions.needsUpdate = true;
    falloffs.needsUpdate = true;
    coreRatios.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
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
          }
          : null,
        endCap: path.capEnd && endCapLength > 1e-10
          ? {
            tip: path.points[path.points.length - 1],
            radius: requestedEndCap,
            extends: path.extendEndCap ?? false,
          }
          : null,
      }];
    });

    for (const path of preparedPaths) {
      if (path.points.length < 1) continue;
      const firstVertex = vertexCount;
      const capGroupIndex = path.startCap || path.endCap ? capGroups.length : -1;
      const pathTangents: THREE.Vector3[] = [];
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
      }

      if (capGroupIndex >= 0) {
        const startAxis = path.startCap ? pathTangents[0].clone().negate() : null;
        const endAxis = path.endCap ? pathTangents[pathTangents.length - 1].clone() : null;
        capGroups.push({
          totalLength: path.totalLength,
          startIndex: path.startCap ? firstVertex : null,
          endIndex: path.endCap ? firstVertex + (path.points.length - 1) * 3 : null,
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

      for (let pointIndex = 0; pointIndex < path.points.length; pointIndex++) {
        const point = path.points[pointIndex];
        const tangent = pathTangents[pointIndex];
        const innerRadius = path.innerRadii[pointIndex];
        const capEnd = pointIndex === 0 && path.startCap
          ? -1
          : pointIndex === path.points.length - 1 && path.endCap
            ? 1
            : 0;
        for (const [side, falloff] of [[-1, 1], [0, 0], [1, 1]]) {
          centers.push(point.x, point.y, point.z);
          tangents.push(tangent.x, tangent.y, tangent.z);
          sides.push(side);
          radii.push(innerRadius + this.glowSpread * falloff);
          innerRadii.push(innerRadius);
          coreRatios.push(0);
          capGroupsByVertex.push(capEnd === 0 ? -1 : capGroupIndex);
          capEnds.push(capEnd);
          capFractions.push(capEnd === 0 ? 0 : 1);
          capRadialFactors.push(0);
          falloffs.push(falloff);
          vertexCount++;
        }
      }

      const pathVertexCount = vertexCount - firstVertex;
      for (let point = 0; point < pathVertexCount / 3 - 1; point++) {
        for (let side = 0; side < 2; side++) {
          const previous = firstVertex + point * 3 + side;
          const next = previous + 3;
          indices.push(previous, previous + 1, next, previous + 1, next + 1, next);
        }
      }

      const addCap = (
        cap: { tip: THREE.Vector3; radius: number },
        endpointIndex: number,
        tangent: THREE.Vector3,
        capEnd: -1 | 1,
      ) => {
        const basePoint = path.points[endpointIndex];
        const centerVertex = firstVertex + endpointIndex * 3 + 1;
        const arcVertices = [firstVertex + endpointIndex * 3];
        const capAxis = tangent.clone().multiplyScalar(capEnd < 0 ? -1 : 1).normalize();
        const actualCapLength = cap.radius;
        if (actualCapLength < 1e-10) return;

        for (let step = 1; step < 12; step++) {
          const angle = -Math.PI / 2 + Math.PI * step / 12;
          const sideOffset = Math.sin(angle);
          const center = basePoint.clone().addScaledVector(capAxis, actualCapLength * Math.cos(angle));
          centers.push(center.x, center.y, center.z);
          tangents.push(tangent.x, tangent.y, tangent.z);
          sides.push(Math.sign(sideOffset));
          radii.push(cap.radius * Math.abs(sideOffset));
          innerRadii.push(path.innerRadii[endpointIndex]);
          coreRatios.push(0);
          capGroupsByVertex.push(capGroupIndex);
          capEnds.push(capEnd);
          capFractions.push(1 - Math.cos(angle));
          capRadialFactors.push(Math.abs(sideOffset));
          falloffs.push(1);
          arcVertices.push(vertexCount++);
        }
        arcVertices.push(firstVertex + endpointIndex * 3 + 2);

        for (let index = 0; index < 12; index++) {
          indices.push(centerVertex, arcVertices[index], arcVertices[index + 1]);
        }
      };

      if (path.startCap) addCap(path.startCap, 0, pathTangents[0], -1);
      if (path.endCap) {
        const endpointIndex = path.points.length - 1;
        addCap(path.endCap, endpointIndex, pathTangents[endpointIndex], 1);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(vertexCount * 3), 3));
    geometry.setAttribute("ribbonCenter", new THREE.Float32BufferAttribute(centers, 3));
    geometry.setAttribute("ribbonTangent", new THREE.Float32BufferAttribute(tangents, 3));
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
    if (this.arrowBaseGlowMesh) {
      this.updateArrowBaseGlowPositions(this.arrowBaseGlowMesh.geometry, camera);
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

  private getReferenceProjectedGlowPathLength(camera: THREE.Camera, viewportHeight: number) {
    if (!this.lastPath) return 0;
    const sampleCount = this.lastCurved ? 31 : 17;
    let length = 0;
    let previousX = 0;
    let previousY = 0;
    let previousValid = false;
    for (let index = 0; index < sampleCount; index++) {
      const progress = index / (sampleCount - 1);
      this.centerWorld.copy(
        this.lastPath.getPoint(this.glowStart + progress * (this.glowArrowEnd - this.glowStart)),
      ).applyMatrix4(this.matrixWorld);
      this.point.copy(this.centerWorld).project(camera);
      const pixelX = this.point.x * this.rendererSize.x / 2;
      const pixelY = this.point.y * viewportHeight / 2;
      const valid = Number.isFinite(pixelX) && Number.isFinite(pixelY);
      if (valid && previousValid) {
        this.segmentMidpointWorld.copy(this.previousCenterWorld).add(this.centerWorld).multiplyScalar(0.5);
        const pixelsPerWorldUnit = getThreeDPixelsPerWorldUnit(
          camera, this.segmentMidpointWorld, viewportHeight, this.viewPoint,
        );
        if (Number.isFinite(pixelsPerWorldUnit) && pixelsPerWorldUnit > 0) {
          length += Math.hypot(pixelX - previousX, pixelY - previousY)
            * THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT / pixelsPerWorldUnit;
        }
      }
      previousX = pixelX;
      previousY = pixelY;
      previousValid = valid;
      this.previousCenterWorld.copy(this.centerWorld);
    }
    return length;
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
    const tangents = geometry.getAttribute("ribbonTangent") as THREE.BufferAttribute | undefined;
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
      !positions || !centers || !tangents || !sides || !radii || !innerRadii || !coreRatios
      || !falloffs || !capGroupsByVertex || !capEnds || !capFractions || !capRadialFactors
    ) return;

    this.cameraUp.set(0, 1, 0);
    if (camera) {
      camera.getWorldPosition(this.cameraPosition);
      camera.getWorldDirection(this.cameraDirection);
      this.cameraUp.transformDirection(camera.matrixWorld);
      this.inverseWorldMatrix.copy(this.matrixWorld).invert();
    } else {
      this.cameraPosition.set(0, 0, 1);
      this.cameraDirection.set(0, 0, -1);
    }

    const maximumSpreadPixels = camera
      ? Math.min(
        Math.max(
          this.getReferenceGlowPathLength(),
          this.getReferenceProjectedGlowPathLength(camera, viewportHeight),
        ) * 0.1,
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
      } else {
        this.centerWorld.fromBufferAttribute(centers, index);
        if (camera) this.centerWorld.applyMatrix4(this.matrixWorld);
      }
      this.tangentWorld.fromBufferAttribute(tangents, index);
      if (camera) {
        this.tangentWorld.transformDirection(this.matrixWorld);
        if (camera instanceof THREE.PerspectiveCamera) {
          this.viewDirection.subVectors(this.cameraPosition, this.centerWorld);
        } else {
          this.viewDirection.copy(this.cameraDirection).negate();
        }
        if (this.viewDirection.lengthSq() < 1e-10) this.viewDirection.set(0, 0, 1);
        this.viewDirection.normalize();
      } else {
        this.viewDirection.set(0, 0, 1);
      }

      this.facingSide.crossVectors(this.tangentWorld, this.viewDirection);
      if (this.facingSide.lengthSq() < 1e-10) this.facingSide.crossVectors(this.tangentWorld, this.cameraUp);
      if (this.facingSide.lengthSq() < 1e-10) {
        this.facingSide.crossVectors(this.tangentWorld, new THREE.Vector3(1, 0, 0));
        if (this.facingSide.lengthSq() < 1e-10) {
          this.facingSide.crossVectors(this.tangentWorld, new THREE.Vector3(0, 0, 1));
        }
      }
      this.facingSide.normalize();
      const spread = camera
        ? this.getCappedGlowSpread(camera, this.centerWorld, viewportHeight, maximumSpreadPixels)
        : this.glowSpread;
      const innerRadius = innerRadii.getX(index);
      const capRadialFactor = capRadialFactors.getX(index);
      const isCapArcVertex = capGroup !== undefined && capEnd !== 0 && capFractions.getX(index) < 1;
      const radius = isCapArcVertex
        ? capRadius * capRadialFactor
        : innerRadius + spread * falloffs.getX(index);
      const outerRadius = innerRadius + spread;
      coreRatios.setX(index, outerRadius > 0 ? innerRadius / outerRadius : 1);
      radii.setX(index, radius);
      this.offsetWorld.copy(this.centerWorld)
        .addScaledVector(this.facingSide, sides.getX(index) * radius);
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
