import * as THREE from 'three';
import { GPUComputationRenderer } from 'three/addons/misc/GPUComputationRenderer.js';
import { DENSITY_GRID, MANUAL_PARTICLE_TIER_OVERRIDE, PARTICLE_TIERS, SIM_CONFIG } from './config.js';

const POS_FRAGMENT_SHADER = /* glsl */ `
uniform float uDt;
uniform float uHalfSize;
uniform float uResetCube;
uniform sampler2D uInitialPosTex;

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 posData = texture2D(texturePosition, uv);
  vec4 velData = texture2D(textureVelocity, uv);

  if (uResetCube > 0.5) {
    vec4 initPos = texture2D(uInitialPosTex, uv);
    gl_FragColor = vec4(initPos.xyz * uHalfSize, posData.w);
    return;
  }

  vec3 pos = posData.xyz;
  vec3 vel = velData.xyz;

  // NaN / Inf guard
  if (any(isnan(pos)) || any(isinf(pos))) {
    pos = texture2D(uInitialPosTex, uv).xyz * uHalfSize;
  }
  if (any(isnan(vel)) || any(isinf(vel))) {
    vel = vec3(0.0);
  }

  pos += vel * uDt;

  // Soft clamp inside container bounds
  float limit = max(0.05, uHalfSize - ${SIM_CONFIG.wallMargin.toFixed(4)});
  pos = clamp(pos, vec3(-limit), vec3(limit));

  // w stores normalized color/energy accumulator for visual richness
  float energy = clamp(length(vel) * 0.45, 0.0, 1.0);
  gl_FragColor = vec4(pos, mix(posData.w, energy, 0.15));
}
`;

const VEL_FRAGMENT_SHADER = /* glsl */ `
uniform float uDt;
uniform float uTime;
uniform float uHalfSize;
uniform float uResetCube;

// Density grid atlas
uniform sampler2D uDensityAtlas;
uniform float uGridSize;
uniform float uTilesX;
uniform float uTilesY;

// Physics settings
uniform float uCohesion;
uniform float uAmbient;
uniform float uDamping;
uniform float uOrbSwirl;
uniform float uOrbVolume;
uniform float uSculptMode;
uniform float uGravityEnabled;
uniform float uGravityStrength;
uniform vec3 uLocalDown;

// Hands & joints (50 joints: 0..24 left, 25..49 right)
uniform vec4 uJointPosRad[50];
uniform vec3 uJointVel[50];
uniform float uHandFollowEnabled;
uniform float uHandFollowStrength;
uniform float uHandFollowRadius;
uniform float uHandFollowAtten[2];
uniform float uHandRadius;

// Fist & burst (left = 0, right = 1)
uniform vec3 uPalmPos[2];
uniform float uFistValue[2];
uniform float uFistPullForce;
uniform float uBurstImpulse[2];
uniform float uBurstForce;
uniform float uHandStrength[2];

// Container inertia (snowglobe shake)
uniform vec3 uContainerAccel;
uniform vec3 uContainerAngVel;
uniform float uSnowglobeInertia;

// Shapes
uniform sampler2D uShapeTargetTex;
uniform float uShapeActive;
uniform float uShapeHoldStrength;
uniform float uShapeScale;
uniform float uShapeBreath;
uniform float uShapeShatter; // 0 = intact, 1 = shattered

// Audio reactivity
uniform float uAudioBass;
uniform float uAudioMid;
uniform float uAudioTreble;
uniform float uAudioReactivity;

// 3D Simplex-like fast hash noise & curl noise
vec3 hash33(vec3 p) {
  p = vec3(
    dot(p, vec3(127.1, 311.7, 74.7)),
    dot(p, vec3(269.5, 183.3, 246.1)),
    dot(p, vec3(113.5, 271.9, 124.6))
  );
  return fract(sin(p) * 43758.5453123) * 2.0 - 1.0;
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(dot(hash33(i + vec3(0,0,0)), f - vec3(0,0,0)), dot(hash33(i + vec3(1,0,0)), f - vec3(1,0,0)), u.x),
      mix(dot(hash33(i + vec3(0,1,0)), f - vec3(0,1,0)), dot(hash33(i + vec3(1,1,0)), f - vec3(1,1,0)), u.x),
      u.y
    ),
    mix(
      mix(dot(hash33(i + vec3(0,0,1)), f - vec3(0,0,1)), dot(hash33(i + vec3(1,0,1)), f - vec3(1,0,1)), u.x),
      mix(dot(hash33(i + vec3(0,1,1)), f - vec3(0,1,1)), dot(hash33(i + vec3(1,1,1)), f - vec3(1,1,1)), u.x),
      u.y
    ),
    u.z
  );
}

vec3 curlNoise(vec3 p) {
  const float e = 0.12;
  float nx1 = noise3(p + vec3(0.0, e, 0.0));
  float nx2 = noise3(p - vec3(0.0, e, 0.0));
  float ny1 = noise3(p + vec3(0.0, 0.0, e));
  float ny2 = noise3(p - vec3(0.0, 0.0, e));
  float nz1 = noise3(p + vec3(e, 0.0, 0.0));
  float nz2 = noise3(p - vec3(e, 0.0, 0.0));
  return vec3(
    (nx1 - nx2) - (ny1 - ny2),
    (ny1 - ny2) - (nz1 - nz2),
    (nz1 - nz2) - (nx1 - nx2)
  ) / (2.0 * e);
}

float sampleGridVoxel(vec3 cell) {
  vec3 c = clamp(cell, vec3(0.0), vec3(uGridSize - 1.0));
  float tileX = mod(c.z, uTilesX);
  float tileY = floor(c.z / uTilesX);
  vec2 atlasPixel = vec2(tileX * uGridSize + c.x + 0.5, tileY * uGridSize + c.y + 0.5);
  vec2 atlasUv = atlasPixel / vec2(uTilesX * uGridSize, uTilesY * uGridSize);
  return texture2D(uDensityAtlas, atlasUv).r;
}

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec3 pos = texture2D(texturePosition, uv).xyz;
  vec4 velData = texture2D(textureVelocity, uv);
  vec3 vel = velData.xyz;

  if (uResetCube > 0.5) {
    gl_FragColor = vec4(0.0);
    return;
  }

  if (any(isnan(pos)) || any(isinf(pos))) pos = vec3(0.0);
  if (any(isnan(vel)) || any(isinf(vel))) vel = vec3(0.0);

  vec3 force = vec3(0.0);

  // 1. Density grid cohesion & internal pressure
  vec3 normPos = clamp((pos / max(0.05, uHalfSize)) * 0.5 + 0.5, 0.0, 0.999);
  vec3 gridCoord = floor(normPos * uGridSize);
  float rhoC = sampleGridVoxel(gridCoord);
  float gx = sampleGridVoxel(gridCoord + vec3(1.0, 0.0, 0.0)) - sampleGridVoxel(gridCoord - vec3(1.0, 0.0, 0.0));
  float gy = sampleGridVoxel(gridCoord + vec3(0.0, 1.0, 0.0)) - sampleGridVoxel(gridCoord - vec3(0.0, 1.0, 0.0));
  float gz = sampleGridVoxel(gridCoord + vec3(0.0, 0.0, 1.0)) - sampleGridVoxel(gridCoord - vec3(0.0, 0.0, 1.0));
  vec3 gradRho = vec3(gx, gy, gz);

  float effCohesion = mix(uCohesion, min(1.5, uCohesion * 1.65 + 0.45), uSculptMode);
  // Attract toward moderate density, repel when overly compressed -> soft clay / voluminous orb
  float pressureThreshold = mix(0.65, 0.95, uSculptMode);
  float pressureFactor = clamp((rhoC - pressureThreshold) * 2.2, -1.0, 1.4);
  float cohesionWeight = (1.0 - pressureFactor) * effCohesion * 1.45;
  force += gradRho * cohesionWeight;

  // 2. Ambient curl noise + audio pulse
  float audioBoost = 1.0 + uAudioReactivity * (uAudioBass * 1.4 + uAudioMid * 0.7);
  float effAmbient = uAmbient * mix(1.0, 0.12, uSculptMode) * audioBoost;
  if (effAmbient > 0.005) {
    vec3 noiseCoord = pos * 3.4 + vec3(uTime * 0.22, -uTime * 0.17, uTime * 0.19);
    force += curlNoise(noiseCoord) * (effAmbient * 0.42);
  }

  // Subtle audio radial micro-pulse
  if (uAudioReactivity > 0.01 && uAudioBass > 0.15) {
    float rLen = length(pos) + 0.001;
    force += (pos / rLen) * (uAudioBass * uAudioReactivity * 0.22 * sin(uTime * 6.0 - rLen * 12.0));
  }

  // 3. Optional gravity
  if (uGravityEnabled > 0.5) {
    force += uLocalDown * (uGravityStrength * 1.8);
  }

  // 4. Container inertia (snowglobe shake)
  force -= uContainerAccel * uSnowglobeInertia;
  force -= cross(uContainerAngVel, pos) * (1.4 * uSnowglobeInertia);

  // 5. Hand joints: collision repulsion + viscous hand follow
  float followRadius = max(0.04, uHandFollowRadius);
  for (int i = 0; i < 50; i++) {
    vec4 jr = uJointPosRad[i];
    if (jr.w <= 0.0005) continue;

    vec3 diff = pos - jr.xyz;
    float distSq = dot(diff, diff);
    float hitRad = jr.w + 0.018;

    // Physical joint repulsion
    if (distSq < hitRad * hitRad && distSq > 1e-7) {
      float d = sqrt(distSq);
      float pen = (hitRad - d) / hitRad;
      vec3 n = diff / d;
      force += n * (pen * 14.0);
      vel += n * max(0.0, dot(uJointVel[i] - vel, n)) * (0.45 * pen);
    }

    // Hand follow (drag / entrainment)
    if (uHandFollowEnabled > 0.5 && distSq < followRadius * followRadius) {
      float handIdx = i < 25 ? 0.0 : 1.0;
      float atten = i < 25 ? uHandFollowAtten[0] : uHandFollowAtten[1];
      float d = sqrt(distSq);
      float falloff = 1.0 - smoothstep(0.0, followRadius, d);
      float followGain = uHandFollowStrength * atten * falloff * 5.2;
      force += (uJointVel[i] - vel * 0.35) * followGain;
    }
  }

  // 6. Fist attraction & rapid-open burst (independent per hand)
  float pullRange = max(0.15, uHandRadius * 2.6);
  for (int h = 0; h < 2; h++) {
    if (uHandStrength[h] <= 0.01) continue;

    vec3 toPalm = uPalmPos[h] - pos;
    float dist = length(toPalm) + 1e-5;
    vec3 dir = toPalm / dist;

    // Fist pull into a soft, voluminous ball of radius ~uOrbVolume
    if (uFistValue[h] > 0.04) {
      float fistFactor = pow(uFistValue[h], 1.15) * uHandStrength[h];
      float rangeMask = 1.0 - smoothstep(pullRange * 0.45, pullRange * 1.4, dist);
      float coreR = max(0.025, uOrbVolume);

      if (dist > coreR) {
        // Smooth inward pull with orbital swirl for lush phantom feel
        float pullMag = uFistPullForce * fistFactor * (2.6 + 3.4 * rangeMask);
        force += dir * pullMag;
        // Gentle tangent swirl inside the palm ball
        vec3 swirl = normalize(cross(dir, vec3(0.0, 1.0, 0.25)) + vec3(0.001));
        force += swirl * (fistFactor * uOrbSwirl * rangeMask);
      } else {
        // Soft internal cushion so particles form a warm volumetric orb, not a point
        float outPush = (coreR - dist) / coreR;
        force -= dir * (outPush * 4.5 * fistFactor);
      }
    }

    // Burst on rapid fist opening
    if (uBurstImpulse[h] > 0.01) {
      float burstMask = 1.0 - smoothstep(0.05, pullRange * 1.15, dist);
      vec3 outDir = -dir;
      vel += outDir * (uBurstImpulse[h] * uBurstForce * (1.8 + 2.4 * burstMask));
    }
  }

  // 7. Shape target spring (with gentle breathing pulse)
  if (uShapeActive > 0.5) {
    float intactMask = 1.0 - smoothstep(0.0, 1.0, uShapeShatter);
    if (intactMask > 0.01) {
      float breath = 1.0 + sin(uTime * 1.6) * (0.04 * uShapeBreath);
      vec3 targetLocal = texture2D(uShapeTargetTex, uv).xyz * (uHalfSize * uShapeScale * breath);
      vec3 toTarget = targetLocal - pos;
      float springK = mix(2.5, 16.0, uShapeHoldStrength) * intactMask;
      force += toTarget * springK - vel * (1.4 * uShapeHoldStrength * intactMask);
    }
  }

  // Integrate velocity
  vel += force * uDt;

  // Damping (Sculpt mode holds shape like clay)
  float baseDamp = mix(0.45, 3.4, clamp(uDamping, 0.0, 1.0));
  float dampRate = mix(baseDamp, 5.8, uSculptMode);
  vel *= exp(-dampRate * uDt);

  // Soft container walls with bounce
  float limit = max(0.05, uHalfSize - ${SIM_CONFIG.wallMargin.toFixed(4)});
  float restitution = ${SIM_CONFIG.wallRestitution.toFixed(2)};
  if (pos.x < -limit && vel.x < 0.0) vel.x = -vel.x * restitution;
  if (pos.x >  limit && vel.x > 0.0) vel.x = -vel.x * restitution;
  if (pos.y < -limit && vel.y < 0.0) vel.y = -vel.y * restitution;
  if (pos.y >  limit && vel.y > 0.0) vel.y = -vel.y * restitution;
  if (pos.z < -limit && vel.z < 0.0) vel.z = -vel.z * restitution;
  if (pos.z >  limit && vel.z > 0.0) vel.z = -vel.z * restitution;

  // Clamp speed
  float speed = length(vel);
  float maxSpd = ${SIM_CONFIG.maxSpeed.toFixed(2)};
  if (speed > maxSpd) {
    vel = (vel / speed) * maxSpd;
  }

  // Output w = local density normalized for Thermal/Pressure color modes
  gl_FragColor = vec4(vel, clamp(rhoC * 0.65, 0.0, 1.0));
}
`;

const DENSITY_SPLAT_VERTEX = /* glsl */ `
attribute vec2 aParticleUv;
uniform sampler2D uPosTex;
uniform float uHalfSize;
uniform float uGridSize;
uniform float uTilesX;
uniform float uTilesY;

void main() {
  vec3 pos = texture2D(uPosTex, aParticleUv).xyz;
  vec3 normPos = clamp((pos / max(0.05, uHalfSize)) * 0.5 + 0.5, 0.0, 0.999);
  vec3 cell = floor(normPos * uGridSize);

  float tileX = mod(cell.z, uTilesX);
  float tileY = floor(cell.z / uTilesX);
  vec2 atlasPixel = vec2(tileX * uGridSize + cell.x + 0.5, tileY * uGridSize + cell.y + 0.5);
  vec2 atlasUv = atlasPixel / vec2(uTilesX * uGridSize, uTilesY * uGridSize);

  gl_Position = vec4(atlasUv * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 2.0;
}
`;

const DENSITY_SPLAT_FRAGMENT = /* glsl */ `
void main() {
  gl_FragColor = vec4(0.065, 0.0, 0.0, 1.0);
}
`;

// 3D Morton code (10 bits per axis) for non-crossing particle-to-shape correspondence
export function morton3D(x, y, z) {
  const expand = (v) => {
    let n = Math.max(0, Math.min(1023, Math.floor(v * 1023)));
    n = (n | (n << 16)) & 0x030000ff;
    n = (n | (n << 8)) & 0x0300f00f;
    n = (n | (n << 4)) & 0x030c30c3;
    n = (n | (n << 2)) & 0x09249249;
    return n >>> 0;
  };
  return expand(x) | (expand(y) << 1) | (expand(z) << 2);
}

export class ParticleSim {
  constructor(renderer, tierKey = 'high') {
    this.renderer = renderer;
    const chosenTier = MANUAL_PARTICLE_TIER_OVERRIDE || tierKey;
    const tier = PARTICLE_TIERS[chosenTier] || PARTICLE_TIERS.high;
    this.tierKey = chosenTier;
    this.texWidth = tier.texWidth;
    this.texHeight = tier.texHeight;
    this.maxCount = tier.count;
    this.activeCount = tier.count;

    const gl = renderer.getContext();
    const hasFloatColorBuffer = Boolean(gl.getExtension('EXT_color_buffer_float'));
    const hasHalfFloatColorBuffer = Boolean(gl.getExtension('EXT_color_buffer_half_float'));
    this.supportsFloatTargets = hasFloatColorBuffer;
    this.dataType = hasFloatColorBuffer ? THREE.FloatType : THREE.HalfFloatType;
    this.densityDataType = hasHalfFloatColorBuffer || hasFloatColorBuffer ? THREE.HalfFloatType : THREE.UnsignedByteType;

    this.gpuCompute = new GPUComputationRenderer(this.texWidth, this.texHeight, renderer);
    this.gpuCompute.setDataType(this.dataType);

    // Initial cube positions sorted by Morton code for clean shape transitions
    this.initialPosTex = this.gpuCompute.createTexture();
    const pos0 = this.gpuCompute.createTexture();
    const vel0 = this.gpuCompute.createTexture();
    this._fillInitialCube(this.initialPosTex.image.data);
    pos0.image.data.set(this.initialPosTex.image.data);
    const halfDefault = 0.26;
    for (let i = 0; i < pos0.image.data.length; i += 4) {
      pos0.image.data[i] *= halfDefault;
      pos0.image.data[i + 1] *= halfDefault;
      pos0.image.data[i + 2] *= halfDefault;
      pos0.image.data[i + 3] = 0.2;
    }

    this.velVar = this.gpuCompute.addVariable('textureVelocity', VEL_FRAGMENT_SHADER, vel0);
    this.posVar = this.gpuCompute.addVariable('texturePosition', POS_FRAGMENT_SHADER, pos0);
    this.gpuCompute.setVariableDependencies(this.velVar, [this.velVar, this.posVar]);
    this.gpuCompute.setVariableDependencies(this.posVar, [this.velVar, this.posVar]);

    const err = this.gpuCompute.init();
    if (err) {
      throw new Error(`GPUComputationRenderer init failed: ${err}`);
    }

    // 3D Density Atlas render target & splat scene
    this.densityTarget = new THREE.WebGLRenderTarget(DENSITY_GRID.width, DENSITY_GRID.height, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: this.densityDataType,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this._initDensitySplat();

    // Trail history ring buffer (3 previous frames)
    this.trailTargets = [];
    for (let i = 0; i < 3; i++) {
      this.trailTargets.push(this.gpuCompute.createRenderTarget());
    }
    this.trailHead = 0;

    // Default shape target texture (1x1 dummy until Stage 7 sets real shape texture)
    const dummyShapeData = new Float32Array(4);
    this.dummyShapeTex = new THREE.DataTexture(dummyShapeData, 1, 1, THREE.RGBAFormat, THREE.FloatType);
    this.dummyShapeTex.needsUpdate = true;

    this._initUniforms();

    this.accumTime = 0;
    this.elapsedTime = 0;
    this.resetPending = false;
    this.shatterTimer = 0;
    this._prevContainerSize = 0.52;
  }

  _fillInitialCube(outArray) {
    // Generate Morton-sorted jittered grid inside [-0.88, 0.88]^3
    const points = [];
    const n = Math.ceil(Math.cbrt(this.maxCount));
    for (let i = 0; i < this.maxCount; i++) {
      const ix = i % n;
      const iy = Math.floor(i / n) % n;
      const iz = Math.floor(i / (n * n));
      const u = (ix + 0.25 + Math.random() * 0.5) / n;
      const v = (iy + 0.25 + Math.random() * 0.5) / n;
      const w = (iz + 0.25 + Math.random() * 0.5) / n;
      const code = morton3D(u, v, w);
      points.push({
        code,
        x: (u * 2 - 1) * 0.88,
        y: (v * 2 - 1) * 0.88,
        z: (w * 2 - 1) * 0.88,
      });
    }
    points.sort((a, b) => a.code - b.code);

    for (let i = 0; i < this.maxCount; i++) {
      const idx = i * 4;
      outArray[idx] = points[i].x;
      outArray[idx + 1] = points[i].y;
      outArray[idx + 2] = points[i].z;
      outArray[idx + 3] = 0.2;
    }
  }

  _initDensitySplat() {
    const uvs = new Float32Array(this.maxCount * 2);
    let ptr = 0;
    for (let y = 0; y < this.texHeight; y++) {
      for (let x = 0; x < this.texWidth; x++) {
        uvs[ptr++] = (x + 0.5) / this.texWidth;
        uvs[ptr++] = (y + 0.5) / this.texHeight;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.maxCount * 3), 3));
    geo.setAttribute('aParticleUv', new THREE.BufferAttribute(uvs, 2));

    this.densitySplatMat = new THREE.ShaderMaterial({
      uniforms: {
        uPosTex: { value: null },
        uHalfSize: { value: 0.26 },
        uGridSize: { value: DENSITY_GRID.size },
        uTilesX: { value: DENSITY_GRID.tilesX },
        uTilesY: { value: DENSITY_GRID.tilesY },
      },
      vertexShader: DENSITY_SPLAT_VERTEX,
      fragmentShader: DENSITY_SPLAT_FRAGMENT,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
    });

    this.densityPoints = new THREE.Points(geo, this.densitySplatMat);
    this.densityPoints.frustumCulled = false;
    this.densityScene = new THREE.Scene();
    this.densityScene.add(this.densityPoints);
    this.densityCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  _initUniforms() {
    const pU = this.posVar.material.uniforms;
    pU.uDt = { value: SIM_CONFIG.fixedDt };
    pU.uHalfSize = { value: 0.26 };
    pU.uResetCube = { value: 0 };
    pU.uInitialPosTex = { value: this.initialPosTex };

    const vU = this.velVar.material.uniforms;
    vU.uDt = { value: SIM_CONFIG.fixedDt };
    vU.uTime = { value: 0 };
    vU.uHalfSize = { value: 0.26 };
    vU.uResetCube = { value: 0 };
    vU.uDensityAtlas = { value: this.densityTarget.texture };
    vU.uGridSize = { value: DENSITY_GRID.size };
    vU.uTilesX = { value: DENSITY_GRID.tilesX };
    vU.uTilesY = { value: DENSITY_GRID.tilesY };

    vU.uCohesion = { value: 0.52 };
    vU.uAmbient = { value: 0.35 };
    vU.uDamping = { value: 0.35 };
    vU.uOrbSwirl = { value: 0.45 };
    vU.uOrbVolume = { value: 0.065 };
    vU.uSculptMode = { value: 0 };
    vU.uGravityEnabled = { value: 0 };
    vU.uGravityStrength = { value: 0.35 };
    vU.uLocalDown = { value: new THREE.Vector3(0, -1, 0) };

    const jointPosRad = new Array(50);
    const jointVel = new Array(50);
    for (let i = 0; i < 50; i++) {
      jointPosRad[i] = new THREE.Vector4(0, -10, 0, 0);
      jointVel[i] = new THREE.Vector3(0, 0, 0);
    }
    vU.uJointPosRad = { value: jointPosRad };
    vU.uJointVel = { value: jointVel };
    vU.uHandFollowEnabled = { value: 1 };
    vU.uHandFollowStrength = { value: 0.68 };
    vU.uHandFollowRadius = { value: 0.22 };
    vU.uHandFollowAtten = { value: [1, 1] };
    vU.uHandRadius = { value: 0.24 };

    vU.uPalmPos = { value: [new THREE.Vector3(), new THREE.Vector3()] };
    vU.uFistValue = { value: [0, 0] };
    vU.uFistPullForce = { value: 1.0 };
    vU.uBurstImpulse = { value: [0, 0] };
    vU.uBurstForce = { value: 1.0 };
    vU.uHandStrength = { value: [0, 0] };

    vU.uContainerAccel = { value: new THREE.Vector3() };
    vU.uContainerAngVel = { value: new THREE.Vector3() };
    vU.uSnowglobeInertia = { value: 1.0 };

    vU.uShapeTargetTex = { value: this.dummyShapeTex };
    vU.uShapeActive = { value: 0 };
    vU.uShapeHoldStrength = { value: 0.65 };
    vU.uShapeScale = { value: 0.78 };
    vU.uShapeBreath = { value: 0.35 };
    vU.uShapeShatter = { value: 0 };

    vU.uAudioBass = { value: 0 };
    vU.uAudioMid = { value: 0 };
    vU.uAudioTreble = { value: 0 };
    vU.uAudioReactivity = { value: 0.6 };
  }

  setActiveCount(count) {
    this.activeCount = Math.max(256, Math.min(this.maxCount, count));
    this.densityPoints.geometry.setDrawRange(0, this.activeCount);
  }

  resetToCube() {
    this.resetPending = true;
    this.shatterTimer = 0;
  }

  triggerShatter() {
    this.shatterTimer = SIM_CONFIG.shatterRecoverySeconds;
  }

  setShapeTargetTexture(tex, isActive) {
    this.velVar.material.uniforms.uShapeTargetTex.value = tex || this.dummyShapeTex;
    this.velVar.material.uniforms.uShapeActive.value = isActive ? 1 : 0;
    this.shatterTimer = 0;
  }

  _splatDensity() {
    const renderer = this.renderer;
    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevClearAlpha = renderer.getClearAlpha();

    renderer.xr.enabled = false;
    this.densitySplatMat.uniforms.uPosTex.value = this.getPositionTexture();
    renderer.setRenderTarget(this.densityTarget);
    renderer.setClearColor(0x000000, 0);
    renderer.clearColor();
    renderer.render(this.densityScene, this.densityCamera);

    renderer.setClearAlpha(prevClearAlpha);
    renderer.xr.enabled = prevXr;
    renderer.setRenderTarget(prevTarget);
  }

  step(dt, hands, container, settings, audioData, onBurstCallback) {
    const clampedDt = Math.min(dt, SIM_CONFIG.maxFrameDt);
    this.accumTime += clampedDt;
    this.elapsedTime += clampedDt;

    const halfSize = container.size * 0.5;
    this.posVar.material.uniforms.uHalfSize.value = halfSize;
    this.velVar.material.uniforms.uHalfSize.value = halfSize;
    this.densitySplatMat.uniforms.uHalfSize.value = halfSize;

    // Transform hand joints, palm positions, and velocities into container local space
    const vU = this.velVar.material.uniforms;
    const invMatrix = container.invMatrix;
    const invQuat = container.invQuat;

    for (let i = 0; i < 50; i++) {
      const jr = hands.jointPosRadArray[i];
      if (jr.w > 0.0005) {
        _tmpV1.set(jr.x, jr.y, jr.z).applyMatrix4(invMatrix);
        vU.uJointPosRad.value[i].set(_tmpV1.x, _tmpV1.y, _tmpV1.z, jr.w);
        vU.uJointVel.value[i].copy(hands.jointVelArray[i]).applyQuaternion(invQuat);
      } else {
        vU.uJointPosRad.value[i].set(0, -10, 0, 0);
        vU.uJointVel.value[i].set(0, 0, 0);
      }
    }

    const left = hands.hands.left;
    const right = hands.hands.right;
    const handList = [left, right];

    let anyBurst = false;
    for (let h = 0; h < 2; h++) {
      const st = handList[h];
      // Offset palm center slightly forward along palm normal so orb rests comfortably inside cupped hand
      _tmpV1.copy(st.palmPos).addScaledVector(st.palmNormal, 0.035).applyMatrix4(invMatrix);
      vU.uPalmPos.value[h].copy(_tmpV1);
      vU.uFistValue.value[h] = st.fistValue;
      vU.uBurstImpulse.value[h] = st.burstTriggered ? 1.0 : 0.0;
      vU.uHandStrength.value[h] = st.strength;
      vU.uHandFollowAtten.value[h] = st.swipeFollowAttenuation > 0 ? 0.15 : 1.0;
      if (st.burstTriggered) anyBurst = true;
    }

    if (anyBurst && settings.shapeIndex > 0) {
      if (settings.noReassembleAfterBurst) {
        if (onBurstCallback) onBurstCallback();
      } else {
        this.triggerShatter();
      }
    }

    if (this.shatterTimer > 0) {
      this.shatterTimer = Math.max(0, this.shatterTimer - clampedDt);
      vU.uShapeShatter.value = this.shatterTimer / SIM_CONFIG.shatterRecoverySeconds;
    } else {
      vU.uShapeShatter.value = 0;
    }

    // Physics uniforms
    vU.uTime.value = this.elapsedTime;
    vU.uCohesion.value = settings.cohesion;
    vU.uAmbient.value = settings.ambient;
    vU.uDamping.value = settings.damping;
    vU.uOrbSwirl.value = settings.orbSwirl;
    vU.uOrbVolume.value = settings.orbVolume;
    vU.uSculptMode.value = settings.sculptMode ? 1 : 0;
    vU.uGravityEnabled.value = settings.gravityEnabled ? 1 : 0;
    vU.uGravityStrength.value = settings.gravityStrength;
    vU.uLocalDown.value.set(0, -1, 0).applyQuaternion(invQuat).normalize();

    vU.uHandFollowEnabled.value = settings.handFollowEnabled ? 1 : 0;
    vU.uHandFollowStrength.value = settings.handFollowStrength;
    vU.uHandFollowRadius.value = settings.handFollowRadius;
    vU.uHandRadius.value = settings.handRadius;
    vU.uFistPullForce.value = settings.fistPullForce;
    vU.uBurstForce.value = settings.burstForce;

    vU.uContainerAccel.value.copy(container.localAccel);
    vU.uContainerAngVel.value.copy(container.localAngVel);
    vU.uSnowglobeInertia.value = settings.snowglobeInertia;

    vU.uShapeHoldStrength.value = settings.shapeHoldStrength;
    vU.uShapeScale.value = settings.shapeScale;
    vU.uShapeBreath.value = settings.shapeBreath;

    vU.uAudioBass.value = audioData.bass;
    vU.uAudioMid.value = audioData.mid;
    vU.uAudioTreble.value = audioData.treble;
    vU.uAudioReactivity.value = settings.audioReactivity;

    // Record trail history before advancing simulation
    if (settings.trailsEnabled) {
      this.gpuCompute.renderTexture(this.getPositionTexture(), this.trailTargets[this.trailHead]);
      this.trailHead = (this.trailHead + 1) % 3;
    }

    if (this.resetPending) {
      this.posVar.material.uniforms.uResetCube.value = 1;
      vU.uResetCube.value = 1;
      this.gpuCompute.compute();
      this.posVar.material.uniforms.uResetCube.value = 0;
      vU.uResetCube.value = 0;
      this.resetPending = false;
      this.accumTime = 0;
      return;
    }

    // Splat density grid once per frame before fixed substeps
    this._splatDensity();

    let substeps = 0;
    while (this.accumTime >= SIM_CONFIG.fixedDt && substeps < SIM_CONFIG.maxSubsteps) {
      this.gpuCompute.compute();
      // Only trigger burst impulse on the first substep of the frame
      vU.uBurstImpulse.value[0] = 0;
      vU.uBurstImpulse.value[1] = 0;
      this.accumTime -= SIM_CONFIG.fixedDt;
      substeps++;
    }
    if (substeps === SIM_CONFIG.maxSubsteps) {
      this.accumTime = 0;
    }
  }

  getPositionTexture() {
    return this.gpuCompute.getCurrentRenderTarget(this.posVar).texture;
  }

  getVelocityTexture() {
    return this.gpuCompute.getCurrentRenderTarget(this.velVar).texture;
  }

  getTrailTexture(offset) {
    // offset 1 = most recent previous frame, 2 = 2 frames ago, 3 = 3 frames ago
    const idx = (this.trailHead - offset + 3) % 3;
    return this.trailTargets[idx].texture;
  }
}

const _tmpV1 = new THREE.Vector3();
