// Запуск: jsc -m src/debug/run-shelter.mjs  (из корня проекта)
// Рельеф и ветер (src/physics/shelter.js): тихие бухты, лагуны, пролив, изотропность тени, детерминизм, время.
// Основа строится по рельефу без полога и построек; полог (shelter-extras.js) — приближённо: +5 м над сушей выше 2 м.
import { buildHeightfield } from '../scene/terrain/heightfield.js';
import { DEMO } from '../maps/demo.js';
import { SHELTER, buildShelterBase, shelterBase, shelterJob, computeShelter, shelterScratch, sampleGrid, breakCap, createShelterField,
  packShelterAtlas, unpackShelterAtlas, presetField } from '../physics/shelter.js';
import { Wind } from '../physics/wind.js';
const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
const now = () => performance.now();
let fails = 0;
const check = (ok, msg) => { out(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const f2 = (v) => v.toFixed(2);

const hf = buildHeightfield(DEMO);
let t0 = now();
const bare0 = buildShelterBase(hf);
const tBase = now() - t0;
const bare = new Set(DEMO.islands.flatMap((isl, i) => (isl.bare ? [i] : [])));
const extra = new Float32Array(hf.heights.length);
for (let k = 0; k < extra.length; k++) if (hf.heights[k] > 2 && !bare.has(hf.owner[k])) extra[k] = 5;
const base = buildShelterBase(hf, { extra });
out(`основа ${base.W}², ${tBase.toFixed(1)} мс, хэш ${bare0.hash}`);
const sc = shelterScratch(base.W);

const field = (b, dir) => computeShelter(b, dir, SHELTER, sc);
const at = (r, b, x, z) => ({
  wind: sampleGrid(r.wind, b.W, b.bounds, x, z, 0) / 255 * SHELTER.capeMax,
  wave: sampleGrid(r.wave, b.W, b.bounds, x, z, 0) / 255,
});

out('\n=== места на демо ===');
const places = [
  ['бухта Сирены', -250, -310, 270, (v) => v.wind <= 0.3 && v.wave <= 0.1, 'ветер ≤ 0.3, волна ≤ 0.1'],
  ['Сосновая губа', -160, 215, 270, (v) => v.wind <= 0.4 && v.wave <= 0.1, 'ветер ≤ 0.4, волна ≤ 0.1'],
  ['лагуна Мыса', -170, -110, 180, (v) => v.wind >= 0.95 && v.wave <= 0.5, 'ветер ≥ 0.95, волна ≤ 0.5'],
  ['Маячная бухточка', 165, -145, 90, (v) => v.wind <= 0.45 && v.wave <= 0.2, 'ветер ≤ 0.45, волна ≤ 0.2'],
  ['южнее Маячного', 270, -30, 0, (v) => v.wind <= 0.8 && v.wave <= 0.3, 'ветер ≤ 0.8, волна ≤ 0.3'],
  ['старт демо', 160, -90, 0, (v) => v.wind >= 0.75, 'ветер ≥ 0.75 (под берегом, но ветер почти полный)'],
];
for (const [name, x, z, dir, ok, cond] of places) {
  const v = at(field(base, dir), base, x, z), v0 = at(field(bare0, dir), bare0, x, z);
  check(ok(v), `${name} (${x}, ${z}) @${dir}°: ветер ${f2(v.wind)}, волна ${f2(v.wave)} (без полога ${f2(v0.wind)} / ${f2(v0.wave)}) — ${cond}`);
}
{
  // за Западной грядой: в 30–60 м с подветра полоса тихой воды (южнее, у прохода к Большому, зыбь заходит веером)
  const r = field(base, 270);
  let worst = 0;
  for (let z = -60; z <= 0; z += 10) for (let x = -590; x <= -570; x += 10) worst = Math.max(worst, at(r, base, x, z).wave);
  check(worst <= 0.5, `за Западной грядой @270° (x −590…−570, z −60…0): волна ≤ 0.5, макс ${f2(worst)}`);
}
{
  // пролив: на открытой воде (≥ 12 м от суши) разгон > 1.05 хотя бы при одном из 8 направлений
  const { W, land } = base;
  const nearLand = (k) => { const i = k % W, j = (k / W) | 0; for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < W && jj < W && land[jj * W + ii]) return true; } return false; };
  let best = { v: 0 };
  for (let d = 0; d < 360; d += 45) {
    const r = field(base, d);
    for (let k = 0; k < W * W; k++) {
      const v = r.wind[k] / 255 * SHELTER.capeMax;
      if (v > best.v && !land[k] && !nearLand(k)) best = { v, d, x: base.x0 + (k % W) * base.C, z: base.z0 + ((k / W) | 0) * base.C };
    }
  }
  check(best.v > 1.05, `пролив: разгон ${f2(best.v)} при ${best.d}° у (${best.x}, ${best.z}) > 1.05`);
}

out('\n=== изотропность: круглый остров 30 м, тень f < 0.6 ===');
{
  const W = 376, C = 4, x0 = -750, z0 = -750, N = W * W;
  const elev = new Float32Array(N), land = new Uint8Array(N), depth = new Float32Array(N).fill(30);
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const r = Math.hypot(i * C + x0, j * C + z0), k = j * W + i;
    if (r < 60) { elev[k] = 30 * (1 - (r / 60) ** 2); land[k] = 1; depth[k] = 0; }
  }
  const b = shelterBase(W, C, x0, z0, elev, land, depth);
  const res = [];
  for (const deg of [0, 26.565, 45]) {
    const r = computeShelter(b, deg, SHELTER, sc);
    const th = deg * Math.PI / 180, tx = -Math.sin(th), tz = Math.cos(th), nx = -tz, nz = tx;
    const fAt = (s, n) => sampleGrid(r.wind, W, b.bounds, s * tx + n * nx, s * tz + n * nz, 255) / 255 * SHELTER.capeMax;
    let len = 0, wid = 0;
    for (let s = 60; s < 700; s += 2) if (fAt(s, 0) < 0.6) len = s;
    for (let n = 0; n < 200; n += 1) if (fAt(120, n) < 0.6 && fAt(120, -n) < 0.6) wid = 2 * n;
    res.push({ deg, len, wid });
    out(`  ${deg.toFixed(1).padStart(5)}°: длина ${len} м, ширина на 120 м — ${wid} м`);
  }
  const spread = (k) => { const v = res.map((q) => q[k]); return (Math.max(...v) - Math.min(...v)) / Math.min(...v); };
  check(spread('len') <= 0.1 && spread('wid') <= 0.1, `длина и ширина тени ±10%: разброс ${(spread('len') * 100).toFixed(0)}% / ${(spread('wid') * 100).toFixed(0)}%`);
}

out('\n=== детерминизм и время ===');
{
  const fnv = (a) => { let h = 0x811c9dc5; for (let k = 0; k < a.length; k++) { h ^= a[k] & 0xff; h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
  const a = computeShelter(base, 237), b = computeShelter(base, 237, SHELTER, sc);
  const ha = fnv(a.wind) + fnv(a.wave) + fnv(a.defl), hb = fnv(b.wind) + fnv(b.wave) + fnv(b.defl);
  check(ha === hb, `одно поле дважды (свой и общий scratch): ${ha}`);
  for (let i = 0; i < 4; i++) field(base, i * 31); // прогрев
  const passes = {};
  let total = 0;
  const dirs = 16;
  for (let d = 0; d < dirs; d++) {
    const it = shelterJob(base, d * 22.5 + 3, SHELTER, sc);
    let t = now(), r;
    while (!(r = it.next()).done) { const n = now(); passes[r.value] = Math.max(passes[r.value] ?? 0, n - t); t = n; }
    passes.post = Math.max(passes.post ?? 0, now() - t);
  }
  t0 = now();
  for (let d = 0; d < dirs; d++) field(base, d * 22.5 + 7);
  total = (now() - t0) / dirs;
  out(`  основа ${tBase.toFixed(1)} мс; направление целиком ${total.toFixed(1)} мс; худший шаг генератора: ${Object.entries(passes).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(', ')} мс`);
}

out('\n=== обрушение (breakCap) ===');
{
  const deep = breakCap(1, 4, 20), beach = breakCap(1, 0, 20), shoal = breakCap(0.2, 1.5, 20), brk = breakCap(1.5, 0.9, 20);
  check(Math.abs(deep - 1) < 1e-9, `глубокая вода: ${f2(deep)} = 1`);
  check(Math.abs(beach - SHELTER.wash) < 1e-9, `урез: ${f2(beach)} = wash`);
  check(shoal > 1.05, `мель 1.5 м, низкая волна: рост ${f2(shoal)} > 1.05`);
  check(brk < 1, `мель 0.9 м, волна 1.5 м: обрушение ${f2(brk)} < 1`);
  check(0.62 * (1 + SHELTER.shoalGain) < 1, `Σqka·(1 + shoalGain) = ${f2(0.62 * (1 + SHELTER.shoalGain))} < 1 — без петель Герстнера`);
}

out('\n=== местный ветер (Wind.at) ===');
{
  const p = { speed: 8, dirDeg: 270, gusts: true, gustStrength: 0.3, shiftDeg: 12 };
  const a = new Wind(p), b = new Wind(p);
  let same = true;
  for (let i = 0; i < 600; i++) {
    a.update(0.1); b.update(0.1);
    const w = b.at(-250, -310);
    const ap = a.apparent(0.3, 2, 0.1, {}), bp = b.apparent(0.3, 2, 0.1, {}, -250, -310);
    if (w.speed !== a.speed || w.dir !== a.dir || ap.aws !== bp.aws || ap.twa !== bp.twa || ap.tws !== bp.tws) same = false;
  }
  check(same, 'без поля at() и apparent(…, x, z) равны общим значениям');
  const field = createShelterField(base);
  field.prime(270);
  b.field = field;
  let lo = Infinity, hi = 0, open = 0;
  for (let i = 0; i < 600; i++) {
    b.update(0.1);
    const w = b.at(-250, -310);
    lo = Math.min(lo, w.speed / b.baseSpeed); hi = Math.max(hi, w.speed / b.baseSpeed);
    open = Math.max(open, b.at(200, 0).speed / b.speed);
  }
  check(hi < 0.35, `бухта Сирены @270°: местный ветер ${f2(lo)}…${f2(hi)} от базового (порывы сильнее в тени)`);
  check(Math.abs(open - 1) < 0.02, `открытая вода (200, 0): местный = общий (${f2(open)})`);
}

out('\n=== пресеты (вариант 3): точность между направлениями ===');
{
  const STEP = 15, n = 360 / STEP, sc = shelterScratch(base.W);
  const t0 = Date.now();
  const presets = [];
  for (let i = 0; i < n; i++) presets.push(computeShelter(base, i * STEP, SHELTER, sc));
  const bakeMs = Date.now() - t0;
  const atlas = packShelterAtlas(presets, base.W);
  const back = unpackShelterAtlas(atlas.rgba, atlas.width, base.W, n, atlas.cols, STEP);
  let same = true;
  for (let i = 0; i < n && same; i++) for (let k = 0; k < base.W * base.W; k++)
    if (back[i].wind[k] !== presets[i].wind[k] || back[i].wave[k] !== presets[i].wave[k] || back[i].defl[k] !== presets[i].defl[k]) { same = false; break; }
  check(same, `атлас ${atlas.width}×${atlas.height} (${n} × ${base.W}²) упаковывается без потерь; запекание ${bakeMs} мс`);
  // |пресет − точное| по воде, θ посередине между пресетами (худший случай); ветер в долях открытого моря, волна — доля
  const err = { nearest: { w: 0, wm: 0, v: 0, vm: 0 }, blend: { w: 0, wm: 0, v: 0, vm: 0 } };
  let cells = 0;
  for (let i = 0; i < n; i++) {
    const th = i * STEP + STEP / 2, exact = computeShelter(base, th, SHELTER, sc);
    for (const mode of ['nearest', 'blend']) {
      const r = presetField(presets, STEP, th, mode === 'blend'), e = err[mode];
      for (let k = 0; k < exact.wind.length; k++) {
        if (base.land[k]) continue;
        const dw = Math.abs(r.wind[k] - exact.wind[k]) / 255 * SHELTER.capeMax, dv = Math.abs(r.wave[k] - exact.wave[k]) / 255;
        e.w += dw; e.v += dv; e.wm = Math.max(e.wm, dw); e.vm = Math.max(e.vm, dv);
        if (mode === 'nearest') cells++;
      }
    }
  }
  for (const [mode, e] of Object.entries(err))
    out(`  ${mode.padEnd(7)}: ветер среднее ${(e.w / cells).toFixed(3)}, макс ${e.wm.toFixed(2)}; волна среднее ${(e.v / cells).toFixed(3)}, макс ${e.vm.toFixed(2)}`);
  check(err.blend.w < err.nearest.w && err.blend.v < err.nearest.v, 'смесь в среднем точнее ближайшего');
}

out(fails ? `\nFAIL: ${fails}` : '\nвсё ok');
