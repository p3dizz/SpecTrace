import * as THREE from 'three';
import { isOnboardingDone, setOnboardingDone } from './storage.js';

const CARDS = [
  {
    title: 'Сожми руку, чтобы притянуть частицы',
    sub: 'Удерживай кулак — частицы соберутся в мягкий шар в ладони',
    icon: 'fist',
  },
  {
    title: 'Резко раскрой, чтобы разбросать',
    sub: 'Быстрое раскрытие кулака создаёт волну разлёта частиц',
    icon: 'burst',
  },
  {
    title: 'Проведи рукой влево/вправо, чтобы сменить фигуру',
    sub: 'Быстрый взмах открытой ладонью переключает 24+ фигур',
    icon: 'swipe',
  },
  {
    title: 'Открой меню на запястье',
    sub: 'Коснись указательным пальцем светящейся кнопки на запястье',
    icon: 'wrist',
  },
];

export class OnboardingManager {
  constructor(scene) {
    this.scene = scene;
    this.active = !isOnboardingDone();
    this.elapsed = 0;
    this.freePlayDelay = 10.0;
    this.cardIndex = -1;
    this.cardTimer = 0;
    this.cardDuration = 5.5;

    // 3D Procedural Butterfly
    this.butterfly = new THREE.Group();
    const wingGeo = new THREE.PlaneGeometry(0.055, 0.075);
    wingGeo.translate(0.0275, 0, 0);
    const wingMat = new THREE.MeshBasicMaterial({
      color: 0x7ef2ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.leftWing = new THREE.Mesh(wingGeo, wingMat);
    this.rightWing = new THREE.Mesh(wingGeo, wingMat);
    this.rightWing.scale.x = -1;

    const bodyGeo = new THREE.CylinderGeometry(0.004, 0.003, 0.05, 8);
    bodyGeo.rotateX(Math.PI * 0.5);
    const bodyMat = new THREE.MeshBasicMaterial({ color: 0xffb3ff });
    const body = new THREE.Mesh(bodyGeo, bodyMat);

    this.butterfly.add(this.leftWing, this.rightWing, body);
    this.butterfly.visible = false;
    scene.add(this.butterfly);

    // Floating hint card
    this.canvas = document.createElement('canvas');
    this.canvas.width = 760;
    this.canvas.height = 180;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const cardMat = new THREE.SpriteMaterial({
      map: this.texture,
      transparent: true,
      depthTest: false,
    });
    this.cardSprite = new THREE.Sprite(cardMat);
    this.cardSprite.scale.set(0.54, 0.128, 1);
    this.cardSprite.visible = false;
    this.cardSprite.renderOrder = 20;
    scene.add(this.cardSprite);

    this._vA = new THREE.Vector3();
    this._vB = new THREE.Vector3();
  }

  restart() {
    setOnboardingDone(false);
    this.active = true;
    this.elapsed = 0;
    this.cardIndex = -1;
    this.cardTimer = 0;
    this.butterfly.visible = false;
    this.cardSprite.visible = false;
  }

  _drawCard(card) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, 760, 180);
    ctx.fillStyle = 'rgba(11, 16, 34, 0.88)';
    ctx.beginPath();
    ctx.roundRect(6, 6, 748, 168, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(106, 226, 255, 0.65)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Icon badge
    ctx.save();
    ctx.fillStyle = 'rgba(106, 226, 255, 0.16)';
    ctx.beginPath();
    ctx.arc(76, 90, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6ae2ff';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    if (card.icon === 'fist') {
      ctx.beginPath();
      ctx.arc(76, 92, 18, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.78;
        ctx.beginPath();
        ctx.moveTo(76 + Math.cos(a) * 34, 92 + Math.sin(a) * 34);
        ctx.lineTo(76 + Math.cos(a) * 23, 92 + Math.sin(a) * 23);
        ctx.stroke();
      }
    } else if (card.icon === 'burst') {
      ctx.beginPath();
      ctx.arc(76, 90, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#6ae2ff';
      ctx.fill();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(76 + Math.cos(a) * 16, 90 + Math.sin(a) * 16);
        ctx.lineTo(76 + Math.cos(a) * 34, 90 + Math.sin(a) * 34);
        ctx.stroke();
      }
    } else if (card.icon === 'swipe') {
      ctx.beginPath();
      ctx.moveTo(46, 90);
      ctx.lineTo(106, 90);
      ctx.moveTo(56, 78);
      ctx.lineTo(44, 90);
      ctx.lineTo(56, 102);
      ctx.moveTo(96, 78);
      ctx.lineTo(108, 90);
      ctx.lineTo(96, 102);
      ctx.stroke();
    } else {
      ctx.strokeRect(52, 74, 48, 32);
      ctx.fillStyle = '#b975ff';
      ctx.beginPath();
      ctx.arc(76, 90, 9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(card.title, 140, 76);
    ctx.fillStyle = '#a7b8dc';
    ctx.font = '19px system-ui, sans-serif';
    ctx.fillText(card.sub, 140, 116);

    this.texture.needsUpdate = true;
  }

  update(dt, camera, hands, menuOpen, time) {
    if (!this.active) return;

    this.elapsed += dt;
    if (this.elapsed < this.freePlayDelay) return;

    if (this.cardIndex === -1) {
      this.cardIndex = 0;
      this.cardTimer = 0;
      this._drawCard(CARDS[0]);
      this.butterfly.visible = true;
      this.cardSprite.visible = true;
    }

    this.cardTimer += dt;

    // Advance early when user performs the suggested gesture
    let completedStep = false;
    if (this.cardIndex === 0 && (hands.hands.left.isFistClosed || hands.hands.right.isFistClosed) && this.cardTimer > 1.2) {
      completedStep = true;
    } else if (this.cardIndex === 1 && (hands.hands.left.burstTriggered || hands.hands.right.burstTriggered)) {
      completedStep = true;
    } else if (this.cardIndex === 2 && (hands.hands.left.swipeDir !== 0 || hands.hands.right.swipeDir !== 0)) {
      completedStep = true;
    } else if (this.cardIndex === 3 && menuOpen) {
      completedStep = true;
    }

    if (completedStep || this.cardTimer >= this.cardDuration) {
      this.cardIndex++;
      this.cardTimer = 0;
      if (this.cardIndex >= CARDS.length) {
        this.active = false;
        this.butterfly.visible = false;
        this.cardSprite.visible = false;
        setOnboardingDone(true);
        return;
      }
      this._drawCard(CARDS[this.cardIndex]);
    }

    // Animate butterfly gently orbiting in front-right of player
    if (camera) {
      const fwd = this._vA.set(0, 0, -1).applyQuaternion(camera.quaternion);
      const right = this._vB.set(1, 0, 0).applyQuaternion(camera.quaternion);
      const targetPos = camera.position.clone()
        .addScaledVector(fwd, 0.72)
        .addScaledVector(right, 0.24 * Math.sin(time * 0.7));
      targetPos.y += 0.16 + Math.sin(time * 2.1) * 0.04;

      this.butterfly.position.lerp(targetPos, Math.min(1, dt * 4));
      this.butterfly.lookAt(camera.position);

      const flap = Math.sin(time * 16.0) * 0.75;
      this.leftWing.rotation.y = flap;
      this.rightWing.rotation.y = -flap;

      this.cardSprite.position
        .copy(camera.position)
        .addScaledVector(fwd, 0.78);
      this.cardSprite.position.y += 0.26;
    }
  }
}
