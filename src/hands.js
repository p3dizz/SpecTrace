import * as THREE from 'three';
import { GESTURE_CONFIG, JOINT_INDICES, JOINT_NAMES, XR_CONFIG } from './config.js';

const NUM_JOINTS = 25;
const TOTAL_JOINTS = 50;

function createHandState(handedness) {
  const positions = [];
  const prevPositions = [];
  const velocities = [];
  for (let i = 0; i < NUM_JOINTS; i++) {
    positions.push(new THREE.Vector3());
    prevPositions.push(new THREE.Vector3());
    velocities.push(new THREE.Vector3());
  }
  return {
    handedness,
    connected: false,
    tracked: false,
    hasValidPose: false,
    strength: 0, // fades 1 -> 0 in 150ms on tracking loss
    inputSource: null,
    jointSpaces: new Array(NUM_JOINTS).fill(null),
    matrices: new Float32Array(NUM_JOINTS * 16),
    radii: new Float32Array(NUM_JOINTS).fill(0.01),
    positions,
    prevPositions,
    velocities,
    palmPos: new THREE.Vector3(),
    palmNormal: new THREE.Vector3(0, 0, -1),
    palmVel: new THREE.Vector3(),
    wristPos: new THREE.Vector3(),
    wristQuat: new THREE.Quaternion(),
    indexTipPos: new THREE.Vector3(),
    thumbTipPos: new THREE.Vector3(),
    pinchPos: new THREE.Vector3(),
    fistValue: 0,
    prevFistValue: 0,
    isFistClosed: false,
    burstTriggered: false,
    burstIntensity: 0,
    burstCooldown: 0,
    isPinching: false,
    pinchJustStarted: false,
    pinchJustEnded: false,
    // Swipe state
    swipeCooldown: 0,
    swipeFollowAttenuation: 0,
    swipeDir: 0, // -1 left, +1 right, 0 none
    swipeAccumDist: 0,
    swipeActiveSign: 0,
  };
}

export class HandTracker {
  constructor(scene) {
    this.scene = scene;
    this.hands = {
      left: createHandState('left'),
      right: createHandState('right'),
    };
    this.anyTracked = false;
    this.hadTrackingOnce = false;
    this.trackingLostSeconds = 0;
    this.noHandsEverSeconds = 0;

    // Packed GPU uniforms (zero allocations per frame)
    this.jointPosRadArray = new Array(TOTAL_JOINTS);
    this.jointVelArray = new Array(TOTAL_JOINTS);
    for (let i = 0; i < TOTAL_JOINTS; i++) {
      this.jointPosRadArray[i] = new THREE.Vector4(0, -10, 0, 0);
      this.jointVelArray[i] = new THREE.Vector3(0, 0, 0);
    }

    // Double clap detection
    this.prevHandsDist = 1.0;
    this.clapTimes = [];
    this.clapCooldown = 0;
    this.doubleClapTriggered = false;

    // Visual spheres for all 50 joints (1 InstancedMesh draw call, sleek holographic style)
    const sphereGeo = new THREE.SphereGeometry(1, 12, 10);
    const sphereMat = new THREE.MeshBasicMaterial({
      color: 0xa6ecff,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    this.jointsMesh = new THREE.InstancedMesh(sphereGeo, sphereMat, TOTAL_JOINTS);
    this.jointsMesh.frustumCulled = false;
    this.jointsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.jointsMesh.renderOrder = 3;
    scene.add(this.jointsMesh);

    // Floating world-space hint when hands are lost
    this.lostPrompt = this._createLostPrompt();
    scene.add(this.lostPrompt);

    // Reusable scratch math objects
    this._mat4 = new THREE.Matrix4();
    this._pos = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._scale = new THREE.Vector3();
    this._vA = new THREE.Vector3();
    this._vB = new THREE.Vector3();
    this._vC = new THREE.Vector3();
    this._fallbackPose = new THREE.Vector3();
  }

  _createLostPrompt() {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 140;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(10, 14, 28, 0.82)';
    ctx.beginPath();
    ctx.roundRect(8, 8, 624, 124, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(106, 226, 255, 0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#eef3ff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Поднимите руки в поле зрения камер', 320, 66);
    ctx.fillStyle = '#98a6c8';
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillText('Управление только руками (Hand Tracking)', 320, 102);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.56, 0.122, 1);
    sprite.visible = false;
    return sprite;
  }

  onInputSourcesChange(session) {
    this.hands.left.connected = false;
    this.hands.left.inputSource = null;
    this.hands.right.connected = false;
    this.hands.right.inputSource = null;

    if (!session) return;
    for (const source of session.inputSources) {
      if (!source.hand) continue;
      if (source.handedness === 'left' || source.handedness === 'right') {
        const h = this.hands[source.handedness];
        h.connected = true;
        h.inputSource = source;
        for (let i = 0; i < NUM_JOINTS; i++) {
          h.jointSpaces[i] = source.hand.get(JOINT_NAMES[i]) || null;
        }
      }
    }
  }

  _readHandPoses(handState, frame, referenceSpace) {
    const src = handState.inputSource;
    if (!src || !src.hand) return false;

    let allPosesOk = false;
    let validSpaces = true;
    for (let i = 0; i < NUM_JOINTS; i++) {
      if (!handState.jointSpaces[i]) {
        validSpaces = false;
        break;
      }
    }

    if (validSpaces && typeof frame.fillPoses === 'function') {
      try {
        allPosesOk = frame.fillPoses(handState.jointSpaces, referenceSpace, handState.matrices);
      } catch {
        allPosesOk = false;
      }
    }

    if (allPosesOk) {
      let radiiOk = false;
      if (typeof frame.fillJointRadii === 'function') {
        try {
          radiiOk = frame.fillJointRadii(handState.jointSpaces, handState.radii);
        } catch {
          radiiOk = false;
        }
      } else if (typeof src.hand.fillJointRadii === 'function') {
        try {
          radiiOk = src.hand.fillJointRadii(handState.jointSpaces, handState.radii);
        } catch {
          radiiOk = false;
        }
      }
      if (!radiiOk) {
        handState.radii.fill(0.011);
      }

      for (let i = 0; i < NUM_JOINTS; i++) {
        const offset = i * 16;
        handState.prevPositions[i].copy(handState.positions[i]);
        handState.positions[i].set(
          handState.matrices[offset + 12],
          handState.matrices[offset + 13],
          handState.matrices[offset + 14]
        );
        if (i === 0) {
          this._mat4.fromArray(handState.matrices, 0);
          handState.wristQuat.setFromRotationMatrix(this._mat4);
        }
      }
      return true;
    }

    // Safe fallback to frame.getJointPose
    let anyValid = false;
    for (let i = 0; i < NUM_JOINTS; i++) {
      const space = handState.jointSpaces[i];
      if (!space) continue;
      const pose = frame.getJointPose(space, referenceSpace);
      if (pose) {
        anyValid = true;
        handState.prevPositions[i].copy(handState.positions[i]);
        const p = pose.transform.position;
        handState.positions[i].set(p.x, p.y, p.z);
        handState.radii[i] = pose.radius || 0.011;
        if (i === 0) {
          const o = pose.transform.orientation;
          handState.wristQuat.set(o.x, o.y, o.z, o.w);
        }
      }
    }
    return anyValid;
  }

  _updateSingleHand(handState, dt, camera, settings, isFirstPose) {
    handState.pinchJustStarted = false;
    handState.pinchJustEnded = false;
    handState.burstTriggered = false;
    handState.swipeDir = 0;

    if (handState.burstCooldown > 0) handState.burstCooldown = Math.max(0, handState.burstCooldown - dt);
    if (handState.swipeCooldown > 0) handState.swipeCooldown = Math.max(0, handState.swipeCooldown - dt);
    if (handState.swipeFollowAttenuation > 0) {
      handState.swipeFollowAttenuation = Math.max(0, handState.swipeFollowAttenuation - dt);
    }

    const fadeStep = dt / XR_CONFIG.handLossFadeSeconds;
    if (!handState.tracked) {
      handState.strength = Math.max(0, handState.strength - fadeStep);
      handState.burstIntensity = Math.max(0, handState.burstIntensity - dt * 4);
      handState.isPinching = false;
      handState.swipeAccumDist = 0;
      for (let i = 0; i < NUM_JOINTS; i++) {
        handState.velocities[i].multiplyScalar(0.85);
      }
      handState.palmVel.multiplyScalar(0.85);
      return;
    }

    handState.strength = Math.min(1, handState.strength + fadeStep * 2.0);
    const invDt = dt > 0.0001 ? 1 / dt : 90;
    const velAlpha = GESTURE_CONFIG.velocityLowPassAlpha;

    for (let i = 0; i < NUM_JOINTS; i++) {
      if (isFirstPose) {
        handState.prevPositions[i].copy(handState.positions[i]);
        handState.velocities[i].set(0, 0, 0);
      } else {
        this._vA.subVectors(handState.positions[i], handState.prevPositions[i]).multiplyScalar(invDt);
        // Clamp extreme tracking spikes
        if (this._vA.lengthSq() > 36) this._vA.setLength(6);
        handState.velocities[i].lerp(this._vA, velAlpha);
      }
    }

    // Key landmarks
    const wrist = handState.positions[JOINT_INDICES.WRIST];
    const indexMcp = handState.positions[JOINT_INDICES.INDEX_MCP];
    const middleMcp = handState.positions[JOINT_INDICES.MIDDLE_MCP];
    const pinkyMcp = handState.positions[JOINT_INDICES.PINKY_MCP];
    handState.wristPos.copy(wrist);
    handState.thumbTipPos.copy(handState.positions[JOINT_INDICES.THUMB_TIP]);
    handState.indexTipPos.copy(handState.positions[JOINT_INDICES.INDEX_TIP]);

    // Palm center & normal
    this._vA.copy(wrist).add(indexMcp).add(middleMcp).add(pinkyMcp).multiplyScalar(0.25);
    if (isFirstPose) handState.palmVel.set(0, 0, 0);
    else {
      this._vB.subVectors(this._vA, handState.palmPos).multiplyScalar(invDt);
      if (this._vB.lengthSq() > 36) this._vB.setLength(6);
      handState.palmVel.lerp(this._vB, velAlpha);
    }
    handState.palmPos.copy(this._vA);

    // Palm normal via cross product of (indexMcp - wrist) x (pinkyMcp - wrist)
    this._vB.subVectors(indexMcp, wrist);
    this._vC.subVectors(pinkyMcp, wrist);
    if (handState.handedness === 'left') {
      handState.palmNormal.crossVectors(this._vC, this._vB).normalize();
    } else {
      handState.palmNormal.crossVectors(this._vB, this._vC).normalize();
    }

    // Hand scale reference (wrist to middle MCP, typically ~0.085m)
    const handSize = Math.max(0.055, wrist.distanceTo(middleMcp));

    // Average fingertip distance to palm center
    const dThumb = handState.positions[JOINT_INDICES.THUMB_TIP].distanceTo(handState.palmPos);
    const dIndex = handState.positions[JOINT_INDICES.INDEX_TIP].distanceTo(handState.palmPos);
    const dMiddle = handState.positions[JOINT_INDICES.MIDDLE_TIP].distanceTo(handState.palmPos);
    const dRing = handState.positions[JOINT_INDICES.RING_TIP].distanceTo(handState.palmPos);
    const dPinky = handState.positions[JOINT_INDICES.PINKY_TIP].distanceTo(handState.palmPos);
    const avgRatio = (dThumb * 0.6 + dIndex + dMiddle + dRing + dPinky) / (4.6 * handSize);

    // Map ratio [closedRatio .. openRatio] -> fist [1 .. 0], adjusted by fistSensitivity
    const sens = THREE.MathUtils.lerp(0.75, 1.35, settings.fistSensitivity ?? 0.6);
    const openR = GESTURE_CONFIG.fistOpenRatio / sens;
    const closedR = GESTURE_CONFIG.fistClosedRatio;
    const rawFist = THREE.MathUtils.clamp((openR - avgRatio) / Math.max(0.15, openR - closedR), 0, 1);

    handState.prevFistValue = handState.fistValue;
    handState.fistValue = THREE.MathUtils.lerp(handState.fistValue, rawFist, GESTURE_CONFIG.fistLowPassAlpha);

    // Hysteresis for discrete fist state
    if (!handState.isFistClosed && handState.fistValue >= 0.62) {
      handState.isFistClosed = true;
    } else if (handState.isFistClosed && handState.fistValue <= 0.36) {
      handState.isFistClosed = false;
    }

    // Fast-open burst detection
    const fistDropRate = (handState.prevFistValue - handState.fistValue) * invDt;
    if (
      handState.burstCooldown <= 0 &&
      handState.prevFistValue > GESTURE_CONFIG.burstMinPreviousFist &&
      fistDropRate > GESTURE_CONFIG.burstDropRateThreshold &&
      handState.fistValue < 0.42
    ) {
      handState.burstTriggered = true;
      handState.burstIntensity = 1.0;
      handState.burstCooldown = GESTURE_CONFIG.burstCooldownSeconds;
    } else {
      handState.burstIntensity = Math.max(0, handState.burstIntensity - dt * 5.0);
    }

    // Pinch detection with hysteresis
    const pinchDist = handState.thumbTipPos.distanceTo(handState.indexTipPos);
    handState.pinchPos.addVectors(handState.thumbTipPos, handState.indexTipPos).multiplyScalar(0.5);
    if (!handState.isPinching && pinchDist <= GESTURE_CONFIG.pinchEngageDist) {
      handState.isPinching = true;
      handState.pinchJustStarted = true;
    } else if (handState.isPinching && pinchDist >= GESTURE_CONFIG.pinchReleaseDist) {
      handState.isPinching = false;
      handState.pinchJustEnded = true;
    }

    // Open-palm horizontal swipe detection relative to camera right axis
    const swipeThreshold = settings.swipeSpeedThreshold ?? GESTURE_CONFIG.swipeMinSpeed;
    const swipeCooldownTarget = settings.swipeCooldown ?? GESTURE_CONFIG.swipeCooldownSeconds;
    if (
      settings.swipeShapesEnabled &&
      camera &&
      handState.swipeCooldown <= 0 &&
      !handState.isPinching &&
      handState.fistValue < GESTURE_CONFIG.swipeMaxFist
    ) {
      this._vA.set(1, 0, 0).applyQuaternion(camera.quaternion);
      this._vA.y = 0;
      if (this._vA.lengthSq() > 0.001) this._vA.normalize();
      else this._vA.set(1, 0, 0);

      const horizSpeed = handState.palmVel.dot(this._vA);
      const absHoriz = Math.abs(horizSpeed);
      const absVert = Math.abs(handState.palmVel.y);

      if (absHoriz > swipeThreshold && absVert < absHoriz * GESTURE_CONFIG.swipeMaxVerticalRatio) {
        const sign = Math.sign(horizSpeed);
        if (handState.swipeActiveSign !== sign) {
          handState.swipeActiveSign = sign;
          handState.swipeAccumDist = 0;
        }
        handState.swipeAccumDist += absHoriz * dt;
        if (handState.swipeAccumDist >= GESTURE_CONFIG.swipeMinDistance) {
          handState.swipeDir = sign; // +1 right, -1 left
          handState.swipeCooldown = swipeCooldownTarget;
          handState.swipeFollowAttenuation = GESTURE_CONFIG.swipeFollowAttenuationSeconds;
          handState.swipeAccumDist = 0;
          handState.swipeActiveSign = 0;
        }
      } else {
        handState.swipeAccumDist = Math.max(0, handState.swipeAccumDist - dt * 0.5);
        if (absHoriz < swipeThreshold * 0.4) handState.swipeActiveSign = 0;
      }
    } else {
      handState.swipeAccumDist = 0;
      handState.swipeActiveSign = 0;
    }
  }

  update(frame, referenceSpace, dt, camera, settings) {
    this.doubleClapTriggered = false;
    if (this.clapCooldown > 0) this.clapCooldown = Math.max(0, this.clapCooldown - dt);

    const sides = ['left', 'right'];
    for (let s = 0; s < 2; s++) {
      const h = this.hands[sides[s]];
      const wasTracked = h.tracked;
      if (frame && referenceSpace && h.connected) {
        h.tracked = this._readHandPoses(h, frame, referenceSpace);
      } else {
        h.tracked = false;
      }
      if (h.tracked) h.hasValidPose = true;
      this._updateSingleHand(h, dt, camera, settings, !wasTracked && h.tracked);
    }

    this.anyTracked = this.hands.left.tracked || this.hands.right.tracked;
    if (this.anyTracked) {
      this.hadTrackingOnce = true;
      this.trackingLostSeconds = 0;
      this.noHandsEverSeconds = 0;
    } else if (this.hadTrackingOnce) {
      this.trackingLostSeconds += dt;
    } else if (frame) {
      this.noHandsEverSeconds += dt;
    }

    // Double-clap detection (when both hands tracked)
    if (this.hands.left.tracked && this.hands.right.tracked) {
      const dist = this.hands.left.palmPos.distanceTo(this.hands.right.palmPos);
      const approachSpeed = (this.prevHandsDist - dist) / Math.max(0.001, dt);
      if (
        this.clapCooldown <= 0 &&
        this.prevHandsDist > GESTURE_CONFIG.clapDistance &&
        dist <= GESTURE_CONFIG.clapDistance &&
        approachSpeed >= GESTURE_CONFIG.clapMinApproachSpeed
      ) {
        const now = performance.now() * 0.001;
        this.clapTimes.push(now);
        while (this.clapTimes.length > 0 && now - this.clapTimes[0] > GESTURE_CONFIG.clapWindowSeconds) {
          this.clapTimes.shift();
        }
        if (this.clapTimes.length >= 2) {
          this.doubleClapTriggered = true;
          this.clapTimes.length = 0;
          this.clapCooldown = GESTURE_CONFIG.clapCooldownSeconds;
        }
      }
      this.prevHandsDist = dist;
    }

    // Pack 50 joints into uniform arrays and update InstancedMesh
    let idx = 0;
    for (let s = 0; s < 2; s++) {
      const h = this.hands[sides[s]];
      for (let i = 0; i < NUM_JOINTS; i++) {
        const p = h.positions[i];
        const r = h.radii[i] * h.strength;
        if (h.strength > 0.01) {
          this.jointPosRadArray[idx].set(p.x, p.y, p.z, r);
          this.jointVelArray[idx].copy(h.velocities[i]);
          const isTip = i === 4 || i === 9 || i === 14 || i === 19 || i === 24;
          this._scale.setScalar(Math.max(0.001, r * (isTip ? 0.85 : 0.65)));
          this._mat4.compose(p, this._quat.identity(), this._scale);
        } else {
          this.jointPosRadArray[idx].set(0, -10, 0, 0);
          this.jointVelArray[idx].set(0, 0, 0);
          this._scale.setScalar(0.0001);
          this._pos.set(0, -10, 0);
          this._mat4.compose(this._pos, this._quat.identity(), this._scale);
        }
        this.jointsMesh.setMatrixAt(idx, this._mat4);
        idx++;
      }
    }
    this.jointsMesh.instanceMatrix.needsUpdate = true;

    // Update lost-hands prompt visibility & gentle follow in front of camera
    const lostDuration = this.hadTrackingOnce ? this.trackingLostSeconds : this.noHandsEverSeconds;
    const showPrompt = Boolean(frame) && !this.anyTracked && lostDuration > (this.hadTrackingOnce ? 0.45 : 2.5);
    if (showPrompt && camera) {
      this.lostPrompt.visible = true;
      this.lostPrompt.material.opacity = THREE.MathUtils.clamp((lostDuration - 0.45) * 2.5, 0, 0.95);
      this._vA.set(0, 0, -1).applyQuaternion(camera.quaternion);
      this.lostPrompt.position.copy(camera.position).addScaledVector(this._vA, 0.85);
      this.lostPrompt.position.y -= 0.08;
    } else {
      this.lostPrompt.visible = false;
    }
  }
}
