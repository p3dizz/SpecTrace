import * as THREE from 'three';
import { PERF_CONFIG, PARTICLE_TIERS } from './config.js';

export class PerfMonitor {
  constructor() {
    this.avgDt = 1 / 90;
    this.fps = 90;
    this.frameTimeMs = 11.1;
    this.targetHz = 90;
    this.lowFpsTimer = 0;
    this.recoveryTimer = 0;
    this.tier = 'high';
    this.activeCount = PARTICLE_TIERS.high.count;
    this.hudSprite = null;
    this.hudCanvas = null;
    this.hudCtx = null;
    this.hudTexture = null;
    this.hudUpdateAccum = 0;
  }

  setTargetHz(hz) {
    this.targetHz = hz || 90;
  }

  setTier(tierKey) {
    if (PARTICLE_TIERS[tierKey]) {
      this.tier = tierKey;
      this.activeCount = PARTICLE_TIERS[tierKey].count;
    }
  }

  createHudSprite(scene) {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 110;
    const ctx = canvas.getContext('2d');
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(0.24, 0.082, 1);
    sprite.renderOrder = 999;
    sprite.visible = false;
    scene.add(sprite);

    this.hudCanvas = canvas;
    this.hudCtx = ctx;
    this.hudTexture = texture;
    this.hudSprite = sprite;
    this._redrawHud();
    return sprite;
  }

  _redrawHud() {
    if (!this.hudCtx) return;
    const ctx = this.hudCtx;
    ctx.clearRect(0, 0, 320, 110);
    ctx.fillStyle = 'rgba(8, 12, 24, 0.78)';
    ctx.beginPath();
    ctx.roundRect(4, 4, 312, 102, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(106, 226, 255, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#6ae2ff';
    ctx.font = 'bold 22px monospace';
    ctx.fillText(`FPS: ${Math.round(this.fps)} / ${this.targetHz}`, 18, 36);
    ctx.fillStyle = '#eef3ff';
    ctx.font = '18px monospace';
    ctx.fillText(`Frame: ${this.frameTimeMs.toFixed(1)} ms`, 18, 64);
    ctx.fillStyle = '#98a6c8';
    ctx.fillText(`Particles: ${this.activeCount}`, 18, 90);
    this.hudTexture.needsUpdate = true;
  }

  update(dt, camera, settings, onAutoDowngrade) {
    if (dt <= 0 || dt > 0.25) return;
    const alpha = Math.min(1, dt / PERF_CONFIG.rollingWindowSeconds);
    this.avgDt = this.avgDt + (dt - this.avgDt) * alpha;
    this.fps = 1 / Math.max(0.001, this.avgDt);
    this.frameTimeMs = this.avgDt * 1000;

    if (this.fps < this.targetHz * PERF_CONFIG.lowFpsRatioThreshold) {
      this.lowFpsTimer += dt;
      this.recoveryTimer = 0;
      if (this.lowFpsTimer >= PERF_CONFIG.downgradeHoldSeconds) {
        this.lowFpsTimer = 0;
        if (onAutoDowngrade) onAutoDowngrade();
      }
    } else {
      this.lowFpsTimer = Math.max(0, this.lowFpsTimer - dt * 0.5);
      this.recoveryTimer += dt;
    }

    if (this.hudSprite) {
      this.hudSprite.visible = Boolean(settings.showFpsOverlay);
      if (this.hudSprite.visible && camera) {
        // Position subtly in top-left of player's view
        const forward = _tmpV1.set(0, 0, -1).applyQuaternion(camera.quaternion);
        const right = _tmpV2.set(1, 0, 0).applyQuaternion(camera.quaternion);
        const up = _tmpV3.set(0, 1, 0).applyQuaternion(camera.quaternion);
        this.hudSprite.position
          .copy(camera.position)
          .addScaledVector(forward, 0.75)
          .addScaledVector(right, -0.24)
          .addScaledVector(up, 0.16);

        this.hudUpdateAccum += dt;
        if (this.hudUpdateAccum >= 0.25) {
          this.hudUpdateAccum = 0;
          this._redrawHud();
        }
      }
    }
  }
}

const _tmpV1 = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpV3 = new THREE.Vector3();
