import * as THREE from "three";
import {
  getSelectedGlowZoomResponse,
  SELECTED_GLOW_3D_ZOOM_EXPONENT,
  THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT,
} from "./canvas-utils.js";

export function getThreeDPixelsPerWorldUnit(
  camera: THREE.Camera,
  worldPoint: THREE.Vector3,
  viewportHeight: number,
  viewPoint: THREE.Vector3,
): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    throw new RangeError("Selected glow requires a positive viewport height.");
  }

  const projectionScale = Math.abs(camera.projectionMatrix.elements[5]);
  if (camera instanceof THREE.PerspectiveCamera) {
    viewPoint.copy(worldPoint).applyMatrix4(camera.matrixWorldInverse);
    const viewDepth = Math.max(-viewPoint.z, camera.near);
    return viewportHeight * projectionScale / (2 * viewDepth);
  }

  if (camera instanceof THREE.OrthographicCamera) {
    return viewportHeight * projectionScale / 2;
  }
  throw new TypeError("Selected glow requires a perspective or orthographic camera.");
}

export function getThreeDGlowSpreadWorldUnits(
  spread: number,
  camera: THREE.Camera,
  worldPoint: THREE.Vector3,
  viewportHeight: number,
  viewPoint: THREE.Vector3,
): number {
  const pixelsPerWorldUnit = getThreeDPixelsPerWorldUnit(camera, worldPoint, viewportHeight, viewPoint);
  const response = getSelectedGlowZoomResponse(
    pixelsPerWorldUnit / THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT,
    SELECTED_GLOW_3D_ZOOM_EXPONENT,
  );
  return spread * THREE_D_GLOW_REFERENCE_PIXELS_PER_WORLD_UNIT * response / pixelsPerWorldUnit;
}
