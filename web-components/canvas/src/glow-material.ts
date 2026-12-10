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

export function createLinkGlowMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      glowColor: { value: new THREE.Color() },
      glowOpacity: { value: 0 },
    },
    vertexShader: `
      attribute float glowFalloff;
      attribute float glowCoreRatio;
      attribute float glowTipFalloff;
      varying float vGlowFalloff;
      varying float vGlowCoreRatio;
      varying float vGlowTipFalloff;

      void main() {
        vGlowFalloff = glowFalloff;
        vGlowCoreRatio = glowCoreRatio;
        vGlowTipFalloff = glowTipFalloff;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 glowColor;
      uniform float glowOpacity;
      varying float vGlowFalloff;
      varying float vGlowCoreRatio;
      varying float vGlowTipFalloff;

      void main() {
        float coreRatio = clamp(vGlowCoreRatio, 0.0, 1.0);
        float radialProgress = clamp(
          (vGlowFalloff - coreRatio) / max(1.0 - coreRatio, 0.00001),
          0.0,
          1.0
        );
        float radialFalloff = pow(1.0 - radialProgress, 2.0);
        float tipFalloff = pow(1.0 - clamp(vGlowTipFalloff, 0.0, 1.0), 2.0);
        gl_FragColor = vec4(glowColor, glowOpacity * radialFalloff * tipFalloff);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });
}
