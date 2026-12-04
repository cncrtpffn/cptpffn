// Запуск: jsc -m src/debug/run-wildlife.mjs  (из корня проекта)
// Живность (src/wildlife): места на настоящем поле высот демо, повторяемость, вспугивание, сутки, лимиты, цена.
import { buildHeightfield } from '../scene/terrain/heightfield.js';
import { DEMO } from '../maps/demo.js';
import { buildHabitats } from '../wildlife/habitats.js';
import { createWildlifeSim, densityLimit } from '../wildlife/sim.js';
import { CAPS } from '../wildlife/species.js';
import { composePose } from '../wildlife/math.js';
const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
let fails = 0;
const check = (ok, msg) => { out(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const DEG = Math.PI / 180;

const t0 = now();
const hf = buildHeightfield(DEMO);
// буи карты: регатные — шест 3 м
const buoys = DEMO.buoys.map((b) => ({ x: b.x, z: b.z, perch: [0, 3.0, 0] }));
// видимый рельеф, как меш (terrain-mesh.js): узлы через 4 м от края карты, между ними — линейно
const MS = 4;
const meshGround = (x, z) => {
  const fx = (x - hf.bounds[0]) / MS, fz = (z - hf.bounds[1]) / MS, i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
  const h = (a, b) => hf.sample(hf.bounds[0] + a * MS, hf.bounds[1] + b * MS);
  return (h(i, j) * (1 - tx) + h(i + 1, j) * tx) * (1 - tz) + (h(i, j + 1) * (1 - tx) + h(i + 1, j + 1) * tx) * tz;
};
const BOAT_PERCHES = [[0, 0.99, -2.98], [0, 1.07, -2.70], [-0.52, 1.30, -0.45], [0.52, 1.30, -0.45], [-0.55, 1.06, 2.86], [0.55, 1.06, 2.86], [-0.95, 0.66, 2.90], [0.95, 0.66, 2.90]];
const hab = () => buildHabitats({ map: DEMO, hf, buoys, boatPerches: BOAT_PERCHES, seed: 5, ground: meshGround });
const H = hab();
out(`поле высот и места: ${(now() - t0).toFixed(0)} мс, колоний ${H.colonies.length}`);
for (const c of H.colonies) out(`  ${c.type.padEnd(10)} ${c.id.padEnd(14)} мест ${String(c.perches.length).padStart(2)}, воды ${c.rafts.length}, h ${c.h.toFixed(0)} м`);

// мир для прогона: лодка, ветер, солнце, камера над лодкой
function world({ seed = 1, caps = CAPS.desktop, x = 160, z = -90, elev = 30 } = {}) {
  const habitats = hab();
  const sim = createWildlifeSim({ habitats, caps: { gull: caps.gull, cormorant: caps.cormorant, swallow: caps.swallow, crow: caps.crow, seal: caps.seal, fish: caps.fish, ring: caps.ring, school: caps.school }, radius: 350, seed });
  const arrays = { matrix: new Float32Array(caps.gull * 16), pose: new Float32Array(caps.gull * 4), look: new Float32Array(caps.gull * 4), color: new Float32Array(caps.gull * 3) };
  sim.bind('gull', arrays);
  const marks = { matrix: new Float32Array((caps.ring + caps.school) * 16), mark: new Float32Array((caps.ring + caps.school) * 2) };
  sim.bind('ring', marks);
  const anchors = new Float32Array((1 + buoys.length) * 16);
  const ident = (o, tx, ty, tz) => { anchors.fill(0, o, o + 16); anchors[o] = anchors[o + 5] = anchors[o + 10] = anchors[o + 15] = 1; anchors[o + 12] = tx; anchors[o + 13] = ty; anchors[o + 14] = tz; };
  buoys.forEach((b, n) => ident((n + 1) * 16, b.x, 0, b.z));
  const ctx = {
    boat: { x, y: 0, z, psi: 0, u: 0, heel: 0, capsized: false }, wind: { dir: 0, speed: 7 }, sunElev: elev * DEG,
    cam: { x, y: 20, z: z + 30, fx: 0, fy: -0.5, fz: -0.87 }, anchors, surface: () => 0, ground: hf.sample,
  };
  const step = (secs, fn) => {
    for (let i = 0; i < secs * 60; i++) {
      fn?.(ctx, i / 60);
      composePose(anchors, 0, ctx.boat.x, 0, ctx.boat.z, ctx.boat.psi, 0, ctx.boat.heel, 1); // лодка: курс и крен
      ctx.cam.x = ctx.boat.x; ctx.cam.z = ctx.boat.z + 30;
      sim.update(1 / 60, ctx);
    }
  };
  return { sim, ctx, step, arrays, habitats, marks };
}
const gulls = (w) => w.sim.pools.gull.filter((a) => a.on);
const flying = (w) => gulls(w).filter((a) => ['soar', 'transit', 'follow', 'feed'].includes(a.st));
const corms = (w) => w.sim.pools.cormorant.filter((a) => a.on);
const seals = (w) => w.sim.pools.seal.filter((a) => a.on);
const swallows = (w) => w.sim.pools.swallow.filter((a) => a.on);
const crows = (w) => w.sim.pools.crow.filter((a) => a.on);

// места
const port = H.colonies.find((c) => c.type === 'port');
check(port && port.perches.length >= 8 && port.rafts.length >= 3, `у порта есть места (${port?.perches.length}) и вода (${port?.rafts.length})`);
const reef = H.colonies.find((c) => c.id === 'Западная гряда');
check(reef && reef.perches.length >= 8, `на Западной гряде есть камни (${reef?.perches.length})`);
check(H.colonies.every((c) => c.perches.every((p) => p.anchor >= 0 || p.y > 0.2)), 'неподвижные места — на суше');
{
  // предел ползунка «Плотность»: на нём самый «просторный» вид ровно упирается в пул на своём самом большом месте
  const dd = densityLimit(H, CAPS.desktop), dt = densityLimit(H, CAPS.touch);
  const maxGull = Math.max(...H.colonies.map((c) => c.size));
  check(dd >= CAPS.desktop.gull / maxGull && dt >= 1 && dt <= dd, `предел плотности: десктоп ${dd}, тач ${dt}`);
}
check(H.colonies.every((c) => c.rafts.every((r) => hf.sample(r.x, r.z) < 0)), 'места на воде — на воде');

// повторяемость
const a1 = world({ seed: 3 }); a1.step(40);
const a2 = world({ seed: 3 }); a2.step(40);
check(a1.arrays.matrix.every((v, i) => v === a2.arrays.matrix[i]), 'тот же сид — тот же прогон');

// старт: чайки вокруг, никто не под землёй и не под водой
const w = world();
let below = 0, minAbove = Infinity;
w.step(90, () => {
  for (const a of flying(w)) {
    // заход на посадку к камню или на воду и нырок к косяку — законно ниже «пола»
    if (a.st === 'feed' && a.sub) continue;
    if (a.t < 1.5 && a.st !== 'soar') continue; // только что взлетела с камня или воды
    if (a.st === 'transit' && a.next !== 'soar') {
      const tx = a.next === 'perch' ? a.perch.x : a.tx, tz = a.next === 'perch' ? a.perch.z : a.tz;
      if (Math.hypot(tx - a.x, tz - a.z) < 20) continue;
    }
    const g = hf.sample(a.x, a.z), floor = g > 0 ? g + 1.5 : -0.5;
    minAbove = Math.min(minAbove, a.y - floor);
    if (a.y < floor) { if (!below) out(`  ниже: ${a.st} next=${a.next} sub=${a.sub} y=${a.y.toFixed(2)} g=${g.toFixed(2)} at ${a.x.toFixed(0)},${a.z.toFixed(0)}`); below++; }
  }
});
check(gulls(w).length >= 5, `у старта есть чайки (${gulls(w).length}, летят ${flying(w).length})`);
check(below === 0, `летящие не ниже земли + 1.5 м и воды (кадров ниже: ${below}, запас мин. ${minAbove.toFixed(2)} м)`);
check(gulls(w).filter((a) => a.st === 'raft').every((a) => hf.sample(a.x, a.z) < 0.2), 'на воде сидят только на воде');

// вспугивание: лодка подходит к чайке на воде
const sitting = () => gulls(w).find((a) => a.st === 'raft') ?? gulls(w).find((a) => a.st === 'perch');
for (let k = 0; k < 30 && !sitting(); k++) w.step(2);
const sitter = sitting();
if (sitter) {
  const st0 = sitter.st;
  w.ctx.boat.x = sitter.x + 8; w.ctx.boat.z = sitter.z; w.ctx.boat.u = 2;
  w.step(3);
  check(sitter.st === 'transit' || sitter.st === 'feed', `чайка (${st0}) взлетает от лодки в 8 м → ${sitter.st}`);
} else check(false, 'нет сидящей чайки для вспугивания');

// сопровождение: лодка идёт 4 м/с у порта
const f = world({ x: -150, z: -290 });
let maxF = 0;
f.step(150, (ctx) => {
  ctx.boat.u = 4; ctx.boat.psi = 2.2; ctx.boat.x += Math.sin(ctx.boat.psi) * 4 / 60; ctx.boat.z -= Math.cos(ctx.boat.psi) * 4 / 60;
  maxF = Math.max(maxF, gulls(f).filter((a) => a.st === 'follow').length);
});
check(maxF >= 1 && maxF <= 5, `за лодкой у порта идут чайки (до ${maxF}, не больше 5)`);

// ночь: e = −8° — через минуту никто не летает (у Западной гряды — и бакланы)
const n = world({ elev: -8, x: -640, z: -60 });
n.step(5);
const n0 = gulls(n).length;
n.step(60);
check(n0 > 0 && flying(n).length === 0, `ночью чайки сидят (${gulls(n).length}), летящих ${flying(n).length}`);
check(corms(n).length > 0 && corms(n).every((a) => a.st !== 'transit'), `ночью бакланы не летают (${corms(n).map((a) => a.st).join(' ')})`);

// лежбища: на Западной гряде и на косе Большого
{
  const H = hab();
  const reef = H.haulouts.find((h) => h.type === 'reef' && Math.hypot(h.x + 600, h.z - 20) < 120);
  const spit = H.haulouts.find((h) => h.type === 'sand' && Math.hypot(h.x + 200, h.z + 30) < 100);
  check(reef && spit, `лежбища: ${H.haulouts.map((h) => `${h.id} (${h.spots.length})`).join(', ')}`);
  check(H.haulouts.every((h) => h.spots.every((p) => p.y > 0.05 && p.y < 1.7)), 'места лежбищ — низко над водой');
  check(H.haulouts.every((h) => h.spots.every((p) => Math.abs(p.tilt) <= 0.4)), 'места лежбищ пологие');
}

// тюлени: лежат на гряде днём; от лодки 20 м сползают в воду и ныряют
const sw = world({ x: -560, z: 10 });
sw.step(5);
const hauled = seals(sw).filter((a) => a.st === 'haul');
check(hauled.length >= 2, `на Западной гряде тюлени лежат (${seals(sw).map((a) => a.st).join(' ')})`);
if (hauled.length) {
  const s0 = hauled[0], b = sw.ctx.boat;
  b.x = s0.x + 20; b.z = s0.z; b.u = 1;
  sw.step(2);
  check(s0.st !== 'haul', `тюлень в 20 м от лодки сполз в воду (${s0.st})`);
  b.x = s0.x + 39; b.z = s0.z;
  const other = seals(sw).find((a) => a.st === 'haul' && Math.hypot(a.x - b.x, a.z - b.z) > 30);
  if (other) { sw.step(2); check(other.st === 'haul', 'в 30+ м от лодки лежит дальше'); }
}
// все тюлени — в воде или на лежбище, не на суше выше 1.7 м
let dry = 0;
sw.step(120, () => { for (const a of seals(sw)) if (!a.hidden && a.y > 1.8) dry++; });
check(dry === 0, `тюлени не забираются выше лежбищ (кадров: ${dry})`);

// любопытство: стоящая лодка в море у косы — тюлень подходит ближе 15 м; к идущей 4 м/с — нет
function curiousRun(u) {
  const w = world({ x: -230, z: -130 });
  w.step(2);
  w.ctx.boat.u = u;
  let min = Infinity;
  for (let k = 0; k < 4; k++) {
    w.sim.show('seal');
    w.step(25, () => { for (const a of seals(w)) if (!a.hidden && (a.st === 'curious')) min = Math.min(min, w.sim.sim.boatDist(a.x, a.z)); });
  }
  return min;
}
const cStill = curiousRun(0), cFast = curiousRun(4);
check(cStill < 15, `любопытный тюлень подходит к стоящей лодке (${cStill.toFixed(1)} м)`);
check(!(cFast < 8), `к идущей 4 м/с не подходит (${cFast === Infinity ? 'не подошёл' : cFast.toFixed(1) + ' м'})`);

// ласточки охотятся низко над водой у Оливето, вороны ходят по берегу; ночью улетают
{
  const lw = world({ x: -520, z: -190 });
  lw.step(20);
  const sw = swallows(lw).filter((a) => a.st === 'hawk');
  let high = 0, overLand = 0;
  lw.step(20, () => { for (const a of swallows(lw)) if (a.st === 'hawk') { if (lw.habitats.toLand(a.x, a.z) >= 20 && a.y > 6) high++; } });
  check(sw.length >= 3 && high === 0, `ласточки охотятся у посёлка (${sw.length}), над открытой водой не выше 6 м (кадров выше: ${high})`);
  const cr = crows(lw);
  check(cr.length >= 2 && cr.filter((a) => a.st === 'walk').every((a) => Math.abs(a.y - lw.habitats.ground(a.x, a.z)) < 0.05), `вороны у посёлка (${cr.map((a) => a.st).join(' ')}), ходят по земле`);
  const c0 = cr.find((a) => a.st === 'walk' || a.st === 'perch');
  if (c0) {
    const b = lw.ctx.boat, bx = b.x, bz = b.z;
    b.x = c0.x + 15; b.z = c0.z;
    lw.step(3);
    check(c0.st === 'hop' || !c0.on, `ворона от лодки в 15 м перелетает (${c0.st})`);
    b.x = bx; b.z = bz;
  }
  lw.ctx.sunElev = -8 * DEG;
  lw.step(60);
  check(swallows(lw).length === 0 && crows(lw).length === 0, `ночью ласточек и ворон нет (${swallows(lw).length}, ${crows(lw).length})`);
}

// ласточка-гость: садится на точку лодки и сидит в «якорь × точка» при крене; улетает при крене 30° и на повороте
{
  let sea = null;
  for (let z = -900; z <= 900 && !sea; z += 50) for (let x = -900; x <= 900 && !sea; x += 50) if (H.toLand(x, z) > 200) sea = [x, z];
  const gw = world({ x: sea[0], z: sea[1] });
  gw.ctx.boat.u = 2;
  gw.step(1);
  gw.sim.show('swallow');
  const guest = () => swallows(gw).find((a) => a.st === 'guest' || a.st === 'onboat');
  const g0 = guest();
  let landedAt = -1;
  gw.step(30, (c, t) => { if (landedAt < 0 && g0?.st === 'onboat') landedAt = t; });
  check(g0 && g0.st === 'onboat', `ласточка села на лодку (${g0?.st}, через ${landedAt.toFixed(1)} с)`);
  if (g0?.st === 'onboat') {
    gw.ctx.boat.heel = 0.2; gw.ctx.boat.x += 3;
    gw.step(0.5);
    const p = g0.perch, A = gw.ctx.anchors, P = [A[0] * p.lx + A[4] * p.ly + A[8] * p.lz + A[12], A[1] * p.lx + A[5] * p.ly + A[9] * p.lz + A[13], A[2] * p.lx + A[6] * p.ly + A[10] * p.lz + A[14]];
    const err = Math.hypot(P[0] - g0.x, P[1] - g0.y, P[2] - g0.z);
    check(g0.st === 'onboat' && err < 1e-3, `на кренящейся лодке — в точке (ошибка ${(err * 1000).toFixed(2)} мм)`);
    gw.ctx.boat.heel = 0.55;
    gw.step(2);
    check(g0.st === 'leave' || !g0.on, `при крене 30° улетела (${g0.st})`);
    gw.ctx.boat.heel = 0;
  }
  // идущая лодка (2 м/с на север): гость догоняет и садится
  gw.step(5);
  gw.sim.show('swallow');
  const gm = guest();
  let movedOn = false;
  gw.step(40, (c) => { c.boat.z -= 2 / 60; if (gm?.st === 'onboat') movedOn = true; });
  check(movedOn, `на идущей 2 м/с лодке ласточка садится (${gm?.st})`);
  for (const q of swallows(gw)) if (q.st === 'guest' || q.st === 'onboat') gw.sim.sim.kill(q);
  // поворот: курс на 1.5 рад за 3 с
  gw.step(5);
  gw.sim.show('swallow');
  const g1 = guest();
  for (let k = 0; k < 80 && g1?.st !== 'onboat'; k++) gw.step(0.5); // садится (или перепархивает)
  if (g1?.st === 'onboat') {
    gw.step(3, (c) => { c.boat.psi += 0.5 / 60; });
    check(g1.st === 'leave' || !g1.on, `на повороте улетела (${g1.st})`);
  } else check(false, `вторая ласточка не села (${g1?.st})`);
}

// бакланы на Западной гряде
const cw = world({ x: -640, z: -60 });
cw.step(30);
check(corms(cw).length >= 4, `у Западной гряды бакланы (${corms(cw).length}: ${corms(cw).map((a) => a.st).join(' ')})`);

// кипение косяка: хищники в пределах лимитов, кольца, прыжки; лодка ближе 12 м — рассыпается
const bw = world({ x: -560, z: 10 });
bw.step(3);
bw.sim.show('school');
let maxG = 0, maxC = 0, maxRings = 0, jumps = 0;
const sc = bw.sim.sim.schools.find((q) => q.on && q.st === 'boil');
bw.step(40, () => {
  for (const q of bw.sim.sim.schools) {
    maxG = Math.max(maxG, gulls(bw).filter((a) => a.st === 'feed' && a.school === q).length);
    maxC = Math.max(maxC, corms(bw).filter((a) => a.school === q).length);
  }
  maxRings = Math.max(maxRings, bw.sim.count.ring);
  jumps += bw.sim.events.list.slice(0, bw.sim.events.n).filter((e) => e.sp === 'fish' && e.type === 'splash').length;
});
check(maxG >= 2 && maxG <= 10, `чайки кормятся у кипения (до ${maxG} у одного косяка, лимит 10)`);
check(maxC <= 3, `бакланов у кипения не больше 3 (${maxC})`);
check(maxRings > 3 && jumps > 10, `кольца (до ${maxRings}) и всплески рыбок (${jumps})`);
if (sc && sc.st === 'boil') {
  bw.ctx.boat.x = sc.x + 5; bw.ctx.boat.z = sc.z;
  bw.step(1);
  check(sc.st === 'roam', 'косяк рассыпается от лодки в 5 м');
} else check(true, 'косяк уже рассыпался сам (толпа или время)');
bw.ctx.seaH = 2;
bw.sim.show('school');
bw.step(5);
check(bw.sim.count.ring === 0, 'при волне 2 м колец нет');

// рябь над косяком: разгорается до кипения, при кипении полная, после рассыпания гаснет; пишется меткой вида 1
{
  const rw = world({ x: -560, z: 10 });
  rw.step(1);
  rw.sim.show('school');
  const q = rw.sim.sim.schools.find((s) => s.on && s.st === 'boil');
  q.st = 'roam'; q.t = 0; q.until = 8; q.tx = q.x; q.tz = q.z;
  rw.step(5);
  const rise = q.rip, preBoil = q.st;
  rw.step(10);
  const boil = q.rip;
  const patches = () => { let n = 0; for (let i = 0; i < rw.sim.count.ring; i++) if (rw.marks.mark[i * 2 + 1] === 1) n++; return n; };
  const drawn = patches();
  rw.ctx.boat.x = q.x + 5; rw.ctx.boat.z = q.z;
  rw.step(1);
  rw.ctx.boat.x = q.x + 300;
  rw.step(8);
  check(preBoil === 'roam' && rise > 0.3 && rise < 0.6, `рябь до кипения разгорается (${rise.toFixed(2)})`);
  check(boil > 0.95 && drawn >= 1, `при кипении полная (${boil.toFixed(2)}), пятен в метках ${drawn}`);
  check(q.rip < 0.05, `после рассыпания гаснет (${q.rip.toFixed(3)})`);
}

// вода под птицами: посадка на воду, взлёт с разбегом, нырок — брызги (события) и кольца
{
  const nw = world({ caps: { ...CAPS.desktop, school: 0 }, x: -230, z: -130 });
  nw.step(2);
  const S = nw.sim.sim, ev = {};
  const watch = (secs, each) => nw.step(secs, () => {
    for (let i = 0; i < S.events.n; i++) { const e = S.events.list[i]; ev[`${e.type}:${e.sp}`] = (ev[`${e.type}:${e.sp}`] ?? 0) + 1; }
    each?.();
  });
  // кольцо с задержкой: появляется не сразу
  const r0 = nw.sim.count.ring;
  S.addRing(nw.ctx.boat.x + 40, nw.ctx.boat.z, 1, 0.5);
  nw.step(0.25); const rMid = nw.sim.count.ring;
  nw.step(0.5); const rLate = nw.sim.count.ring;
  check(rMid === r0 && rLate === r0 + 1, `кольцо с задержкой 0.5 с: через 0.25 с ${rMid - r0}, через 0.75 с ${rLate - r0}`);
  // чайка садится на воду в 40 м от лодки
  const g = S.spawnOrEvict('gull');
  g.grow = 1; g.x = nw.ctx.boat.x + 60; g.z = nw.ctx.boat.z; g.y = 6; g.psi = -Math.PI / 2; g.v = 8;
  g.home = S.habitats.colonies[0]; g.home.n.gull = (g.home.n.gull ?? 0) + 1;
  g.st = 'transit'; g.next = 'raft'; g.tx = nw.ctx.boat.x + 40; g.tz = nw.ctx.boat.z; S.setPose(g, 'fly');
  let landAt = null;
  watch(12, () => { if (!landAt && g.st === 'raft') landAt = [g.x, g.z]; });
  const slid = landAt ? Math.hypot(g.x - landAt[0], g.z - landAt[1]) : 0;
  check(g.st === 'raft' && ev['land:gull'] >= 1, `чайка села на воду: всплеск (land ${ev['land:gull'] ?? 0}), юз ${slid.toFixed(2)} м`);
  // взлёт с воды от лодки: всплеск и шлепки разбега
  g.until = 1e9;
  nw.ctx.boat.x = g.x + 8; nw.ctx.boat.z = g.z; nw.ctx.boat.u = 2;
  watch(3);
  check(ev['lift:gull'] >= 1 && ev['patter:gull'] >= 1, `чайка взлетела с воды: lift ${ev['lift:gull'] ?? 0}, шлепков ${ev['patter:gull'] ?? 0}`);
  nw.ctx.boat.u = 0;
  // баклан на воде: нырок (два кольца), потом взлёт с разбегом — низко над водой
  nw.ctx.boat.x = -230; nw.ctx.boat.z = -130; nw.ctx.boat.psi = 0;
  nw.step(1);
  nw.sim.show('cormorant');
  const c = S.pools.cormorant.find((a) => a.on && a.st === 'swim' && Math.hypot(a.x - nw.ctx.boat.x, a.z - nw.ctx.boat.z) < 35);
  if (c) {
    c.dive = 0;
    watch(0.5);
    check(c.st === 'under' && ev['dive:cormorant'] >= 1, `баклан нырнул (dive ${ev['dive:cormorant'] ?? 0})`);
    c.until = 0;
    watch(2, () => {});
    // вынырнул; домой — с разбегом
    c.until = 0; c.school = null; c.t = 1e3;
    let maxUp = 0;
    watch(4, () => { if (c.patter > 0) maxUp = Math.max(maxUp, c.y); });
    check(ev['lift:cormorant'] >= 1 && ev['patter:cormorant'] >= 5 && maxUp < 0.65,
      `баклан взлетел с разбегом: шлепков ${ev['patter:cormorant'] ?? 0}, на разбеге не выше ${maxUp.toFixed(2)} м`);
  } else check(false, 'баклан на воде не появился');
}

// день → ночь: севшие за минуту
const dn = world();
dn.step(20);
dn.ctx.sunElev = -8 * DEG;
dn.step(90);
check(flying(dn).length === 0, `с закатом все сели (летящих ${flying(dn).length})`);

// лимиты тача
const tc = world({ caps: CAPS.touch, x: -290, z: -330 });
tc.step(10);
check(gulls(tc).length <= CAPS.touch.gull, `тач: чаек ${gulls(tc).length} ≤ ${CAPS.touch.gull}`);
{
  // все виды у Оливето и гряды: не больше лимитов тача
  const t2 = world({ caps: CAPS.touch, x: -560, z: -150 });
  let over = '';
  t2.step(30, () => { for (const sp in t2.sim.pools) if (t2.sim.count[sp] > CAPS.touch[sp]) over = `${sp} ${t2.sim.count[sp]}`; });
  check(!over, `тач: все виды в лимитах (${Object.keys(t2.sim.pools).map((sp) => `${sp} ${t2.sim.pools[sp].filter((a) => a.on).length}/${CAPS.touch[sp]}`).join(', ')})${over ? ' — превышен ' + over : ''}`);
}

// сутки за 4 минуты: у Оливето и гряды днём есть все дневные виды, ночью никто не летает, ласточек и ворон нет
{
  const dw = world({ x: -560, z: -150 });
  const fly = () => [...gulls(dw), ...corms(dw), ...swallows(dw), ...crows(dw)].filter((a) => ['soar', 'transit', 'follow', 'feed', 'hawk', 'hop', 'guest', 'leave'].includes(a.st)).length;
  let noon = null, midnight = null, errors = 0;
  for (let k = 0; k < 240; k++) {
    const e = 40 * Math.sin((k / 240) * 2 * Math.PI) - 5; // от −45° до +35°
    dw.ctx.sunElev = e * DEG;
    try { dw.step(1); } catch (err) { errors++; out(`  ошибка: ${err}`); break; }
    if (k === 60) noon = { g: gulls(dw).length, s: swallows(dw).length, c: crows(dw).length, se: seals(dw).length };
    if (k === 200) midnight = { fly: fly(), s: swallows(dw).length, c: crows(dw).length };
  }
  check(!errors && noon.g > 0 && noon.s > 0 && noon.c > 0 && noon.se > 0, `сутки: днём чайки ${noon.g}, ласточки ${noon.s}, вороны ${noon.c}, тюлени ${noon.se}`);
  check(midnight.fly === 0 && midnight.s === 0 && midnight.c === 0, `сутки: ночью летящих ${midnight.fly}, ласточек ${midnight.s}, ворон ${midnight.c}`);
}

// перенос лодки: reset и заполнение на новом месте
tc.sim.reset();
tc.ctx.boat.x = 160; tc.ctx.boat.z = -90;
tc.step(1);
check(gulls(tc).length > 0 && gulls(tc).every((a) => Math.hypot(a.x - 160, a.z + 90) < 420), 'после переноса — чайки у новой точки');

// цена: у Оливето и гряды (все виды) с кипящим косяком
const p = world({ x: -560, z: -150 });
p.step(5);
p.sim.show('school');
let ms = 0;
const N = 600;
const tt = now();
p.step(N / 60);
ms = (now() - tt) / N;
const alive = Object.values(p.sim.pools).reduce((n, list) => n + list.filter((a) => a.on).length, 0);
out(`  обновление: ${ms.toFixed(3)} мс/кадр (jsc), особей ${alive}`);
check(ms < 0.3, 'обновление всех видов < 0.3 мс');

out(fails ? `\n${fails} проверок не прошло` : '\nвсё ок');
