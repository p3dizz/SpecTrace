import * as THREE from 'three';

export const PALETTES = [
  { id: 'neon', name: 'Неон', stops: ['#0a1045', '#00e5ff', '#ff2cf0', '#fff066'] },
  { id: 'rainbow', name: 'Радуга', stops: ['#ff2e63', '#ff9a3c', '#f9ed69', '#2ec4b6', '#5e60ce'] },
  { id: 'aurora', name: 'Аврора', stops: ['#071e26', '#00f5a0', '#00d9f5', '#9d4edd', '#f72585'] },
  { id: 'sunset', name: 'Закат', stops: ['#1a083d', '#841c58', '#eb4d55', '#ff9a3c', '#ffe66d'] },
  { id: 'ocean', name: 'Океан', stops: ['#021b33', '#004e89', '#00a6fb', '#56cfe1', '#caf0f8'] },
  { id: 'lava', name: 'Лава', stops: ['#140502', '#6a040f', '#dc2f02', '#f48c06', '#ffea9f'] },
  { id: 'candy', name: 'Леденец', stops: ['#ff70a6', '#ff9770', '#ffd670', '#70d6ff', '#e9ff70'] },
  { id: 'cyberpunk', name: 'Киберпанк', stops: ['#0d0221', '#541388', '#ff007f', '#00f5d4', '#fcee09'] },
  { id: 'forest', name: 'Лес', stops: ['#081c15', '#1b4332', '#40916c', '#95d5b2', '#e9f5db'] },
  { id: 'ice', name: 'Лёд', stops: ['#0d1b2a', '#2b5876', '#5ea8d8', '#b8e1ff', '#ffffff'] },
  { id: 'galaxy', name: 'Галактика', stops: ['#090418', '#3c096c', '#7b2cbf', '#4cc9f0', '#f72585'] },
  { id: 'mono', name: 'Монохром', stops: ['#12141a', '#495057', '#adb5bd', '#e9ecef', '#ffffff'] },
  { id: 'gold', name: 'Золото', stops: ['#1e1306', '#6b420c', '#c88d21', '#ffd166', '#fff3c4'] },
  { id: 'vaporwave', name: 'Вейпорвейв', stops: ['#240046', '#7209b7', '#f72585', '#4cc9f0', '#80ffdb'] },
  { id: 'toxic', name: 'Токсик', stops: ['#0b1307', '#1f4d13', '#55d61c', '#ccff33', '#f4ff99'] },
  { id: 'sakura', name: 'Сакура', stops: ['#2d0b1e', '#8f2d56', '#ff758f', '#ffb3c1', '#fff0f3'] },
  { id: 'fire_ice', name: 'Огонь и лёд', stops: ['#0066ff', '#00e5ff', '#ffffff', '#ff7700', '#ff0022'] },
  { id: 'deep_sea', name: 'Глубоководье', stops: ['#030414', '#081b4b', '#005f73', '#0a9396', '#94d2bd'] },
  { id: 'northern', name: 'Северное сияние', stops: ['#04131c', '#0b5345', '#1abc9c', '#82e0aa', '#a569bd'] },
  { id: 'retro', name: 'Ретро-синтвейв', stops: ['#120428', '#ff0055', '#ff6b00', '#ffd000', '#00d9ff'] },
  { id: 'mint', name: 'Мята', stops: ['#06241f', '#126b5c', '#2ec4b6', '#80ffdb', '#e2fff8'] },
  { id: 'violet', name: 'Фиолет', stops: ['#10002b', '#3c096c', '#7b2cbf', '#c77dff', '#f3d9ff'] },
  { id: 'amber', name: 'Янтарь', stops: ['#260d02', '#7f2c00', '#d96b00', '#ffb703', '#ffe8a3'] },
  { id: 'electric', name: 'Электрик', stops: ['#03071e', '#023e8a', '#0096c7', '#48cae4', '#ffffff'] },
];

function createPaletteTexture(stops) {
  const width = 256;
  const data = new Uint8Array(width * 4);
  const colors = stops.map((hex) => new THREE.Color(hex));
  const tmp = new THREE.Color();

  for (let i = 0; i < width; i++) {
    const t = i / (width - 1);
    const scaled = t * (colors.length - 1);
    const idx = Math.min(colors.length - 2, Math.floor(scaled));
    const frac = scaled - idx;
    tmp.copy(colors[idx]).lerp(colors[idx + 1], frac);
    data[i * 4] = Math.round(tmp.r * 255);
    data[i * 4 + 1] = Math.round(tmp.g * 255);
    data[i * 4 + 2] = Math.round(tmp.b * 255);
    data[i * 4 + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export class PaletteManager {
  constructor() {
    this.textures = PALETTES.map((p) => createPaletteTexture(p.stops));
    this.currentIndex = 0;
    this.fromIndex = 0;
    this.toIndex = 0;
    this.mix = 1.0;
    this.transitionDuration = 0.85;
    this.autoCycleTimer = 0;
  }

  setPalette(index) {
    const safeIdx = ((index % PALETTES.length) + PALETTES.length) % PALETTES.length;
    if (safeIdx === this.toIndex) return;
    this.fromIndex = this.mix > 0.5 ? this.toIndex : this.fromIndex;
    this.toIndex = safeIdx;
    this.currentIndex = safeIdx;
    this.mix = 0.0;
  }

  update(dt, settings) {
    if (settings.paletteIndex !== this.currentIndex && !settings.autoCyclePalettes) {
      this.setPalette(settings.paletteIndex);
    }

    if (settings.autoCyclePalettes) {
      this.autoCycleTimer += dt;
      const interval = Math.max(3, settings.autoCycleInterval || 12);
      if (this.autoCycleTimer >= interval) {
        this.autoCycleTimer = 0;
        const nextIdx = (this.currentIndex + 1) % PALETTES.length;
        settings.paletteIndex = nextIdx;
        this.setPalette(nextIdx);
      }
    } else {
      this.autoCycleTimer = 0;
    }

    if (this.mix < 1.0) {
      this.mix = Math.min(1.0, this.mix + dt / this.transitionDuration);
    }

    return {
      texA: this.textures[this.fromIndex],
      texB: this.textures[this.toIndex],
      mix: this.mix,
    };
  }
}
