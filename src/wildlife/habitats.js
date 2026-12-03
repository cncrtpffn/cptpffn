import { mulberry32 } from './math.js';

// Места живности (docs/changes/wildlife): считаются один раз из поля высот и описания карты, с сидом — та же колония
// всегда на тех же камнях. Без three и DOM. Поле высот не меняется (Архипелаг и прочие карты не задеты).
//   hf — buildHeightfield(map): bounds, step, sample(x, z);  ground(x, z) — высота видимой суши (по умолчанию hf.sample);
//   buoys — [{ x, z, perch: [lx, ly, lz] | null }] в порядке якорей (якорь n + 1 — буй n, якорь 0 — лодка).
// Точка посадки (perch): { x, y, z, anchor, lx, ly, lz, by } — anchor −1 — неподвижная (x, y, z), иначе точка
// (lx, ly, lz) в СК якоря; by — кто сидит. Состояние колоний (n — особей по видам, spooked — «спугнули») живёт прямо в них.

const CELL = 8; // клетка сетки расстояний до берега, м

// Расстояние (в клетках) до ближайшей клетки с seed = 1: два прохода фаски 1 / √2
function distanceField(seed, W, H) {
  const d = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) d[k] = seed[k] ? 0 : 1e9;
  const D = Math.SQRT2;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      let v = d[k];
      if (i > 0) v = Math.min(v, d[k - 1] + 1);
      if (j > 0) {
        v = Math.min(v, d[k - W] + 1);
        if (i > 0) v = Math.min(v, d[k - W - 1] + D);
        if (i < W - 1) v = Math.min(v, d[k - W + 1] + D);
      }
      d[k] = v;
    }
  }
  for (let j = H - 1; j >= 0; j--) {
    for (let i = W - 1; i >= 0; i--) {
      const k = j * W + i;
      let v = d[k];
      if (i < W - 1) v = Math.min(v, d[k + 1] + 1);
      if (j < H - 1) {
        v = Math.min(v, d[k + W] + 1);
        if (i < W - 1) v = Math.min(v, d[k + W + 1] + D);
        if (i > 0) v = Math.min(v, d[k + W - 1] + D);
      }
      d[k] = v;
    }
  }
  return d;
}

// размер колонии чаек по типу места плана
const COLONY = { port: 10, village: 5, lighthouse: 4, landing: 3 };

export function buildHabitats({ map, hf, buoys = [], seed = 1, ground = hf.sample }) {
  const rng = mulberry32((seed * 7919 + 17) >>> 0);
  const [x0, z0, size] = hf.bounds;
  const W = Math.ceil(size / CELL) + 1;
  const land = new Uint8Array(W * W), water = new Uint8Array(W * W);
  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      const k = j * W + i, h = hf.sample(x0 + i * CELL, z0 + j * CELL);
      land[k] = h > 0.2 ? 1 : 0; water[k] = 1 - land[k];
    }
  }
  const dLand = distanceField(land, W, W), dWater = distanceField(water, W, W);
  const cell = (x, z) => {
    const i = Math.min(W - 1, Math.max(0, Math.round((x - x0) / CELL))), j = Math.min(W - 1, Math.max(0, Math.round((z - z0) / CELL)));
    return j * W + i;
  };
  const toLand = (x, z) => dLand[cell(x, z)] * CELL; // от воды до суши, м (на суше 0)
  const toWater = (x, z) => dWater[cell(x, z)] * CELL; // от суши до воды, м (на воде 0)

  // точки по сетке поля высот в круге (cx, cz, r) с шагом st, прошедшие ok, — перемешаны и прорежены до spacing
  function scatter(cx, cz, r, st, ok, max, spacing) {
    const cand = [];
    for (let z = cz - r; z <= cz + r; z += st) {
      for (let x = cx - r; x <= cx + r; x += st) {
        if ((x - cx) ** 2 + (z - cz) ** 2 <= r * r && ok(x, z)) cand.push([x, z]);
      }
    }
    for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
    const out = [];
    for (const p of cand) {
      if (out.length >= max) break;
      if (out.every((q) => (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 >= spacing * spacing)) out.push(p);
    }
    return out;
  }
  const fixed = (x, z) => ({ x, y: ground(x, z), z, anchor: -1, lx: 0, ly: 0, lz: 0, by: null });
  const buoyPerches = buoys.map((b, n) => (b.perch
    ? { x: b.x, y: b.perch[1], z: b.z, anchor: n + 1, lx: b.perch[0], ly: b.perch[1], lz: b.perch[2], by: null } : null)).filter(Boolean);
  const near = (list, x, z, r) => list.filter((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < r * r);
  // камни и берег у самой воды: невысоко над водой, до уреза ≤ 6 м
  const shoreRock = (x, z) => { const h = ground(x, z); return h > 0.3 && h < 6 && toWater(x, z) <= 6; };
  const rafts = (x, z, r) => scatter(x, z, r, 6, (px, pz) => { const d = toLand(px, pz); return d >= 10 && d <= 40; }, 6, 8)
    .map(([px, pz]) => ({ x: px, z: pz }));

  // колонии чаек: порт, посёлки, маяки, причалы, надводные рифы. Высота круга — высшая точка суши под ним + 15 м
  // (у маяков + 35 м)
  const colonies = [];
  for (const s of map.sites ?? []) {
    const n = COLONY[s.type];
    if (!n) continue;
    const r = Math.min(40, Math.max(18, (s.r ?? 40) * 0.6));
    let peak = 0;
    for (let a = 0; a < 12; a++) for (const f of [0, 0.5, 1]) peak = Math.max(peak, ground(s.x + Math.cos(a * 0.52) * (r + 10) * f, s.z + Math.sin(a * 0.52) * (r + 10) * f));
    colonies.push({
      id: s.name, type: s.type, x: s.x, z: s.z, r, h: peak + (s.type === 'lighthouse' ? 35 : 15), size: n + (s.fishing ? 3 : 0),
      perches: [...scatter(s.x, s.z, (s.r ?? 40) + 80, 4, shoreRock, 14, 5).map(([x, z]) => fixed(x, z)), ...near(buoyPerches, s.x, s.z, 300)],
      rafts: rafts(s.x, s.z, (s.r ?? 40) + 150), n: {}, spooked: 0,
    });
  }
  for (const rf of map.reefs ?? []) {
    if (rf.top[1] < 2) continue; // камни почти не выходят из воды — не колония
    const pts = rf.pts ?? [[rf.x, rf.z]];
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const ext = Math.max(rf.r ?? 40, ...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cz) + (rf.r ?? 12)));
    const rock = (x, z) => { const h = ground(x, z); return h > 0.3 && h < 9; };
    colonies.push({
      id: rf.name, type: 'reef', x: cx, z: cz, r: 25, h: 15 + rf.top[1], size: 6,
      perches: [...scatter(cx, cz, ext, 4, rock, 16, 5).map(([x, z]) => fixed(x, z)), ...near(buoyPerches, cx, cz, 300)],
      rafts: rafts(cx, cz, ext + 80), n: {}, spooked: 0,
    });
  }

  // где бродят косяки: 40–250 м от берега (у отмелей и рифов — тоже), не мельче 3 м
  const half = size / 2 + x0;
  const schoolSpots = scatter(half, z0 + size / 2, size / 2, 20, (x, z) => {
    const d = toLand(x, z);
    return d >= 40 && d <= 250 && hf.sample(x, z) < -3;
  }, 120, 60).map(([x, z]) => ({ x, z }));

  return { colonies, schoolSpots, buoyPerches, ground, toLand, toWater, cell: CELL };
}
