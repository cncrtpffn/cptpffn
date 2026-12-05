// Запуск: jsc -m src/debug/run-push.mjs  (из корня проекта)
// Отпорный крюк (src/physics/push.js): прямой берег x = 0 (суша x < 0), склон 0.4 м на метр.
// Лодка сидит на берегу носом в сушу, ветер прижимной (с моря) или вдоль берега.
// Сценарий: 4 с без крюка → включить → поворот, пока нос не смотрит в море → «вперёд» до автовыхода.
import { Boat } from '../physics/boat.js';
import { createAssist } from '../physics/assist.js';
import { createPush } from '../physics/push.js';
import { createObstacles } from '../physics/obstacles.js';
import { Wind } from '../physics/wind.js';
import { Waves } from '../physics/waves.js';
import { DEG } from '../config.js';
const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
const shore = { info: (x) => ({ dist: x, depth: Math.min(4, Math.max(0, x * 0.4)), nx: 1, nz: 0 }) };
const deep = { info: () => ({ dist: Infinity, depth: 10, nx: 0, nz: 0 }) };
const dt = 1 / 120;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
let fails = 0;
const check = (ok, s) => { if (!ok) { fails++; out('  ОШИБКА: ' + s); } };

// mode: 'furl' — парус спущен вручную; 'ease' — шкот потравлен; 'assist' — ассистент, «стоп»
function run(dirDeg, mode, sh = shore, obstacles = null, start = [3, 0, 270]) {
  const wind = new Wind({ speed: 8, dirDeg, gusts: false });
  const waves = new Waves();
  const boat = new Boat();
  const push = createPush();
  const ast = createAssist();
  boat.reset(start[0], start[1], start[2] * DEG);
  if (mode === 'furl') boat.sail.setReef(3);
  ast.telegraph = 0;
  const step = (base) => {
    let c = mode === 'assist' ? ast.controls(dt, boat, wind, base, push) : { ...base, sheet: mode === 'ease' ? -1 : 0 };
    if (push.on) c = push.controls(base, c);
    boat.step(dt, c, wind, waves, sh, obstacles);
    push.update(dt, boat, sh, obstacles, mode === 'assist');
  };
  // ассистент спускает парус не сразу (рифы, потом спуск) — ждём дольше
  const settle = mode === 'assist' ? 30 : 4;
  for (let i = 0; i < settle / dt; i++) step({ rudder: 0, sheet: 0, board: 0 });
  const x0 = boat.x, stuck = push.stuck, status = boat.sail.status, hint = push.hint;
  const ok = push.toggle(boat);
  if (!ok) return { x0, stuck, status, hint, ok };
  // поворот: нос от берега (+x, psi = 90°); крутим в ближнюю сторону
  let tTurn = 0;
  const target = 90 * DEG;
  while (Math.abs(wrap(target - boat.psi)) > 8 * DEG && tTurn < 60 && push.on) {
    step({ rudder: Math.sign(wrap(target - boat.psi)), sheet: 0, board: 0 });
    tTurn += dt;
  }
  const psiTurn = boat.psi / DEG;
  let tGo = 0;
  while (push.on && tGo < 60) { step({ rudder: 0, sheet: 1, board: 0 }); tGo += dt; }
  return { x0, stuck, status, hint, ok, tTurn, psiTurn, tGo, x1: boat.x, ended: push.ended, sail: boat.sail.status };
}

out('Берег x = 0, нос в берег. wind — откуда дует (0 — с севера, 90 — с моря, прижимной, 270 — с берега)');
out('wind  режим    x до  застр  парус  крюк  поворот, с  курс  вперёд, с  x после  выход');
for (const dirDeg of [90, 0, 270]) {
  for (const mode of ['furl', 'ease', 'assist']) {
    const r = run(dirDeg, mode);
    const head = `${String(dirDeg).padStart(4)}  ${mode.padEnd(6)}  ${r.x0.toFixed(1).padStart(5)}  ${String(r.stuck).padEnd(5)}  ${r.status.padEnd(5)}  ${r.ok ? 'да  ' : 'нет '}`;
    if (!r.ok) { out(`${head}  подсказка: ${r.hint || '—'}`); continue; }
    out(`${head}  ${r.tTurn.toFixed(1).padStart(10)}  ${r.psiTurn.toFixed(0).padStart(4)}  ${r.tGo.toFixed(1).padStart(9)}  ${r.x1.toFixed(1).padStart(7)}  ${r.ended}`);
    check(r.stuck, `${dirDeg} ${mode}: не застряла`);
    if (mode !== 'ease') check(r.ended === 'free' && r.x1 > 6, `${dirDeg} ${mode}: не вышла на глубину (${r.ended}, x ${r.x1.toFixed(1)})`);
  }
}
// ветер сзади (прижимной, нос в берег = корма к ветру), шкот потравлен: парус тянет — включить нельзя, подсказка
{
  const r = run(90, 'ease');
  check(!r.ok ? r.hint === 'warn.pushEase' : true, 'ветер сзади, шкот потравлен: нет подсказки warn.pushEase');
}
// посреди глубокой воды режим недоступен
{
  const r = run(90, 'furl', deep, null, [0, 0, 0]);
  out(`глубокая вода: застряла ${r.stuck}, крюк ${r.ok ? 'да' : 'нет'}`);
  check(!r.ok, 'на глубине крюк включился');
}
// мостки: нос уткнулся в торец, отталкиваемся назад
{
  const obs = createObstacles();
  obs.addBox({ id: 'p', kind: 'pier', x: 0, z: -6, rot: 0, len: 6, w: 2 }); // мостки вдоль z, торец на z = −3
  const wind = new Wind({ speed: 6, dirDeg: 180, gusts: false }); // с юга — прижимает нос к мосткам
  const waves = new Waves(), boat = new Boat(), push = createPush();
  boat.reset(0, -0.1, 0); boat.sail.setReef(3); // нос (круг 2.55 м, r 0.45) упирается в торец
  for (let i = 0; i < 6 / dt; i++) { boat.step(dt, { rudder: 0, sheet: 0, board: 0 }, wind, waves, deep, obs); push.update(dt, boat, deep, obs); }
  const z0 = boat.z, ok = push.toggle(boat);
  let t = 0;
  while (push.on && t < 60) { boat.step(dt, push.controls({ rudder: 0, sheet: -1 }, {}), wind, waves, deep, obs); push.update(dt, boat, deep, obs); t += dt; }
  out(`мостки: z до ${z0.toFixed(2)}, застряла ${push.stuck}, крюк ${ok ? 'да' : 'нет'}, назад ${t.toFixed(1)} с, z после ${boat.z.toFixed(2)}, выход ${push.ended}`);
  check(ok && push.ended === 'free', 'мостки: не оттолкнулись');
}
// откуда отталкиваться: мель → комингс своего борта; нос в буй на глубине → нос; корма в мостки → корма; борт к мосткам → борт
{
  const stationOf = (setup) => {
    const obs = createObstacles();
    const wind = new Wind({ speed: 4, dirDeg: 0, gusts: false }), waves = new Waves(), boat = new Boat(), push = createPush();
    const sh = setup(obs, boat);
    boat.sail.setReef(3);
    for (let i = 0; i < 2 / dt; i++) { boat.step(dt, { rudder: 0, sheet: 0, board: 0 }, wind, waves, sh, obs); push.update(dt, boat, sh, obs); }
    const ok = push.toggle(boat);
    // пока идёт — лодка не слушается: 1 с «вперёд»
    const x0 = boat.x, z0 = boat.z;
    let movedEarly = 0, t = 0;
    while (push.on && !push.ready && t < 10) {
      boat.step(dt, push.controls({ rudder: 0, sheet: 1 }, {}), wind, waves, sh, obs); push.update(dt, boat, sh, obs); t += dt;
      if (Math.abs(push.input.move) > 0) movedEarly++;
    }
    return { ok, station: push.station, side: push.side, target: push.target?.id ?? null, walkT: t, movedEarly, drift: Math.hypot(boat.x - x0, boat.z - z0) };
  };
  const cases = [
    ['мель, рулевой на левом борту', (obs, boat) => { boat.reset(3, 0, 270 * DEG); boat.crewPos = -1; return shore; }, 'side', -1, null],
    ['нос в буй на глубине', (obs, boat) => { obs.addCircle({ id: 'b', x: 0, z: -3.3, r: 0.5 }); boat.reset(0, 0, 0); return deep; }, 'bow', null, 'b'],
    ['корма в мостки', (obs, boat) => { obs.addBox({ id: 'p', x: 0, z: 6, rot: 0, len: 6, w: 2 }); boat.reset(0, 0.1, 0); return deep; }, 'stern', null, 'p'],
    ['правый борт к мосткам', (obs, boat) => { obs.addBox({ id: 'p', x: 2.6, z: 0, rot: 0, len: 6, w: 2 }); boat.reset(0, 0, 0); return deep; }, 'side', 1, 'p'],
  ];
  for (const [name, setup, st, side, tg] of cases) {
    const r = stationOf(setup);
    out(`точка: ${name.padEnd(30)} крюк ${r.ok ? 'да ' : 'нет'} ${r.station}${r.station === 'side' ? (r.side > 0 ? ' правый' : ' левый') : ''}, опора ${r.target ?? 'дно'}, путь ${r.walkT.toFixed(2)} с, ось до прихода ${r.movedEarly}`);
    check(r.ok && r.station === st && (side === null || r.side === side) && r.target === tg, `${name}: точка ${r.station}/${r.side}/${r.target}`);
    check(r.movedEarly === 0, `${name}: оси действуют до прихода`);
  }
}
out(fails ? `ОШИБОК: ${fails}` : 'всё в порядке');
