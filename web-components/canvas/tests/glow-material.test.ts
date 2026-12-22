import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createGlowMaterial } from "../src/glow-material.js";

describe("3D node glow material", () => {
  it("calculates square halo falloff from the camera-visible outline", () => {
    const material = createGlowMaterial();
    const sideOnViews = [
      {
        matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2),
        position: new THREE.Vector3(1, 0.9, 0.9),
      },
      {
        matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2),
        position: new THREE.Vector3(0.9, 1, 0.9),
      },
    ];
    const falloff = (distance: number) => {
      if (distance <= 0.8) return 0;
      const progress = Math.min((distance - 0.8) / 0.2, 1);
      return (1 - progress) ** 2;
    };

    for (const { matrix, position } of sideOnViews) {
      const viewPosition = position.clone().applyMatrix4(matrix);
      const viewCenter = new THREE.Vector3().applyMatrix4(matrix);
      const elements = matrix.elements;
      const viewHalfWidth = Math.abs(elements[0]) + Math.abs(elements[4]) + Math.abs(elements[8]);
      const viewHalfHeight = Math.abs(elements[1]) + Math.abs(elements[5]) + Math.abs(elements[9]);
      const squareSurfaceDistance = Math.max(
        Math.abs(viewPosition.x - viewCenter.x) / viewHalfWidth,
        Math.abs(viewPosition.y - viewCenter.y) / viewHalfHeight,
      );
      const localXyDistance = Math.max(Math.abs(position.x), Math.abs(position.y));

      expect(squareSurfaceDistance).toBeCloseTo(0.9);
      expect(falloff(squareSurfaceDistance)).toBeGreaterThan(0);
      expect(falloff(localXyDistance)).toBeCloseTo(0);
    }

    expect(material.vertexShader).toContain("vSquareViewHalfExtent = vec2(");
    expect(material.vertexShader).toContain(
      "abs(modelViewMatrix[0].x) + abs(modelViewMatrix[1].x) + abs(modelViewMatrix[2].x)",
    );
    expect(material.vertexShader).toContain(
      "abs(modelViewMatrix[0].y) + abs(modelViewMatrix[1].y) + abs(modelViewMatrix[2].y)",
    );
    expect(material.fragmentShader).toContain("vOutlineViewPosition.xy - vOutlineViewCenter.xy");
    expect(material.fragmentShader).toContain("squareViewOffset.x / max(vSquareViewHalfExtent.x");
    expect(material.fragmentShader).toContain("squareSurfaceDistance <= squareRadiusRatio");
    material.dispose();
  });

  it("uses glowColor when the border contribution is disabled", () => {
    const material = createGlowMaterial();

    expect(material.fragmentShader).toContain(
      "float borderColorWeight = borderOpacity > 0.0 ? borderCore : 0.0;",
    );
    expect(material.fragmentShader).toContain("mix(glowColor, borderColor, borderColorWeight)");
    material.dispose();
  });
});
