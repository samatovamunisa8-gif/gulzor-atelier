/**
 * Gulzor Atelier — Procedural Botanical SVG & 3D Vase Bouquet Engine
 * Supports two presentation modes:
 *  - 'paper': 14-layer folded wrapping cone + tissue + satin ribbon bow
 *  - 'vase':  Sculptural 3D-lit ceramic / glazed Bukhara / crystal / emerald vase
 *             with translucent water line, visible submerged stems, fluting, & specular sheen.
 *
 * Also supports `buildBouquetLayers()` for interactive CSS-3D parallax tilt mode!
 * Security: Zero untrusted user strings ever interpolated into SVG markup.
 */

import { DEFAULT_WRAPPING_PAPERS, DEFAULT_VASES, RIBBON_COLORS } from '../data/catalog.js';

export const CANVAS = { W: 420, H: 480, CX: 210, WY: 332 };
const GOLDEN_ANGLE = 2.399963229728653;

const RIBBON_MAP = new Map(RIBBON_COLORS.map((r) => [r.id, r]));
const DEFAULT_RIBBON = RIBBON_COLORS[0];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const f = (n) => Number(n.toFixed(1));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;

const SCALE_TABLE = [
  [1,   0,   0,   46.0, 198, 0.62, 0.88, 18, 0.68,  3,  3],
  [3,   30,  22,  37.0, 194, 0.68, 0.90, 20, 0.72,  4,  4],
  [7,   54,  43,  31.0, 192, 0.74, 0.92, 22, 0.77,  5,  5],
  [15,  78,  60,  25.0, 188, 0.84, 0.95, 25, 0.84,  7,  7],
  [25,  93,  71,  22.5, 185, 0.92, 0.97, 28, 0.90,  9, 10],
  [35,  104, 79,  20.8, 182, 0.99, 0.99, 30, 0.95, 10, 12],
  [51,  116, 87,  18.8, 180, 1.07, 1.00, 33, 1.01, 12, 14],
  [75,  128, 95,  17.0, 178, 1.15, 1.02, 36, 1.06, 14, 16],
  [101, 137, 101, 15.8, 176, 1.22, 1.03, 39, 1.10, 16, 18],
];

function rowToMetrics([, rx, ry, flowerR, domeCY, spread, sy, waistW, skirtScale, foliage, babysBreath]) {
  return {
    rx, ry, flowerR, domeCY, spread, sy, waistW, skirtScale,
    foliage: Math.round(foliage),
    babysBreath: Math.round(babysBreath),
  };
}

function getScaleMetrics(count) {
  const n = clamp(Math.round(count), 1, 101);
  if (n <= SCALE_TABLE[0][0]) return rowToMetrics(SCALE_TABLE[0]);
  const last = SCALE_TABLE[SCALE_TABLE.length - 1];
  if (n >= last[0]) return rowToMetrics(last);
  for (let i = 0; i < SCALE_TABLE.length - 1; i++) {
    const a = SCALE_TABLE[i];
    const b = SCALE_TABLE[i + 1];
    if (n >= a[0] && n <= b[0]) {
      const t = (n - a[0]) / (b[0] - a[0]);
      return rowToMetrics(a.map((v, k) => lerp(v, b[k], t)));
    }
  }
  return rowToMetrics(last);
}

const SPECIES_META = {
  pion:        { rMult: 1.12, tiltBias: 0.16, radialMode: false, biasCenter: 0.15 },
  gortenziya:  { rMult: 1.16, tiltBias: 0.12, radialMode: false, biasCenter: 0.22 },
  qizil:       { rMult: 1.00, tiltBias: 0.22, radialMode: false, biasCenter: 0.00 },
  pushti:      { rMult: 1.00, tiltBias: 0.22, radialMode: false, biasCenter: 0.00 },
  oq:          { rMult: 1.00, tiltBias: 0.22, radialMode: false, biasCenter: 0.00 },
  shaftoli:    { rMult: 1.05, tiltBias: 0.18, radialMode: false, biasCenter: 0.08 },
  moychechak:  { rMult: 0.96, tiltBias: 0.25, radialMode: false, biasCenter: -0.05 },
  pushti_lola: { rMult: 0.94, tiltBias: 0.72, radialMode: true,  biasCenter: -0.10 },
  oq_lola:     { rMult: 0.94, tiltBias: 0.72, radialMode: true,  biasCenter: -0.10 },
  sariq_lola:  { rMult: 0.94, tiltBias: 0.72, radialMode: true,  biasCenter: -0.10 },
};

const VALID_BLOOMS = new Set(Object.keys(SPECIES_META));

const FLOWER_PALETTES = {
  qizil:       { core: '#4B0815', deep: '#7A0E24', mid: '#B51A36', hi: '#DC3B54', rim: '#F27D8C' },
  pushti:      { core: '#9E3D56', deep: '#C9617B', mid: '#E895AA', hi: '#F6C2CE', rim: '#FFF0F3' },
  oq:          { core: '#C8BFA8', deep: '#DFD7C5', mid: '#F2ECE1', hi: '#FCF9F3', rim: '#FFFFFF' },
  shaftoli:    { core: '#B64F33', deep: '#D97453', mid: '#F0A282', hi: '#FACBB3', rim: '#FFF0E4' },
  pion:        { core: '#9C3A58', deep: '#CA6481', mid: '#EA9AB0', hi: '#F8CBD7', rim: '#FFF3F6', stamen: '#F5C449' },
  pushti_lola: { base: '#C75878', mid: '#E68BA4', tip: '#FAD5DF', inner: '#9E3554', rim: '#FFF2F5' },
  oq_lola:     { base: '#C9D0B6', mid: '#ECE8DF', tip: '#FFFEFC', inner: '#D5D0C3', rim: '#FFFFFF' },
  sariq_lola:  { base: '#C98A09', mid: '#F2B926', tip: '#FFE77D', inner: '#A86E05', rim: '#FFF6C2' },
  gortenziya:  { base: '#8BA6CC', mid: '#B6CBE6', hi: '#DDE9F7', rim: '#F6FAFF', eye: '#748E68' },
  moychechak:  { shade: '#DFDDD5', petal: '#FFFDF8', rim: '#FFFFFF', discDeep: '#B36908', discMid: '#E89D14', discHi: '#FFE162' },
};

function sanitizeUid(raw) {
  return String(raw || 'ga').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'ga';
}

function getPaper(paperId, customPapers) {
  const list = Array.isArray(customPapers) && customPapers.length ? customPapers : DEFAULT_WRAPPING_PAPERS;
  return list.find((p) => p.id === paperId) || list[0];
}

function getVase(vaseId, customVases) {
  const list = Array.isArray(customVases) && customVases.length ? customVases : DEFAULT_VASES;
  return list.find((v) => v.id === vaseId) || list[0];
}

function interleaveSpecies(countsMap, seed = 42) {
  const rng = mulberry32(seed + 17);
  const buckets = Object.entries(countsMap)
    .filter(([k, c]) => VALID_BLOOMS.has(k) && c > 0)
    .map(([key, count]) => ({ key, rem: Math.min(201, Math.floor(count)), total: Math.min(201, Math.floor(count)) }));

  if (buckets.length > 1) {
    for (let i = buckets.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [buckets[i], buckets[j]] = [buckets[j], buckets[i]];
    }
  }

  const total = buckets.reduce((s, b) => s + b.total, 0);
  const out = [];
  for (let i = 0; i < total; i++) {
    let best = buckets[0];
    let bestDebt = -Infinity;
    for (const b of buckets) {
      if (b.rem <= 0) continue;
      const used = b.total - b.rem;
      const debt = ((i + 0.5) / total) * b.total - used;
      if (debt > bestDebt) {
        bestDebt = debt;
        best = b;
      }
    }
    if (!best) break;
    out.push(best.key);
    best.rem--;
  }
  return out;
}

function computeDomeLayout(speciesList, extraEvkalipt = 0, extraGipsofila = 0, seed = 2026, isVase = false) {
  const n = Math.max(1, speciesList.length);
  const rng = mulberry32(seed);
  const m = getScaleMetrics(n);
  if (isVase) {
    // Slightly elevated dome silhouette so blooms spill gracefully over the ceramic rim
    m.domeCY -= 14;
    m.ry *= 0.94;
  }
  const slots = [];

  if (speciesList.length === 0) {
    const fCount = clamp(Math.max(m.foliage + 4, extraEvkalipt * 2), 4, 24);
    const bCount = clamp(Math.max(m.babysBreath + 6, extraGipsofila * 3), 6, 30);
    const foliage = [];
    for (let i = 0; i < fCount; i++) {
      const t = fCount === 1 ? 0.5 : i / (fCount - 1);
      const arc = lerp(-152, -28, t) + (rng() - 0.5) * 12;
      const rad = (arc * Math.PI) / 180;
      foliage.push({
        x: f(CANVAS.CX + Math.cos(rad) * 58),
        y: f((isVase ? 196 : 210) + Math.sin(rad) * 44),
        angle: f(arc + 90),
        scale: f(lerp(0.88, 1.12, rng())),
        mirror: i % 2 === 0 ? 1 : -1,
      });
    }
    const babysBreath = [];
    for (let i = 0; i < bCount; i++) {
      const theta = i * GOLDEN_ANGLE + rng() * 0.4;
      const u = lerp(0.2, 1.0, rng());
      babysBreath.push({
        x: f(CANVAS.CX + Math.cos(theta) * 76 * u),
        y: f((isVase ? 178 : 192) + Math.sin(theta) * 56 * u),
        angle: f((rng() - 0.5) * 120),
        scale: f(lerp(0.85, 1.25, rng())),
        mirror: rng() > 0.5 ? -1 : 1,
        front: i % 2 === 0,
      });
    }
    return { metrics: m, flowers: [], foliage, babysBreath };
  }

  if (n === 1) {
    slots.push({ x: CANVAS.CX, y: m.domeCY, r: m.flowerR, u: 0, nx: 0, ny: 0, theta: -Math.PI / 2 });
  } else if (n === 2) {
    slots.push({ x: CANVAS.CX - 25, y: m.domeCY - 11, r: m.flowerR, u: 0.35, nx: -0.45, ny: -0.22, theta: -2.4 });
    slots.push({ x: CANVAS.CX + 26, y: m.domeCY + 10, r: m.flowerR * 0.96, u: 0.45, nx: 0.48, ny: 0.2, theta: -0.8 });
  } else if (n === 3) {
    [[0, -24], [-35, 15], [35, 15]].forEach(([dx, dy], i) => {
      slots.push({ x: CANVAS.CX + dx, y: m.domeCY + dy, r: m.flowerR * (i === 0 ? 1.05 : 0.96), u: 0.55, nx: dx / 40, ny: dy / 40, theta: Math.atan2(dy, dx) });
    });
  } else if (n <= 7) {
    slots.push({ x: CANVAS.CX, y: m.domeCY - 4, r: m.flowerR * 1.05, u: 0, nx: 0, ny: -0.08, theta: -Math.PI / 2 });
    const ring = n - 1;
    const baseRot = -Math.PI / 2 + (rng() - 0.5) * 0.16;
    for (let i = 0; i < ring; i++) {
      const theta = baseRot + (i / ring) * Math.PI * 2;
      const jitR = 1 + (rng() - 0.5) * 0.08;
      slots.push({
        x: CANVAS.CX + Math.cos(theta) * m.rx * jitR,
        y: m.domeCY + Math.sin(theta) * m.ry * jitR,
        r: m.flowerR * (0.94 + rng() * 0.1),
        u: 0.88, nx: Math.cos(theta), ny: Math.sin(theta), theta,
      });
    }
  } else {
    const phase = rng() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const u = Math.sqrt((i + 0.35) / n);
      const theta = i * GOLDEN_ANGLE + phase;
      const jitA = (rng() - 0.5) * 0.14 * (1 - 0.35 * u);
      const jitR = 1 + (rng() - 0.5) * 0.07;
      const nx = Math.cos(theta + jitA) * u;
      const ny = Math.sin(theta + jitA) * u;
      const domeLift = -8 * (1 - u * u) * (n > 15 ? 1 : 0.6);
      const x = CANVAS.CX + nx * m.rx * jitR;
      const y = m.domeCY + ny * m.ry * jitR + domeLift;
      slots.push({ x, y, r: m.flowerR * (1.04 - 0.16 * u * u), u, nx, ny, theta: Math.atan2(ny, nx) });
    }
  }

  const placed = slots.map((s, idx) => {
    const species = speciesList[idx] || 'qizil';
    const meta = SPECIES_META[species] || SPECIES_META.qizil;
    const outDeg = (s.theta * 180) / Math.PI + 90;
    const angle = meta.radialMode
      ? outDeg * meta.tiltBias * (0.55 + 0.45 * s.u) + (rng() - 0.5) * 14
      : (rng() - 0.5) * 340 * (meta.tiltBias * 1.4) + (rng() - 0.5) * 40;
    const zScore = s.ny * 0.62 + (1 - s.u) * 0.58 + meta.biasCenter * 0.25;
    const layer = zScore < -0.02 ? 'outer' : (s.u < 0.46 ? 'center' : 'mid');
    return {
      species, x: f(s.x), y: f(s.y),
      r: f(s.r * meta.rMult * (0.94 + rng() * 0.11)),
      angle: f(angle), mirror: rng() > 0.5 ? -1 : 1,
      ao: f(clamp(s.u * 0.14 - s.ny * 0.04, 0, 0.16)),
      u: s.u, nx: s.nx, ny: s.ny, zScore, layer, variant: idx % 3,
    };
  });
  placed.sort((a, b) => a.zScore - b.zScore);

  const foliageTotal = clamp(m.foliage + Math.round(extraEvkalipt * 0.9), 3, 28);
  const foliage = [];
  for (let i = 0; i < foliageTotal; i++) {
    const t = foliageTotal === 1 ? 0.5 : i / (foliageTotal - 1);
    const arc = lerp(-152, -28, t) + (rng() - 0.5) * 11;
    const rad = (arc * Math.PI) / 180;
    const dist = Math.max(m.rx, 36) * (0.86 + rng() * 0.22);
    foliage.push({
      x: f(CANVAS.CX + Math.cos(rad) * dist * 0.65),
      y: f(m.domeCY + Math.sin(rad) * Math.max(m.ry, 30) * 0.60 + 20),
      angle: f(arc + 90),
      scale: f(lerp(0.84, 1.09, rng()) * lerp(0.88, 1.15, m.spread - 0.62)),
      mirror: i % 2 === 0 ? 1 : -1,
    });
  }

  const bbTotal = clamp(m.babysBreath + Math.round(extraGipsofila * 1.4), 3, 34);
  const babysBreath = [];
  for (let i = 0; i < bbTotal; i++) {
    const isFront = i % 3 === 0;
    const theta = i * GOLDEN_ANGLE + rng() * 0.45;
    const u = isFront ? lerp(0.45, 0.94, rng()) : lerp(0.72, 1.12, rng());
    const bx = CANVAS.CX + Math.cos(theta) * Math.max(m.rx, 36) * u;
    const by = m.domeCY + Math.sin(theta) * Math.max(m.ry, 28) * u;
    babysBreath.push({
      x: f(bx), y: f(by),
      angle: f((Math.atan2(by - m.domeCY, bx - CANVAS.CX) * 180) / Math.PI + 90 + (rng() - 0.5) * 26),
      scale: f(lerp(0.72, 1.06, rng()) * (m.flowerR / 24)),
      mirror: rng() > 0.5 ? -1 : 1,
      front: isFront,
    });
  }

  return { metrics: m, flowers: placed, foliage, babysBreath };
}

function buildStructuralDefs(uid, w, r, v) {
  return `
  <radialGradient id="${uid}-studio" cx="50%" cy="44%" r="54%">
    <stop offset="0%" stop-color="#FFFDF9" stop-opacity="0.72"/>
    <stop offset="55%" stop-color="#F2ECE4" stop-opacity="0.28"/>
    <stop offset="100%" stop-color="#F2ECE4" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="${uid}-floor-shadow" cx="50%" cy="50%" r="50%">
    <stop offset="0%" stop-color="#2A1F1A" stop-opacity="0.26"/>
    <stop offset="55%" stop-color="#2A1F1A" stop-opacity="0.10"/>
    <stop offset="100%" stop-color="#2A1F1A" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="${uid}-wrap-back-l" x1="12%" y1="4%" x2="88%" y2="96%">
    <stop offset="0%" stop-color="${w.light}"/><stop offset="48%" stop-color="${w.mid}"/><stop offset="100%" stop-color="${w.deep}"/>
  </linearGradient>
  <linearGradient id="${uid}-wrap-back-c" x1="50%" y1="0%" x2="50%" y2="100%">
    <stop offset="0%" stop-color="${w.light}"/><stop offset="38%" stop-color="${w.base}"/><stop offset="100%" stop-color="${w.shadow}"/>
  </linearGradient>
  <linearGradient id="${uid}-wrap-back-r" x1="88%" y1="4%" x2="14%" y2="96%">
    <stop offset="0%" stop-color="${w.mid}"/><stop offset="52%" stop-color="${w.base}"/><stop offset="100%" stop-color="${w.shadow}"/>
  </linearGradient>
  <linearGradient id="${uid}-wrap-front-l" x1="10%" y1="12%" x2="92%" y2="92%">
    <stop offset="0%" stop-color="${w.light}"/><stop offset="44%" stop-color="${w.mid}"/><stop offset="78%" stop-color="${w.base}"/><stop offset="100%" stop-color="${w.deep}"/>
  </linearGradient>
  <linearGradient id="${uid}-wrap-front-r" x1="8%" y1="18%" x2="92%" y2="82%">
    <stop offset="0%" stop-color="${w.light}"/><stop offset="28%" stop-color="${w.mid}"/><stop offset="68%" stop-color="${w.base}"/><stop offset="100%" stop-color="${w.deep}"/>
  </linearGradient>
  <linearGradient id="${uid}-wrap-skirt" x1="0%" y1="0%" x2="100%" y2="100%">
    <stop offset="0%" stop-color="${w.deep}"/><stop offset="40%" stop-color="${w.base}"/><stop offset="72%" stop-color="${w.mid}"/><stop offset="100%" stop-color="${w.shadow}"/>
  </linearGradient>
  <linearGradient id="${uid}-fold-shadow" x1="0%" y1="0%" x2="100%" y2="30%">
    <stop offset="0%" stop-color="#1E140E" stop-opacity="0.22"/><stop offset="55%" stop-color="#1E140E" stop-opacity="0.06"/><stop offset="100%" stop-color="#1E140E" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="${uid}-paper-sheen" x1="0%" y1="0%" x2="100%" y2="0%">
    <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/><stop offset="48%" stop-color="#FFFFFF" stop-opacity="0.22"/><stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
  </linearGradient>
  <linearGradient id="${uid}-tissue" x1="0%" y1="0%" x2="0%" y2="100%">
    <stop offset="0%" stop-color="${w.tissue}" stop-opacity="0.96"/><stop offset="70%" stop-color="${w.tissue}" stop-opacity="0.86"/><stop offset="100%" stop-color="${w.tissueShade}" stop-opacity="0.92"/>
  </linearGradient>
  <linearGradient id="${uid}-rib-band" x1="0%" y1="0%" x2="0%" y2="100%">
    <stop offset="0%" stop-color="${r.mid}"/><stop offset="28%" stop-color="${r.sheen}"/><stop offset="62%" stop-color="${r.base}"/><stop offset="100%" stop-color="${r.deep}"/>
  </linearGradient>
  <linearGradient id="${uid}-rib-loop-l" x1="8%" y1="15%" x2="92%" y2="85%">
    <stop offset="0%" stop-color="${r.deep}"/><stop offset="32%" stop-color="${r.base}"/><stop offset="66%" stop-color="${r.sheen}"/><stop offset="100%" stop-color="${r.mid}"/>
  </linearGradient>
  <linearGradient id="${uid}-rib-loop-r" x1="92%" y1="15%" x2="8%" y2="85%">
    <stop offset="0%" stop-color="${r.deep}"/><stop offset="30%" stop-color="${r.base}"/><stop offset="64%" stop-color="${r.sheen}"/><stop offset="100%" stop-color="${r.mid}"/>
  </linearGradient>
  <linearGradient id="${uid}-rib-tail" x1="20%" y1="0%" x2="80%" y2="100%">
    <stop offset="0%" stop-color="${r.deep}"/><stop offset="35%" stop-color="${r.mid}"/><stop offset="62%" stop-color="${r.sheen}"/><stop offset="100%" stop-color="${r.base}"/>
  </linearGradient>
  <linearGradient id="${uid}-stem-grad" x1="0%" y1="0%" x2="100%" y2="0%">
    <stop offset="0%" stop-color="#3E5436"/><stop offset="45%" stop-color="#5E7B4F"/><stop offset="100%" stop-color="#32462B"/>
  </linearGradient>
  <!-- 3D Vase cylindrical lighting gradients -->
  <linearGradient id="${uid}-vase-body" x1="0%" y1="0%" x2="100%" y2="0%">
    <stop offset="0%" stop-color="${v.bodyDeep}" stop-opacity="${v.transparent ? 0.62 : 1}"/>
    <stop offset="22%" stop-color="${v.bodyLight}" stop-opacity="${v.transparent ? 0.36 : 1}"/>
    <stop offset="38%" stop-color="${v.bodyMid}" stop-opacity="${v.transparent ? 0.28 : 1}"/>
    <stop offset="72%" stop-color="${v.bodyBase}" stop-opacity="${v.transparent ? 0.44 : 1}"/>
    <stop offset="100%" stop-color="${v.bodyDeep}" stop-opacity="${v.transparent ? 0.68 : 1}"/>
  </linearGradient>
  <linearGradient id="${uid}-vase-vert" x1="0%" y1="0%" x2="0%" y2="100%">
    <stop offset="0%" stop-color="#000000" stop-opacity="0.18"/>
    <stop offset="26%" stop-color="#FFFFFF" stop-opacity="0.12"/>
    <stop offset="72%" stop-color="#000000" stop-opacity="0.06"/>
    <stop offset="100%" stop-color="#000000" stop-opacity="0.28"/>
  </linearGradient>
  <linearGradient id="${uid}-vase-spec" x1="0%" y1="0%" x2="100%" y2="0%">
    <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
    <stop offset="50%" stop-color="#FFFFFF" stop-opacity="${v.material === 'glass' ? 0.72 : v.material === 'glazed' ? 0.48 : 0.22}"/>
    <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
  </linearGradient>`;
}

function buildFlowerDefs(uid, activeKeys) {
  let out = '';
  const addRose = (k) => {
    const p = FLOWER_PALETTES[k];
    out += `<radialGradient id="${uid}-${k}-outer" cx="38%" cy="32%" r="72%"><stop offset="0%" stop-color="${p.hi}"/><stop offset="52%" stop-color="${p.mid}"/><stop offset="100%" stop-color="${p.deep}"/></radialGradient>
    <radialGradient id="${uid}-${k}-inner" cx="44%" cy="36%" r="68%"><stop offset="0%" stop-color="${p.rim}"/><stop offset="48%" stop-color="${p.mid}"/><stop offset="100%" stop-color="${p.core}"/></radialGradient>`;
  };
  ['qizil', 'pushti', 'oq', 'shaftoli', 'pion'].forEach((k) => { if (activeKeys.has(k)) addRose(k); });
  ['pushti_lola', 'oq_lola', 'sariq_lola'].forEach((k) => {
    if (!activeKeys.has(k)) return;
    const p = FLOWER_PALETTES[k];
    out += `<linearGradient id="${uid}-${k}-front" x1="35%" y1="0%" x2="65%" y2="100%"><stop offset="0%" stop-color="${p.tip}"/><stop offset="46%" stop-color="${p.mid}"/><stop offset="100%" stop-color="${p.base}"/></linearGradient>
    <linearGradient id="${uid}-${k}-inner" x1="50%" y1="0%" x2="50%" y2="100%"><stop offset="0%" stop-color="${p.mid}"/><stop offset="100%" stop-color="${p.inner}"/></linearGradient>`;
  });
  if (activeKeys.has('gortenziya')) {
    const p = FLOWER_PALETTES.gortenziya;
    out += `<radialGradient id="${uid}-hort-floret" cx="38%" cy="32%" r="70%"><stop offset="0%" stop-color="${p.rim}"/><stop offset="55%" stop-color="${p.hi}"/><stop offset="100%" stop-color="${p.base}"/></radialGradient>`;
  }
  if (activeKeys.has('moychechak')) {
    const p = FLOWER_PALETTES.moychechak;
    out += `<radialGradient id="${uid}-disc" cx="38%" cy="34%" r="68%"><stop offset="0%" stop-color="${p.discHi}"/><stop offset="58%" stop-color="${p.discMid}"/><stop offset="100%" stop-color="${p.discDeep}"/></radialGradient>`;
  }
  return out;
}

function cuppedPetal(rOut, w, ruffle, rng) {
  const n1 = ruffle ? (rng() - 0.5) * ruffle : 0;
  const n2 = ruffle ? (rng() - 0.5) * ruffle : 0;
  return `M 0,${f(-rOut * 0.16)} C ${f(-w * 0.96)},${f(-rOut * 0.42)} ${f(-w * 0.88)},${f(-rOut * 0.98)} ${f(-w * 0.24)},${f(-rOut + n1)} Q 0,${f(-rOut * 1.07 + n2)} ${f(w * 0.24)},${f(-rOut - n1 * 0.6)} C ${f(w * 0.88)},${f(-rOut * 0.98)} ${f(w * 0.96)},${f(-rOut * 0.42)} 0,${f(-rOut * 0.16)} Z`;
}

function drawRose(uid, key, variant = 0, lean = false) {
  const rng = mulberry32(key.length * 997 + variant * 131);
  const p = FLOWER_PALETTES[key];
  let g = `<circle r="21.5" fill="${p.core}"/>`;
  const rings = lean
    ? [[5, 22.8, 12.6, 0, 'outer'], [4, 15.8, 9.8, 36, 'inner'], [3, 9.2, 6.2, 18, 'inner']]
    : [[6, 23.4, 12.4, 0, 'outer'], [5, 18.2, 10.6, 30, 'outer'], [4, 12.6, 8.2, 15, 'inner'], [3, 7.6, 5.2, 42, 'inner']];
  rings.forEach(([cnt, rOut, w, rotOff, grad], ri) => {
    for (let i = 0; i < cnt; i++) {
      const a = rotOff + (i / cnt) * 360 + (rng() - 0.5) * 14;
      g += `<path d="${cuppedPetal(rOut * (0.94 + rng() * 0.09), w * (0.92 + rng() * 0.14), ri === 0 ? 1.8 : 1.0, rng)}" transform="rotate(${f(a)})" fill="url(#${uid}-${key}-${grad})" stroke="${p.rim}" stroke-width="${ri === 0 ? 0.55 : 0.4}" stroke-opacity="0.48"/>`;
    }
  });
  return g + `<path d="M -2.2,-1.2 C -4.6,-5.4 3.4,-6.8 5.2,-1.8 C 6.6,2.8 0.8,5.8 -3.0,3.2 C -5.8,1.2 -4.8,-2.8 -1.2,-3.4" fill="none" stroke="${p.rim}" stroke-width="0.95" stroke-opacity="0.72" stroke-linecap="round"/><ellipse cx="-1.2" cy="-1.2" rx="2.4" ry="1.8" fill="${p.hi}" opacity="0.58"/>`;
}

function drawGardenRose(uid, variant = 0, lean = false) {
  const rng = mulberry32(4111 + variant * 173);
  const p = FLOWER_PALETTES.shaftoli;
  let g = `<circle r="22.8" fill="${p.core}"/>`;
  const rings = lean ? [[6, 24, 12.5, 0, 'outer'], [5, 17, 9.8, 28, 'inner']] : [[7, 24.4, 12.2, 0, 'outer'], [6, 18.6, 10.6, 24, 'outer'], [5, 13.0, 8.2, 12, 'inner']];
  rings.forEach(([cnt, rOut, w, rotOff, grad]) => {
    for (let i = 0; i < cnt; i++) {
      g += `<path d="${cuppedPetal(rOut * (0.93 + rng() * 0.12), w, 3.2, rng)}" transform="rotate(${f(rotOff + (i / cnt) * 360 + (rng() - 0.5) * 16)})" fill="url(#${uid}-shaftoli-${grad})" stroke="${p.rim}" stroke-width="0.5" stroke-opacity="0.58"/>`;
    }
  });
  return g + `<path d="M -6,1 C -6,-6 1,-7 1,-1 C 1,4 -6,4 -6,1 Z M 0,-2 C 1,-7 7,-5 6,1 C 5,5 -1,4 0,-2 Z" fill="${p.hi}" stroke="${p.core}" stroke-width="0.45" stroke-opacity="0.55"/><path d="M -3,2 C -3,7 3,7 3,2 C 3,-1 -3,-1 -3,2 Z" fill="${p.rim}" stroke="${p.deep}" stroke-width="0.4" stroke-opacity="0.5"/>`;
}

function drawPeony(uid, variant = 0, lean = false) {
  const rng = mulberry32(5107 + variant * 199);
  const p = FLOWER_PALETTES.pion;
  let g = `<circle r="23.5" fill="${p.core}" opacity="0.95"/>`;
  const rings = lean ? [[6, 25.5, 13.6, 0, 'outer'], [5, 17.8, 10.6, 26, 'inner']] : [[7, 26.2, 13.8, 0, 'outer'], [6, 20.2, 12.0, 22, 'outer'], [5, 14.0, 9.2, 40, 'inner'], [4, 8.6, 6.2, 15, 'inner']];
  rings.forEach(([cnt, rOut, w, rotOff, grad]) => {
    for (let i = 0; i < cnt; i++) {
      g += `<path d="${cuppedPetal(rOut * (0.90 + rng() * 0.16), w * (0.94 + rng() * 0.18), 4.2, rng)}" transform="rotate(${f(rotOff + (i / cnt) * 360 + (rng() - 0.5) * 20)})" fill="url(#${uid}-pion-${grad})" stroke="${p.rim}" stroke-width="0.55" stroke-opacity="0.62"/>`;
    }
  });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rng() * 0.5;
    const rr = 1.6 + rng() * 2.8;
    g += `<circle cx="${f(Math.cos(a) * rr)}" cy="${f(Math.sin(a) * rr)}" r="${f(0.85 + rng() * 0.45)}" fill="${p.stamen}" opacity="0.9"/>`;
  }
  return g;
}

function drawTulip(uid, key) {
  const p = FLOWER_PALETTES[key];
  return `<path d="M -2.1,12 C -2.0,18 -1.2,23 0,27 L 2.2,27 C 1.8,22 2.2,17 2.1,12 Z" fill="#5D7D50"/><path d="M -1.5,14 C -13,12 -15,-7 -8,-20 C -3,-24 0,-21 1,-12 Z" fill="url(#${uid}-${key}-inner)"/><path d="M 1.5,14 C 13,12 15,-7 8,-20 C 3,-24 0,-21 -1,-12 Z" fill="url(#${uid}-${key}-inner)"/><path d="M 0,15 C -15,15 -19,-4 -12,-18 C -7,-25 -1,-16 0,-2 Z" fill="url(#${uid}-${key}-front)" stroke="${p.rim}" stroke-width="0.5" stroke-opacity="0.6"/><path d="M 0,15 C 15,15 19,-4 12,-18 C 7,-25 1,-16 0,-2 Z" fill="url(#${uid}-${key}-front)" stroke="${p.rim}" stroke-width="0.5" stroke-opacity="0.6"/><path d="M 0,15.5 C -10.5,15 -11.5,-4 -6.8,-17 C -3.8,-24 0,-26.5 0,-26.5 C 0,-26.5 3.8,-24 6.8,-17 C 11.5,-4 10.5,15 0,15.5 Z" fill="url(#${uid}-${key}-front)" stroke="${p.rim}" stroke-width="0.65" stroke-opacity="0.72"/><path d="M -2.6,10 C -5.8,-1 -5.2,-12 -2.2,-19" fill="none" stroke="${p.rim}" stroke-width="1.35" stroke-opacity="0.48" stroke-linecap="round"/>`;
}

function drawHydrangea(uid, variant = 0, lean = false) {
  const rng = mulberry32(6133 + variant * 151);
  const p = FLOWER_PALETTES.gortenziya;
  const count = lean ? 9 : 13;
  let g = `<circle r="21.5" fill="${p.base}" opacity="0.78"/>`;
  for (let i = 0; i < count; i++) {
    const u = Math.sqrt((i + 0.35) / count);
    const a = i * GOLDEN_ANGLE + variant * 0.9;
    g += `<g transform="translate(${f(Math.cos(a) * u * 16.5)},${f(Math.sin(a) * u * 16.5)}) rotate(${f(rng() * 90)}) scale(${f(lerp(0.84, 1.12, rng()))})" opacity="${f(lerp(0.86, 1.0, 1 - u * 0.35))}"><path d="M 0,0 C -2.8,-1.8 -5.4,-5.4 -3.2,-7.6 C -1.4,-9.4 1.4,-9.4 3.2,-7.6 C 5.4,-5.4 2.8,-1.8 0,0 Z M 0,0 C 1.8,-2.8 5.4,-5.4 7.6,-3.2 C 9.4,-1.4 9.4,1.4 7.6,3.2 C 5.4,5.4 1.8,2.8 0,0 Z M 0,0 C 2.8,1.8 5.4,5.4 3.2,7.6 C 1.4,9.4 -1.4,9.4 -3.2,7.6 C -5.4,5.4 -2.8,1.8 0,0 Z M 0,0 C -1.8,2.8 -5.4,5.4 -7.6,3.2 C -9.4,1.4 -9.4,-1.4 -7.6,-3.2 C -5.4,-5.4 -1.8,-2.8 0,0 Z" fill="url(#${uid}-hort-floret)" stroke="${p.base}" stroke-width="0.45" stroke-opacity="0.55"/><circle r="1.2" fill="${p.eye}" opacity="0.72"/></g>`;
  }
  return g;
}

function drawChrysanthemum(uid, variant = 0, lean = false) {
  const rng = mulberry32(7211 + variant * 113);
  const p = FLOWER_PALETTES.moychechak;
  const nRays = lean ? 12 : 16;
  const petal = (len, w) => `M 0,0 C ${f(-w)},${f(-len * 0.36)} ${f(-w * 0.92)},${f(-len * 0.88)} 0,${f(-len)} C ${f(w * 0.92)},${f(-len * 0.88)} ${f(w)},${f(-len * 0.36)} 0,0 Z`;
  let g = '';
  for (let i = 0; i < nRays; i++) {
    g += `<path d="${petal(23.5 + rng() * 1.4, 3.0)}" transform="rotate(${f((i / nRays) * 360 + (rng() - 0.5) * 4)})" fill="${p.shade}" stroke="#CBC7BC" stroke-width="0.35"/>`;
  }
  for (let i = 0; i < nRays; i++) {
    g += `<path d="${petal(21.8 + rng() * 1.8, 3.25)}" transform="rotate(${f(((i + 0.5) / nRays) * 360 + (rng() - 0.5) * 4)})" fill="${p.petal}" stroke="#E5E1D6" stroke-width="0.35"/>`;
  }
  g += `<circle r="7.5" fill="url(#${uid}-disc)" stroke="#A56408" stroke-width="0.45"/>`;
  for (let i = 0; i < 14; i++) {
    const u = Math.sqrt((i + 0.3) / 14);
    const a = i * GOLDEN_ANGLE;
    g += `<circle cx="${f(Math.cos(a) * u * 5.6)}" cy="${f(Math.sin(a) * u * 5.6)}" r="0.82" fill="${i % 2 === 0 ? '#FFF09E' : '#9E5C05'}" opacity="0.72"/>`;
  }
  return g;
}

function drawBabysBreath(variant = 0) {
  const rng = mulberry32(8317 + variant * 71);
  const tips = [[-16, -10, 3.8], [-8, -20, 4.1], [2, -23, 3.5], [12, -18, 4.0], [19, -7, 3.6], [-11, 2, 3.2], [9, 1, 3.4], [0, -8, 3.9]];
  let g = `<path d="M 0,22 C -1,10 -2,0 0,-8 M -1,10 C -7,4 -12,-2 -16,-10 M 0,4 C -4,-6 -6,-13 -8,-20 M 0,-8 L 2,-23 M 0,6 C 6,-2 9,-10 12,-18 M 1,12 C 8,6 14,0 19,-7 M -2,10 L -11,2 M 2,8 L 9,1" fill="none" stroke="#7E9768" stroke-width="1.0" stroke-linecap="round"/>`;
  tips.forEach(([x, y, rad]) => {
    const r = rad * (0.85 + rng() * 0.25);
    const dx = (rng() - 0.5) * 2.2;
    const dy = (rng() - 0.5) * 2.2;
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + rng() * 0.4;
      g += `<circle cx="${f(x + dx + Math.cos(a) * r * 0.52)}" cy="${f(y + dy + Math.sin(a) * r * 0.52)}" r="${f(r * 0.54)}" fill="#FFFEFA" stroke="#E4DEC8" stroke-width="0.28"/>`;
    }
    g += `<circle cx="${f(x + dx)}" cy="${f(y + dy)}" r="${f(r * 0.28)}" fill="#F6E9B2"/>`;
  });
  return g;
}

function drawEucalyptus(variant = 0) {
  const rng = mulberry32(9403 + variant * 61);
  let g = `<path d="M 0,44 C -4,20 5,-10 2,-46" fill="none" stroke="#5A7460" stroke-width="1.7" stroke-linecap="round"/>`;
  const nodes = [[-1.5, 30, 12.5, 8.8], [-1.8, 16, 12.0, 8.6], [0.5, 2, 11.2, 8.0], [2.2, -12, 9.8, 7.2], [2.6, -26, 8.2, 6.2], [2.3, -38, 6.2, 4.8]];
  nodes.forEach(([nx, ny, lw, lh], idx) => {
    [-1, 1].forEach((side) => {
      const ang = side * (48 + idx * 3 + (rng() - 0.5) * 10);
      g += `<g transform="translate(${f(nx)},${f(ny)}) rotate(${f(ang)})"><path d="M 0,0 C ${f(side * lw * 0.22)},${f(-lh * 0.95)} ${f(side * lw * 1.15)},${f(-lh * 0.9)} ${f(side * lw * 1.28)},${f(-lh * 0.12)} C ${f(side * lw * 1.18)},${f(lh * 0.72)} ${f(side * lw * 0.28)},${f(lh * 0.78)} 0,0 Z" fill="${side < 0 ? '#749483' : '#96B3A2'}" stroke="#4E6857" stroke-width="0.45"/><path d="M 0,0 Q ${f(side * lw * 0.62)},${f(-lh * 0.1)} ${f(side * lw * 1.12)},${f(-lh * 0.1)}" fill="none" stroke="#D2E2D7" stroke-width="0.55" stroke-opacity="0.65"/></g>`;
    });
  });
  return g + `<ellipse cx="2.3" cy="-47" rx="3.8" ry="5.6" fill="#A7C2B1" stroke="#5A7460" stroke-width="0.4"/>`;
}

function drawFlowerBySpecies(uid, species, variant = 0, lean = false) {
  switch (species) {
    case 'qizil': case 'pushti': case 'oq': return drawRose(uid, species, variant, lean);
    case 'shaftoli': return drawGardenRose(uid, variant, lean);
    case 'pion': return drawPeony(uid, variant, lean);
    case 'pushti_lola': case 'oq_lola': case 'sariq_lola': return drawTulip(uid, species);
    case 'gortenziya': return drawHydrangea(uid, variant, lean);
    case 'moychechak': return drawChrysanthemum(uid, variant, lean);
    case 'gipsofila': return drawBabysBreath(variant);
    case 'evkalipt': return drawEucalyptus(variant);
    default: return drawRose(uid, 'qizil', variant, lean);
  }
}

function buildBackWrapper(uid, m, w) {
  const tx = (x) => f(CANVAS.CX + (x - CANVAS.CX) * m.spread);
  const ty = (y) => f(CANVAS.WY + (y - CANVAS.WY) * m.sy);
  return `<g class="layer-paper-back">
    <path d="M ${tx(184)},${ty(340)} L ${tx(60)},${ty(134)} L ${tx(128)},${ty(60)} L ${tx(210)},${ty(128)} Z" fill="url(#${uid}-wrap-back-l)" stroke="${w.shadow}" stroke-width="0.6" stroke-linejoin="round"/>
    <path d="M ${tx(60)},${ty(134)} L ${tx(128)},${ty(60)} L ${tx(210)},${ty(128)}" fill="none" stroke="${w.rim}" stroke-width="0.9" stroke-opacity="0.65"/>
    <path d="M ${tx(128)},${ty(60)} L ${tx(152)},${ty(192)} L ${tx(184)},${ty(340)} L ${tx(124)},${ty(196)} Z" fill="url(#${uid}-fold-shadow)" opacity="0.7"/>
    <path d="M ${tx(134)},${ty(148)} L ${tx(168)},${ty(52)} L ${tx(210)},${ty(40)} L ${tx(260)},${ty(58)} L ${tx(288)},${ty(148)} L ${tx(210)},${ty(250)} Z" fill="url(#${uid}-wrap-back-c)" stroke="${w.shadow}" stroke-width="0.6" stroke-linejoin="round"/>
    <path d="M ${tx(134)},${ty(148)} L ${tx(168)},${ty(52)} L ${tx(210)},${ty(40)} L ${tx(260)},${ty(58)} L ${tx(288)},${ty(148)}" fill="none" stroke="${w.rim}" stroke-width="1" stroke-opacity="0.6"/>
    <path d="M ${tx(236)},${ty(340)} L ${tx(360)},${ty(138)} L ${tx(294)},${ty(58)} L ${tx(210)},${ty(128)} Z" fill="url(#${uid}-wrap-back-r)" stroke="${w.shadow}" stroke-width="0.6" stroke-linejoin="round"/>
    <path d="M ${tx(360)},${ty(138)} L ${tx(294)},${ty(58)} L ${tx(210)},${ty(128)}" fill="none" stroke="${w.rim}" stroke-width="0.9" stroke-opacity="0.55"/>
    <path d="M ${tx(294)},${ty(58)} L ${tx(268)},${ty(204)} L ${tx(236)},${ty(340)} L ${tx(298)},${ty(194)} Z" fill="url(#${uid}-fold-shadow)" opacity="0.55"/>
  </g>`;
}

function buildTissueBack(uid, m) {
  const tx = (x) => f(CANVAS.CX + (x - CANVAS.CX) * m.spread * 0.92);
  const ty = (y) => f(CANVAS.WY + (y - CANVAS.WY) * m.sy);
  return `<g class="layer-tissue-back"><path d="M ${tx(98)},${ty(178)} C ${tx(108)},${ty(118)} ${tx(128)},${ty(96)} ${tx(152)},${ty(90)} Q ${tx(174)},${ty(70)} ${tx(198)},${ty(74)} Q ${tx(222)},${ty(58)} ${tx(248)},${ty(78)} Q ${tx(276)},${ty(74)} ${tx(296)},${ty(102)} C ${tx(316)},${ty(124)} ${tx(324)},${ty(154)} ${tx(322)},${ty(182)} L ${tx(210)},${ty(262)} Z" fill="url(#${uid}-tissue)" stroke="#FFFFFF" stroke-width="0.8" stroke-opacity="0.7"/></g>`;
}

function buildTissueFront(uid, m) {
  const tx = (x) => f(CANVAS.CX + (x - CANVAS.CX) * m.spread * 0.94);
  const ty = (y) => f(CANVAS.WY + (y - CANVAS.WY) * lerp(0.92, 1.01, m.sy - 0.88));
  return `<g class="layer-tissue-front"><path d="M ${tx(94)},${ty(226)} Q ${tx(120)},${ty(244)} ${tx(146)},${ty(242)} Q ${tx(170)},${ty(258)} ${tx(198)},${ty(254)} Q ${tx(226)},${ty(268)} ${tx(254)},${ty(252)} Q ${tx(284)},${ty(250)} ${tx(326)},${ty(230)} L ${tx(298)},${ty(286)} L ${tx(124)},${ty(286)} Z" fill="url(#${uid}-tissue)" stroke="#FFFFFF" stroke-width="0.75" stroke-opacity="0.78"/></g>`;
}

function buildStems(uid, m, count, inner = false) {
  const numStems = inner ? clamp(Math.round(count * 0.45) + 4, 5, 11) : clamp(Math.round(count * 0.35) + 4, 4, 9);
  const yStart = inner ? 268 : 408;
  const yEndBase = inner ? 338 : 450;
  let paths = '';
  for (let i = 0; i < numStems; i++) {
    const t = numStems === 1 ? 0.5 : i / (numStems - 1);
    const xTop = CANVAS.CX + (t - 0.5) * (inner ? m.waistW * 1.35 : m.waistW * 1.05);
    const xBot = CANVAS.CX + (t - 0.5) * (inner ? m.waistW * 0.72 : m.waistW * 1.68 * m.skirtScale);
    const yEnd = yEndBase + ((i % 3) - 1) * (inner ? 0 : 4.5);
    paths += `<path d="M ${f(xTop)},${yStart} Q ${f(lerp(xTop, xBot, 0.5))},${f((yStart + yEnd) / 2)} ${f(xBot)},${f(yEnd)}" fill="none" stroke="url(#${uid}-stem-grad)" stroke-width="${inner ? 3.8 : 4.1}" stroke-linecap="round" opacity="${inner ? 0.65 : 0.96}"/>`;
    if (!inner) paths += `<ellipse cx="${f(xBot)}" cy="${f(yEnd)}" rx="2.0" ry="0.95" fill="#C4D4A7" stroke="#4D663D" stroke-width="0.35"/>`;
  }
  return `<g class="layer-stems-${inner ? 'inner' : 'front'}">${paths}</g>`;
}

function buildFrontWrapper(uid, m, w) {
  const wx = (x) => f(CANVAS.CX + (x - CANVAS.CX) * (m.waistW / 30));
  const sx = (x) => f(CANVAS.CX + (x - CANVAS.CX) * m.skirtScale);
  const tx = (x) => f(CANVAS.CX + (x - CANVAS.CX) * m.spread);
  const ty = (y) => f(CANVAS.WY + (y - CANVAS.WY) * m.sy);
  return `<g class="layer-paper-front">
    <path d="M ${wx(182)},${CANVAS.WY} L ${sx(152)},414 Q ${sx(182)},422 ${sx(208)},416 L ${CANVAS.CX},${CANVAS.WY} Z" fill="url(#${uid}-wrap-skirt)" stroke="${w.shadow}" stroke-width="0.55" stroke-linejoin="round"/>
    <path d="M ${CANVAS.CX},${CANVAS.WY} L ${sx(206)},416 Q ${sx(238)},424 ${sx(268)},412 L ${wx(238)},${CANVAS.WY} Z" fill="url(#${uid}-wrap-front-r)" stroke="${w.shadow}" stroke-width="0.55" stroke-linejoin="round"/>
    <path d="M ${wx(196)},${CANVAS.WY} L ${sx(192)},420 Q ${sx(212)},426 ${sx(230)},418 L ${wx(224)},${CANVAS.WY} Z" fill="url(#${uid}-wrap-front-l)" stroke="${w.shadow}" stroke-width="0.45"/>
    <path d="M ${wx(194)},338 L ${sx(176)},414 M ${wx(216)},338 L ${sx(236)},416 M ${wx(228)},338 L ${sx(254)},412" fill="none" stroke="${w.shadow}" stroke-width="0.6" stroke-opacity="0.38"/>
    <path d="M ${tx(76)},${ty(228)} C ${tx(124)},${ty(252)} ${tx(168)},${ty(268)} ${tx(212)},${ty(274)} L ${wx(230)},${CANVAS.WY} Q ${CANVAS.CX},${CANVAS.WY + 8} ${wx(180)},${CANVAS.WY} C ${tx(134)},${ty(304)} ${tx(94)},${ty(268)} ${tx(76)},${ty(228)} Z" fill="url(#${uid}-wrap-front-l)" stroke="${w.shadow}" stroke-width="0.65" stroke-linejoin="round"/>
    <path d="M ${tx(212)},${ty(274)} L ${wx(230)},${CANVAS.WY} L ${wx(196)},${CANVAS.WY} L ${tx(192)},${ty(271)} Z" fill="url(#${uid}-fold-shadow)" opacity="0.88"/>
    <path d="M ${tx(344)},${ty(234)} C ${tx(322)},${ty(276)} ${tx(282)},${ty(308)} ${wx(240)},${CANVAS.WY} Q ${CANVAS.CX},${CANVAS.WY + 10} ${wx(184)},${CANVAS.WY} L ${tx(202)},${ty(272)} C ${tx(254)},${ty(264)} ${tx(306)},${ty(250)} ${tx(344)},${ty(234)} Z" fill="url(#${uid}-wrap-front-r)" stroke="${w.shadow}" stroke-width="0.65" stroke-linejoin="round"/>
    <path d="M ${tx(268)},${ty(258)} L ${wx(224)},${CANVAS.WY + 2} L ${wx(206)},${CANVAS.WY + 4} L ${tx(236)},${ty(266)} Z" fill="url(#${uid}-paper-sheen)"/>
    <path d="M ${tx(76)},${ty(228)} C ${tx(124)},${ty(252)} ${tx(168)},${ty(268)} ${tx(202)},${ty(272)}" fill="none" stroke="${w.rim}" stroke-width="1.05" stroke-opacity="0.72"/>
    <path d="M ${tx(202)},${ty(272)} C ${tx(254)},${ty(264)} ${tx(306)},${ty(250)} ${tx(344)},${ty(234)}" fill="none" stroke="${w.rim}" stroke-width="1.15" stroke-opacity="0.78"/>
  </g>`;
}

function buildRibbon(uid, m, r, style) {
  const hw = m.waistW + 3;
  const wy = CANVAS.WY;
  const cx = CANVAS.CX;
  if (style === 'twine') {
    return `<g class="layer-ribbon"><path d="M ${cx - hw},${wy - 4} Q ${cx},${wy + 5} ${cx + hw},${wy - 4} M ${cx - hw},${wy + 1} Q ${cx},${wy + 10} ${cx + hw},${wy + 1} M ${cx - hw + 1},${wy + 6} Q ${cx},${wy + 15} ${cx + hw - 1},${wy + 6}" fill="none" stroke="#8C6D46" stroke-width="3.2" stroke-linecap="round"/><path d="M ${cx - hw},${wy - 4.5} Q ${cx},${wy + 4.5} ${cx + hw},${wy - 4.5} M ${cx - hw},${wy + 0.5} Q ${cx},${wy + 9.5} ${cx + hw},${wy + 0.5}" fill="none" stroke="#D5BC94" stroke-width="1.1" stroke-dasharray="4 3"/><path d="M ${cx - 4},${wy + 6} C ${cx - 26},${wy + 24} ${cx - 32},${wy + 52} ${cx - 24},${wy + 72} M ${cx + 4},${wy + 6} C ${cx + 22},${wy + 28} ${cx + 30},${wy + 48} ${cx + 20},${wy + 68}" fill="none" stroke="#9B7B52" stroke-width="2.6" stroke-linecap="round"/><ellipse cx="${cx}" cy="${wy + 5}" rx="7.5" ry="5.5" fill="#A6865D" stroke="#6E5230" stroke-width="0.9"/></g>`;
  }
  const isDouble = style === 'double';
  const tailLen = isDouble ? 96 : 74;
  return `<g class="layer-ribbon">
    <path d="M ${cx - hw},${wy + 8} Q ${cx},${wy + 18} ${cx + hw},${wy + 8} L ${cx + hw},${wy + 13} Q ${cx},${wy + 23} ${cx - hw},${wy + 13} Z" fill="#1B120E" opacity="0.20"/>
    <path d="M ${cx - hw},${wy - 6} Q ${cx},${wy + 4} ${cx + hw},${wy - 6} L ${cx + hw - 1},${wy + 9} Q ${cx},${wy + 19} ${cx - hw + 1},${wy + 9} Z" fill="url(#${uid}-rib-band)" stroke="${r.deep}" stroke-width="0.5"/>
    <path d="M ${cx - 6},${wy + 8} C ${cx - 20},${wy + 32} ${cx - 30},${wy + 52} ${cx - 38},${wy + tailLen} L ${cx - 25},${wy + tailLen - 10} L ${cx - 17},${wy + tailLen + 4} C ${cx - 10},${wy + 54} ${cx - 4},${wy + 32} ${cx + 2},${wy + 10} Z" fill="url(#${uid}-rib-tail)" stroke="${r.deep}" stroke-width="0.45"/>
    <path d="M ${cx + 6},${wy + 8} C ${cx + 22},${wy + 32} ${cx + 34},${wy + 54} ${cx + 42},${wy + tailLen + 2} L ${cx + 27},${wy + tailLen - 8} L ${cx + 18},${wy + tailLen + 5} C ${cx + 11},${wy + 56} ${cx + 4},${wy + 32} ${cx - 2},${wy + 10} Z" fill="url(#${uid}-rib-tail)" stroke="${r.deep}" stroke-width="0.45"/>
    ${isDouble ? `<path d="M ${cx - 4},${wy + 2} C ${cx - 36},${wy - 30} ${cx - 66},${wy - 12} ${cx - 56},${wy + 16} C ${cx - 44},${wy + 34} ${cx - 18},${wy + 20} ${cx - 4},${wy + 6} Z" fill="url(#${uid}-rib-loop-l)" stroke="${r.deep}" stroke-width="0.5" opacity="0.92"/><path d="M ${cx + 4},${wy + 2} C ${cx + 36},${wy - 30} ${cx + 66},${wy - 12} ${cx + 56},${wy + 16} C ${cx + 44},${wy + 34} ${cx + 18},${wy + 20} ${cx + 4},${wy + 6} Z" fill="url(#${uid}-rib-loop-r)" stroke="${r.deep}" stroke-width="0.5" opacity="0.92"/>` : ''}
    <path d="M ${cx - 3},${wy + 2} C ${cx - 24},${wy - 22} ${cx - 50},${wy - 8} ${cx - 44},${wy + 12} C ${cx - 38},${wy + 26} ${cx - 16},${wy + 16} ${cx - 3},${wy + 7} Z" fill="url(#${uid}-rib-loop-l)" stroke="${r.deep}" stroke-width="0.5"/>
    <path d="M ${cx - 12},${wy + 3} C ${cx - 26},${wy - 4} ${cx - 36},${wy + 4} ${cx - 30},${wy + 12}" fill="none" stroke="${r.deep}" stroke-width="1.2" opacity="0.45" stroke-linecap="round"/>
    <path d="M ${cx + 3},${wy + 2} C ${cx + 24},${wy - 22} ${cx + 50},${wy - 8} ${cx + 44},${wy + 12} C ${cx + 38},${wy + 26} ${cx + 16},${wy + 16} ${cx + 3},${wy + 7} Z" fill="url(#${uid}-rib-loop-r)" stroke="${r.deep}" stroke-width="0.5"/>
    <path d="M ${cx + 12},${wy + 3} C ${cx + 26},${wy - 4} ${cx + 36},${wy + 4} ${cx + 30},${wy + 12}" fill="none" stroke="${r.deep}" stroke-width="1.2" opacity="0.45" stroke-linecap="round"/>
    <rect x="${cx - 8.5}" y="${wy - 4.5}" width="17" height="16" rx="5.5" fill="url(#${uid}-rib-band)" stroke="${r.deep}" stroke-width="0.55"/>
    <path d="M ${cx - 5},${wy - 1} Q ${cx},${wy + 2} ${cx + 5},${wy - 1}" fill="none" stroke="${r.sheen}" stroke-width="1.1" opacity="0.7" stroke-linecap="round"/>
  </g>`;
}

/**
 * 3D-shaded sculpted ceramic/glass/fluted vase ("Guldon") generator.
 */
function buildVaseBack(uid, v, scale = 1) {
  const cx = CANVAS.CX;
  const rx = f(46 * scale);
  return `<g class="layer-vase-back">
    <ellipse cx="${cx}" cy="264" rx="${rx}" ry="13" fill="${v.rimInner}" opacity="${v.transparent ? 0.55 : 0.96}"/>
    <ellipse cx="${cx}" cy="266" rx="${f(rx - 4)}" ry="10" fill="#1F241E" opacity="${v.transparent ? 0.14 : 0.48}"/>
  </g>`;
}

function buildVaseStems(uid, count, v) {
  const n = clamp(Math.round(count * 0.45) + 5, 6, 12);
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const xTop = CANVAS.CX + (t - 0.5) * 66;
    const xBot = CANVAS.CX + (0.5 - t) * 74;
    out += `<path d="M ${f(xTop)},248 Q ${f(CANVAS.CX + (t - 0.5) * 18)},336 ${f(xBot)},434" fill="none" stroke="url(#${uid}-stem-grad)" stroke-width="${v.transparent ? 4.4 : 4.0}" stroke-linecap="round" opacity="${v.transparent ? 0.78 : 0.92}"/>`;
  }
  return `<g class="layer-vase-stems">${out}</g>`;
}

function buildVaseFront(uid, v, scale = 1) {
  const cx = CANVAS.CX;
  const neckW = f(46 * scale);
  const shoulderW = f(74 * scale);
  const baseW = f(48 * scale);

  const bodyPath = `M ${f(cx - neckW)},264
    C ${f(cx - neckW + 3)},292 ${f(cx - shoulderW)},318 ${f(cx - shoulderW)},360
    C ${f(cx - shoulderW)},404 ${f(cx - baseW - 8)},430 ${f(cx - baseW)},444
    Q ${cx},456 ${f(cx + baseW)},444
    C ${f(cx + baseW + 8)},430 ${f(cx + shoulderW)},404 ${f(cx + shoulderW)},360
    C ${f(cx + shoulderW)},318 ${f(cx + neckW - 3)},292 ${f(cx + neckW)},264
    Q ${cx},277 ${f(cx - neckW)},264 Z`;

  // Fluted vertical ribs (2026 travertine / crystal trend)
  let ribs = '';
  if (v.fluted) {
    for (let i = -4; i <= 4; i++) {
      const ratio = i / 4.8;
      const xN = f(cx + ratio * neckW * 0.9);
      const xS = f(cx + ratio * shoulderW * 0.92);
      const xB = f(cx + ratio * baseW * 0.88);
      ribs += `<path d="M ${xN},272 C ${f(lerp(xN, xS, 0.5))},306 ${xS},340 ${xS},366 C ${xS},402 ${xB},432 ${xB},444" fill="none" stroke="${i % 2 === 0 ? '#FFFFFF' : '#1E1510'}" stroke-width="1.6" stroke-opacity="${v.transparent ? 0.28 : 0.14}" stroke-linecap="round"/>`;
    }
  }

  // Bukhara geometric diamond tile band (for signature "Buxoro firuza" ceramic)
  let pattern = '';
  if (v.hasPattern) {
    const py = 356;
    let diamonds = '';
    for (let i = -3; i <= 3; i++) {
      const dx = cx + i * 19;
      diamonds += `<polygon points="${dx},${py - 11} ${dx + 7},${py} ${dx},${py + 11} ${dx - 7},${py}" fill="none" stroke="${v.accent}" stroke-width="1.2" opacity="0.82"/>
      <circle cx="${dx}" cy="${py}" r="2" fill="${v.accent}" opacity="0.86"/>`;
    }
    pattern = `<g opacity="0.85">
      <path d="M ${f(cx - shoulderW + 2)},${py - 18} Q ${cx},${py - 10} ${f(cx + shoulderW - 2)},${py - 18}" fill="none" stroke="${v.accent}" stroke-width="1.5"/>
      <path d="M ${f(cx - shoulderW + 2)},${py + 18} Q ${cx},${py + 26} ${f(cx + shoulderW - 2)},${py + 18}" fill="none" stroke="${v.accent}" stroke-width="1.5"/>
      ${diamonds}
    </g>`;
  }

  // Water meniscus for transparent glass/crystal vases
  const water = v.transparent
    ? `<path d="M ${f(cx - shoulderW + 5)},346 Q ${cx},354 ${f(cx + shoulderW - 5)},346
              C ${f(cx + shoulderW - 6)},394 ${f(cx + baseW)},430 ${f(cx + baseW - 3)},440
              Q ${cx},450 ${f(cx - baseW + 3)},440
              C ${f(cx - baseW)},430 ${f(cx - shoulderW + 6)},394 ${f(cx - shoulderW + 5)},346 Z"
            fill="${v.bodyMid}" opacity="0.24"/>
       <ellipse cx="${cx}" cy="346" rx="${f(shoulderW - 6)}" ry="6.5" fill="#FFFFFF" opacity="0.30"/>`
    : '';

  // Subtle gold collar for bordo_mat / luxury finish
  const goldTrim = v.id === 'bordo_mat'
    ? `<path d="M ${f(cx - neckW + 1)},265 Q ${cx},277 ${f(cx + neckW - 1)},265" fill="none" stroke="${v.accent}" stroke-width="2.4" opacity="0.9"/>
       <path d="M ${f(cx - baseW + 2)},440 Q ${cx},451 ${f(cx + baseW - 2)},440" fill="none" stroke="${v.accent}" stroke-width="1.6" opacity="0.7"/>`
    : '';

  return `<g class="layer-vase-front">
    ${water}
    <path d="${bodyPath}" fill="url(#${uid}-vase-body)" stroke="${v.bodyDeep}" stroke-width="${v.transparent ? 0.9 : 0.7}" stroke-opacity="0.72"/>
    <path d="${bodyPath}" fill="url(#${uid}-vase-vert)" pointer-events="none"/>
    ${ribs}
    ${pattern}
    ${goldTrim}
    <!-- 3D curved specular light highlight -->
    <path d="M ${f(cx - shoulderW * 0.62)},284 C ${f(cx - shoulderW * 0.76)},326 ${f(cx - shoulderW * 0.78)},378 ${f(cx - baseW * 0.56)},432 L ${f(cx - baseW * 0.28)},436 C ${f(cx - shoulderW * 0.44)},380 ${f(cx - shoulderW * 0.44)},326 ${f(cx - neckW * 0.4)},280 Z"
          fill="url(#${uid}-vase-spec)"/>
    <!-- Front crisp rim lip -->
    <path d="M ${f(cx - neckW)},264 Q ${cx},278 ${f(cx + neckW)},264" fill="none" stroke="${v.bodyLight}" stroke-width="3.4" stroke-linecap="round" opacity="0.92"/>
    <path d="M ${f(cx - neckW)},264 Q ${cx},278 ${f(cx + neckW)},264" fill="none" stroke="${v.bodyDeep}" stroke-width="0.65" opacity="0.48"/>
  </g>`;
}

export function renderFlowerThumbSvg(species, uidRaw = 'th') {
  const uid = sanitizeUid(`${uidRaw}-${species}`);
  const activeKeys = new Set([species]);
  const isGreenery = species === 'evkalipt';
  const viewBox = isGreenery ? '-42 -54 84 106' : species === 'gipsofila' ? '-28 -30 56 58' : '-32 -32 64 64';
  return `<svg viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><defs>${buildFlowerDefs(uid, activeKeys)}</defs>${drawFlowerBySpecies(uid, species, 0, false)}</svg>`;
}

export function renderVaseThumbSvg(vase, uidRaw = 'vth') {
  const uid = sanitizeUid(`${uidRaw}-${vase.id}`);
  const w = DEFAULT_WRAPPING_PAPERS[0];
  const r = DEFAULT_RIBBON;
  return `<svg viewBox="118 248 184 216" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
    <defs>${buildStructuralDefs(uid, w, r, vase)}</defs>
    ${buildVaseBack(uid, vase, 0.94)}
    ${buildVaseFront(uid, vase, 0.94)}
  </svg>`;
}

export function renderGulzorBouquet({
  id = 'ga-main',
  items = {},
  presentationMode = 'paper',
  paperId = 'krem_mato',
  vaseId = 'travertin',
  ribbonColorId = 'bordo',
  ribbonStyleId = 'single',
  seed = 2026,
  papersCatalog = DEFAULT_WRAPPING_PAPERS,
  vasesCatalog = DEFAULT_VASES,
  decorative = false,
} = {}) {
  const uid = sanitizeUid(id);
  const safeItems = items && typeof items === 'object' ? items : {};
  const isVase = presentationMode === 'vase';
  const w = getPaper(paperId, papersCatalog);
  const v = getVase(vaseId, vasesCatalog);
  const r = RIBBON_MAP.get(ribbonColorId) || DEFAULT_RIBBON;
  const style = ribbonStyleId === 'double' || ribbonStyleId === 'twine' ? ribbonStyleId : 'single';

  const evkNum = Number(safeItems.evkalipt);
  const gipNum = Number(safeItems.gipsofila);
  const safeEvk = Number.isFinite(evkNum) ? clamp(Math.floor(evkNum), 0, 100) : 0;
  const safeGip = Number.isFinite(gipNum) ? clamp(Math.floor(gipNum), 0, 100) : 0;
  const speciesList = interleaveSpecies(safeItems, seed);
  const totalCount = speciesList.length + safeEvk + safeGip;

  const { metrics: m, flowers, foliage, babysBreath } = computeDomeLayout(speciesList, safeEvk, safeGip, seed, isVase);
  const n = flowers.length;
  const lean = n > 55;
  const useSymbols = n > 10;
  const activeKeys = new Set(speciesList);

  let symbolDefs = '';
  // Always instance eucalyptus & baby's breath for huge mobile DOM savings
  for (let ver = 0; ver < 3; ver++) {
    symbolDefs += `<symbol id="${uid}-sym-evk-${ver}" viewBox="-42 -54 84 106" overflow="visible">${drawEucalyptus(ver)}</symbol>`;
    symbolDefs += `<symbol id="${uid}-sym-gip-${ver}" viewBox="-28 -30 56 58" overflow="visible">${drawBabysBreath(ver)}</symbol>`;
  }
  if (useSymbols) {
    activeKeys.forEach((sp) => {
      for (let ver = 0; ver < 3; ver++) {
        symbolDefs += `<symbol id="${uid}-sym-${sp}-${ver}" viewBox="-32 -32 64 64" overflow="visible">${drawFlowerBySpecies(uid, sp, ver, lean)}</symbol>`;
      }
    });
  }

  const renderFlowerNode = (fl) => {
    const scaleBase = f(fl.r / 24);
    const body = useSymbols
      ? `<use href="#${uid}-sym-${fl.species}-${fl.variant}" x="-32" y="-32" width="64" height="64"/>`
      : drawFlowerBySpecies(uid, fl.species, fl.variant, lean);
    const aoShadow = fl.layer !== 'center'
      ? `<circle cx="${f(fl.x + fl.nx * 1.4)}" cy="${f(fl.y + 2.6)}" r="${f(fl.r * 0.96)}" fill="#211216" opacity="${f(0.11 + fl.ao * 0.45)}"/>`
      : '';
    return `${aoShadow}<g transform="translate(${fl.x},${fl.y}) rotate(${fl.angle}) scale(${f(scaleBase * fl.mirror)},${scaleBase})">${body}</g>`;
  };

  const outerSVG = flowers.filter((fl) => fl.layer === 'outer').map(renderFlowerNode).join('');
  const midSVG = flowers.filter((fl) => fl.layer === 'mid').map(renderFlowerNode).join('');
  const centerSVG = flowers.filter((fl) => fl.layer === 'center').map(renderFlowerNode).join('');

  const foliageSVG = foliage.map((sp, i) => `<use href="#${uid}-sym-evk-${i % 3}" x="-42" y="-54" width="84" height="106" transform="translate(${sp.x},${sp.y}) rotate(${sp.angle}) scale(${f(sp.scale * sp.mirror)},${sp.scale})"/>`).join('');
  const bbBackSVG = babysBreath.filter((b) => !b.front).map((b, i) => `<use href="#${uid}-sym-gip-${i % 3}" x="-28" y="-30" width="56" height="58" transform="translate(${b.x},${b.y}) rotate(${b.angle}) scale(${f(b.scale * b.mirror)},${b.scale})"/>`).join('');
  const bbFrontSVG = babysBreath.filter((b) => b.front).map((b, i) => `<use href="#${uid}-sym-gip-${(i + 1) % 3}" x="-28" y="-30" width="56" height="58" transform="translate(${b.x},${b.y}) rotate(${b.angle}) scale(${f(b.scale * b.mirror)},${b.scale})"/>`).join('');

  const vaseScale = lerp(0.84, 1.08, clamp((totalCount - 7) / 68, 0, 1));
  const labelCount = Math.max(0, Math.floor(totalCount));

  const backContainer = isVase
    ? buildVaseBack(uid, v, vaseScale)
    : `${buildBackWrapper(uid, m, w)}${buildTissueBack(uid, m)}`;

  const innerStems = isVase
    ? buildVaseStems(uid, Math.max(1, totalCount), v)
    : buildStems(uid, m, Math.max(1, totalCount), true);

  const frontContainer = isVase
    ? buildVaseFront(uid, v, vaseScale)
    : `${buildTissueFront(uid, m)}${buildStems(uid, m, Math.max(1, totalCount), false)}${buildFrontWrapper(uid, m, w)}${buildRibbon(uid, m, r, style)}`;

  const a11yAttrs = decorative
    ? 'aria-hidden="true" focusable="false"'
    : `role="img" aria-label="Guldasta maketi (${labelCount} dona gul)"`;

  return `<svg viewBox="0 0 420 480" xmlns="http://www.w3.org/2000/svg" ${a11yAttrs}>
  <defs>
    ${buildStructuralDefs(uid, w, r, v)}
    ${buildFlowerDefs(uid, activeKeys)}
    ${symbolDefs}
  </defs>
  <g class="layer-backdrop">
    <ellipse cx="210" cy="${f(m.domeCY + 8)}" rx="${f(165 * clamp(m.spread, 0.78, 1.15))}" ry="165" fill="url(#${uid}-studio)"/>
    <ellipse cx="210" cy="${isVase ? 450 : 454}" rx="${isVase ? f(64 * vaseScale) : f(lerp(56, 98, (m.spread - 0.62) / 0.6))}" ry="11" fill="url(#${uid}-floor-shadow)"/>
  </g>
  ${backContainer}
  <g class="layer-foliage-back">${foliageSVG}</g>
  ${innerStems}
  <g class="layer-dome-outer">${outerSVG}</g>
  <g class="layer-babys-breath-back">${bbBackSVG}</g>
  <g class="layer-dome-mid">${midSVG}</g>
  <g class="layer-dome-center">${centerSVG}</g>
  <g class="layer-babys-breath-front">${bbFrontSVG}</g>
  ${frontContainer}
</svg>`;
}
