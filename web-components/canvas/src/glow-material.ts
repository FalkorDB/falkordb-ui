import * as THREE from "three";

export function createGlowMaterial(side: THREE.Side = THREE.BackSide): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      borderColor: { value: new THREE.Color() },
      borderOpacity: { value: 1 },
      glowColor: { value: new THREE.Color() },
      glowOpacity: { value: 0 },
      glowVisibilityFloor: { value: 0 },
      glowMaskCore: { value: 0 },
      glowFalloffExponent: { value: 2 },
      borderCoreThreshold: { value: 0.5 },
      bodyFacingThreshold: { value: 0 },
      borderFacingThreshold: { value: 0 },
      squareShape: { value: 0 },
    },
    vertexShader: `
      varying vec3 vOutlineNormal;
      varying vec3 vOutlineViewPosition;
      varying vec3 vOutlineViewCenter;
      varying vec2 vSquareViewHalfExtent;

      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        vec4 viewCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vOutlineNormal = normalize(normalMatrix * normal);
        vOutlineViewPosition = -viewPosition.xyz;
        vOutlineViewCenter = -viewCenter.xyz;
        vSquareViewHalfExtent = vec2(
          abs(modelViewMatrix[0].x) + abs(modelViewMatrix[1].x) + abs(modelViewMatrix[2].x),
          abs(modelViewMatrix[0].y) + abs(modelViewMatrix[1].y) + abs(modelViewMatrix[2].y)
        );
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 borderColor;
      uniform float borderOpacity;
      uniform vec3 glowColor;
      uniform float glowOpacity;
      uniform float glowVisibilityFloor;
      uniform float glowMaskCore;
      uniform float glowFalloffExponent;
      uniform float borderCoreThreshold;
      uniform float bodyFacingThreshold;
      uniform float borderFacingThreshold;
      uniform float squareShape;
      varying vec3 vOutlineNormal;
      varying vec3 vOutlineViewPosition;
      varying vec3 vOutlineViewCenter;
      varying vec2 vSquareViewHalfExtent;

      void main() {
        float facing = abs(dot(normalize(vOutlineNormal), normalize(vOutlineViewPosition)));
        float bodyThreshold = mix(bodyFacingThreshold, 0.65, squareShape);
        float borderThreshold = mix(borderFacingThreshold, 0.15, squareShape);
        float borderInner = max(bodyThreshold, borderThreshold + 0.001);
        float borderBand = smoothstep(borderThreshold, borderInner, facing);
        float surfaceRadiusRatio = sqrt(max(1.0 - facing * facing, 0.0));
        float nodeRadiusRatio = sqrt(max(1.0 - bodyFacingThreshold * bodyFacingThreshold, 0.0));
        float glowT = clamp(
          (surfaceRadiusRatio - nodeRadiusRatio) / max(1.0 - nodeRadiusRatio, 0.001),
          0.0,
          1.0
        );
        float squareRadiusRatio = sqrt(max(1.0 - bodyFacingThreshold * bodyFacingThreshold, 0.0));
        vec2 squareViewOffset = abs(vOutlineViewPosition.xy - vOutlineViewCenter.xy);
        float squareSurfaceDistance = max(
          squareViewOffset.x / max(vSquareViewHalfExtent.x, 0.00001),
          squareViewOffset.y / max(vSquareViewHalfExtent.y, 0.00001)
        );
        float squareGlowT = clamp(
          (squareSurfaceDistance - squareRadiusRatio) / max(1.0 - squareRadiusRatio, 0.001),
          0.0,
          1.0
        );
        float squareGlowBand = squareSurfaceDistance <= squareRadiusRatio
          ? 0.0
          : pow(1.0 - squareGlowT, glowFalloffExponent);
        float glowBand = squareShape > 0.5
          ? squareGlowBand
          : pow(1.0 - glowT, glowFalloffExponent);
        glowBand = mix(glowVisibilityFloor, 1.0, glowBand);
        if (glowMaskCore > 0.5 && squareShape < 0.5 && facing > bodyThreshold) glowBand = 0.0;
        float borderCore = step(borderCoreThreshold, borderBand);
        float alpha = max(borderOpacity * borderCore, glowOpacity * glowBand);
        float borderColorWeight = borderOpacity > 0.0 ? borderCore : 0.0;
        vec3 color = mix(glowColor, borderColor, borderColorWeight);
        gl_FragColor = vec4(color, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side,
    transparent: true,
    depthWrite: false,
  });
}

export function createLinkGlowMaterial(options: { depthTest?: boolean; maskCore?: boolean } = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      glowColor: { value: new THREE.Color() },
      glowOpacity: { value: 0 },
      glowMaskCore: { value: options.maskCore ? 1 : 0 },
    },
    vertexShader: `
      attribute float glowFalloff;
      attribute float glowCoreRatio;
      varying float vGlowFalloff;
      varying float vGlowCoreRatio;

      void main() {
        vGlowFalloff = glowFalloff;
        vGlowCoreRatio = glowCoreRatio;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 glowColor;
      uniform float glowOpacity;
      uniform float glowMaskCore;
      varying float vGlowFalloff;
      varying float vGlowCoreRatio;

      void main() {
        if (glowMaskCore > 0.5 && vGlowFalloff < vGlowCoreRatio) discard;
        float coreRatio = clamp(vGlowCoreRatio, 0.0, 1.0);
        float radialProgress = clamp(
          (vGlowFalloff - coreRatio) / max(1.0 - coreRatio, 0.00001),
          0.0,
          1.0
        );
        float radialFalloff = pow(1.0 - radialProgress, 2.0);
        gl_FragColor = vec4(glowColor, glowOpacity * radialFalloff);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: options.depthTest ?? true,
    depthWrite: false,
  });
}
