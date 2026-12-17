import * as THREE from 'three';

export const ENVIRONMENTS = [
  { id: 'passthrough', name: 'Смешанная (MR)' },
  { id: 'space', name: 'Астрал Космос' },
  { id: 'horizon', name: 'Кибер-горизонт' },
  { id: 'liminal', name: 'Зал Авроры' },
  { id: 'void', name: 'Чёрная пустота' },
];

const ENV_VERTEX = /* glsl */ `
varying vec3 vDir;
varying vec3 vLocalPos;
void main() {
  vLocalPos = position;
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const ENV_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform float uModeA;
uniform float uModeB;
uniform float uMix;

varying vec3 vDir;
varying vec3 vLocalPos;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec3 evalEnv(float mode, vec3 dir) {
  int m = int(mode + 0.5);
  if (m == 0) {
    return vec3(0.0);
  }
  if (m == 1) {
    // Astral Cosmos: rich cosmic nebula + aurora veil + multi-layer twinkling stars
    float y = dir.y * 0.5 + 0.5;
    vec3 bg = mix(vec3(0.012, 0.008, 0.038), vec3(0.004, 0.012, 0.048), y);
    float band = exp(-abs(dir.y * 1.7 + dir.x * 0.65 - 0.15 * sin(dir.z * 3.0)) * 3.2);
    float neb = sin(dir.x * 6.0 + dir.z * 4.0 + uTime * 0.08) * cos(dir.y * 5.0 - dir.z * 3.0) * 0.5 + 0.5;
    bg += mix(vec3(0.16, 0.04, 0.34), vec3(0.03, 0.24, 0.38), neb) * band * 0.65;

    // Subtle polar aurora ribbon high in sky
    float ribbon = exp(-abs(dir.y - 0.42 - 0.08 * sin(dir.x * 5.0 + uTime * 0.25)) * 12.0);
    bg += vec3(0.05, 0.45, 0.42) * ribbon * (0.4 + 0.3 * sin(dir.z * 7.0 - uTime * 0.4));

    vec3 cell1 = floor(dir * 120.0);
    float s1 = hash31(cell1);
    float star1 = smoothstep(0.990, 0.999, s1) * (0.65 + 0.35 * sin(uTime * 2.2 + s1 * 40.0));
    vec3 cell2 = floor(dir * 220.0);
    float s2 = hash31(cell2);
    float star2 = smoothstep(0.994, 0.9995, s2) * 0.7;
    vec3 starTint = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.86, 0.95), fract(s1 * 17.3));
    return bg + starTint * (star1 + star2);
  }
  if (m == 2) {
    // Cyber Horizon: twilight synthwave gradient + glowing infinite perspective floor grid
    float h = dir.y;
    vec3 sky = mix(vec3(0.28, 0.06, 0.32), vec3(0.02, 0.03, 0.12), smoothstep(0.0, 0.65, max(0.0, h)));
    float sunGlow = exp(-length(dir - normalize(vec3(0.0, 0.12, -1.0))) * 4.2);
    sky += vec3(0.95, 0.28, 0.55) * sunGlow * 0.55;

    if (h < -0.02) {
      vec2 floorXZ = dir.xz / max(0.03, -h) * 1.6;
      vec2 g = abs(fract(floorXZ - 0.5) - 0.5);
      float line = 1.0 - smoothstep(0.015, 0.055, min(g.x, g.y));
      float fade = smoothstep(0.02, 0.35, -h) * exp(-length(floorXZ) * 0.09);
      vec3 gridCol = mix(vec3(0.0, 0.85, 1.0), vec3(0.85, 0.2, 0.95), clamp(length(floorXZ) * 0.08, 0.0, 1.0));
      return mix(vec3(0.03, 0.01, 0.07), gridCol, line * fade * 0.85);
    }
    float horizon = exp(-abs(h) * 18.0);
    return sky + vec3(0.45, 0.78, 1.0) * horizon * 0.5;
  }
  if (m == 3) {
    // Liminal Sanctuary: serene luminous dome with soft misty horizon & subtle zen rings
    float h = dir.y;
    vec3 sky = mix(vec3(0.14, 0.19, 0.26), vec3(0.04, 0.06, 0.11), clamp(h * 1.3, 0.0, 1.0));
    vec3 ground = mix(vec3(0.10, 0.12, 0.18), vec3(0.03, 0.04, 0.07), clamp(-h * 1.4, 0.0, 1.0));
    vec3 col = h >= 0.0 ? sky : ground;
    float mist = exp(-abs(h) * 10.0);
    col += vec3(0.24, 0.38, 0.48) * mist * 0.45;
    float ray = pow(max(0.0, sin(atan(dir.z, dir.x) * 4.0 + uTime * 0.15)), 4.0) * exp(-abs(h - 0.25) * 4.0);
    col += vec3(0.18, 0.35, 0.45) * ray * 0.25;
    return col;
  }
  // Mode 4: Black Void with ultra-faint floor ring for spatial grounding
  if (dir.y < -0.15) {
    float r = length(dir.xz / (-dir.y));
    float ring = exp(-abs(r - 1.2) * 18.0) * 0.14;
    return vec3(0.2, 0.45, 0.6) * ring;
  }
  return vec3(0.0);
}

void main() {
  vec3 dir = normalize(vDir);
  vec3 colA = evalEnv(uModeA, dir);
  vec3 colB = evalEnv(uModeB, dir);
  vec3 col = mix(colA, colB, uMix);
  gl_FragColor = vec4(col * uOpacity, uOpacity);
}
`;

export class EnvironmentManager {
  constructor(scene) {
    const geo = new THREE.SphereGeometry(35, 36, 24);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uModeA: { value: 0 },
        uModeB: { value: 0 },
        uMix: { value: 1 },
      },
      vertexShader: ENV_VERTEX,
      fragmentShader: ENV_FRAGMENT,
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      depthWrite: false,
      depthTest: true,
    });
    this.dome = new THREE.Mesh(geo, this.material);
    this.dome.renderOrder = -10;
    this.dome.visible = false;
    scene.add(this.dome);

    this.currentMode = 0;
    this.fromMode = 0;
    this.toMode = 0;
    this.mix = 1.0;
    this.opacity = 0.0;
    this.transitionDuration = 0.5;
  }

  setMode(index) {
    const safe = ((index % ENVIRONMENTS.length) + ENVIRONMENTS.length) % ENVIRONMENTS.length;
    if (safe === this.toMode) return;
    this.fromMode = this.mix > 0.5 ? this.toMode : this.fromMode;
    this.toMode = safe;
    this.currentMode = safe;
    this.mix = 0.0;
  }

  update(dt, camera, settings, time) {
    if (settings.environmentIndex !== this.currentMode) {
      this.setMode(settings.environmentIndex);
    }

    if (camera) {
      this.dome.position.copy(camera.position);
    }

    if (this.mix < 1.0) {
      this.mix = Math.min(1.0, this.mix + dt / this.transitionDuration);
    }

    const targetOpacity = this.toMode === 0 ? 0.0 : 1.0;
    const step = dt / this.transitionDuration;
    if (this.opacity < targetOpacity) this.opacity = Math.min(targetOpacity, this.opacity + step);
    else if (this.opacity > targetOpacity) this.opacity = Math.max(targetOpacity, this.opacity - step);

    this.dome.visible = this.opacity > 0.005;
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uOpacity.value = this.opacity;
    this.material.uniforms.uModeA.value = this.fromMode === 0 ? this.toMode : this.fromMode;
    this.material.uniforms.uModeB.value = this.toMode === 0 ? this.fromMode : this.toMode;
    this.material.uniforms.uMix.value = (this.fromMode === 0 || this.toMode === 0) ? 1.0 : this.mix;
  }
}
