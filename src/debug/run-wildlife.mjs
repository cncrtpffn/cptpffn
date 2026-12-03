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
const hab = () => buildHabitats({ map: DEMO, hf, buoys, seed: 5 });
const H = hab();
out(`поле высот и места: ${(now() - t0).toFixed(0)} мс, колоний ${H.colonies.length}`);
for (const c of H.colonies) out(`  ${c.type.padEnd(10)} ${c.id.padEnd(14)} мест ${String(c.perches.length).padStart(2)}, воды ${c.rafts.length}, h ${c.h.toFixed(0)} м`);

// мир для прогона: лодка, ветер, солнце, камера над лодкой
function world({ seed = 1, caps = CAPS.desktop, x = 160, z = -90, elev = 30 } = {}) {
  const habitats = hab();
  const sim = createWildlifeSim({ habitats, caps: { gull: caps.gull }, radius: 350, seed });
  const arrays = { matrix: new Float32Array(caps.gull * 16), pose: new Float32Array(caps.gull * 4), look: new Float32Array(caps.gull * 4), color: new Float32Array(caps.gull * 3) };
  sim.bind('gull', arrays);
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
const flying = (w) => gulls(w).filter((a) => ['soar', 'transit', 'follow'].includes(a.st));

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
    // заход на посадку к камню или на воду — законно ниже «пола»
    if (a.st === 'transit' && a.next !== 'soar') {
      const tx = a.next === 'perch' ? a.perch.x : a.tx, tz = a.next === 'perch' ? a.perch.z : a.tz;
      if (Math.hypot(tx - a.x, tz - a.z) < 20) continue;
    }
    const g = hf.sample(a.x, a.z), floor = g > 0 ? g + 1.5 : -0.5;
    minAbove = Math.min(minAbove, a.y - floor);
    if (a.y < floor) below++;
  }
});
check(gulls(w).length >= 5, `у старта есть чайки (${gulls(w).length}, летят ${flying(w).length})`);
check(below === 0, `летящие не ниже земли + 1.5 м и воды (кадров ниже: ${below}, запас мин. ${minAbove.toFixed(2)} м)`);
check(gulls(w).filter((a) => a.st === 'raft').every((a) => hf.sample(a.x, a.z) < 0.2), 'на воде сидят только на воде');

// вспугивание: лодка подходит к чайке на воде
const sitter = gulls(w).find((a) => a.st === 'raft') ?? gulls(w).find((a) => a.st === 'perch');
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

// ночь: e = −8° — через минуту никто не летает
const n = world({ elev: -8 });
n.step(5);
const n0 = gulls(n).length;
n.step(60);
check(n0 > 0 && flying(n).length === 0, `ночью чайки сидят (${gulls(n).length}), летящих ${flying(n).length}`);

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
