import * as THREE from 'three';

export const ENVIRONMENTS = [
  { id: 'passthrough', name: 'Смешанная (MR)' },
  { id: 'space', name: 'Астрал Космос' },
  { id: 'horizon', name: 'Кибер-горизонт' },
  { id: 'liminal', name: 'Зал Авроры' },
  { id: 'void', name: 'Чёрная пустота' },
  { id: 'room', name: 'Своя комната' },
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
  if (m == 1 || m == 5) {
    // Astral Cosmos (also serves as night sky outside Своя комната window)
    float y = dir.y * 0.5 + 0.5;
    vec3 bg = mix(vec3(0.012, 0.008, 0.038), vec3(0.004, 0.012, 0.048), y);
    float band = exp(-abs(dir.y * 1.7 + dir.x * 0.65 - 0.15 * sin(dir.z * 3.0)) * 3.2);
    float neb = sin(dir.x * 6.0 + dir.z * 4.0 + uTime * 0.08) * cos(dir.y * 5.0 - dir.z * 3.0) * 0.5 + 0.5;
    bg += mix(vec3(0.16, 0.04, 0.34), vec3(0.03, 0.24, 0.38), neb) * band * 0.65;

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
    // Cyber Horizon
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
    // Liminal Sanctuary
    float h = dir.y;
    vec3 sky = mix(vec3(0.14, 0.19, 0.26), vec3(0.04, 0.06, 0.11), clamp(h * 1.3, 0.0, 1.0));
    vec3 ground = mix(vec3(0.10, 0.12, 0.18), vec3(0.03, 0.04, 0.07), clamp(-h * 1.4, 0.0, 1.0));
    vec3 col = h >= 0.0 ? sky : ground;
    float mist = exp(-abs(h) * 10.0);
    col += vec3(0.24, 0.38, 0.48) * mist * 0.45;
    float ray = pow(max(0.0001, sin(atan(dir.z, dir.x) * 4.0 + uTime * 0.15)), 4.0) * exp(-abs(h - 0.25) * 4.0);
    col += vec3(0.18, 0.35, 0.45) * ray * 0.25;
    return col;
  }
  // Mode 4: Black Void with ultra-faint floor ring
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
  gl_FragColor = vec4(col, uOpacity);
}
`;

// Procedural cozy wooden floor & warm lamp pool shader
const FLOOR_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FLOOR_FRAGMENT = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;

void main() {
  vec2 p = vUv * vec2(10.0, 24.0);
  float plank = floor(p.x);
  float plankEdge = smoothstep(0.0, 0.04, fract(p.x)) * (1.0 - smoothstep(0.96, 1.0, fract(p.x)));
  float seamY = smoothstep(0.0, 0.02, fract(p.y + plank * 0.37));
  float grain = sin(p.y * 8.0 + sin(p.x * 20.0 + plank) * 2.0) * 0.5 + 0.5;
  vec3 wood = mix(vec3(0.09, 0.06, 0.045), vec3(0.14, 0.09, 0.065), grain) * plankEdge * (0.85 + 0.15 * seamY);

  // Soft warm ambient glow from corner lamp & center rug shadow
  vec2 centered = (vUv - 0.5) * 4.6;
  float rugDist = max(abs(centered.x) - 0.95, abs(centered.y) - 0.75);
  float rugMask = 1.0 - smoothstep(-0.04, 0.04, rugDist);
  vec3 rugCol = vec3(0.12, 0.14, 0.21) + 0.015 * sin(centered.x * 35.0) * sin(centered.y * 35.0);

  vec3 base = mix(wood, rugCol, rugMask);
  float lampPool = exp(-length(centered - vec2(1.65, -1.65)) * 0.9) * 0.26;
  float winLight = exp(-length(centered - vec2(0.0, -1.9)) * 0.75) * 0.16;
  vec3 col = base + vec3(1.0, 0.68, 0.38) * lampPool + vec3(0.35, 0.65, 0.95) * winLight;
  gl_FragColor = vec4(col, uOpacity);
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
      blending: THREE.NormalBlending,
      depthWrite: false,
      depthTest: true,
    });
    this.dome = new THREE.Mesh(geo, this.material);
    this.dome.renderOrder = -10;
    this.dome.visible = false;
    scene.add(this.dome);

    this.roomGroup = this._buildCozyRoom();
    this.roomGroup.visible = false;
    scene.add(this.roomGroup);

    this.currentMode = 0;
    this.fromMode = 0;
    this.toMode = 0;
    this.mix = 1.0;
    this.opacity = 0.0;
    this.roomOpacity = 0.0;
    this.transitionDuration = 0.5;
  }

  _buildCozyRoom() {
    const g = new THREE.Group();
    const W = 4.6;
    const H = 2.75;
    const D = 4.6;
    this._roomMaterials = [];

    const makeMat = (color, opts = {}) => {
      const m = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 1,
        ...opts,
      });
      this._roomMaterials.push(m);
      return m;
    };

    // Floor with wood planks + center rug shader
    this._floorMat = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 1 } },
      vertexShader: FLOOR_VERTEX,
      fragmentShader: FLOOR_FRAGMENT,
      transparent: true,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), this._floorMat);
    floor.rotation.x = -Math.PI * 0.5;
    g.add(floor);

    // Ceiling
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), makeMat(0x0d101c));
    ceil.rotation.x = Math.PI * 0.5;
    ceil.position.y = H;
    g.add(ceil);

    // Back wall (+z), Left wall (-x), Right wall (+x)
    const wallMat = makeMat(0x161b2c);
    const sideWallMat = makeMat(0x131726);

    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wallMat);
    backWall.position.set(0, H * 0.5, D * 0.5);
    backWall.rotation.y = Math.PI;
    g.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(D, H), sideWallMat);
    leftWall.position.set(-W * 0.5, H * 0.5, 0);
    leftWall.rotation.y = Math.PI * 0.5;
    g.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(D, H), sideWallMat);
    rightWall.position.set(W * 0.5, H * 0.5, 0);
    rightWall.rotation.y = -Math.PI * 0.5;
    g.add(rightWall);

    // Front wall (-z) with large panoramic night window cutout (top, bottom, left/right pillars)
    const frontZ = -D * 0.5;
    const winW = 2.8;
    const winH = 1.75;
    const winCenterY = 1.45;
    const pillarW = (W - winW) * 0.5;

    const pillarL = new THREE.Mesh(new THREE.PlaneGeometry(pillarW, H), wallMat);
    pillarL.position.set(-W * 0.5 + pillarW * 0.5, H * 0.5, frontZ);
    g.add(pillarL);

    const pillarR = new THREE.Mesh(new THREE.PlaneGeometry(pillarW, H), wallMat);
    pillarR.position.set(W * 0.5 - pillarW * 0.5, H * 0.5, frontZ);
    g.add(pillarR);

    const bottomH = winCenterY - winH * 0.5;
    const wallBottom = new THREE.Mesh(new THREE.PlaneGeometry(winW, bottomH), wallMat);
    wallBottom.position.set(0, bottomH * 0.5, frontZ);
    g.add(wallBottom);

    const topH = H - (winCenterY + winH * 0.5);
    const wallTop = new THREE.Mesh(new THREE.PlaneGeometry(winW, topH), wallMat);
    wallTop.position.set(0, H - topH * 0.5, frontZ);
    g.add(wallTop);

    // Window frame & subtle glass tint
    const frameMat = makeMat(0x28324d);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(winW + 0.08, 0.04, 0.14), frameMat);
    sill.position.set(0, bottomH, frontZ + 0.04);
    g.add(sill);

    const glassMat = makeMat(0x6ae2ff, { opacity: 0.04 });
    glassMat._baseOpacity = 0.04;
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), glassMat);
    glass.position.set(0, winCenterY, frontZ);
    g.add(glass);

    // Ceiling indirect cove LED strips (cyan & violet zen glow)
    const ledCyan = makeMat(0x55d8ff, { opacity: 0.75 });
    ledCyan._baseOpacity = 0.75;
    const ledFront = new THREE.Mesh(new THREE.BoxGeometry(W - 0.15, 0.02, 0.025), ledCyan);
    ledFront.position.set(0, H - 0.04, frontZ + 0.04);
    g.add(ledFront);

    const ledBack = new THREE.Mesh(new THREE.BoxGeometry(W - 0.15, 0.02, 0.025), ledCyan);
    ledBack.position.set(0, H - 0.04, D * 0.5 - 0.04);
    g.add(ledBack);

    const ledViolet = makeMat(0xb06eff, { opacity: 0.65 });
    ledViolet._baseOpacity = 0.65;
    const ledLeft = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.02, D - 0.15), ledViolet);
    ledLeft.position.set(-W * 0.5 + 0.04, H - 0.04, 0);
    g.add(ledLeft);

    const ledRight = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.02, D - 0.15), ledViolet);
    ledRight.position.set(W * 0.5 - 0.04, H - 0.04, 0);
    g.add(ledRight);

    // Cozy corner floor lamp (front-right corner)
    const standMat = makeMat(0x2a2f42);
    const lampPole = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 1.55, 10), standMat);
    lampPole.position.set(1.75, 0.775, -1.75);
    g.add(lampPole);

    const shadeMat = makeMat(0xffc98b, { opacity: 0.92 });
    shadeMat._baseOpacity = 0.92;
    const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.24, 16), shadeMat);
    lampShade.position.set(1.75, 1.58, -1.75);
    g.add(lampShade);

    // Minimalist low lounge sofa along left wall
    const sofaMat = makeMat(0x20273d);
    const sofaBase = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.34, 1.85), sofaMat);
    sofaBase.position.set(-W * 0.5 + 0.45, 0.17, 0.2);
    g.add(sofaBase);

    const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.46, 1.85), sofaMat);
    sofaBack.position.set(-W * 0.5 + 0.14, 0.48, 0.2);
    g.add(sofaBack);

    // Minimalist floating shelf on right wall with small glowing crystal accent
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 1.15), makeMat(0x2b221e));
    shelf.position.set(W * 0.5 - 0.14, 1.35, -0.3);
    g.add(shelf);

    const crystalMat = makeMat(0x7af0ff, { opacity: 0.85 });
    crystalMat._baseOpacity = 0.85;
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), crystalMat);
    crystal.position.set(W * 0.5 - 0.14, 1.44, -0.45);
    g.add(crystal);

    return g;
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
      // Keep room horizontally centered on player's starting XZ while keeping floor at y=0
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

    // Smooth fade for 3D cozy room ("Своя комната", index 5)
    const targetRoomOpacity = this.toMode === 5 ? 1.0 : 0.0;
    if (this.roomOpacity === 0 && targetRoomOpacity > 0 && camera) {
      this.roomGroup.position.set(camera.position.x, 0, camera.position.z);
    }
    if (this.roomOpacity < targetRoomOpacity) this.roomOpacity = Math.min(targetRoomOpacity, this.roomOpacity + step);
    else if (this.roomOpacity > targetRoomOpacity) this.roomOpacity = Math.max(targetRoomOpacity, this.roomOpacity - step);

    this.roomGroup.visible = this.roomOpacity > 0.005;
    if (this.roomGroup.visible) {
      this._floorMat.uniforms.uOpacity.value = this.roomOpacity;
      for (let i = 0; i < this._roomMaterials.length; i++) {
        const mat = this._roomMaterials[i];
        mat.opacity = (mat._baseOpacity ?? 1.0) * this.roomOpacity;
      }
    }
  }
}
