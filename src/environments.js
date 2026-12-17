import * as THREE from 'three';

export const ENVIRONMENTS = [
  { id: 'passthrough', name: 'Смешанная (MR)' },
  { id: 'space', name: 'Космос' },
  { id: 'liminal', name: 'Liminal' },
  { id: 'void', name: 'Чёрная пустота' },
];

const ENV_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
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
    // Outer Space: deep indigo cosmos + subtle nebula band + crisp stars
    float y = dir.y * 0.5 + 0.5;
    vec3 bg = mix(vec3(0.015, 0.012, 0.045), vec3(0.005, 0.015, 0.055), y);
    float band = exp(-abs(dir.y * 1.8 + dir.x * 0.7) * 3.5);
    float neb = sin(dir.x * 6.0 + dir.z * 4.0) * cos(dir.y * 5.0 - dir.z * 3.0) * 0.5 + 0.5;
    bg += mix(vec3(0.08, 0.02, 0.18), vec3(0.02, 0.14, 0.24), neb) * band * 0.55;

    // Multi-layer starfield
    vec3 cell1 = floor(dir * 130.0);
    float s1 = hash31(cell1);
    float star1 = smoothstep(0.992, 0.999, s1) * (0.65 + 0.35 * sin(uTime * 2.0 + s1 * 40.0));
    vec3 cell2 = floor(dir * 230.0);
    float s2 = hash31(cell2);
    float star2 = smoothstep(0.995, 0.9995, s2) * 0.6;
    return bg + vec3(0.85, 0.93, 1.0) * (star1 + star2);
  }
  if (m == 2) {
    // Liminal: calm minimalist architectural horizon
    float h = dir.y;
    vec3 sky = mix(vec3(0.18, 0.21, 0.28), vec3(0.08, 0.10, 0.16), clamp(h, 0.0, 1.0));
    vec3 ground = mix(vec3(0.14, 0.15, 0.20), vec3(0.06, 0.07, 0.10), clamp(-h, 0.0, 1.0));
    vec3 col = h >= 0.0 ? sky : ground;
    float horizonGlow = exp(-abs(h) * 14.0);
    col += vec3(0.32, 0.38, 0.48) * horizonGlow * 0.45;
    return col;
  }
  // Mode 3: Black Void
  return vec3(0.0, 0.0, 0.0);
}

void main() {
  vec3 dir = normalize(vDir);
  vec3 colA = evalEnv(uModeA, dir);
  vec3 colB = evalEnv(uModeB, dir);
  vec3 col = mix(colA, colB, uMix);
  gl_FragColor = vec4(col, uOpacity);
}
`;

export class EnvironmentManager {
  constructor(scene) {
    const geo = new THREE.SphereGeometry(35, 32, 24);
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

    // Smoothly fade opacity in/out relative to passthrough (mode 0)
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
