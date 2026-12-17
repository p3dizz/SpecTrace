import * as THREE from 'three';
import { COLOR_MODES } from './colorModes.js';
import { PALETTES } from './palettes.js';
import { SHAPES, drawShapeIcon } from './shapes.js';
import { ENVIRONMENTS } from './environments.js';
import { CONTAINER_CONFIG } from './config.js';
import { saveSettings } from './storage.js';

const TABS = [
  { id: 'colors', label: 'Цвета' },
  { id: 'physics', label: 'Физика' },
  { id: 'shapes', label: 'Фигуры' },
  { id: 'space', label: 'Пространство' },
  { id: 'audio', label: 'Звук' },
  { id: 'system', label: 'Система' },
];

const CONTAINER_STYLES = ['Forcefield', 'Невидимые', 'Уголки', 'Свечение'];
const SPRITE_SHAPES = ['Мягкий круг', 'Чёткий круг', 'Звезда', 'Квадрат'];

const PANEL_W = 0.46;
const PANEL_H = 0.33;
const CANVAS_W = 1024;
const CANVAS_H = 736;

export class WristMenu {
  constructor(scene) {
    this.scene = scene;
    this.isOpen = false;
    this.activeTab = 0;
    this.shapePage = 0;
    this.shapeSubView = 'grid'; // 'grid' | 'options'
    this.palettePage = 0;
    this.colorSubView = 'modes'; // 'modes' | 'palettes' | 'sliders'
    this.physicsPage = 0;

    // Wrist button
    this.wristBtnGroup = new THREE.Group();
    const btnGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.01, 20);
    this.wristBtnMat = new THREE.MeshBasicMaterial({
      color: 0x6ae2ff,
      transparent: true,
      opacity: 0.85,
    });
    this.wristBtnMesh = new THREE.Mesh(btnGeo, this.wristBtnMat);
    this.wristBtnMesh.rotation.x = Math.PI * 0.5;
    this.wristBtnGroup.add(this.wristBtnMesh);

    const ringGeo = new THREE.RingGeometry(0.024, 0.029, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xb975ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.75,
    });
    this.wristRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.wristBtnGroup.add(this.wristRingMesh);
    this.wristBtnGroup.visible = false;
    scene.add(this.wristBtnGroup);

    // Menu Panel Group
    this.panelGroup = new THREE.Group();
    this.panelGroup.visible = false;
    scene.add(this.panelGroup);

    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_W;
    this.canvas.height = CANVAS_H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearFilter;

    const panelGeo = new THREE.PlaneGeometry(PANEL_W, PANEL_H);
    const panelMat = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      side: THREE.DoubleSide,
    });
    this.panelMesh = new THREE.Mesh(panelGeo, panelMat);
    this.panelMesh.renderOrder = 10;
    this.panelGroup.add(this.panelMesh);

    // Live edge particles around panel perimeter (280 particles)
    this.edgeCount = 280;
    this._initEdgeParticles();

    // Hit regions rebuilt on each redraw
    this.hitRegions = [];
    this.hoverRegionId = null;
    this.cursorNorm = null; // { x, y } in canvas coords
    this.activeSlider = null;
    this.wristCooldown = 0;
    this.pokeCooldown = 0;
    this.dirty = true;

    this._vA = new THREE.Vector3();
    this._vB = new THREE.Vector3();
    this._invMat = new THREE.Matrix4();
  }

  _initEdgeParticles() {
    const count = this.edgeCount;
    this.edgePositions = new Float32Array(count * 3);
    this.edgeBase = new Float32Array(count * 3);
    this.edgeVel = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);

    const hw = PANEL_W * 0.505;
    const hh = PANEL_H * 0.505;
    const perim = 2 * (PANEL_W + PANEL_H);
    const c1 = new THREE.Color(0x6ae2ff);
    const c2 = new THREE.Color(0xb975ff);
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      let s = (i / count) * perim;
      let x = 0, y = 0;
      if (s < PANEL_W) { x = -hw + s; y = hh; }
      else if (s < PANEL_W + PANEL_H) { x = hw; y = hh - (s - PANEL_W); }
      else if (s < 2 * PANEL_W + PANEL_H) { x = hw - (s - PANEL_W - PANEL_H); y = -hh; }
      else { x = -hw; y = -hh + (s - 2 * PANEL_W - PANEL_H); }

      const z = (Math.random() - 0.5) * 0.012;
      this.edgeBase[i * 3] = x;
      this.edgeBase[i * 3 + 1] = y;
      this.edgeBase[i * 3 + 2] = z;
      this.edgePositions[i * 3] = x;
      this.edgePositions[i * 3 + 1] = y;
      this.edgePositions[i * 3 + 2] = z;

      tmp.copy(c1).lerp(c2, (Math.sin(i * 0.15) * 0.5 + 0.5));
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.edgePositions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.0085,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.edgePoints = new THREE.Points(geo, mat);
    this.edgePoints.renderOrder = 11;
    this.panelGroup.add(this.edgePoints);
  }

  _updateEdgeParticles(dt, hands, time) {
    if (!this.isOpen) return;
    this.panelGroup.updateMatrixWorld(true);
    this._invMat.copy(this.panelGroup.matrixWorld).invert();

    const tips = [];
    if (hands.hands.left.tracked) tips.push(this._vA.copy(hands.hands.left.indexTipPos).applyMatrix4(this._invMat).clone());
    if (hands.hands.right.tracked) tips.push(this._vB.copy(hands.hands.right.indexTipPos).applyMatrix4(this._invMat).clone());

    const pos = this.edgePositions;
    const base = this.edgeBase;
    const vel = this.edgeVel;
    const damp = Math.exp(-6.0 * dt);

    for (let i = 0; i < this.edgeCount; i++) {
      const i3 = i * 3;
      const bx = base[i3] + Math.sin(time * 2.2 + i * 0.3) * 0.003;
      const by = base[i3 + 1] + Math.cos(time * 1.9 + i * 0.4) * 0.003;
      const bz = base[i3 + 2];

      let ax = (bx - pos[i3]) * 28.0;
      let ay = (by - pos[i3 + 1]) * 28.0;
      let az = (bz - pos[i3 + 2]) * 28.0;

      for (let t = 0; t < tips.length; t++) {
        const dx = pos[i3] - tips[t].x;
        const dy = pos[i3 + 1] - tips[t].y;
        const dz = pos[i3 + 2] - tips[t].z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 0.0064 && d2 > 1e-7) {
          const d = Math.sqrt(d2);
          const push = (1.0 - d / 0.08) * 16.0;
          ax += (dx / d) * push;
          ay += (dy / d) * push;
          az += (dz / d) * push;
        }
      }

      vel[i3] = (vel[i3] + ax * dt) * damp;
      vel[i3 + 1] = (vel[i3 + 1] + ay * dt) * damp;
      vel[i3 + 2] = (vel[i3 + 2] + az * dt) * damp;

      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
    }

    this.edgePoints.geometry.attributes.position.needsUpdate = true;
  }

  open(camera) {
    this.isOpen = true;
    this.panelGroup.visible = true;
    if (camera) {
      const fwd = this._vA.set(0, 0, -1).applyQuaternion(camera.quaternion);
      fwd.y = Math.max(-0.25, Math.min(0.25, fwd.y));
      fwd.normalize();
      this.panelGroup.position.copy(camera.position).addScaledVector(fwd, 0.48);
      this.panelGroup.position.y -= 0.05;
      this.panelGroup.lookAt(camera.position);
    }
    this.dirty = true;
  }

  close() {
    this.isOpen = false;
    this.panelGroup.visible = false;
    this.activeSlider = null;
  }

  update(dt, hands, camera, settings, actions, time) {
    if (this.wristCooldown > 0) this.wristCooldown = Math.max(0, this.wristCooldown - dt);
    if (this.pokeCooldown > 0) this.pokeCooldown = Math.max(0, this.pokeCooldown - dt);

    const side = settings.menuWristSide === 'right' ? 'right' : 'left';
    const otherSide = side === 'left' ? 'right' : 'left';
    const wristHand = hands.hands[side];
    const pointerHand = hands.hands[otherSide];

    if (wristHand.tracked) {
      this.wristBtnGroup.visible = true;
      this.wristBtnGroup.position.copy(wristHand.wristPos);
      this.wristBtnGroup.position.y += 0.032;
      if (camera) this.wristBtnGroup.lookAt(camera.position);

      const pulse = 0.85 + 0.15 * Math.sin(time * 3.5);
      this.wristRingMesh.scale.setScalar(pulse);
      this.wristBtnMat.color.setHex(this.isOpen ? 0xb975ff : 0x6ae2ff);

      // Poke wrist button with opposite index tip
      if (pointerHand.tracked && this.wristCooldown <= 0) {
        const d = pointerHand.indexTipPos.distanceTo(this.wristBtnGroup.position);
        if (d < 0.042) {
          this.wristCooldown = 0.45;
          actions.playClick(this.isOpen ? 520 : 820);
          if (this.isOpen) this.close();
          else this.open(camera);
        }
      }
    } else {
      this.wristBtnGroup.visible = false;
    }

    if (!this.isOpen) return false;

    this._updateEdgeParticles(dt, hands, time);

    // Handle pointer interaction with panel from either hand's index tip
    let interacting = false;
    let newHover = null;
    this.cursorNorm = null;

    this.panelGroup.updateMatrixWorld(true);
    this._invMat.copy(this.panelGroup.matrixWorld).invert();

    const candidateHands = [hands.hands.right, hands.hands.left];
    for (const h of candidateHands) {
      if (!h.tracked) continue;
      this._vA.copy(h.indexTipPos).applyMatrix4(this._invMat);
      const lx = this._vA.x;
      const ly = this._vA.y;
      const lz = this._vA.z;

      if (Math.abs(lx) <= PANEL_W * 0.56 && Math.abs(ly) <= PANEL_H * 0.56 && Math.abs(lz) < 0.08) {
        interacting = true;
        const cx = ((lx / PANEL_W) + 0.5) * CANVAS_W;
        const cy = (0.5 - (ly / PANEL_H)) * CANVAS_H;
        this.cursorNorm = { x: cx, y: cy };

        // Active slider drag (pinch or close touch)
        if (this.activeSlider && (h.isPinching || Math.abs(lz) < 0.032)) {
          const r = this.activeSlider;
          const t = THREE.MathUtils.clamp((cx - r.x) / r.w, 0, 1);
          const val = r.min + t * (r.max - r.min);
          if (Math.abs(settings[r.key] - val) > 0.0005) {
            settings[r.key] = val;
            saveSettings(settings);
            this.dirty = true;
            if (r.onChange) r.onChange(val);
          }
          break;
        } else if (this.activeSlider && !h.isPinching && Math.abs(lz) > 0.04) {
          this.activeSlider = null;
        }

        // Hover hit test
        for (const reg of this.hitRegions) {
          if (cx >= reg.x && cx <= reg.x + reg.w && cy >= reg.y && cy <= reg.y + reg.h) {
            newHover = reg.id;
            // Slider engagement on pinch or poke
            if (reg.type === 'slider' && (h.pinchJustStarted || Math.abs(lz) < 0.026)) {
              this.activeSlider = reg;
              const t = THREE.MathUtils.clamp((cx - reg.x) / reg.w, 0, 1);
              settings[reg.key] = reg.min + t * (reg.max - reg.min);
              saveSettings(settings);
              this.dirty = true;
              if (reg.onChange) reg.onChange(settings[reg.key]);
            } else if (reg.type === 'button' && Math.abs(lz) < 0.024 && this.pokeCooldown <= 0) {
              this.pokeCooldown = 0.24;
              actions.playClick(740);
              reg.onClick();
              saveSettings(settings);
              this.dirty = true;
            }
            break;
          }
        }
        break;
      }
    }

    if (!interacting) this.activeSlider = null;
    if (newHover !== this.hoverRegionId) {
      this.hoverRegionId = newHover;
      this.dirty = true;
    }

    if (this.dirty || this.cursorNorm) {
      this._renderCanvas(settings, actions);
      this.dirty = false;
    }

    return interacting;
  }

  _addButton(id, x, y, w, h, label, active, onClick, opts = {}) {
    const ctx = this.ctx;
    const isHover = this.hoverRegionId === id;
    ctx.save();
    ctx.fillStyle = active
      ? 'rgba(106, 226, 255, 0.28)'
      : isHover
        ? 'rgba(255, 255, 255, 0.14)'
        : 'rgba(255, 255, 255, 0.06)';
    ctx.strokeStyle = active ? '#6ae2ff' : isHover ? 'rgba(255,255,255,0.45)' : 'rgba(150, 180, 255, 0.22)';
    ctx.lineWidth = active ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, opts.radius ?? 12);
    ctx.fill();
    ctx.stroke();

    if (label) {
      ctx.fillStyle = active ? '#ffffff' : '#dbe6ff';
      ctx.font = opts.font || '600 20px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + w / 2, y + h / 2);
    }
    ctx.restore();

    this.hitRegions.push({ id, type: 'button', x, y, w, h, onClick });
  }

  _addSlider(id, x, y, w, h, label, key, settings, min, max, formatFn, onChange) {
    const ctx = this.ctx;
    const val = settings[key];
    const t = THREE.MathUtils.clamp((val - min) / (max - min), 0, 1);

    ctx.save();
    ctx.fillStyle = '#cbd8f6';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, x, y + 18);

    ctx.fillStyle = '#6ae2ff';
    ctx.textAlign = 'right';
    ctx.fillText(formatFn ? formatFn(val) : val.toFixed(2), x + w, y + 18);

    const trackY = y + 34;
    const trackH = 14;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.beginPath();
    ctx.roundRect(x, trackY, w, trackH, 7);
    ctx.fill();

    ctx.fillStyle = '#6ae2ff';
    ctx.beginPath();
    ctx.roundRect(x, trackY, Math.max(14, w * t), trackH, 7);
    ctx.fill();

    const knobX = x + w * t;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(knobX, trackY + trackH / 2, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    this.hitRegions.push({ id, type: 'slider', x, y: y + 10, w, h: h - 10, key, min, max, onChange });
  }

  _renderCanvas(settings, actions) {
    const ctx = this.ctx;
    this.hitRegions = [];

    ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.fillStyle = 'rgba(11, 16, 32, 0.92)';
    ctx.beginPath();
    ctx.roundRect(6, 6, CANVAS_W - 12, CANVAS_H - 12, 28);
    ctx.fill();
    ctx.strokeStyle = 'rgba(106, 226, 255, 0.35)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Top tab bar + close button
    const tabW = 142;
    for (let i = 0; i < TABS.length; i++) {
      this._addButton(
        `tab_${i}`,
        22 + i * (tabW + 8),
        20,
        tabW,
        52,
        TABS[i].label,
        this.activeTab === i,
        () => { this.activeTab = i; }
      );
    }
    this._addButton('close_btn', CANVAS_W - 76, 20, 52, 52, '✕', false, () => this.close());

    const bodyX = 28;
    const bodyY = 92;
    const bodyW = CANVAS_W - 56;

    if (this.activeTab === 0) {
      // ЦВЕТА
      const subTabs = [
        { id: 'modes', label: 'Режимы (11)' },
        { id: 'palettes', label: 'Палитры (24)' },
        { id: 'sliders', label: 'Настройки цвета' },
      ];
      subTabs.forEach((st, i) => {
        this._addButton(`csub_${st.id}`, bodyX + i * 326, bodyY, 314, 46, st.label, this.colorSubView === st.id, () => {
          this.colorSubView = st.id;
        });
      });

      const cy = bodyY + 62;
      if (this.colorSubView === 'modes') {
        const cols = 3;
        const bw = 310;
        const bh = 112;
        COLOR_MODES.forEach((m, i) => {
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = bodyX + col * (bw + 19);
          const y = cy + row * (bh + 14);
          this._addButton(`cmode_${i}`, x, y, bw, bh, '', settings.colorModeIndex === i, () => {
            settings.colorModeIndex = i;
          });
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 21px system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(m.name + (m.bonus ? ' ★ Бонус' : ''), x + 16, y + 40);
          ctx.fillStyle = '#9db0d8';
          ctx.font = '16px system-ui, sans-serif';
          ctx.fillText(m.desc, x + 16, y + 74);
        });
      } else if (this.colorSubView === 'palettes') {
        const perPage = 12;
        const start = this.palettePage * perPage;
        const cols = 4;
        const bw = 228;
        const bh = 116;
        for (let i = 0; i < perPage && start + i < PALETTES.length; i++) {
          const pIdx = start + i;
          const pal = PALETTES[pIdx];
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = bodyX + col * (bw + 18);
          const y = cy + row * (bh + 16);
          this._addButton(`pal_${pIdx}`, x, y, bw, bh, '', settings.paletteIndex === pIdx, () => {
            settings.paletteIndex = pIdx;
          });

          // Gradient preview bar
          const grad = ctx.createLinearGradient(x + 14, 0, x + bw - 14, 0);
          pal.stops.forEach((hex, si) => grad.addColorStop(si / (pal.stops.length - 1), hex));
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect(x + 14, y + 16, bw - 28, 38, 8);
          ctx.fill();

          ctx.fillStyle = '#eef3ff';
          ctx.font = '600 18px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(pal.name, x + bw / 2, y + 84);
        }

        // Pagination + auto-cycle
        const navY = cy + 404;
        this._addButton('pal_prev', bodyX, navY, 150, 52, '◀ Назад', false, () => {
          this.palettePage = (this.palettePage + 1) % 2;
        });
        this._addButton('pal_next', bodyX + 166, navY, 150, 52, 'Далее ▶', false, () => {
          this.palettePage = (this.palettePage + 1) % 2;
        });
        this._addButton('pal_auto', bodyX + 340, navY, 310, 52, `Авто-смена: ${settings.autoCyclePalettes ? 'ВКЛ' : 'ВЫКЛ'}`, settings.autoCyclePalettes, () => {
          settings.autoCyclePalettes = !settings.autoCyclePalettes;
        });
        this._addSlider('pal_int', bodyX + 670, navY - 6, 290, 58, 'Интервал', 'autoCycleInterval', settings, 4, 30, (v) => `${Math.round(v)} с`);
      } else {
        // Color sliders + per-particle drift + sprite shape + trails
        const sw = 460;
        this._addSlider('c_hue', bodyX, cy, sw, 58, 'Сдвиг оттенка', 'hueShift', settings, 0, 1, (v) => `${Math.round(v * 360)}°`);
        this._addSlider('c_sat', bodyX + 500, cy, sw, 58, 'Насыщенность', 'saturation', settings, 0, 1.8, (v) => `${Math.round(v * 100)}%`);
        this._addSlider('c_bri', bodyX, cy + 72, sw, 58, 'Яркость', 'brightness', settings, 0.3, 1.8, (v) => `${Math.round(v * 100)}%`);
        this._addSlider('c_glow', bodyX + 500, cy + 72, sw, 58, 'Свечение', 'glowIntensity', settings, 0.2, 2.0, (v) => `${Math.round(v * 100)}%`);
        this._addSlider('c_size', bodyX, cy + 144, sw, 58, 'Размер частиц', 'particleSize', settings, 0.4, 2.2, (v) => `${v.toFixed(2)}x`);
        this._addButton('c_trails', bodyX + 500, cy + 150, sw, 52, `Шлейфы: ${settings.trailsEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.trailsEnabled, () => {
          settings.trailsEnabled = !settings.trailsEnabled;
        });

        this._addButton('c_drift_tog', bodyX, cy + 222, sw, 54, `Перелив каждого шарика: ${settings.colorDriftEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.colorDriftEnabled, () => {
          settings.colorDriftEnabled = !settings.colorDriftEnabled;
        });
        this._addSlider('c_drift_spd', bodyX + 500, cy + 216, sw, 58, 'Скорость перелива шариков', 'colorDriftSpeed', settings, 0.05, 2.0, (v) => `${v.toFixed(2)}x`);

        ctx.fillStyle = '#9db0d8';
        ctx.font = '600 18px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Форма спрайта:', bodyX, cy + 312);
        SPRITE_SHAPES.forEach((spName, idx) => {
          this._addButton(`sp_${idx}`, bodyX + idx * 244, cy + 328, 232, 56, spName, settings.spriteShape === idx, () => {
            settings.spriteShape = idx;
          });
        });
      }
    } else if (this.activeTab === 1) {
      // ФИЗИКА (3 sub-tabs)
      this._addButton('ph_p0', bodyX, bodyY, 314, 46, 'Основные и Шар', this.physicsPage === 0, () => { this.physicsPage = 0; });
      this._addButton('ph_p1', bodyX + 327, bodyY, 314, 46, 'Кулак и Взрыв', this.physicsPage === 1, () => { this.physicsPage = 1; });
      this._addButton('ph_p2', bodyX + 654, bodyY, 314, 46, 'Следование и Sculpt', this.physicsPage === 2, () => { this.physicsPage = 2; });

      const py = bodyY + 66;
      const sw = 460;
      if (this.physicsPage === 0) {
        this._addSlider('p_coh', bodyX, py, sw, 62, 'Сцепление частиц', 'cohesion', settings, 0, 1.3);
        this._addSlider('p_amb', bodyX + 500, py, sw, 62, 'Фоновое движение (Ambient)', 'ambient', settings, 0, 1.2);
        this._addSlider('p_damp', bodyX, py + 88, sw, 62, 'Вязкость / Демпфирование', 'damping', settings, 0, 1.0);
        this._addSlider('p_ovol', bodyX + 500, py + 88, sw, 62, 'Объём шара в ладони', 'orbVolume', settings, 0.03, 0.14, (v) => `${(v * 100).toFixed(1)} см`);
        this._addSlider('p_swirl', bodyX, py + 176, sw, 62, 'Закрутка внутри шара', 'orbSwirl', settings, 0, 1.5);
        this._addButton('p_sculpt', bodyX + 500, py + 184, sw, 56, `Sculpt Mode (пластилин): ${settings.sculptMode ? 'ВКЛ' : 'ВЫКЛ'}`, settings.sculptMode, () => {
          settings.sculptMode = !settings.sculptMode;
        });
      } else if (this.physicsPage === 1) {
        this._addSlider('p_fsens', bodyX, py, sw, 62, 'Чувствительность кулака', 'fistSensitivity', settings, 0.1, 1.0);
        this._addSlider('p_fpull', bodyX + 500, py, sw, 62, 'Сила притяжения кулака', 'fistPullForce', settings, 0.2, 2.2);
        this._addSlider('p_burst', bodyX, py + 96, sw, 62, 'Сила разброса при раскрытии', 'burstForce', settings, 0.2, 2.2);
        this._addSlider('p_hrad', bodyX + 500, py + 96, sw, 62, 'Радиус влияния руки', 'handRadius', settings, 0.12, 0.48, (v) => `${v.toFixed(2)} м`);
      } else {
        this._addButton('p_follow_tog', bodyX, py, sw, 56, `Следование за рукой: ${settings.handFollowEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.handFollowEnabled, () => {
          settings.handFollowEnabled = !settings.handFollowEnabled;
        });
        this._addButton('p_grav_tog', bodyX + 500, py, sw, 56, `Гравитация вниз: ${settings.gravityEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.gravityEnabled, () => {
          settings.gravityEnabled = !settings.gravityEnabled;
        });
        this._addSlider('p_fstr', bodyX, py + 86, sw, 62, 'Сила следования', 'handFollowStrength', settings, 0, 1.5);
        this._addSlider('p_gstr', bodyX + 500, py + 86, sw, 62, 'Сила гравитации', 'gravityStrength', settings, 0.05, 1.5);
        this._addSlider('p_frad', bodyX, py + 176, sw, 62, 'Радиус следования', 'handFollowRadius', settings, 0.08, 0.42, (v) => `${v.toFixed(2)} м`);
      }
    } else if (this.activeTab === 2) {
      // ФИГУРЫ
      this._addButton('shp_vgrid', bodyX, bodyY, 474, 44, 'Сетка фигур (25)', this.shapeSubView === 'grid', () => { this.shapeSubView = 'grid'; });
      this._addButton('shp_vopt', bodyX + 494, bodyY, 474, 44, 'Параметры фигуры и Свайпа', this.shapeSubView === 'options', () => { this.shapeSubView = 'options'; });

      const sy = bodyY + 56;
      if (this.shapeSubView === 'grid') {
        const cols = 6;
        const bw = 152;
        const bh = 88;
        const gridPerPage = 24;
        const start = this.shapePage * gridPerPage;

        for (let i = 0; i < gridPerPage && start + i < SHAPES.length; i++) {
          const sIdx = start + i;
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = bodyX + col * (bw + 11);
          const y = sy + row * (bh + 8);
          const active = settings.shapeIndex === sIdx;
          this._addButton(`shp_${sIdx}`, x, y, bw, bh, '', active, () => {
            settings.shapeIndex = sIdx;
          });
          drawShapeIcon(ctx, sIdx, x + bw / 2, y + 32, 20, active ? '#ffffff' : '#6ae2ff');
          ctx.fillStyle = '#dbe6ff';
          ctx.font = '600 13px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(SHAPES[sIdx].name, x + bw / 2, y + 72);
        }

        const optY = sy + 392;
        this._addButton('shp_pg', bodyX, optY, 130, 52, `Стр ${this.shapePage + 1}/2`, false, () => {
          this.shapePage = (this.shapePage + 1) % 2;
        });
        this._addButton('shp_free', bodyX + 140, optY, 145, 52, 'Свободно', settings.shapeIndex === 0, () => {
          settings.shapeIndex = 0;
        });
        this._addButton('shp_cnt', bodyX + 295, optY, 155, 52, settings.shapeContourOnly ? 'Контур' : 'Заливка', settings.shapeContourOnly, () => {
          settings.shapeContourOnly = !settings.shapeContourOnly;
        });
        this._addButton('shp_3d', bodyX + 460, optY, 100, 52, settings.shapeIs3D ? '3D' : '2D', settings.shapeIs3D, () => {
          settings.shapeIs3D = !settings.shapeIs3D;
        });
        this._addButton('shp_swp', bodyX + 570, optY, 185, 52, `Свайп: ${settings.swipeShapesEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.swipeShapesEnabled, () => {
          settings.swipeShapesEnabled = !settings.swipeShapesEnabled;
        });
        this._addButton('shp_norea', bodyX + 765, optY, 203, 52, `Не собирать: ${settings.noReassembleAfterBurst ? 'ДА' : 'НЕТ'}`, settings.noReassembleAfterBurst, () => {
          settings.noReassembleAfterBurst = !settings.noReassembleAfterBurst;
        });
      } else {
        const sw = 460;
        this._addSlider('shp_hold', bodyX, sy + 6, sw, 60, 'Сила удержания фигуры', 'shapeHoldStrength', settings, 0.1, 1.0);
        this._addSlider('shp_scale', bodyX + 500, sy + 6, sw, 60, 'Размер фигуры', 'shapeScale', settings, 0.3, 1.15);
        this._addSlider('shp_breath', bodyX, sy + 88, sw, 60, 'Дыхание фигуры', 'shapeBreath', settings, 0, 1.5);
        this._addSlider('shp_swpspd', bodyX + 500, sy + 88, sw, 60, 'Порог скорости свайпа', 'swipeSpeedThreshold', settings, 0.5, 2.2, (v) => `${v.toFixed(2)} м/с`);
        this._addSlider('shp_swpcd', bodyX, sy + 170, sw, 60, 'Кулдаун свайпа', 'swipeCooldown', settings, 0.25, 1.5, (v) => `${v.toFixed(2)} с`);
        this._addButton('shp_swp2', bodyX + 500, sy + 176, sw, 54, `Свайп для смены фигур: ${settings.swipeShapesEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.swipeShapesEnabled, () => {
          settings.swipeShapesEnabled = !settings.swipeShapesEnabled;
        });
        this._addButton('shp_cnt2', bodyX, sy + 260, 305, 56, `Режим: ${settings.shapeContourOnly ? 'Контур' : 'Заливка'}`, settings.shapeContourOnly, () => {
          settings.shapeContourOnly = !settings.shapeContourOnly;
        });
        this._addButton('shp_3d2', bodyX + 325, sy + 260, 305, 56, `Глубина: ${settings.shapeIs3D ? '3D' : '2D'}`, settings.shapeIs3D, () => {
          settings.shapeIs3D = !settings.shapeIs3D;
        });
        this._addButton('shp_norea2', bodyX + 650, sy + 260, 318, 56, `Не собирать после взрыва: ${settings.noReassembleAfterBurst ? 'ДА' : 'НЕТ'}`, settings.noReassembleAfterBurst, () => {
          settings.noReassembleAfterBurst = !settings.noReassembleAfterBurst;
        });
      }
    } else if (this.activeTab === 3) {
      // ПРОСТРАНСТВО
      ctx.fillStyle = '#9db0d8';
      ctx.font = '600 19px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Стиль стенок контейнера:', bodyX, bodyY + 22);
      CONTAINER_STYLES.forEach((st, i) => {
        this._addButton(`csty_${i}`, bodyX + i * 244, bodyY + 36, 232, 54, st, settings.containerStyle === i, () => {
          settings.containerStyle = i;
        });
      });

      this._addSlider('sp_csize', bodyX, bodyY + 112, 460, 62, 'Размер контейнера', 'containerSize', settings, CONTAINER_CONFIG.minSize, CONTAINER_CONFIG.maxSize, (v) => `${v.toFixed(2)} м`);
      this._addSlider('sp_inertia', bodyX + 500, bodyY + 112, 460, 62, 'Инерция «снежного шара»', 'snowglobeInertia', settings, 0, 2.0, (v) => `${v.toFixed(2)}x`);

      this._addButton('sp_recenter', bodyX, bodyY + 194, 460, 54, 'Перецентрировать куб перед собой', false, () => {
        actions.recenterContainer();
      });
      this._addButton('sp_lock', bodyX + 500, bodyY + 194, 460, 54, `Зафиксировать куб: ${settings.containerLocked ? 'ДА' : 'НЕТ'}`, settings.containerLocked, () => {
        settings.containerLocked = !settings.containerLocked;
      });

      ctx.fillStyle = '#9db0d8';
      ctx.fillText('Окружение (без перезапуска XR):', bodyX, bodyY + 276);
      const envCols = 3;
      const envW = Math.floor((bodyW - (envCols - 1) * 14) / envCols);
      const envH = 62;
      ENVIRONMENTS.forEach((env, i) => {
        const col = i % envCols;
        const row = Math.floor(i / envCols);
        this._addButton(
          `env_${i}`,
          bodyX + col * (envW + 14),
          bodyY + 294 + row * (envH + 12),
          envW,
          envH,
          env.name,
          settings.environmentIndex === i,
          () => {
            settings.environmentIndex = i;
          },
          { font: '600 19px system-ui, sans-serif' }
        );
      });
    } else if (this.activeTab === 4) {
      // ЗВУК
      this._addButton('au_tog', bodyX, bodyY + 10, 460, 64, `Музыка: ${settings.musicEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.musicEnabled, () => {
        settings.musicEnabled = !settings.musicEnabled;
      });
      this._addButton('au_sfx', bodyX + 500, bodyY + 10, 460, 64, `Звуки интерфейса и частиц: ${settings.sfxEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.sfxEnabled, () => {
        settings.sfxEnabled = !settings.sfxEnabled;
      });

      this._addSlider('au_vol', bodyX, bodyY + 108, 960, 68, 'Громкость музыки', 'musicVolume', settings, 0, 1, (v) => `${Math.round(v * 100)}%`);
      this._addSlider('au_rea', bodyX, bodyY + 206, 960, 68, 'Реактивность частиц на музыку', 'audioReactivity', settings, 0, 1, (v) => `${Math.round(v * 100)}%`);

      const trackInfo = actions.getAudioTrackInfo();
      ctx.fillStyle = '#9db0d8';
      ctx.font = '18px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`Текущий источник: ${trackInfo}`, bodyX, bodyY + 324);

      if (actions.isCustomTrack()) {
        this._addButton('au_proc', bodyX, bodyY + 346, 360, 56, 'Вернуть встроенный Synthwave', false, () => {
          actions.useProceduralMusic();
        });
      }
    } else if (this.activeTab === 5) {
      // СИСТЕМА
      this._addButton('sy_wrist', bodyX, bodyY + 10, 460, 64, `Запястье меню: ${settings.menuWristSide === 'left' ? 'Левое' : 'Правое'}`, false, () => {
        settings.menuWristSide = settings.menuWristSide === 'left' ? 'right' : 'left';
      });
      this._addButton('sy_fps', bodyX + 500, bodyY + 10, 460, 64, `Показ FPS и отладки: ${settings.showFpsOverlay ? 'ВКЛ' : 'ВЫКЛ'}`, settings.showFpsOverlay, () => {
        settings.showFpsOverlay = !settings.showFpsOverlay;
      });

      this._addButton('sy_demo', bodyX, bodyY + 104, 460, 64, `Demo Mode (автосброс): ${settings.demoModeEnabled ? 'ВКЛ' : 'ВЫКЛ'}`, settings.demoModeEnabled, () => {
        settings.demoModeEnabled = !settings.demoModeEnabled;
      });
      this._addSlider('sy_dtout', bodyX + 500, bodyY + 98, 460, 66, 'Таймаут Demo Mode', 'demoTimeoutSeconds', settings, 10, 60, (v) => `${Math.round(v)} с`);

      this._addButton('sy_onb', bodyX, bodyY + 200, 308, 62, 'Обучение (бабочка)', false, () => {
        actions.restartOnboarding();
        this.close();
      });
      this._addButton('sy_rst_cube', bodyX + 326, bodyY + 200, 308, 62, 'Собрать в куб', false, () => {
        actions.resetParticles();
      });
      const tierLabels = { auto: 'Авто', high: '10 976', medium: '6 912', low: '4 096' };
      const tierOrder = ['auto', 'high', 'medium', 'low'];
      this._addButton('sy_tier', bodyX + 652, bodyY + 200, 308, 62, `Частиц: ${tierLabels[settings.particleTier] || 'Авто'}`, false, () => {
        const cur = tierOrder.indexOf(settings.particleTier);
        settings.particleTier = tierOrder[(cur + 1) % tierOrder.length];
        actions.applyParticleTier();
      });

      this._addButton('sy_rst_all', bodyX, bodyY + 296, 960, 68, 'Сбросить все настройки к умолчанию', false, () => {
        actions.resetAllSettings();
      });
    }

    // Draw fingertip hover cursor
    if (this.cursorNorm) {
      ctx.save();
      ctx.fillStyle = 'rgba(106, 226, 255, 0.9)';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(this.cursorNorm.x, this.cursorNorm.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    this.texture.needsUpdate = true;
  }
}
