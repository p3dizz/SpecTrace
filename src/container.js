import * as THREE from 'three';
import { CONTAINER_CONFIG } from './config.js';

const FORCEFIELD_VERTEX = /* glsl */ `
varying vec3 vLocalPos;
varying vec3 vNormal;

void main() {
  vLocalPos = position;
  vNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Premultiplied-alpha safe hologram shader: NEVER fills faces solidly in passthrough AR!
const FORCEFIELD_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uStyle; // 0 forcefield, 1 invisible, 2 corner frame, 3 soft glow
uniform vec3 uTouchPoints[2];
uniform float uTouchStrength[2];
uniform vec3 uAccentColor;

varying vec3 vLocalPos;
varying vec3 vNormal;

void main() {
  if (uStyle > 0.5 && uStyle < 1.5) discard; // Invisible

  vec3 ap = abs(vLocalPos);
  vec3 edgeDist = vec3(0.5) - ap;

  // Distance to nearest cube edge (where two axes approach 0.5)
  float dXY = max(edgeDist.x, edgeDist.y);
  float dXZ = max(edgeDist.x, edgeDist.z);
  float dYZ = max(edgeDist.y, edgeDist.z);
  float edgeMetric = min(dXY, min(dXZ, dYZ));

  // Corner brackets mask (only near vertices where all 3 axes are near 0.5)
  float maxTwo = min(dXY, min(dXZ, dYZ));
  float cornerDist = max(edgeDist.x, max(edgeDist.y, edgeDist.z));
  float cornerBracket = (1.0 - smoothstep(0.0, 0.011, edgeMetric)) * (1.0 - smoothstep(0.11, 0.14, cornerDist));

  if (uStyle > 1.5 && uStyle < 2.5) {
    // Style 2: Sleek thin corner brackets + barely visible hairline edge
    float hairline = (1.0 - smoothstep(0.0, 0.004, edgeMetric)) * 0.14;
    float a = clamp(cornerBracket * 0.55 + hairline, 0.0, 0.65);
    if (a < 0.02) discard;
    vec3 col = mix(uAccentColor * 0.7, vec3(0.9, 0.98, 1.0), cornerBracket * 0.4);
    gl_FragColor = vec4(col * a, a);
    return;
  }

  if (uStyle > 2.5) {
    // Style 3: Soft edge glow (edges only, clear center)
    float rim = (1.0 - smoothstep(0.0, 0.045, edgeMetric)) * 0.28;
    float a = clamp(rim + cornerBracket * 0.3, 0.0, 0.45);
    if (a < 0.015) discard;
    gl_FragColor = vec4(uAccentColor * a, a);
    return;
  }

  // Style 0: Forcefield (crisp thin hex-like lines + touch ripples ONLY near touches, transparent faces)
  vec2 uvFace = abs(vNormal.x) > 0.5 ? vLocalPos.yz : (abs(vNormal.y) > 0.5 ? vLocalPos.xz : vLocalPos.xy);
  vec2 grid = abs(fract(uvFace * 6.0 - 0.5) - 0.5);
  float lineDist = min(grid.x, grid.y);
  float thinGrid = 1.0 - smoothstep(0.01, 0.032, lineDist);

  float ripple = 0.0;
  for (int i = 0; i < 2; i++) {
    if (uTouchStrength[i] > 0.01) {
      float d = length(vLocalPos - uTouchPoints[i]);
      float wave = sin(d * 32.0 - uTime * 9.0) * 0.5 + 0.5;
      ripple += exp(-d * 6.0) * wave * uTouchStrength[i];
    }
  }

  float edgeLine = 1.0 - smoothstep(0.0, 0.008, edgeMetric);
  // Grid is only visible near touch ripples or faintly near edges — center stays crystal clear!
  float gridVisibility = clamp(ripple * 0.75 + (1.0 - smoothstep(0.0, 0.09, edgeMetric)) * 0.16, 0.0, 0.85);
  float alpha = clamp(edgeLine * 0.42 + thinGrid * gridVisibility * 0.32 + ripple * 0.35, 0.0, 0.65);
  if (alpha < 0.018) discard;

  vec3 col = mix(uAccentColor * 0.85, vec3(0.85, 0.98, 1.0), clamp(ripple, 0.0, 1.0));
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

export class ParticleContainer {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.position.set(...CONTAINER_CONFIG.defaultPos);
    scene.add(this.group);

    this.size = CONTAINER_CONFIG.defaultSize;
    this.style = 2;

    // Matrices & inertial tracking
    this.invMatrix = new THREE.Matrix4();
    this.invQuat = new THREE.Quaternion();
    this.prevPos = this.group.position.clone();
    this.prevVel = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.localAccel = new THREE.Vector3();
    this.prevQuat = this.group.quaternion.clone();
    this.localAngVel = new THREE.Vector3();

    // Grab / Two-hand scale state
    this.grabbingHand = null; // 'left' | 'right' | 'both' | null
    this.grabOffset = new THREE.Vector3();
    this.grabRotOffset = new THREE.Quaternion();
    this.initialScaleDist = 0.4;
    this.initialScaleSize = this.size;
    this.initialMidPoint = new THREE.Vector3();
    this.initialGroupPos = new THREE.Vector3();

    // Box shell mesh (unit cube scaled by this.size)
    // BackSide + FrontSide handled cleanly with premultiplied NormalBlending so faces NEVER blow out
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.boxMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uStyle: { value: 2 },
        uTouchPoints: { value: [new THREE.Vector3(), new THREE.Vector3()] },
        uTouchStrength: { value: [0, 0] },
        uAccentColor: { value: new THREE.Color(0x6ae2ff) },
      },
      vertexShader: FORCEFIELD_VERTEX,
      fragmentShader: FORCEFIELD_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.boxMesh = new THREE.Mesh(boxGeo, this.boxMat);
    this.boxMesh.scale.setScalar(this.size);
    this.boxMesh.renderOrder = 1;
    this.group.add(this.boxMesh);

    this._vA = new THREE.Vector3();
    this._vB = new THREE.Vector3();
    this._qA = new THREE.Quaternion();
    this._updateMatrices();
  }

  _updateMatrices() {
    this.group.updateMatrixWorld(true);
    this.invMatrix.copy(this.group.matrixWorld).invert();
    this.invQuat.copy(this.group.quaternion).invert();
  }

  recenter(camera) {
    if (camera) {
      const fwd = this._vA.set(0, 0, -1).applyQuaternion(camera.quaternion);
      fwd.y = 0;
      if (fwd.lengthSq() > 0.001) fwd.normalize();
      else fwd.set(0, 0, -1);
      this.group.position.copy(camera.position).addScaledVector(fwd, 0.62);
      this.group.position.y = Math.max(0.75, camera.position.y - 0.16);
      this.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), fwd);
    } else {
      this.group.position.set(...CONTAINER_CONFIG.defaultPos);
      this.group.quaternion.identity();
    }
    this.prevPos.copy(this.group.position);
    this.prevVel.set(0, 0, 0);
    this.vel.set(0, 0, 0);
    this.localAccel.set(0, 0, 0);
    this.localAngVel.set(0, 0, 0);
    this.prevQuat.copy(this.group.quaternion);
    this._updateMatrices();
  }

  _isPinchNearWall(pinchWorldPos) {
    this._vA.copy(pinchWorldPos).applyMatrix4(this.invMatrix);
    const half = this.size * 0.5;
    const margin = CONTAINER_CONFIG.grabFaceMargin;
    const ax = Math.abs(this._vA.x);
    const ay = Math.abs(this._vA.y);
    const az = Math.abs(this._vA.z);
    const insideOuter = ax <= half + margin && ay <= half + margin && az <= half + margin;
    const nearBoundary = ax >= half - margin || ay >= half - margin || az >= half - margin;
    return insideOuter && nearBoundary;
  }

  update(dt, hands, settings, time, menuBlocksInteraction = false) {
    this.size = THREE.MathUtils.clamp(settings.containerSize, CONTAINER_CONFIG.minSize, CONTAINER_CONFIG.maxSize);
    this.style = settings.containerStyle;

    const left = hands.hands.left;
    const right = hands.hands.right;

    if (!menuBlocksInteraction) {
      const leftPinch = left.tracked && left.isPinching;
      const rightPinch = right.tracked && right.isPinching;

      if (leftPinch && rightPinch && (this.grabbingHand === 'both' || this._isPinchNearWall(left.pinchPos) || this._isPinchNearWall(right.pinchPos))) {
        const curDist = left.pinchPos.distanceTo(right.pinchPos);
        this._vA.addVectors(left.pinchPos, right.pinchPos).multiplyScalar(0.5);
        if (this.grabbingHand !== 'both') {
          this.grabbingHand = 'both';
          this.initialScaleDist = Math.max(0.08, curDist);
          this.initialScaleSize = this.size;
          this.initialMidPoint.copy(this._vA);
          this.initialGroupPos.copy(this.group.position);
        } else {
          const ratio = curDist / this.initialScaleDist;
          this.size = THREE.MathUtils.clamp(this.initialScaleSize * ratio, CONTAINER_CONFIG.minSize, CONTAINER_CONFIG.maxSize);
          settings.containerSize = this.size;
          this._vB.subVectors(this._vA, this.initialMidPoint);
          this.group.position.copy(this.initialGroupPos).add(this._vB);
        }
      } else if (leftPinch && (this.grabbingHand === 'left' || (this.grabbingHand === null && this._isPinchNearWall(left.pinchPos)))) {
        if (this.grabbingHand !== 'left') {
          this.grabbingHand = 'left';
          this.grabOffset.copy(this.group.position).sub(left.pinchPos);
          this.grabRotOffset.copy(left.wristQuat).invert().multiply(this.group.quaternion);
        } else {
          this.group.position.copy(left.pinchPos).add(this.grabOffset);
          this.group.quaternion.copy(left.wristQuat).multiply(this.grabRotOffset);
        }
      } else if (rightPinch && (this.grabbingHand === 'right' || (this.grabbingHand === null && this._isPinchNearWall(right.pinchPos)))) {
        if (this.grabbingHand !== 'right') {
          this.grabbingHand = 'right';
          this.grabOffset.copy(this.group.position).sub(right.pinchPos);
          this.grabRotOffset.copy(right.wristQuat).invert().multiply(this.group.quaternion);
        } else {
          this.group.position.copy(right.pinchPos).add(this.grabOffset);
          this.group.quaternion.copy(right.wristQuat).multiply(this.grabRotOffset);
        }
      } else {
        this.grabbingHand = null;
      }
    } else {
      this.grabbingHand = null;
    }

    this.boxMesh.scale.setScalar(this.size);
    this._updateMatrices();

    // Compute inertial acceleration & angular velocity for snowglobe shake
    const safeDt = Math.max(0.004, dt);
    this.vel.subVectors(this.group.position, this.prevPos).divideScalar(safeDt);
    this._vA.subVectors(this.vel, this.prevVel).divideScalar(safeDt);
    if (this._vA.length() > CONTAINER_CONFIG.maxInertialAccel) {
      this._vA.setLength(CONTAINER_CONFIG.maxInertialAccel);
    }
    this._vA.multiplyScalar(CONTAINER_CONFIG.inertiaScale).applyQuaternion(this.invQuat);
    this.localAccel.lerp(this._vA, 0.45);

    this._qA.copy(this.prevQuat).invert().multiply(this.group.quaternion);
    const angle = 2 * Math.acos(THREE.MathUtils.clamp(this._qA.w, -1, 1));
    const sinHalf = Math.sqrt(Math.max(1e-6, 1 - this._qA.w * this._qA.w));
    if (angle > 0.0005) {
      this._vB.set(this._qA.x / sinHalf, this._qA.y / sinHalf, this._qA.z / sinHalf)
        .multiplyScalar((angle / safeDt) * CONTAINER_CONFIG.angularInertiaScale)
        .applyQuaternion(this.invQuat);
      this.localAngVel.lerp(this._vB, 0.4);
    } else {
      this.localAngVel.multiplyScalar(0.7);
    }

    this.prevPos.copy(this.group.position);
    this.prevVel.copy(this.vel);
    this.prevQuat.copy(this.group.quaternion);

    // Update forcefield touch ripples from index tips
    const u = this.boxMat.uniforms;
    u.uTime.value = time;
    u.uStyle.value = this.style;

    const tips = [left, right];
    for (let i = 0; i < 2; i++) {
      if (tips[i].tracked) {
        this._vA.copy(tips[i].indexTipPos).applyMatrix4(this.invMatrix).divideScalar(this.size);
        const maxC = Math.max(Math.abs(this._vA.x), Math.abs(this._vA.y), Math.abs(this._vA.z));
        if (maxC > 0.35 && maxC < 0.65) {
          u.uTouchPoints.value[i].copy(this._vA);
          u.uTouchStrength.value[i] = 1.0 - Math.abs(maxC - 0.5) / 0.15;
        } else {
          u.uTouchStrength.value[i] *= 0.85;
        }
      } else {
        u.uTouchStrength.value[i] *= 0.85;
      }
    }
  }
}
