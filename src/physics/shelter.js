// Рельеф и ветер: ветровая тень, укрытие от волн, мысы и проливы, лагуны за рифами.
// Чистый модуль (без three/DOM): игра, воркер, стенд карты и jsc-тесты считают одно и то же.
// План и модель — docs/changes/wind-shelter/plan.md, разделы 1–2.
//
// Поле считается на сетке cell = 4 м (вдвое реже поля высот) проходами строка за строкой по ветру.
// Результат — три канала на клетку: wind (множитель ветра 0..capeMax), wave (множитель волны 0..1)
// и defl (поворот ветра, ±deflMax°).

const DEG = Math.PI / 180;

export const SHELTER = {
  version: 1, cell: 4,
  // ветер: тень за препятствием тянется на 1/leeSlope его высот
  leeSlope: 1 / 12, windMin: 0.15, hLow: 1.5, hFull: 22, kWind: 2,
  // мысы и проливы: разгон между тенями, поворот вдоль высокого берега
  capeGain: 0.6, capeMax: 1.25, capeR: [20, 40, 60], deflGain: 0, deflR: 40, deflMax: 25,
  // волна: длина разгона и затухания (м), поперечная диффузия (м²/м)
  lGrow: 500, lDecay: 1500, kWave: 2.8,
  fan: [[-24, 0.1], [-12, 0.2], [0, 0.4], [12, 0.2], [24, 0.1]],
  reefDepth: 2, dilate: 2,
  // в точке: порывы и заходы в тени сильнее
  leeGust: 0.6, leeShift: 0.5,
  // мелководье и обрушение (по карте берега)
  gamma: 0.8, wash: 0.25, washDepth: 0.6, shoalGain: 0.35, shoalLambda: 0.1, shoalMin: 0.8, shoalMax: 4,
  // контроллер: квант направления (°), переход ветра (с), переход селекторов волн (с), кэш полей
  quantDeg: 5, windFade: 3, selTime: 2, cache: 4,
  // сила эффекта (панель, отладка): доля тени ветра и укрытия волн; 1 — как посчитано
  windK: 1, waveK: 1,
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// Основа поля по готовым массивам на сетке W×W с шагом C; (x0, z0) — центр текселя (0, 0).
export function shelterBase(W, C, x0, z0, elev, land, depth) {
  // FNV-1a по округлённым значениям: запечённые пресеты замечают смену рельефа
  let h = 0x811c9dc5;
  const mix = (v) => { h ^= v & 0xff; h = Math.imul(h, 16777619); h ^= (v >>> 8) & 0xff; h = Math.imul(h, 16777619); };
  for (let k = 0; k < W * W; k++) { mix(Math.round(elev[k] * 10)); mix(land[k]); mix(Math.round(depth[k] * 10)); }
  return { W, C, x0, z0, bounds: [x0 - C / 2, z0 - C / 2, W * C, W * C], elev, land, depth, hash: (h >>> 0).toString(16) };
}

// Основа по полю высот: elev — max по 3×3 узлам (с пологом и постройками extra), land — по центральному
// узлу, depth — настоящая глубина (среднее по 3×3). extra — Float32 на сетке hf (необязательно).
export function buildShelterBase(hf, { extra = null } = {}) {
  const S = hf.size, H = hf.heights, W = (S - 1) / 2 + 1, C = 2 * hf.step;
  const elev = new Float32Array(W * W), land = new Uint8Array(W * W), depth = new Float32Array(W * W);
  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      const ci = 2 * i, cj = 2 * j;
      let mx = 0, sum = 0, n = 0;
      for (let b = cj - 1; b <= cj + 1; b++) {
        if (b < 0 || b >= S) continue;
        for (let a = ci - 1; a <= ci + 1; a++) {
          if (a < 0 || a >= S) continue;
          const kk = b * S + a, v = H[kk];
          const e = v > 0 ? v + (extra ? extra[kk] : 0) : 0;
          if (e > mx) mx = e;
          sum += v; n++;
        }
      }
      const k = j * W + i;
      elev[k] = mx;
      land[k] = H[cj * S + ci] > 0 ? 1 : 0;
      depth[k] = Math.max(0, -sum / n);
    }
  }
  return shelterBase(W, C, hf.bounds[0], hf.bounds[1], elev, land, depth);
}

// Геометрия прохода по ветру «откуда» theta (рад): строки вдоль главной оси по ходу ветра, сдвиг r клеток
// по минорной оси на строку, четырёхточечное ядро с добавленной диффузией до K м²/м.
function sweepGeom(W, C, theta, K) {
  const tx = -Math.sin(theta), tz = Math.cos(theta);
  const zMajor = Math.abs(tz) >= Math.abs(tx);
  const maj = zMajor ? tz : tx, mnr = zMajor ? tx : tz;
  const r = mnr / Math.abs(maj);
  const L = C * Math.sqrt(1 + r * r);
  const off = Math.floor(-r), f = -r - off;
  const e = clamp01(K * L / (C * C) - f * (1 - f));
  return {
    zMajor, forward: maj > 0, L, off,
    rowStride: zMajor ? W : 1, nStride: zMajor ? 1 : W,
    w0: e / 2 * (1 - f), w1: (1 - e) * (1 - f) + e / 2 * f, w2: e / 2 * (1 - f) + (1 - e) * f, w3: e / 2 * f,
  };
}

const PAD = 4;
// строка поля в буфер с полями: края продолжены
function loadRow(buf, field, base, ns, W) {
  for (let n = 0; n < W; n++) buf[PAD + n] = field[base + n * ns];
  const a = buf[PAD], b = buf[PAD + W - 1];
  for (let p = 0; p < PAD; p++) { buf[p] = a; buf[PAD + W + p] = b; }
}
function padRow(buf, W) {
  const a = buf[PAD], b = buf[PAD + W - 1];
  for (let p = 0; p < PAD; p++) { buf[p] = a; buf[PAD + W + p] = b; }
}

// Огибающая тени: env = max(elev, env_вверх − L·leeSlope)
function windSweep(base, theta, P, env, bufA) {
  const { W, C, elev } = base;
  const g = sweepGeom(W, C, theta, P.kWind);
  const { rowStride: rs, nStride: ns, w0, w1, w2, w3 } = g;
  const drop = g.L * P.leeSlope, o0 = PAD + g.off - 1;
  const first = g.forward ? 0 : W - 1, dq = g.forward ? 1 : -1;
  let base0 = first * rs;
  for (let n = 0; n < W; n++) env[base0 + n * ns] = elev[base0 + n * ns];
  loadRow(bufA, env, base0, ns, W);
  for (let q = 1, row = first + dq; q < W; q++, row += dq) {
    const b = row * rs;
    for (let n = 0; n < W; n++) {
      const t = n + o0;
      let v = w0 * bufA[t] + w1 * bufA[t + 1] + w2 * bufA[t + 2] + w3 * bufA[t + 3] - drop;
      const k = b + n * ns, el = elev[k];
      if (el > v) v = el;
      env[k] = v;
    }
    loadRow(bufA, env, b, ns, W);
  }
}

// Энергия волны вдоль луча: растёт к равновесию eq за lGrow, гаснет за lDecay, на суше 0, над рифом ≤ cap.
// Пишет acc += w·E; E — вся энергия прохода (для разреза на стенде), если передан.
function waveSweep(base, theta, P, eq, cap, w, acc, E, bufA, bufB) {
  const { W, C, land } = base;
  const g = sweepGeom(W, C, theta, P.kWave);
  const { rowStride: rs, nStride: ns, w0, w1, w2, w3 } = g;
  const o0 = PAD + g.off - 1;
  const kGrow = Math.min(1, g.L / P.lGrow), kDecay = Math.min(1, g.L / P.lDecay);
  const first = g.forward ? 0 : W - 1, dq = g.forward ? 1 : -1;
  let prev = bufA, cur = bufB;
  const b0 = first * rs;
  for (let n = 0; n < W; n++) {
    const k = b0 + n * ns, v = land[k] ? 0 : Math.min(1, cap[k]);
    prev[PAD + n] = v; acc[k] += w * v;
    if (E) E[k] = v;
  }
  padRow(prev, W);
  for (let q = 1, row = first + dq; q < W; q++, row += dq) {
    const b = row * rs;
    for (let n = 0; n < W; n++) {
      const k = b + n * ns;
      let v = 0;
      if (!land[k]) {
        const t = n + o0;
        const up = w0 * prev[t] + w1 * prev[t + 1] + w2 * prev[t + 2] + w3 * prev[t + 3];
        const e = eq[k];
        v = up + (e - up) * (up < e ? kGrow : kDecay);
        if (v > cap[k]) v = cap[k];
      }
      cur[PAD + n] = v; acc[k] += w * v;
      if (E) E[k] = v;
    }
    padRow(cur, W);
    const t = prev; prev = cur; cur = t;
  }
}

// билинейная выборка поля на сетке в координатах клеток, края продолжены
function gridAt(a, W, fx, fz) {
  if (fx < 0) fx = 0; else if (fx > W - 1) fx = W - 1;
  if (fz < 0) fz = 0; else if (fz > W - 1) fz = W - 1;
  let i = Math.floor(fx), j = Math.floor(fz);
  if (i > W - 2) i = W - 2;
  if (j > W - 2) j = W - 2;
  const tx = fx - i, tz = fz - j, k = j * W + i;
  return (a[k] * (1 - tx) + a[k + 1] * tx) * (1 - tz) + (a[k + W] * (1 - tx) + a[k + W + 1] * tx) * tz;
}

// Множитель ветра по огибающей: тень от высоты hLow до hFull над рельефом
function windFactor(base, P, s) {
  const { env, f, fRaw } = s, elev = base.elev, N = base.W * base.W;
  const span = (1 - P.windMin) * (P.windK ?? 1), a = P.hLow, ib = 1 / (P.hFull - P.hLow);
  for (let k = 0; k < N; k++) {
    let t = (env[k] - elev[k] - a) * ib;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const v = Math.max(0, 1 - span * t * t * (3 - 2 * t));
    fRaw[k] = v; f[k] = v;
  }
}

// Равновесие волны по ветру (разгон у мысов волну не растит: H ∝ v², до 1) и потолок над рифом
function waveInit(base, P, s) {
  const { eq, cap, acc, fRaw } = s, depth = base.depth, N = base.W * base.W, rd = P.reefDepth;
  for (let k = 0; k < N; k++) {
    const v = fRaw[k] < 1 ? fRaw[k] : 1;
    eq[k] = v * v * v * v;
    const dd = depth[k];
    cap[k] = dd < rd ? (dd / rd) * (dd / rd) : 1;
    acc[k] = 0;
  }
}

// Мысы и проливы: разгон в f, если с обеих сторон поперёк ветра тень гуще, чем в точке; поворот defl вдоль склона.
function capePass(base, theta, P, s, ja = 0, jb = base.W) {
  const { W, C, land } = base, { env, f, fRaw, defl } = s;
  const nx = -Math.cos(theta), nz = -Math.sin(theta); // правая рука по ходу ветра: (−tz, tx)
  const R = P.capeR, nR = R.length, gain = P.capeGain, cmax = P.capeMax;
  const useDefl = P.deflGain !== 0, dR = P.deflR / C, dGain = P.deflGain / (2 * P.deflR), dMax = P.deflMax;
  // смещения выборок одинаковы для всех клеток: внутри поля — готовая маска (индекс, вес), у краёв — gridAt
  const stencil = (sign) => {
    const idx = [], wt = [];
    for (const r of R) {
      const ox = sign * nx * r / C, oz = sign * nz * r / C, i0 = Math.floor(ox), j0 = Math.floor(oz), fx = ox - i0, fz = oz - j0;
      idx.push(j0 * W + i0, j0 * W + i0 + 1, (j0 + 1) * W + i0, (j0 + 1) * W + i0 + 1);
      wt.push((1 - fx) * (1 - fz) / nR, fx * (1 - fz) / nR, (1 - fx) * fz / nR, fx * fz / nR);
    }
    return [Int32Array.from(idx), Float32Array.from(wt)];
  };
  const [rI, rW] = stencil(1), [lI, lW] = stencil(-1), nT = rI.length;
  const margin = Math.ceil(Math.max(...R, P.deflR) / C) + 2;
  for (let j = ja; j < jb; j++) {
    const inJ = j >= margin && j < W - margin;
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      defl[k] = 0;
      if (land[k]) continue;
      if (gain > 0) {
        let fl = 0, fr = 0;
        if (inJ && i >= margin && i < W - margin) {
          for (let m = 0; m < nT; m++) { fr += rW[m] * fRaw[k + rI[m]]; fl += lW[m] * fRaw[k + lI[m]]; }
        } else {
          for (let m = 0; m < nR; m++) {
            const d = R[m] / C;
            fr += gridAt(fRaw, W, i + nx * d, j + nz * d) / nR;
            fl += gridAt(fRaw, W, i - nx * d, j - nz * d) / nR;
          }
        }
        // тень сбоку — по менее затенённой стороне: разгон только в проливе, зажатом с обеих сторон
        const fk = fRaw[k], side = 1 - (fl > fr ? fl : fr), sh = 1 - fk;
        if (side > sh) { const v = fk + gain * (side - sh); f[k] = v < cmax ? v : cmax; }
      }
      if (useDefl) {
        // ветер обтекает высокое: отворачивает от стороны, где огибающая выше
        const d = -dGain * (gridAt(env, W, i + nx * dR, j + nz * dR) - gridAt(env, W, i - nx * dR, j - nz * dR));
        defl[k] = d > dMax ? dMax : d < -dMax ? -dMax : d;
      }
    }
  }
}

// Пост-обработка: волна воды расползается на сушу (билинейная выборка у кромки читает воду), блюр, квантование.
function postPass(base, P, s) {
  const { W, land } = base, N = W * W, { f, acc, defl, mask, tmp } = s;
  const wk = P.waveK ?? 1;
  for (let k = 0; k < N; k++) { acc[k] = Math.max(0, 1 - wk * (1 - Math.sqrt(acc[k]))); mask[k] = land[k] ? 0 : 1; }
  for (let it = 0; it < P.dilate; it++) {
    for (let j = 0; j < W; j++) {
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        if (mask[k]) continue;
        let sum = 0, n = 0;
        if (i > 0 && mask[k - 1] === 1) { sum += acc[k - 1]; n++; }
        if (i < W - 1 && mask[k + 1] === 1) { sum += acc[k + 1]; n++; }
        if (j > 0 && mask[k - W] === 1) { sum += acc[k - W]; n++; }
        if (j < W - 1 && mask[k + W] === 1) { sum += acc[k + W]; n++; }
        if (n) { tmp[k] = sum / n; mask[k] = 2; }
      }
    }
    for (let k = 0; k < N; k++) if (mask[k] === 2) { acc[k] = tmp[k]; mask[k] = 1; }
  }
  blur121(f, W, tmp);
  blur121(acc, W, tmp);
  if (P.deflGain !== 0) blur121(defl, W, tmp);

  const wind = new Uint8Array(N), wave = new Uint8Array(N), dfl = new Int8Array(N);
  const kd = 127 / P.deflMax;
  for (let k = 0; k < N; k++) {
    wind[k] = Math.round(clamp01(f[k] / P.capeMax) * 255);
    wave[k] = Math.round(clamp01(acc[k]) * 255);
    dfl[k] = Math.round(defl[k] * kd);
  }
  return { wind, wave, defl: dfl };
}

// [1,2,1]² по месту
function blur121(a, W, tmp) {
  for (let j = 0; j < W; j++) {
    const b = j * W;
    for (let i = 0; i < W; i++) {
      const l = a[b + (i ? i - 1 : 0)], r = a[b + (i < W - 1 ? i + 1 : i)];
      tmp[b + i] = 0.25 * l + 0.5 * a[b + i] + 0.25 * r;
    }
  }
  for (let j = 0; j < W; j++) {
    const u = (j ? j - 1 : 0) * W, d = (j < W - 1 ? j + 1 : j) * W, b = j * W;
    for (let i = 0; i < W; i++) a[b + i] = 0.25 * tmp[u + i] + 0.5 * tmp[b + i] + 0.25 * tmp[d + i];
  }
}

export function shelterScratch(W) {
  const N = W * W, F = () => new Float32Array(N);
  return { W, env: F(), f: F(), fRaw: F(), eq: F(), cap: F(), acc: F(), E0: F(), defl: F(), tmp: F(),
    mask: new Uint8Array(N), bufA: new Float32Array(W + 2 * PAD), bufB: new Float32Array(W + 2 * PAD) };
}

// Поле для ветра «откуда» dirDeg. Генератор уступает после каждого прохода (воркер, расчёт по кадрам);
// возвращает { dir, wind: U8 (f/capeMax), wave: U8, defl: I8 (±deflMax° → ±127) }.
// В scratch остаются поля float (env, f, E0 — центральное направление веера) для стенда.
export function* shelterJob(base, dirDeg, params = SHELTER, scratch = null) {
  const P = params, W = base.W;
  const s = scratch && scratch.W === W ? scratch : shelterScratch(W);
  const theta = dirDeg * DEG;

  // 1. ветер: огибающая и множитель
  windSweep(base, theta, P, s.env, s.bufA);
  windFactor(base, P, s);
  yield 'wind';

  // 2. мысы и проливы: разгон, если с обеих сторон поперёк ветра тень гуще, чем в точке; поворот вдоль склона
  for (let q = 0; q < 4; q++) {
    capePass(base, theta, P, s, Math.floor(W * q / 4), Math.floor(W * (q + 1) / 4));
    yield 'cape';
  }

  // 3. волны: веер направлений; участники веера берут ветер центрального направления
  waveInit(base, P, s);
  for (const [off, w] of P.fan) {
    waveSweep(base, theta + off * DEG, P, s.eq, s.cap, w, s.acc, off === 0 ? s.E0 : null, s.bufA, s.bufB);
    yield 'wave';
  }

  // 4. пост-обработка и квантование
  const out = postPass(base, P, s);
  out.dir = dirDeg;
  return out;
}

// Синхронно до конца
export function computeShelter(base, dirDeg, params = SHELTER, scratch = null) {
  const it = shelterJob(base, dirDeg, params, scratch);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

// Билинейная выборка RGBA8 (как LinearFilter с ClampToEdge): каналы 0..1 в out[0..3].
// Вне поля — нейтральные значения: ветер 1/capeMax, волна 1.
export function sampleRGBA(data, W, bounds, x, z, out, P = SHELTER) {
  const C = bounds[2] / W, x0 = bounds[0] + C / 2, z0 = bounds[1] + C / 2;
  if (x < bounds[0] || z < bounds[1] || x >= bounds[0] + bounds[2] || z >= bounds[1] + bounds[3]) {
    out[0] = out[2] = 1 / P.capeMax; out[1] = out[3] = 1;
    return out;
  }
  let fx = (x - x0) / C, fz = (z - z0) / C;
  if (fx < 0) fx = 0; else if (fx > W - 1) fx = W - 1;
  if (fz < 0) fz = 0; else if (fz > W - 1) fz = W - 1;
  let i = Math.floor(fx), j = Math.floor(fz);
  if (i > W - 2) i = W - 2;
  if (j > W - 2) j = W - 2;
  const tx = fx - i, tz = fz - j, k = (j * W + i) * 4, kd = k + W * 4;
  const a = (1 - tx) * (1 - tz), b = tx * (1 - tz), c = (1 - tx) * tz, d = tx * tz;
  for (let ch = 0; ch < 4; ch++) {
    out[ch] = (data[k + ch] * a + data[k + 4 + ch] * b + data[kd + ch] * c + data[kd + 4 + ch] * d) / 255;
  }
  return out;
}

// Билинейная выборка одного канала U8/I8 на сетке поля; outside — значение вне поля.
export function sampleGrid(a, W, bounds, x, z, outside) {
  const C = bounds[2] / W;
  if (x < bounds[0] || z < bounds[1] || x >= bounds[0] + bounds[2] || z >= bounds[1] + bounds[3]) return outside;
  return gridAt(a, W, (x - bounds[0]) / C - 0.5, (z - bounds[1]) / C - 0.5);
}

// Мелководье и обрушение в точке: множитель смещения волны.
// hLoc — местная значимая высота (м), d — глубина по карте берега (м; ≥ maxDepth − 0.05 — глубокая вода),
// lambdaDom — длина главной волны (м). Та же формула в GLSL (water-fx.js, shelterGlsl).
export function breakCap(hLoc, d, lambdaDom, maxDepth = 4, P = SHELTER) {
  if (d >= maxDepth - 0.05) d = 1e4;
  const dS = Math.min(P.shoalMax, Math.max(P.shoalMin, P.shoalLambda * lambdaDom));
  const ks = 1 + P.shoalGain * (1 - smoothstep(0, dS, d));
  const taper = P.wash + (1 - P.wash) * smoothstep(0, P.washDepth, d);
  return Math.max(P.wash, Math.min(ks * taper, P.gamma * d / Math.max(hLoc, 0.01)));
}

// Разность углов в градусах, −180..180
const dAng = (a, b) => ((a - b) % 360 + 540) % 360 - 180;

// Поставщик по умолчанию: синхронно в главном потоке (загрузка, ?t, эталон A/B).
export function syncProvider(base, params = SHELTER) {
  const scratch = shelterScratch(base.W);
  return { name: 'sync', immediate: true, request(dir, done) { done(computeShelter(base, dir, params, scratch)); }, cancel() {} };
}

// Запечённые пресеты (вариант 3, src/debug/shelter-bake.html): поля для направлений 0, step, 2·step, …
// Атлас — RGBA8 плитками cols × rows по W²: R — ветер, G — волна, B — поворот + 128, A — 255 (без
// премультипликации картинка не портится). Чистые функции: упаковка, распаковка, ближайший или смесь двух.
export function packShelterAtlas(fields, W, cols = Math.ceil(Math.sqrt(fields.length))) {
  const rows = Math.ceil(fields.length / cols), width = cols * W, height = rows * W;
  const rgba = new Uint8Array(width * height * 4);
  fields.forEach((r, n) => {
    const ox = (n % cols) * W, oz = Math.floor(n / cols) * W;
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i, o = ((oz + j) * width + ox + i) * 4;
      rgba[o] = r.wind[k]; rgba[o + 1] = r.wave[k]; rgba[o + 2] = r.defl[k] + 128; rgba[o + 3] = 255;
    }
  });
  return { width, height, cols, rgba };
}

export function unpackShelterAtlas(rgba, width, W, count, cols, step) {
  const out = [];
  for (let n = 0; n < count; n++) {
    const ox = (n % cols) * W, oz = Math.floor(n / cols) * W;
    const wind = new Uint8Array(W * W), wave = new Uint8Array(W * W), defl = new Int8Array(W * W);
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i, o = ((oz + j) * width + ox + i) * 4;
      wind[k] = rgba[o]; wave[k] = rgba[o + 1]; defl[k] = rgba[o + 2] - 128;
    }
    out.push({ dir: n * step, wind, wave, defl });
  }
  return out;
}

// Поле для dirDeg из пресетов: nearest — ближайший (те же массивы, не менять), blend — линейная смесь двух
// соседних (за узкими островами — «двойная» тень)
export function presetField(presets, step, dirDeg, blend = false) {
  const n = presets.length, x = (((dirDeg % 360) + 360) % 360) / step;
  const i0 = Math.floor(x) % n, i1 = (i0 + 1) % n, t = x - Math.floor(x);
  if (!blend || t < 1e-6) { const r = presets[Math.round(x) % n]; return { dir: dirDeg, wind: r.wind, wave: r.wave, defl: r.defl }; }
  const a = presets[i0], b = presets[i1], N = a.wind.length;
  const wind = new Uint8Array(N), wave = new Uint8Array(N), defl = new Int8Array(N);
  for (let k = 0; k < N; k++) {
    wind[k] = Math.round(a.wind[k] + (b.wind[k] - a.wind[k]) * t);
    wave[k] = Math.round(a.wave[k] + (b.wave[k] - a.wave[k]) * t);
    defl[k] = Math.round(a.defl[k] + (b.defl[k] - a.defl[k]) * t);
  }
  return { dir: dirDeg, wind, wave, defl };
}

// Поставщик из пресетов: сразу, без расчёта (immediate — prime берёт его же)
export function bakedProvider(presets, step, blend = false) {
  return { name: blend ? 'blend' : 'baked', immediate: true, request(dir, done) { done(presetField(presets, step, dir, blend)); }, cancel() {} };
}

// Поле в игре. Одна RGBA8-текстура: R — ветер A, G — волна A, B — ветер B, A — волна B; пары ветра и волн
// независимы и держат свои направления. Ветер переходит между слотами за windFade с, системы волн —
// за selTime с (селекторы ведёт waves.js). Кэш на cache полей, ключ — направление после квантования.
export function createShelterField(base, { params = SHELTER, provider = null } = {}) {
  const P = params, W = base.W, N = W * W;
  const prov = provider ?? syncProvider(base, P);
  const data = new Uint8Array(N * 4);
  const cache = new Map();
  const quant = (deg) => ((Math.round(deg / P.quantDeg) * P.quantDeg) % 360 + 360) % 360;
  const pending = new Set();
  let gen = 0; // поколение параметров: ответ на запрос до reset() — выбросить
  function want(dir) {
    if (cache.has(dir)) { const r = cache.get(dir); cache.delete(dir); cache.set(dir, r); return r; } // LRU: в конец
    if (!pending.has(dir)) {
      pending.add(dir);
      const t0 = now(), g = gen;
      prov.request(dir, (r) => {
        if (g !== gen) return;
        pending.delete(dir);
        f.stats.computed++; f.stats.ms = now() - t0;
        cache.set(dir, r);
        while (cache.size > P.cache) cache.delete(cache.keys().next().value);
        f.onField?.(dir, f.stats.ms, prov.name);
      });
    }
    return cache.get(dir) ?? null;
  }
  const write = (ch, arr) => { for (let k = 0; k < N; k++) data[k * 4 + ch] = arr[k]; };
  const s4 = [0, 0, 0, 0];

  const f = {
    data, W, bounds: base.bounds, base, params: P, provider: prov,
    version: 0, enabled: true, overlay: 0,
    windMix: 0, windTarget: 0, windDir: [0, 0], defl: [null, null],
    waveDir: [0, 0], draining: -1,
    stats: { computed: 0, ms: 0 },
    onField: null, // (dir, мс от запроса до готовности, поставщик) — для ?log
    quant,
    // синхронно все 4 канала под одно направление: загрузка, settle, ?t
    prime(dirDeg) {
      const d = quant(dirDeg);
      let r = cache.get(d);
      if (!r) { // синхронно: поставщик, если он отвечает сразу (sync, пресеты), иначе расчёт здесь
        if (prov.immediate) prov.request(d, (x) => { r = x; }); else r = computeShelter(base, d, P);
        cache.set(d, r);
      }
      write(0, r.wind); write(1, r.wave); write(2, r.wind); write(3, r.wave);
      f.windDir = [d, d]; f.waveDir = [d, d]; f.defl = [r.defl, r.defl];
      f.windMix = 0; f.windTarget = 0; f.draining = -1;
      f.version++;
    },
    // ветер: новое поле — в неактивный канал, когда переход стоит; затем переход за windFade
    update(dt, windDirDeg) {
      prov.tick?.();
      const step = dt / P.windFade;
      f.windMix = f.windTarget ? Math.min(1, f.windMix + step) : Math.max(0, f.windMix - step);
      if (f.windMix !== f.windTarget) return;
      const d = quant(windDirDeg);
      if (f.windDir[f.windTarget] === d) return;
      const r = want(d);
      if (!r) return;
      const slot = 1 - f.windTarget;
      write(slot * 2, r.wind);
      f.windDir[slot] = d; f.defl[slot] = r.defl; f.windTarget = slot;
      f.version++;
    },
    // волны: приоритетное направление (текущая система, °) и энергия на слотах (Σ h² по долям селекторов)
    waveUpdate(prioDeg, energy) {
      const d = quant(prioDeg);
      if (f.waveDir[0] === d || f.waveDir[1] === d) { f.draining = -1; return; }
      if (f.draining < 0) f.draining = energy[0] <= energy[1] ? 0 : 1;
      const r = want(d);
      if (r && energy[f.draining] < 1e-3) {
        write(f.draining * 2 + 1, r.wave);
        f.waveDir[f.draining] = d; f.draining = -1;
        f.version++;
      }
    },
    // слот (0 | 1) для системы волн с направлением dirDeg: ближайший, мимо осушаемого
    waveSlot(dirDeg) {
      if (f.draining >= 0) return 1 - f.draining;
      return Math.abs(dAng(dirDeg, f.waveDir[0])) <= Math.abs(dAng(dirDeg, f.waveDir[1])) ? 0 : 1;
    },
    // местный ветер: множитель силы f (до capeMax) и поворот (°); вне поля и выключено — 1 и 0
    windAt(x, z, out = {}) {
      if (!f.enabled) { out.f = 1; out.defl = 0; return out; }
      sampleRGBA(data, W, base.bounds, x, z, s4, P);
      const m = f.windMix;
      out.f = (s4[0] + (s4[2] - s4[0]) * m) * P.capeMax;
      const a = f.defl[0] ? sampleGrid(f.defl[0], W, base.bounds, x, z, 0) : 0, b = f.defl[1] ? sampleGrid(f.defl[1], W, base.bounds, x, z, 0) : 0;
      out.defl = (a + (b - a) * m) / 127 * P.deflMax;
      return out;
    },
    // множители волн слотов A и B в out[0], out[1]
    waveAt(x, z, out) {
      if (!f.enabled) { out[0] = out[1] = 1; return out; }
      sampleRGBA(data, W, base.bounds, x, z, s4, P);
      out[0] = s4[1]; out[1] = s4[3];
      return out;
    },
    depthAt: (x, z) => sampleGrid(base.depth, W, base.bounds, x, z, 40),
    // параметры изменились (панель): кэш долой, поле — заново под текущий ветер
    reset() {
      gen++;
      cache.clear(); pending.clear();
      prov.setParams?.(P);
      f.prime(f.windDir[f.windTarget]);
    },
  };
  return f;
}
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
