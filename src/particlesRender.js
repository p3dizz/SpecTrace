import * as THREE from 'three';
import { SIM_CONFIG } from './config.js';

const PARTICLE_VERTEX_SHADER = /* glsl */ `
attribute vec2 aUv;
attribute float aTrailIdx;
attribute float aSeed;

uniform sampler2D uPosTex;
uniform sampler2D uVelTex;
uniform sampler2D uTrailTex1;
uniform sampler2D uTrailTex2;
uniform sampler2D uTrailTex3;

uniform float uTime;
uniform float uParticleSize;
uniform float uPixelHeight;
uniform float uColorMode;
uniform float uHalfSize;
uniform float uAudioBass;
uniform float uAudioMid;
uniform float uAudioTreble;
uniform float uAudioReactivity;
uniform vec3 uCamPosLocal;

varying float vScalar;
varying float vTrailAlpha;
varying float vEnergy;

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

void main() {
  vec4 posData;
  if (aTrailIdx < 0.5) {
    posData = texture2D(uPosTex, aUv);
    vTrailAlpha = 1.0;
  } else if (aTrailIdx < 1.5) {
    posData = texture2D(uTrailTex1, aUv);
    vTrailAlpha = 0.52;
  } else if (aTrailIdx < 2.5) {
    posData = texture2D(uTrailTex2, aUv);
    vTrailAlpha = 0.28;
  } else {
    posData = texture2D(uTrailTex3, aUv);
    vTrailAlpha = 0.14;
  }

  vec4 velData = texture2D(uVelTex, aUv);
  vec3 pos = posData.xyz;
  vec3 vel = velData.xyz;
  float density = velData.w;
  float speed = length(vel);
  vEnergy = clamp(speed * 0.45 + density * 0.35, 0.0, 1.0);

  // Compute scalar 0..1 for palette LUT according to active color mode (0..10)
  int mode = int(uColorMode + 0.5);
  float s = 0.5;
  vec3 normP = clamp((pos / max(0.05, uHalfSize)) * 0.5 + 0.5, 0.0, 1.0);

  if (mode == 0) {
    // Flow: speed + directional angle
    float dirMix = dot(normalize(vel + vec3(0.0001)), vec3(0.577, 0.577, 0.577)) * 0.25 + 0.25;
    s = clamp(speed * 0.36 + dirMix, 0.0, 1.0);
  } else if (mode == 1) {
    // Thermal: molten lava driven by density + kinetic heat
    s = clamp(density * 0.72 + speed * 0.28, 0.0, 1.0);
  } else if (mode == 2) {
    // Vortex: radial distance + swirl angle
    float r = length(pos.xz) / max(0.05, uHalfSize);
    float ang = atan(pos.z, pos.x) / 6.283185 + 0.5;
    s = fract(r * 0.55 + ang * 0.35 + speed * 0.15);
  } else if (mode == 3) {
    // Aurora: vertical height + gentle sine waves
    s = clamp(normP.y * 0.75 + 0.25 * sin(pos.x * 7.0 + pos.z * 5.0 + uTime * 0.8), 0.0, 1.0);
  } else if (mode == 4) {
    // Kinetic: instant acceleration / energy bursts
    s = clamp(posData.w * 0.85 + speed * 0.35, 0.0, 1.0);
  } else if (mode == 5) {
    // Spectrum: spatial 3D rainbow sweep
    s = fract(normP.x * 0.38 + normP.y * 0.34 + normP.z * 0.28 + uTime * 0.04);
  } else if (mode == 6) {
    // Bonus: Pressure (core vs shell)
    s = clamp(pow(density, 0.75), 0.0, 1.0);
  } else if (mode == 7) {
    // Bonus: Pulse (audio + concentric wave)
    float r3 = length(pos) / max(0.05, uHalfSize);
    s = fract(r3 * 0.8 - uTime * 0.35 + uAudioBass * uAudioReactivity * 0.45);
  } else if (mode == 8) {
    // Bonus: Prism (view angle + velocity iridescence)
    vec3 vDir = normalize(uCamPosLocal - pos);
    float fres = abs(dot(vDir, normalize(vel + vec3(0.01, 1.0, 0.0))));
    s = clamp(fres * 0.75 + aSeed * 0.25, 0.0, 1.0);
  } else if (mode == 9) {
    // Bonus: Depth (distance from player)
    float d = length(uCamPosLocal - pos);
    s = clamp((d - 0.15) / max(0.4, uHalfSize * 2.2), 0.0, 1.0);
  } else {
    // Bonus: Nebula (organic spatial bands)
    s = fract(sin(pos.x * 5.3 + pos.y * 4.1) * 0.3 + cos(pos.z * 6.2 - uTime * 0.3) * 0.3 + 0.5);
  }

  vScalar = clamp(s, 0.01, 0.99);

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float audioSize = 1.0 + uAudioReactivity * uAudioTreble * 0.35;
  float trailScale = aTrailIdx < 0.5 ? 1.0 : mix(0.85, 0.5, aTrailIdx / 3.0);
  float baseWorldSize = 0.014 * uParticleSize * audioSize * trailScale;
  float dist = max(0.12, -mvPosition.z);
  gl_PointSize = clamp((baseWorldSize * uPixelHeight) / dist, 1.5, 42.0);
}
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uPaletteA;
uniform sampler2D uPaletteB;
uniform float uPaletteMix;
uniform float uHueShift;
uniform float uSaturation;
uniform float uBrightness;
uniform float uGlowIntensity;
uniform float uSpriteShape;

varying float vScalar;
varying float vTrailAlpha;
varying float vEnergy;

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float shapeMask = 0.0;
  int sp = int(uSpriteShape + 0.5);

  if (sp == 0) {
    // Soft glowing circle
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    shapeMask = exp(-r2 * 3.1) * (1.0 - r2 * 0.45);
  } else if (sp == 1) {
    // Crisp circle
    float r = length(p);
    if (r > 1.0) discard;
    shapeMask = 1.0 - smoothstep(0.72, 1.0, r);
  } else if (sp == 2) {
    // 4-point star sparkle
    float r = length(p);
    if (r > 1.0) discard;
    float crossArm = max(exp(-abs(p.x) * 7.5) * (1.0 - abs(p.y)), exp(-abs(p.y) * 7.5) * (1.0 - abs(p.x)));
    float core = exp(-r * r * 6.0);
    shapeMask = clamp(core * 0.85 + crossArm * 0.75, 0.0, 1.0);
  } else {
    // Soft rounded square
    float d = max(abs(p.x), abs(p.y));
    if (d > 1.0) discard;
    shapeMask = 1.0 - smoothstep(0.62, 1.0, d);
  }

  vec3 colA = texture2D(uPaletteA, vec2(vScalar, 0.5)).rgb;
  vec3 colB = texture2D(uPaletteB, vec2(vScalar, 0.5)).rgb;
  vec3 col = mix(colA, colB, uPaletteMix);

  if (abs(uHueShift) > 0.001 || abs(uSaturation - 1.0) > 0.001) {
    vec3 hsv = rgb2hsv(col);
    hsv.x = fract(hsv.x + uHueShift);
    hsv.y = clamp(hsv.y * uSaturation, 0.0, 1.0);
    col = hsv2rgb(hsv);
  }

  float energyGlow = 1.0 + vEnergy * 0.45 * uGlowIntensity;
  col *= uBrightness * energyGlow;

  float alpha = shapeMask * vTrailAlpha * clamp(0.65 + 0.35 * uGlowIntensity, 0.2, 1.2);
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

export class ParticlesRenderer {
  constructor(sim, parentGroup) {
    this.sim = sim;
    this.maxCount = sim.maxCount;
    this.activeCount = sim.activeCount;
    const totalVertices = this.maxCount * SIM_CONFIG.trailFrames;

    const positions = new Float32Array(totalVertices * 3);
    const uvs = new Float32Array(totalVertices * 2);
    const trailIdx = new Float32Array(totalVertices);
    const seeds = new Float32Array(totalVertices);

    // Order vertices by trail layer: first 0..maxCount-1 are heads (trailIdx = 0),
    // then tails 1, 2, 3 so setDrawRange(0, activeCount) vs (0, activeCount * 4) works cleanly
    // Wait: if we interleave per particle: [p0_t0, p0_t1, p0_t2, p0_t3, p1_t0, ...]
    // then setDrawRange(0, activeCount * 4) works for trails, OR if we put heads first [0..maxCount-1],
    // trails wouldn't match activeCount when activeCount < maxCount unless we interleave!
    // Actually: if trails are ON, we draw activeCount * 4 interleaved; if trails are OFF, we can either
    // skip tail fragments via uniform or draw a separate non-trail index? Wait: even simpler!
    // Interleave? If interleaved, without trails we'd still vertex-process tails unless skipped.
    // Even better: use an IndexBuffer (Uint32Array or Uint16Array? maxCount*4 = 43904 < 65535 -> Uint16Array works!!)!
    // With indexBuffer: indices[0 .. maxCount-1] are all heads! indices[maxCount .. maxCount*4-1] are tails for particles [0..maxCount-1]!
    // Wait: if activeCount < maxCount, we just update index count or draw all activeCount heads then activeCount*3 tails!
    // Even simpler: keep non-indexed interleaved per-particle AND only pack heads in [0..maxCount-1] when trails OFF? No, in interleaved:
    // If we use a single Uint16Array index buffer where we rebuild draw order ONLY when activeCount or trailsEnabled changes (rarely!):
    // indices[0..activeCount-1] = head vertices 0..activeCount-1;
    // if trails: indices[activeCount..activeCount*4-1] = tail vertices!
    // That gives 100% exact vertex count, ZERO wasted vertex shader invocations when trails are off, and works for any activeCount!
    let ptr = 0;
    for (let t = 0; t < SIM_CONFIG.trailFrames; t++) {
      for (let y = 0; y < sim.texHeight; y++) {
        for (let x = 0; x < sim.texWidth; x++) {
          const vIdx = ptr++;
          uvs[vIdx * 2] = (x + 0.5) / sim.texWidth;
          uvs[vIdx * 2 + 1] = (y + 0.5) / sim.texHeight;
          trailIdx[vIdx] = t;
          seeds[vIdx] = Math.random();
        }
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aUv', new THREE.BufferAttribute(uvs, 2));
    geometry.setAttribute('aTrailIdx', new THREE.BufferAttribute(trailIdx, 1));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

    // Pre-allocate index buffer (max 43,904 < 65,535 -> Uint16Array fits!)
    this.indices = new Uint16Array(totalVertices);
    geometry.setIndex(new THREE.BufferAttribute(this.indices, 1));

    // Default fallback 1D rainbow palette texture until Stage 8 wires palettes.js
    const defaultPal = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      const c = new THREE.Color().setHSL(0.55 + t * 0.35, 0.9, 0.58);
      defaultPal[i * 4] = Math.round(c.r * 255);
      defaultPal[i * 4 + 1] = Math.round(c.g * 255);
      defaultPal[i * 4 + 2] = Math.round(c.b * 255);
      defaultPal[i * 4 + 3] = 255;
    }
    this.defaultPaletteTex = new THREE.DataTexture(defaultPal, 256, 1, THREE.RGBAFormat);
    this.defaultPaletteTex.minFilter = THREE.LinearFilter;
    this.defaultPaletteTex.magFilter = THREE.LinearFilter;
    this.defaultPaletteTex.needsUpdate = true;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uPosTex: { value: sim.getPositionTexture() },
        uVelTex: { value: sim.getVelocityTexture() },
        uTrailTex1: { value: sim.getTrailTexture(1) },
        uTrailTex2: { value: sim.getTrailTexture(2) },
        uTrailTex3: { value: sim.getTrailTexture(3) },
        uTime: { value: 0 },
        uParticleSize: { value: 1.0 },
        uPixelHeight: { value: 900 },
        uColorMode: { value: 0 },
        uHalfSize: { value: 0.26 },
        uAudioBass: { value: 0 },
        uAudioMid: { value: 0 },
        uAudioTreble: { value: 0 },
        uAudioReactivity: { value: 0.6 },
        uCamPosLocal: { value: new THREE.Vector3() },
        uPaletteA: { value: this.defaultPaletteTex },
        uPaletteB: { value: this.defaultPaletteTex },
        uPaletteMix: { value: 0 },
        uHueShift: { value: 0 },
        uSaturation: { value: 1.0 },
        uBrightness: { value: 1.0 },
        uGlowIntensity: { value: 1.0 },
        uSpriteShape: { value: 0 },
      },
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    parentGroup.add(this.points);

    this._lastCount = -1;
    this._lastTrails = null;
    this._rebuildIndexBuffer(this.activeCount, false);
  }

  _rebuildIndexBuffer(activeCount, trailsEnabled) {
    if (this._lastCount === activeCount && this._lastTrails === trailsEnabled) return;
    this._lastCount = activeCount;
    this._lastTrails = trailsEnabled;

    let ptr = 0;
    if (trailsEnabled) {
      // Draw tails first (back to front) then heads
      for (let t = 3; t >= 1; t--) {
        const base = t * this.maxCount;
        for (let i = 0; i < activeCount; i++) {
          this.indices[ptr++] = base + i;
        }
      }
    }
    for (let i = 0; i < activeCount; i++) {
      this.indices[ptr++] = i;
    }

    const indexAttr = this.points.geometry.getIndex();
    indexAttr.needsUpdate = true;
    this.points.geometry.setDrawRange(0, ptr);
  }

  update(settings, camera, container, renderer, audioData, time, paletteState) {
    this._rebuildIndexBuffer(this.sim.activeCount, Boolean(settings.trailsEnabled));

    const u = this.material.uniforms;
    u.uPosTex.value = this.sim.getPositionTexture();
    u.uVelTex.value = this.sim.getVelocityTexture();
    if (settings.trailsEnabled) {
      u.uTrailTex1.value = this.sim.getTrailTexture(1);
      u.uTrailTex2.value = this.sim.getTrailTexture(2);
      u.uTrailTex3.value = this.sim.getTrailTexture(3);
    }

    u.uTime.value = time;
    u.uParticleSize.value = settings.particleSize;
    u.uColorMode.value = settings.colorModeIndex;
    u.uHalfSize.value = container.size * 0.5;
    u.uAudioBass.value = audioData.bass;
    u.uAudioMid.value = audioData.mid;
    u.uAudioTreble.value = audioData.treble;
    u.uAudioReactivity.value = settings.audioReactivity;

    u.uHueShift.value = settings.hueShift;
    u.uSaturation.value = settings.saturation;
    u.uBrightness.value = settings.brightness;
    u.uGlowIntensity.value = settings.glowIntensity;
    u.uSpriteShape.value = settings.spriteShape;

    if (paletteState) {
      u.uPaletteA.value = paletteState.texA;
      u.uPaletteB.value = paletteState.texB;
      u.uPaletteMix.value = paletteState.mix;
    }

    const sizeVec = renderer.getDrawingBufferSize(_tmpV2);
    u.uPixelHeight.value = Math.max(400, sizeVec.y);

    if (camera) {
      u.uCamPosLocal.value.copy(camera.position).applyMatrix4(container.invMatrix);
    }
  }
}

const _tmpV2 = new THREE.Vector2();
