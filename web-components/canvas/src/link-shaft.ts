import * as THREE from "three";
import { createLinkGlowMaterial } from "./glow-material.js";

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

  private readonly cameraPosition = new THREE.Vector3();

  private readonly cameraDirection = new THREE.Vector3();

  private readonly cameraUp = new THREE.Vector3();

  private readonly centerWorld = new THREE.Vector3();

  private readonly tangentWorld = new THREE.Vector3();

  private readonly viewDirection = new THREE.Vector3();

  private readonly facingSide = new THREE.Vector3();

  private readonly offsetWorld = new THREE.Vector3();

  private readonly offsetLocal = new THREE.Vector3();

  private readonly inverseWorldMatrix = new THREE.Matrix4();

  private readonly lastCameraMatrix = new THREE.Matrix4();

  private readonly lastObjectMatrix = new THREE.Matrix4();

  private hasGlowCamera = false;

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
      this.glowArrowStart = this.glowShaftEnd;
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
    this.glowArrowStart = this.glowShaftEnd;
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
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), createLinkGlowMaterial());
    mesh.name = name;
    mesh.renderOrder = -1;
    mesh.visible = false;
    mesh.onBeforeRender = (_renderer, _scene, camera) => this.updateGlowForCamera(camera);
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
    this.hasGlowCamera = false;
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
      this.replaceGlowGeometry(this.glowShaft, geometry);
    } else {
      this.replaceGlowGeometry(this.glowShaft, new THREE.BufferGeometry());
    }

    const arrowStart = this.lastPath.getPoint(this.glowArrowStart);
    const arrowEnd = this.lastPath.getPoint(this.glowArrowEnd);
    this.glowArrow.visible = this.lastArrowLength > 0 && arrowStart.distanceToSquared(arrowEnd) > 0;
    if (!this.glowArrow.visible) {
      this.replaceGlowGeometry(this.glowArrow, new THREE.BufferGeometry());
      return;
    }
    this.replaceGlowGeometry(this.glowArrow, this.createArrowGlowGeometry());
  }

  private createSolidGlowGeometry() {
    const shaftCurve = new TrimmedCurve(this.lastPath!, this.glowStart, this.glowShaftEnd);
    const sampleCount = this.lastCurved ? 31 : 2;
    const points = Array.from({ length: sampleCount }, (_, index) =>
      shaftCurve.getPointAt(index / (sampleCount - 1)));
    return this.createRibbonGeometry([{
      points,
      innerRadii: points.map(() => this.width / 2),
      capStart: true,
      capEnd: this.lastArrowLength === 0,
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
    return this.createRibbonGeometry(paths.map(points => ({
      points,
      innerRadii: points.map(() => this.width / 2),
      capStart: true,
      capEnd: true,
    })));
  }

  private createArrowGlowGeometry() {
    const arrowCurve = new TrimmedCurve(this.lastPath!, this.glowArrowStart, this.glowArrowEnd);
    const arrowLength = arrowCurve.getLength();
    const sampleCount = Math.max(
      this.lastCurved ? 15 : 9,
      Math.ceil(arrowLength / Math.max(this.glowSpread * 1.5, 1)) + 1,
    );
    const points = Array.from({ length: sampleCount }, (_, index) =>
      arrowCurve.getPointAt(index / (sampleCount - 1)));
    const innerRadii = points.map((_, index) =>
      this.glowArrowRadius * (1 - index / (sampleCount - 1)));
    return this.createRibbonGeometry([{ points, innerRadii }]);
  }

  private createRibbonGeometry(paths: Array<{
    points: THREE.Vector3[];
    innerRadii: number[];
    capStart?: boolean;
    capEnd?: boolean;
  }>) {
    const centers: number[] = [];
    const tangents: number[] = [];
    const sides: number[] = [];
    const radii: number[] = [];
    const falloffs: number[] = [];
    const tipFalloffs: number[] = [];
    const indices: number[] = [];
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
      const capScale = requestedStartCap + requestedEndCap > totalLength
        ? totalLength / (requestedStartCap + requestedEndCap)
        : 1;
      const startCapLength = requestedStartCap * capScale;
      const endCapLength = requestedEndCap * capScale;
      const startDistance = startCapLength;
      const endDistance = totalLength - endCapLength;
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
          preparedPoints.push({ point: path.points[index], innerRadius: path.innerRadii[index] });
        }
      }
      const endPoint = pointAtDistance(endDistance);
      if (preparedPoints[preparedPoints.length - 1].point.distanceToSquared(endPoint.point) > 1e-16) {
        preparedPoints.push(endPoint);
      }

      return [{
        points: preparedPoints.map(item => item.point),
        innerRadii: preparedPoints.map(item => item.innerRadius),
        startCap: path.capStart && startCapLength > 1e-10
          ? { tip: path.points[0], radius: requestedStartCap }
          : null,
        endCap: path.capEnd && endCapLength > 1e-10
          ? { tip: path.points[path.points.length - 1], radius: requestedEndCap }
          : null,
      }];
    });

    for (const path of preparedPaths) {
      if (path.points.length < 1) continue;
      const firstVertex = vertexCount;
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
        const innerRadius = path.innerRadii[pointIndex];
        for (const [side, falloff] of [[-1, 1], [0, 0], [1, 1]]) {
          centers.push(point.x, point.y, point.z);
          tangents.push(tangent.x, tangent.y, tangent.z);
          sides.push(side);
          radii.push(innerRadius + this.glowSpread * falloff);
          falloffs.push(falloff);
          tipFalloffs.push(0);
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
      ) => {
        const basePoint = path.points[endpointIndex];
        const centerVertex = firstVertex + endpointIndex * 3 + 1;
        const arcVertices = [firstVertex + endpointIndex * 3];
        const capAxis = cap.tip.clone().sub(basePoint);
        const actualCapLength = capAxis.length();
        if (actualCapLength < 1e-10) return;
        capAxis.normalize();

        for (let step = 1; step < 12; step++) {
          const angle = -Math.PI / 2 + Math.PI * step / 12;
          const sideOffset = Math.sin(angle);
          const center = basePoint.clone().addScaledVector(capAxis, actualCapLength * Math.cos(angle));
          centers.push(center.x, center.y, center.z);
          tangents.push(tangent.x, tangent.y, tangent.z);
          sides.push(Math.sign(sideOffset));
          radii.push(cap.radius * Math.abs(sideOffset));
          falloffs.push(1);
          tipFalloffs.push(0);
          arcVertices.push(vertexCount++);
        }
        arcVertices.push(firstVertex + endpointIndex * 3 + 2);

        for (let index = 0; index < 12; index++) {
          indices.push(centerVertex, arcVertices[index], arcVertices[index + 1]);
        }
      };

      if (path.startCap) addCap(path.startCap, 0, pathTangents[0]);
      if (path.endCap) addCap(path.endCap, path.points.length - 1, pathTangents[path.points.length - 1]);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(vertexCount * 3), 3));
    geometry.setAttribute("ribbonCenter", new THREE.Float32BufferAttribute(centers, 3));
    geometry.setAttribute("ribbonTangent", new THREE.Float32BufferAttribute(tangents, 3));
    geometry.setAttribute("ribbonSide", new THREE.Float32BufferAttribute(sides, 1));
    geometry.setAttribute("ribbonRadius", new THREE.Float32BufferAttribute(radii, 1));
    geometry.setAttribute("glowFalloff", new THREE.Float32BufferAttribute(falloffs, 1));
    geometry.setAttribute("glowTipFalloff", new THREE.Float32BufferAttribute(tipFalloffs, 1));
    geometry.setIndex(indices);
    this.updateRibbonPositions(geometry, null);
    return geometry;
  }

  private replaceGlowGeometry(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>, geometry: THREE.BufferGeometry) {
    mesh.geometry.dispose();
    mesh.geometry = geometry;
  }

  private updateGlowForCamera(camera: THREE.Camera) {
    if (!this.glowVisible || !this.glowShaft || !this.glowArrow) return;
    this.updateWorldMatrix(true, false);
    camera.updateWorldMatrix(true, false);
    if (
      this.hasGlowCamera
      && this.lastCameraMatrix.equals(camera.matrixWorld)
      && this.lastObjectMatrix.equals(this.matrixWorld)
    ) return;

    this.updateRibbonPositions(this.glowShaft.geometry, camera);
    this.updateRibbonPositions(this.glowArrow.geometry, camera);
    this.lastCameraMatrix.copy(camera.matrixWorld);
    this.lastObjectMatrix.copy(this.matrixWorld);
    this.hasGlowCamera = true;
  }

  private updateRibbonPositions(geometry: THREE.BufferGeometry, camera: THREE.Camera | null) {
    const positions = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    const centers = geometry.getAttribute("ribbonCenter") as THREE.BufferAttribute | undefined;
    const tangents = geometry.getAttribute("ribbonTangent") as THREE.BufferAttribute | undefined;
    const sides = geometry.getAttribute("ribbonSide") as THREE.BufferAttribute | undefined;
    const radii = geometry.getAttribute("ribbonRadius") as THREE.BufferAttribute | undefined;
    if (!positions || !centers || !tangents || !sides || !radii) return;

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

    for (let index = 0; index < positions.count; index++) {
      this.centerWorld.fromBufferAttribute(centers, index);
      this.tangentWorld.fromBufferAttribute(tangents, index);
      if (camera) {
        this.centerWorld.applyMatrix4(this.matrixWorld);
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
      this.offsetWorld.copy(this.centerWorld).addScaledVector(this.facingSide, sides.getX(index) * radii.getX(index));
      this.offsetLocal.copy(this.offsetWorld);
      if (camera) this.offsetLocal.applyMatrix4(this.inverseWorldMatrix);
      positions.setXYZ(index, this.offsetLocal.x, this.offsetLocal.y, this.offsetLocal.z);
    }

    positions.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }

}
