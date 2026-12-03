import { mulberry32 } from './math.js';

// Места живности (docs/changes/wildlife): считаются один раз из поля высот и описания карты, с сидом — та же колония
// всегда на тех же камнях. Без three и DOM. Поле высот не меняется (Архипелаг и прочие карты не задеты).
//   hf — buildHeightfield(map): bounds, step, sample(x, z);  ground(x, z) — высота видимой суши, меша рельефа
//   (по умолчанию hf.sample; на меше нет мелких камней поля высот — места только по нему);
//   buoys — [{ x, z, perch: [lx, ly, lz] | null }] в порядке якорей (якорь n + 1 — буй n, якорь 0 — лодка);
//   boatPerches — [[lx, ly, lz]] точки на лодке (ласточка-гость).
// Точка посадки (perch): { x, y, z, anchor, lx, ly, lz, by } — anchor −1 — неподвижная (x, y, z), иначе точка
// (lx, ly, lz) в СК якоря; by — кто сидит. Состояние колоний (n — особей по видам, spooked — «спугнули») живёт прямо в них.
// Лежбище тюленей (haulout): { id, type: 'reef' | 'sand', x, z, spots: [{ x, y, z, psi (лицом к воде), tilt (по склону), by }], n: {} }.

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

export function buildHabitats({ map, hf, buoys = [], boatPerches = [], seed = 1, ground = hf.sample }) {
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

  // лежбища тюленей: низкие пологие камни и песок у самой воды (0.1–1.6 м), вдали от посёлков и причалов (песок 120 м,
  // камни рифа 60 м), на «косах» —
  // вокруг много воды. Сначала рифы, потом песок; до 6 лежбищ не ближе 150 м друг к другу, на каждом 3–6 мест через 3 м
  const reefBoxes = (map.reefs ?? []).map((rf) => {
    const pts = rf.pts ?? [[rf.x, rf.z]], m = rf.r ?? 12;
    return [Math.min(...pts.map((q) => q[0])) - m, Math.min(...pts.map((q) => q[1])) - m, Math.max(...pts.map((q) => q[0])) + m, Math.max(...pts.map((q) => q[1])) + m];
  });
  const inReef = (x, z) => reefBoxes.some((b) => x >= b[0] && z >= b[1] && x <= b[2] && z <= b[3]);
  const sites = map.sites ?? [];
  const wet = (x, z, r) => { let n = 0; for (let a = 0; a < 16; a++) if (ground(x + Math.cos(a * 0.39) * r, z + Math.sin(a * 0.39) * r) < 0) n++; return n / 16; };
  const lowShore = (x, z) => {
    const h = ground(x, z);
    if (h < 0.1 || h > 1.6 || toWater(x, z) > 8) return false;
    // полого: на песке до ≈17°, на камнях рифа до ≈27° по обеим осям
    const lim = inReef(x, z) ? 1 : 0.6;
    if (Math.abs(ground(x + 1, z) - ground(x - 1, z)) > lim || Math.abs(ground(x, z + 1) - ground(x, z - 1)) > lim) return false;
    const reef = inReef(x, z), away = reef ? 60 : 120;
    if (sites.some((q) => Math.hypot(q.x - x, q.z - z) < (q.r ?? 40) + away)) return false;
    return reef || (hf.materialAt?.(x, z) === 1 && wet(x, z, 15) >= 0.55);
  };
  const cand = scatter(x0 + size / 2, z0 + size / 2, size / 2, 3, lowShore, 4000, 2.5);
  cand.sort((a, b) => (inReef(b[0], b[1]) ? 1 : 0) - (inReef(a[0], a[1]) ? 1 : 0));
  const haulouts = [];
  for (const [cx, cz] of cand) {
    if (haulouts.length >= 6) break;
    if (haulouts.some((h) => Math.hypot(h.x - cx, h.z - cz) < 150)) continue;
    const pts = [];
    for (const q of cand) {
      if (pts.length >= 6) break;
      if (Math.hypot(q[0] - cx, q[1] - cz) < 22 && pts.every((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) >= 3)) pts.push(q);
    }
    if (pts.length < 3) continue;
    const spots = pts.map(([x, z]) => {
      // лицом к воде: среднее направление на воду в 6 м
      let fx = 0, fz = 0;
      for (let a = 0; a < 16; a++) {
        const dx = Math.cos(a * 0.39), dz = Math.sin(a * 0.39);
        if (ground(x + dx * 6, z + dz * 6) < 0) { fx += dx; fz += dz; }
      }
      // наклон по склону вдоль тела (нос к воде — вниз), высота — середина тела
      const psi = Math.atan2(fx, -fz), sx = Math.sin(psi) * 0.7, sz = -Math.cos(psi) * 0.7;
      const gf = ground(x + sx, z + sz), gb = ground(x - sx, z - sz);
      return { x, y: Math.max(ground(x, z), (gf + gb) / 2), z, psi, tilt: Math.max(-0.4, Math.min(0.4, Math.atan2(gf - gb, 1.4))), by: null };
    });
    haulouts.push({ id: `${inReef(cx, cz) ? 'reef' : 'sand'}@${Math.round(cx)},${Math.round(cz)}`, type: inReef(cx, cz) ? 'reef' : 'sand', x: cx, z: cz, spots, n: {} });
  }

  const boatPoints = boatPerches.map(([lx, ly, lz]) => ({ x: 0, y: 0, z: 0, anchor: 0, lx, ly, lz, by: null }));

  return { colonies, schoolSpots, haulouts, buoyPerches, boatPerches: boatPoints, ground, toLand, toWater, cell: CELL };
}
