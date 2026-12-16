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

      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        vOutlineNormal = normalize(normalMatrix * normal);
        vOutlineViewPosition = -viewPosition.xyz;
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
        float glowBand = squareShape > 0.5
          ? 1.0 - smoothstep(0.0, bodyThreshold, facing)
          : pow(1.0 - glowT, glowFalloffExponent);
        glowBand = mix(glowVisibilityFloor, 1.0, glowBand);
        if (glowMaskCore > 0.5 && squareShape < 0.5 && facing > bodyThreshold) glowBand = 0.0;
        float borderCore = step(borderCoreThreshold, borderBand);
        float alpha = max(borderOpacity * borderCore, glowOpacity * glowBand);
        vec3 color = mix(glowColor, borderColor, borderCore);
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
      attribute float glowCoreRatio;
      attribute vec3 ribbonTangent;
      varying float vGlowCoreRatio;
      varying vec3 vGlowSurfaceNormal;
      varying vec3 vGlowViewPosition;
      varying vec3 vGlowTangent;

      void main() {
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        vGlowCoreRatio = glowCoreRatio;
        vGlowSurfaceNormal = normalize(normalMatrix * normal);
        vGlowViewPosition = -viewPosition.xyz;
        vGlowTangent = normalize(mat3(modelViewMatrix) * ribbonTangent);
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 glowColor;
      uniform float glowOpacity;
      uniform float glowMaskCore;
      varying float vGlowCoreRatio;
      varying vec3 vGlowSurfaceNormal;
      varying vec3 vGlowViewPosition;
      varying vec3 vGlowTangent;

      void main() {
        float coreRatio = clamp(vGlowCoreRatio, 0.0, 1.0);
        float facing = abs(dot(normalize(vGlowSurfaceNormal), normalize(vGlowViewPosition)));
        float axialFacing = abs(dot(normalize(vGlowTangent), normalize(vGlowViewPosition)));
        float axialVisibility = smoothstep(0.0, 0.25, axialFacing);
        float bodyFacingThreshold = sqrt(max(1.0 - coreRatio * coreRatio, 0.0));
        float surfaceRadiusRatio = sqrt(max(1.0 - facing * facing, 0.0));
        float glowT = clamp(
          (surfaceRadiusRatio - coreRatio) / max(1.0 - coreRatio, 0.00001),
          0.0,
          1.0
        );
        float radialFalloff = pow(1.0 - glowT, 2.0);
        radialFalloff = mix(radialFalloff, 1.0, axialVisibility);
        if (glowMaskCore > 0.5 && facing > bodyFacingThreshold) discard;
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
