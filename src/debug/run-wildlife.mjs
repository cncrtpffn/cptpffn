// Запуск: jsc -m src/debug/run-wildlife.mjs  (из корня проекта)
// Живность (src/wildlife): места на настоящем поле высот демо, повторяемость, вспугивание, сутки, лимиты, цена.
import { buildHeightfield } from '../scene/terrain/heightfield.js';
import { DEMO } from '../maps/demo.js';
import { buildHabitats } from '../wildlife/habitats.js';
import { createWildlifeSim } from '../wildlife/sim.js';
import { CAPS } from '../wildlife/species.js';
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
const hab = () => buildHabitats({ map: DEMO, hf, buoys, seed: 5, ground: meshGround });
const H = hab();
out(`поле высот и места: ${(now() - t0).toFixed(0)} мс, колоний ${H.colonies.length}`);
for (const c of H.colonies) out(`  ${c.type.padEnd(10)} ${c.id.padEnd(14)} мест ${String(c.perches.length).padStart(2)}, воды ${c.rafts.length}, h ${c.h.toFixed(0)} м`);

// мир для прогона: лодка, ветер, солнце, камера над лодкой
function world({ seed = 1, caps = CAPS.desktop, x = 160, z = -90, elev = 30 } = {}) {
  const habitats = hab();
  const sim = createWildlifeSim({ habitats, caps: { gull: caps.gull, cormorant: caps.cormorant, seal: caps.seal, fish: caps.fish, ring: caps.ring, school: caps.school }, radius: 350, seed });
  const arrays = { matrix: new Float32Array(caps.gull * 16), pose: new Float32Array(caps.gull * 4), look: new Float32Array(caps.gull * 4), color: new Float32Array(caps.gull * 3) };
  sim.bind('gull', arrays);
  sim.bind('ring', { matrix: new Float32Array(caps.ring * 16), alpha: new Float32Array(caps.ring) });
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
      ident(0, ctx.boat.x, 0, ctx.boat.z);
      ctx.cam.x = ctx.boat.x; ctx.cam.z = ctx.boat.z + 30;
      sim.update(1 / 60, ctx);
    }
  };
  return { sim, ctx, step, arrays, habitats };
}
const gulls = (w) => w.sim.pools.gull.filter((a) => a.on);
const flying = (w) => gulls(w).filter((a) => ['soar', 'transit', 'follow', 'feed'].includes(a.st));
const corms = (w) => w.sim.pools.cormorant.filter((a) => a.on);
const seals = (w) => w.sim.pools.seal.filter((a) => a.on);

// места
const port = H.colonies.find((c) => c.type === 'port');
check(port && port.perches.length >= 8 && port.rafts.length >= 3, `у порта есть места (${port?.perches.length}) и вода (${port?.rafts.length})`);
const reef = H.colonies.find((c) => c.id === 'Западная гряда');
check(reef && reef.perches.length >= 8, `на Западной гряде есть камни (${reef?.perches.length})`);
check(H.colonies.every((c) => c.perches.every((p) => p.anchor >= 0 || p.y > 0.2)), 'неподвижные места — на суше');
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
  check(sitter.st === 'transit' && sitter.vy > -1, `чайка (${st0}) взлетает от лодки в 8 м → ${sitter.st}`);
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

// перенос лодки: reset и заполнение на новом месте
tc.sim.reset();
tc.ctx.boat.x = 160; tc.ctx.boat.z = -90;
tc.step(1);
check(gulls(tc).length > 0 && gulls(tc).every((a) => Math.hypot(a.x - 160, a.z + 90) < 420), 'после переноса — чайки у новой точки');

// цена
const p = world({ x: -290, z: -330 });
p.step(5);
let ms = 0;
const N = 600;
const tt = now();
p.step(N / 60);
ms = (now() - tt) / N;
out(`  обновление: ${ms.toFixed(3)} мс/кадр (jsc), особей ${gulls(p).length}`);
check(ms < 0.3, 'обновление чаек < 0.3 мс');

out(fails ? `\n${fails} проверок не прошло` : '\nвсё ок');
