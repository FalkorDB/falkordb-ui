import { describe, expect, it } from "vitest";
import { createGlowMaterial } from "../src/glow-material.js";

describe("3D node glow material", () => {
  it("calculates square halo falloff from the face-on outline distance", () => {
    const material = createGlowMaterial();

    expect(material.vertexShader).toContain("vOutlineLocalPosition = position;");
    expect(material.fragmentShader).toContain(
      "max(abs(vOutlineLocalPosition.x), abs(vOutlineLocalPosition.y))",
    );
    expect(material.fragmentShader).toContain("squareSurfaceDistance <= squareRadiusRatio");
    material.dispose();
  });
});
