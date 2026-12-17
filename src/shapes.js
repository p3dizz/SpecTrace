import * as THREE from 'three';
import { morton3D } from './sim.js';

export const SHAPES = [
  { id: 'free', name: 'Свободно', has3D: false },
  { id: 'heart', name: 'Сердце', has3D: true },
  { id: 'square', name: 'Квадрат', has3D: true },
  { id: 'circle', name: 'Круг', has3D: true },
  { id: 'triangle', name: 'Треугольник', has3D: true },
  { id: 'star', name: 'Звезда', has3D: true },
  { id: 'diamond', name: 'Ромб', has3D: true },
  { id: 'cross', name: 'Крест', has3D: true },
  { id: 'hexagon', name: 'Шестиугольник', has3D: true },
  { id: 'arrow', name: 'Стрелка', has3D: true },
  { id: 'lightning', name: 'Молния', has3D: true },
  { id: 'crescent', name: 'Полумесяц', has3D: true },
  { id: 'smile', name: 'Улыбка', has3D: true },
  { id: 'flower', name: 'Цветок', has3D: true },
  { id: 'butterfly', name: 'Бабочка', has3D: true },
  { id: 'infinity', name: 'Бесконечность', has3D: true },
  { id: 'spiral', name: 'Спираль', has3D: true },
  { id: 'wave', name: 'Волна', has3D: true },
  { id: 'sphere', name: 'Сфера', has3D: false },
  { id: 'cube', name: 'Куб', has3D: false },
  { id: 'pyramid', name: 'Пирамида', has3D: false },
  { id: 'torus', name: 'Тор', has3D: false },
  { id: 'cylinder', name: 'Цилиндр', has3D: false },
  { id: 'dna', name: 'Спираль ДНК', has3D: false },
  { id: 'galaxy', name: 'Галактика', has3D: false },
];

// Deterministic PRNG for clean repeatable point clouds
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function samplePolyline(poly, t, closed = true) {
  const pts = closed ? [...poly, poly[0]] : poly;
  const segLens = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dy);
    segLens.push(len);
    total += len;
  }
  let target = t * total;
  for (let i = 0; i < segLens.length; i++) {
    if (target <= segLens[i] || i === segLens.length - 1) {
      const f = segLens[i] > 1e-6 ? target / segLens[i] : 0;
      return [
        pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f,
        pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f,
      ];
    }
    target -= segLens[i];
  }
  return pts[0];
}

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function makeRegularPolygon(sides, rot = 0, r = 0.85) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

function makeStarPolygon(points = 5, outerR = 0.88, innerR = 0.38) {
  const pts = [];
  for (let i = 0; i < points * 2; i++) {
    const a = Math.PI / 2 + (i / (points * 2)) * Math.PI * 2;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

const POLY_DEFS = {
  square: [[-0.78, -0.78], [0.78, -0.78], [0.78, 0.78], [-0.78, 0.78]],
  triangle: makeRegularPolygon(3, Math.PI / 2, 0.9),
  star: makeStarPolygon(5, 0.9, 0.38),
  diamond: [[0, 0.92], [0.68, 0], [0, -0.92], [-0.68, 0]],
  cross: [
    [-0.26, 0.84], [0.26, 0.84], [0.26, 0.26], [0.84, 0.26],
    [0.84, -0.26], [0.26, -0.26], [0.26, -0.84], [-0.26, -0.84],
    [-0.26, -0.26], [-0.84, -0.26], [-0.84, 0.26], [-0.26, 0.26],
  ],
  hexagon: makeRegularPolygon(6, 0, 0.86),
  arrow: [
    [-0.85, 0.24], [0.15, 0.24], [0.15, 0.62], [0.9, 0],
    [0.15, -0.62], [0.15, -0.24], [-0.85, -0.24],
  ],
  lightning: [
    [0.18, 0.92], [-0.46, 0.06], [-0.04, 0.06], [-0.24, -0.92],
    [0.48, -0.04], [0.06, -0.04],
  ],
};

function generatePointForShape(id, i, count, contourOnly, is3D, rand) {
  const u = (i + rand()) / count;
  const v = rand();
  const w = rand();
  const zThin = is3D ? (rand() * 2 - 1) * 0.16 : (rand() * 2 - 1) * 0.02;

  if (id === 'heart') {
    const t = u * Math.PI * 2;
    const sx = 16 * Math.pow(Math.sin(t), 3);
    const sy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    const scale = contourOnly ? 1.0 : Math.sqrt(v);
    const x = (sx / 17.5) * scale;
    const y = ((sy + 2.2) / 17.5) * scale;
    const z = is3D ? (rand() * 2 - 1) * (0.28 * Math.sqrt(Math.max(0.05, 1.05 - scale * scale))) : zThin;
    return [x, y, z];
  }

  if (POLY_DEFS[id]) {
    const poly = POLY_DEFS[id];
    if (contourOnly) {
      const [x, y] = samplePolyline(poly, u, true);
      return [x, y, zThin];
    }
    // Rejection sample for guaranteed uniform fill
    for (let tries = 0; tries < 24; tries++) {
      const rx = (rand() * 2 - 1) * 0.92;
      const ry = (rand() * 2 - 1) * 0.92;
      if (pointInPolygon(rx, ry, poly)) {
        return [rx, ry, zThin];
      }
    }
    const [fx, fy] = samplePolyline(poly, u, true);
    return [fx * (0.3 + 0.7 * v), fy * (0.3 + 0.7 * v), zThin];
  }

  if (id === 'circle') {
    const ang = u * Math.PI * 2;
    const r = contourOnly ? 0.86 : 0.86 * Math.sqrt(v);
    return [Math.cos(ang) * r, Math.sin(ang) * r, zThin];
  }

  if (id === 'crescent') {
    // Rejection or parametric outer disk minus shifted inner disk
    for (let tries = 0; tries < 30; tries++) {
      if (contourOnly) {
        if (v < 0.58) {
          const ang = (rand() * 1.45 - 0.725) + Math.PI * 0.75; // left-facing crescent arc
          // Build exact intersection boundary: outer circle r=0.84, inner circle center (0.36, 0.1) r=0.66
          const a = rand() * Math.PI * 2;
          const x = Math.cos(a) * 0.84;
          const y = Math.sin(a) * 0.84;
          if (Math.hypot(x - 0.34, y - 0.08) >= 0.66) return [x, y, zThin];
        } else {
          const a = rand() * Math.PI * 2;
          const x = 0.34 + Math.cos(a) * 0.66;
          const y = 0.08 + Math.sin(a) * 0.66;
          if (Math.hypot(x, y) <= 0.84) return [x, y, zThin];
        }
      } else {
        const a = rand() * Math.PI * 2;
        const r = Math.sqrt(rand()) * 0.84;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (Math.hypot(x - 0.34, y - 0.08) > 0.66) return [x, y, zThin];
      }
    }
    const a = -2.1 + u * 4.2;
    return [Math.cos(a) * 0.72 - 0.1, Math.sin(a) * 0.72, zThin];
  }

  if (id === 'smile') {
    const part = u;
    if (part < 0.52) {
      // Face outer ring
      const a = rand() * Math.PI * 2;
      const r = contourOnly ? 0.86 : 0.86 * (0.94 + rand() * 0.06);
      return [Math.cos(a) * r, Math.sin(a) * r, zThin];
    } else if (part < 0.66) {
      // Left eye
      const a = rand() * Math.PI * 2;
      const r = (contourOnly ? 0.11 : 0.11 * Math.sqrt(v));
      return [-0.32 + Math.cos(a) * r, 0.28 + Math.sin(a) * r, zThin];
    } else if (part < 0.80) {
      // Right eye
      const a = rand() * Math.PI * 2;
      const r = (contourOnly ? 0.11 : 0.11 * Math.sqrt(v));
      return [0.32 + Math.cos(a) * r, 0.28 + Math.sin(a) * r, zThin];
    } else {
      // Smile arc
      const a = -Math.PI * 0.82 + rand() * Math.PI * 0.64;
      const r = contourOnly ? 0.48 : 0.45 + rand() * 0.07;
      return [Math.cos(a) * r, 0.02 + Math.sin(a) * r, zThin];
    }
  }

  if (id === 'flower') {
    const petals = 6;
    const t = u * Math.PI * 2;
    const petalR = 0.35 + 0.52 * Math.pow(Math.abs(Math.cos(petals * 0.5 * t)), 0.7);
    const r = contourOnly ? petalR : petalR * Math.sqrt(v);
    return [Math.cos(t) * r, Math.sin(t) * r, is3D ? Math.sin(petals * t) * 0.08 : zThin];
  }

  if (id === 'butterfly') {
    // Classic parametric butterfly curve
    const t = u * Math.PI * 12;
    const rRaw = Math.exp(Math.cos(t)) - 2 * Math.cos(4 * t) - Math.pow(Math.sin(t / 12), 5);
    const scale = (contourOnly ? 1.0 : Math.sqrt(v)) * 0.23;
    const x = Math.sin(t) * rRaw * scale;
    const y = Math.cos(t) * rRaw * scale - 0.08;
    const z = is3D ? Math.abs(x) * 0.28 * (rand() * 0.5 + 0.5) : zThin;
    return [x, y, z];
  }

  if (id === 'infinity') {
    // Lemniscate of Bernoulli
    const t = u * Math.PI * 2;
    const denom = 1 + Math.sin(t) * Math.sin(t);
    const a = 0.92;
    const bx = (a * Math.cos(t)) / denom;
    const by = (a * Math.sin(t) * Math.cos(t)) / denom;
    const jitter = contourOnly ? 0.02 : 0.09;
    const ang = v * Math.PI * 2;
    return [
      bx + Math.cos(ang) * jitter * rand(),
      by + Math.sin(ang) * jitter * rand(),
      is3D ? Math.sin(t) * 0.16 : zThin,
    ];
  }

  if (id === 'spiral') {
    const turns = 3.5;
    const t = u * Math.PI * 2 * turns;
    const r = 0.08 + (u * 0.8);
    const spread = contourOnly ? 0.015 : 0.06;
    return [
      Math.cos(t) * r + (v - 0.5) * spread,
      Math.sin(t) * r + (w - 0.5) * spread,
      is3D ? (u * 2 - 1) * 0.45 : zThin,
    ];
  }

  if (id === 'wave') {
    const x = (u * 2 - 1) * 0.9;
    if (is3D) {
      const z = (v * 2 - 1) * 0.65;
      const y = Math.sin(x * 4.5) * Math.cos(z * 3.5) * 0.34;
      const thick = contourOnly ? 0.015 : 0.08;
      return [x, y + (w - 0.5) * thick, z];
    }
    const y = Math.sin(x * 5.0) * 0.42 + (contourOnly ? 0 : (v - 0.5) * 0.18);
    return [x, y, zThin];
  }

  if (id === 'sphere') {
    // Fibonacci sphere or filled ball
    const phi = Math.acos(1 - 2 * u);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const r = contourOnly ? 0.85 : 0.85 * Math.cbrt(v);
    return [
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi),
      r * Math.sin(phi) * Math.sin(theta),
    ];
  }

  if (id === 'cube') {
    if (contourOnly) {
      const face = Math.floor(rand() * 6);
      const a = (rand() * 2 - 1) * 0.78;
      const b = (rand() * 2 - 1) * 0.78;
      const s = rand() < 0.5 ? -0.78 : 0.78;
      if (face < 2) return [s, a, b];
      if (face < 4) return [a, s, b];
      return [a, b, s];
    }
    return [(rand() * 2 - 1) * 0.78, (rand() * 2 - 1) * 0.78, (rand() * 2 - 1) * 0.78];
  }

  if (id === 'pyramid') {
    // Square pyramid
    const apex = [0, 0.82, 0];
    const base = [[-0.78, -0.72, -0.78], [0.78, -0.72, -0.78], [0.78, -0.72, 0.78], [-0.78, -0.72, 0.78]];
    if (contourOnly) {
      const f = rand();
      if (f < 0.25) {
        return [(rand() * 2 - 1) * 0.78, -0.72, (rand() * 2 - 1) * 0.78];
      }
      const side = Math.floor(rand() * 4);
      const p1 = base[side];
      const p2 = base[(side + 1) % 4];
      let r1 = rand(), r2 = rand();
      if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
      const r0 = 1 - r1 - r2;
      return [
        r0 * apex[0] + r1 * p1[0] + r2 * p2[0],
        r0 * apex[1] + r1 * p1[1] + r2 * p2[1],
        r0 * apex[2] + r1 * p1[2] + r2 * p2[2],
      ];
    }
    const h = 1 - Math.cbrt(1 - rand());
    const span = (1 - h) * 0.78;
    return [(rand() * 2 - 1) * span, -0.72 + h * 1.54, (rand() * 2 - 1) * span];
  }

  if (id === 'torus') {
    const R = 0.58;
    const rTube = 0.26;
    const t1 = u * Math.PI * 2;
    const t2 = v * Math.PI * 2;
    const tubeRad = contourOnly ? rTube : rTube * Math.sqrt(w);
    const x = (R + tubeRad * Math.cos(t2)) * Math.cos(t1);
    const z = (R + tubeRad * Math.cos(t2)) * Math.sin(t1);
    const y = tubeRad * Math.sin(t2);
    // Tilt slightly toward viewer
    const tilt = 0.55;
    return [x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)];
  }

  if (id === 'cylinder') {
    const ang = u * Math.PI * 2;
    const h = (v * 2 - 1) * 0.75;
    if (contourOnly && rand() < 0.25) {
      const capY = rand() < 0.5 ? -0.75 : 0.75;
      const r = 0.62 * Math.sqrt(w);
      return [Math.cos(ang) * r, capY, Math.sin(ang) * r];
    }
    const r = contourOnly ? 0.62 : 0.62 * Math.sqrt(w);
    return [Math.cos(ang) * r, h, Math.sin(ang) * r];
  }

  if (id === 'dna') {
    const y = (u * 2 - 1) * 0.85;
    const angle = u * Math.PI * 4.5;
    const radius = 0.48;
    if (v < 0.72) {
      // Double helix strands
      const strand = v < 0.36 ? 0 : Math.PI;
      const jitter = contourOnly ? 0.02 : 0.055;
      return [
        Math.cos(angle + strand) * radius + (rand() - 0.5) * jitter,
        y,
        Math.sin(angle + strand) * radius + (rand() - 0.5) * jitter,
      ];
    }
    // Base pair rungs
    const rungIdx = Math.floor(u * 14);
    const rungU = (rungIdx + 0.5) / 14;
    const rungY = (rungU * 2 - 1) * 0.85;
    const rungAng = rungU * Math.PI * 4.5;
    const span = rand() * 2 - 1;
    return [
      Math.cos(rungAng) * radius * span,
      rungY,
      Math.sin(rungAng) * radius * span,
    ];
  }

  if (id === 'galaxy') {
    if (u < 0.18) {
      // Core bulge
      const phi = Math.acos(1 - 2 * rand());
      const theta = rand() * Math.PI * 2;
      const r = 0.22 * Math.cbrt(rand());
      return [r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi) * 0.65, r * Math.sin(phi) * Math.sin(theta)];
    }
    const arms = 3;
    const arm = i % arms;
    const dist = 0.1 + Math.pow(rand(), 0.75) * 0.82;
    const spin = dist * 4.8 + (arm / arms) * Math.PI * 2;
    const spread = contourOnly ? 0.04 : 0.14 * (1 - dist * 0.4);
    const x = Math.cos(spin) * dist + (rand() - 0.5) * spread;
    const z = Math.sin(spin) * dist + (rand() - 0.5) * spread;
    const y = (rand() - 0.5) * 0.12 * (1 - dist * 0.7);
    // Tilt for great 3D look
    const tilt = 0.48;
    return [x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)];
  }

  return [0, 0, 0];
}

export class ShapeManager {
  constructor(texWidth, texHeight) {
    this.texWidth = texWidth;
    this.texHeight = texHeight;
    this.count = texWidth * texHeight;
    this.cache = new Map();
    this._prewarmQueue = [];
    for (let i = 1; i < SHAPES.length; i++) {
      this._prewarmQueue.push(i);
    }
  }

  _key(index, contourOnly, is3D) {
    return `${index}:${contourOnly ? 1 : 0}:${is3D ? 1 : 0}`;
  }

  getTexture(index, contourOnly, is3D) {
    if (index <= 0 || index >= SHAPES.length) return null;
    const shape = SHAPES[index];
    const eff3D = shape.has3D ? is3D : true;
    const key = this._key(index, contourOnly, eff3D);
    if (this.cache.has(key)) return this.cache.get(key);

    const rand = mulberry32(index * 9973 + (contourOnly ? 131 : 7) + (eff3D ? 313 : 17));
    const pts = new Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const [x, y, z] = generatePointForShape(shape.id, i, this.count, contourOnly, eff3D, rand);
      const code = morton3D((x + 1) * 0.5, (y + 1) * 0.5, (z + 1) * 0.5);
      pts[i] = { code, x, y, z };
    }
    pts.sort((a, b) => a.code - b.code);

    const data = new Float32Array(this.count * 4);
    for (let i = 0; i < this.count; i++) {
      const o = i * 4;
      data[o] = pts[i].x;
      data[o + 1] = pts[i].y;
      data[o + 2] = pts[i].z;
      data[o + 3] = 1.0;
    }

    const tex = new THREE.DataTexture(data, this.texWidth, this.texHeight, THREE.RGBAFormat, THREE.FloatType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;

    this.cache.set(key, tex);
    return tex;
  }

  prewarmStep(contourOnly, is3D) {
    if (this._prewarmQueue.length === 0) return;
    const nextIdx = this._prewarmQueue.shift();
    this.getTexture(nextIdx, contourOnly, is3D);
  }
}

export function drawShapeIcon(ctx, shapeIndex, cx, cy, r, color) {
  const shape = SHAPES[shapeIndex];
  if (!shape) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const id = shape.id;
  if (id === 'free') {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * r * 0.45, cy + Math.sin(a) * r * 0.45, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (id === 'heart') {
    ctx.beginPath();
    for (let i = 0; i <= 32; i++) {
      const t = (i / 32) * Math.PI * 2;
      const x = (16 * Math.pow(Math.sin(t), 3)) / 18 * r;
      const y = -((13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t) + 2) / 18) * r;
      if (i === 0) ctx.moveTo(cx + x, cy + y);
      else ctx.lineTo(cx + x, cy + y);
    }
    ctx.stroke();
  } else if (POLY_DEFS[id]) {
    const poly = POLY_DEFS[id];
    ctx.beginPath();
    poly.forEach(([px, py], idx) => {
      const x = cx + px * r;
      const y = cy - py * r;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
  } else if (id === 'circle' || id === 'sphere') {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
    ctx.stroke();
    if (id === 'sphere') {
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * 0.78, r * 0.28, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (id === 'crescent') {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.75, 0.5, Math.PI * 1.5, false);
    ctx.arc(cx + r * 0.3, cy, r * 0.58, Math.PI * 1.5, 0.5, true);
    ctx.stroke();
  } else if (id === 'smile') {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - r * 0.26, cy - r * 0.22, 2.2, 0, Math.PI * 2);
    ctx.arc(cx + r * 0.26, cy - r * 0.22, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.05, r * 0.42, 0.25, Math.PI - 0.25);
    ctx.stroke();
  } else if (id === 'infinity') {
    ctx.beginPath();
    for (let i = 0; i <= 36; i++) {
      const t = (i / 36) * Math.PI * 2;
      const d = 1 + Math.sin(t) * Math.sin(t);
      const x = cx + (Math.cos(t) / d) * r * 0.9;
      const y = cy + ((Math.sin(t) * Math.cos(t)) / d) * r * 0.9;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (id === 'spiral' || id === 'galaxy') {
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const u = i / 40;
      const a = u * Math.PI * 4.5;
      const rad = u * r * 0.82;
      const x = cx + Math.cos(a) * rad;
      const y = cy + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (id === 'wave') {
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const u = i / 24;
      const x = cx + (u * 2 - 1) * r * 0.82;
      const y = cy - Math.sin(u * Math.PI * 2) * r * 0.42;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (id === 'flower') {
    ctx.beginPath();
    for (let i = 0; i <= 48; i++) {
      const t = (i / 48) * Math.PI * 2;
      const rad = (0.35 + 0.5 * Math.abs(Math.cos(3 * t))) * r;
      const x = cx + Math.cos(t) * rad;
      const y = cy + Math.sin(t) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (id === 'butterfly') {
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.36, cy - r * 0.2, r * 0.38, r * 0.26, -0.4, 0, Math.PI * 2);
    ctx.ellipse(cx + r * 0.36, cy - r * 0.2, r * 0.38, r * 0.26, 0.4, 0, Math.PI * 2);
    ctx.ellipse(cx - r * 0.26, cy + r * 0.3, r * 0.26, r * 0.2, 0.3, 0, Math.PI * 2);
    ctx.ellipse(cx + r * 0.26, cy + r * 0.3, r * 0.26, r * 0.2, -0.3, 0, Math.PI * 2);
    ctx.stroke();
  } else if (id === 'cube') {
    const s = r * 0.46;
    const o = r * 0.22;
    ctx.strokeRect(cx - s - o * 0.5, cy - s + o * 0.5, s * 2, s * 2);
    ctx.strokeRect(cx - s + o * 0.5, cy - s - o * 0.5, s * 2, s * 2);
  } else if (id === 'pyramid') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.78);
    ctx.lineTo(cx + r * 0.72, cy + r * 0.58);
    ctx.lineTo(cx - r * 0.72, cy + r * 0.58);
    ctx.closePath();
    ctx.moveTo(cx, cy - r * 0.78);
    ctx.lineTo(cx + r * 0.12, cy + r * 0.75);
    ctx.stroke();
  } else if (id === 'torus') {
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 0.78, r * 0.45, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 0.32, r * 0.16, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (id === 'cylinder') {
    ctx.beginPath();
    ctx.ellipse(cx, cy - r * 0.48, r * 0.52, r * 0.2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.48, r * 0.52, r * 0.2, 0, 0, Math.PI);
    ctx.moveTo(cx - r * 0.52, cy - r * 0.48);
    ctx.lineTo(cx - r * 0.52, cy + r * 0.48);
    ctx.moveTo(cx + r * 0.52, cy - r * 0.48);
    ctx.lineTo(cx + r * 0.52, cy + r * 0.48);
    ctx.stroke();
  } else if (id === 'dna') {
    for (let s = 0; s < 2; s++) {
      ctx.beginPath();
      for (let i = 0; i <= 24; i++) {
        const u = i / 24;
        const y = cy + (u * 2 - 1) * r * 0.78;
        const x = cx + Math.sin(u * Math.PI * 2.5 + s * Math.PI) * r * 0.45;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  ctx.restore();
}
