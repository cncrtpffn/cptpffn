// Запуск: jsc -m src/debug/run-quests.mjs  (из корня проекта)
// Движок обучающих квестов: условия (src/tutorial/conditions.js), ход квеста (runner.js), прогресс (progress.js).
// Бот (quest-bot.js) проходит уроки; отдельные проверки — что условия не срабатывают зря.
import { Boat } from '../physics/boat.js';
import { Wind } from '../physics/wind.js';
import { Waves } from '../physics/waves.js';
import { createAssist, HINT_CAP } from '../physics/assist.js';
import { createTrimAdvisor } from '../physics/trim.js';
import { createObstacles } from '../physics/obstacles.js';
import { createQuestRunner } from '../tutorial/runner.js';
import { createProgress, PROGRESS_KEY } from '../tutorial/progress.js';
import * as C from '../tutorial/conditions.js';
import { createQuestBot } from './quest-bot.js';
import { DEG } from '../config.js';
import { LESSONS, MISSIONS, QUESTS } from '../tutorial/quests.js';
import { DEMO } from '../maps/demo.js';
import { MAPS } from '../maps/index.js';
export { simulate };

const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
const dt = 1 / 120;
let fails = 0;
const check = (ok, msg) => { out(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };

// Прогон квеста ботом. marks — { id: { x, z, kind? } }; start — { x, z, hdg (°) }; wind — { speed, dirDeg, gusts, shiftDeg? }.
// Подсказки бота в шаге (только для прогона): bot: { twa (°, знак — галс) | tacks: true | zigzag: ° | stop: true |
//   irons: true (нос прямо на ветер) | look: true (камера смотрит на цель шага) | sheet: ° (ручной шкот — этот угол гика) | board: 0…1 (ручной шверт — это положение) |
//   start: true (старт по отсчёту: пока идёт отсчёт — галфвиндом вдоль линии, потом к воротам) }
// setup квеста: assist, telegraph { start, min, max }, speed (м/с), board, reefs, crew; у шага — assist, telegraph, wind;
// variant — id режима из quest.variants (по умолчанию первый): его маска ассистента вместо setup.assist
function simulate(quest, { marks, start, wind: w, maxTime = 900, assistMask = null, obstacles: useObs = true, variant = null } = {}) {
  const wind = new Wind({ speed: w.speed, dirDeg: w.dirDeg ?? 0, gusts: !!w.gusts, gustStrength: w.gustStrength ?? 0.3, shiftDeg: w.shiftDeg ?? (w.gusts ? 12 : 0) });
  const waves = new Waves(); waves.configure(0, 0, w.speed);
  const boat = new Boat(); boat.reset(start.x, start.z, (start.hdg ?? 0) * DEG);
  boat.u = quest.setup?.speed ?? 0;
  if (quest.setup?.board !== undefined) boat.board = quest.setup.board;
  if (quest.setup?.reefs) boat.sail.setReef(quest.setup.reefs);
  if (quest.setup?.crew) boat.crewPos = quest.setup.crew;
  const v = quest.variants ? quest.variants.find((x) => x.id === variant) ?? quest.variants[0] : null;
  const mask = v ? v.assist : quest.setup?.assist;
  const assist = createAssist();
  // false — всё у игрока (в игре ассистент просто выключен); setChannels сам недостающие каналы отдаёт ассистенту
  assist.setChannels((mask === false ? { sheet: false, board: false, crew: false, reef: false } : mask) ?? assistMask ?? {});
  const tele = (tg = {}) => { if (tg.start !== undefined) assist.telegraph = tg.start; assist.setRange(tg.min ?? 0, tg.max ?? 2); };
  tele(quest.setup?.telegraph);
  const advisor = createTrimAdvisor();
  const obs = createObstacles();
  if (useObs) for (const [id, m] of Object.entries(marks)) if (m.kind !== 'point') obs.addCircle({ id, kind: 'mark', x: m.x, z: m.z, r: 0.9, mass: 30 });
  const mark = (id) => marks[id];
  const runner = createQuestRunner([quest]);
  const bot = createQuestBot();
  runner.start(quest.id, boat);
  let advice = null, t = 0, tackTimer = 0, tackSide = 1, stepNo = 0, view = null;
  const log = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let closest = Infinity, closestKn = 0; // ближе всего к цели текущего шага и ход там (для разбора неудач)
  while (t < maxTime && runner.state === 'active') {
    const step = runner.step, hint = step.bot ?? {};
    const target = runner.target(boat, mark);
    if (target && target.dist < closest) { closest = target.dist; closestKn = boat.speed * 1.944; }
    // руль
    if (hint.tacks || hint.zigzag) {
      // зигзаг курсом к ветру ±(45° или zigzag°): повороты оверштаг или фордевинд по таймеру
      if ((tackTimer -= dt) <= 0) { tackSide = -tackSide; tackTimer = 14; }
      bot.force(tackSide * (hint.zigzag ?? 45) * DEG);
    } else if (hint.twa !== undefined) bot.force(hint.twa * DEG);
    else if (hint.start && target?.countdown > 0) bot.force(Math.sign(boat.aw.twa || 1) * 90 * DEG); // отсчёт: галфвиндом вдоль линии
    else bot.force(null);
    if (runner.stepIndex !== stepNo) {
      stepNo = runner.stepIndex;
      if (step.telegraph) tele(step.telegraph);
      if (step.wind) wind.setTarget(step.wind, step.wind.ramp ?? 0);
    }
    let psi = bot.heading(boat, wind, target);
    if (hint.irons) psi = wind.dir;
    view = hint.look && target ? { x: boat.x, z: boat.z, yaw: target.bearing } : null;
    if (hint.stop && target) { if (target.dist < 30) { psi = wind.dir; assist.telegraph = 0; } else assist.telegraph = 2; }
    if (hint.telegraph !== undefined) assist.telegraph = hint.telegraph;
    if (step.assist) assist.setChannels(step.assist);
    // каналы игрока — по формулам советчика
    const base = { rudderAngle: bot.rudder(boat, psi) };
    if (!assist.channels.sheet && advice) base.sheetAngle = hint.sheet !== undefined ? hint.sheet * DEG : hint.stop && target && target.dist < 30 ? boat.cfg.sheetMax : advice.sheet;
    if (!assist.channels.crew && advice) base.crewPos = advice.crewPos;
    if (!assist.channels.board && advice) base.board = Math.max(-1, Math.min(1, ((hint.board ?? advice.board) - boat.board) / 0.05));
    if (!assist.channels.reef && advice && advice.reef !== boat.sail.reefTarget) boat.sail.setReef(advice.reef);
    wind.update(dt); waves.update(dt);
    boat.step(dt, assist.controls(dt, boat, wind, base), wind, waves, null, useObs ? obs : null);
    advice = advisor.update(dt, boat, wind);
    for (const e of runner.update(dt, { boat, wind, mark, advice, assist, view })) if ((e.type === 'step' && (closest = Infinity)) || true) log.push(`${t.toFixed(1)}s ${e.type}${e.type === 'step' ? ' ' + e.step : ''}`);
    minX = Math.min(minX, boat.x); maxX = Math.max(maxX, boat.x); minZ = Math.min(minZ, boat.z); maxZ = Math.max(maxZ, boat.z);
    t += dt;
  }
  return { runner, boat, log, t, span: `x ${minX.toFixed(0)}…${maxX.toFixed(0)}, z ${minZ.toFixed(0)}…${maxZ.toFixed(0)}`, closest: `ближе всего ${closest.toFixed(0)} м на ${closestKn.toFixed(1)} уз` };
}

// --- синтетический урок: ветер с севера, старт (0, 0) курсом на восток ---
const MARKS = {
  A: { x: 150, z: 0 }, G1: { x: 230, z: -12 }, G2: { x: 230, z: 12 },
  B: { x: 260, z: -170 }, C: { x: 120, z: -120 },
};
const LESSON = {
  id: 'test', kind: 'lesson', ru: { title: 'Тест' },
  steps: [
    { ru: { task: 'К знаку A' }, check: { reach: 'A' } },
    { ru: { task: '10 с галфвиндом' }, bot: { twa: 90 }, check: { hold: [{ pointOfSailIs: 'beam' }, 10] } },
    { ru: { task: 'Ворота' }, check: { gate: ['G1', 'G2'] }, penalty: { touched: [] } },
    { ru: { task: 'Обогнуть B левым бортом' }, check: { round: ['B', 'port'] } },
    { ru: { task: 'Два поворота оверштаг' }, bot: { tacks: true }, check: { tacks: 2 } },
    { ru: { task: 'Стоп у C' }, bot: { stop: true }, check: { stopNear: 'C' } },
  ],
};
out('=== Синтетический урок ботом (ветер 7 м/с с севера, ассистент) ===');
let r = simulate(LESSON, { marks: MARKS, start: { x: 0, z: 0, hdg: 90 }, wind: { speed: 7 } });
out('  ' + r.log.join(' | '));
check(r.runner.state === 'done', `урок пройден (${r.runner.state}, шаг ${r.runner.stepIndex}, ${r.t.toFixed(0)} с)`);
if (r.runner.result) out(`  время ${r.runner.result.time.toFixed(1)} с, штрафов ${r.runner.result.penalties}`);

out('\n=== То же с порывами ±40% и шкотом у «игрока» ===');
r = simulate({ ...LESSON, id: 'test2' }, { marks: MARKS, start: { x: 0, z: 0, hdg: 90 }, wind: { speed: 9, gusts: true, gustStrength: 0.4 }, assistMask: { sheet: false } });
check(r.runner.state === 'done', `урок пройден (${r.runner.state}, шаг ${r.runner.stepIndex}, ${r.t.toFixed(0)} с)`);

// --- ложные срабатывания: короткий прогон с заданным курсом ---
function straight(cond, { x = 0, z = 0, hdg = 90, secs = 60, marks = MARKS } = {}) {
  const wind = new Wind({ speed: 7, dirDeg: 0, gusts: false, gustStrength: 0, shiftDeg: 0 });
  const waves = new Waves(); waves.configure(0, 0, 7);
  const boat = new Boat(); boat.reset(x, z, hdg * DEG);
  const assist = createAssist(), bot = createQuestBot();
  let done = false;
  for (let t = 0; t < secs && !done; t += dt) {
    wind.update(dt); waves.update(dt);
    boat.step(dt, assist.controls(dt, boat, wind, { rudderAngle: bot.rudder(boat, hdg * DEG) }), wind, waves, null);
    done = cond.update(dt, { boat, wind, mark: (id) => marks[id], advice: null, assist }).done;
  }
  return done;
}
out('\n=== Ложные срабатывания ===');
check(!straight(C.round('A', 'port'), { z: -5 }), 'проход мимо знака в 5 м по прямой — не обход');
check(!straight(C.round('A', 'starboard'), { z: 5 }), 'то же правым бортом');
check(!straight(C.gate('G2', 'G1'), { x: 180 }), 'ворота в обратную сторону — не засчитаны');
check(straight(C.gate('G1', 'G2'), { x: 180 }), 'ворота в нужную сторону — засчитаны');
check(!straight(C.gate('G1', 'G2'), { x: 180, z: 30 }), 'мимо ворот (за знаком) — не засчитаны');
check(!straight(C.reach('A', 10), { z: 15 }), 'проход в 15 м от знака при r 10 — не «дошли»');
check(!straight(C.stopNear('A'), { x: 60 }), 'проход мимо знака на ходу — не «остановились»');
check(!straight(C.tacks(1), {}), 'на прямом курсе поворотов нет');

// --- условия и поля для новых уроков 1–4 ---
out('\n=== Нос, камера, угол к ветру, задний ход ===');
{
  const boat = new Boat(); boat.reset(0, 0, 90 * DEG); // нос на восток
  const at = (deg) => ({ x: 100 * Math.sin(deg * DEG), z: -100 * Math.cos(deg * DEG) });
  const M = { e: at(90), e5: at(95), e30: at(120) };
  const ctx = (extra = {}) => ({ boat, wind: null, mark: (id) => M[id], advice: null, assist: null, ...extra });
  check(C.facing('e5').update(dt, ctx()).done && !C.facing('e30').update(dt, ctx()).done, 'facing: знак в 5° от носа — да, в 30° — нет');
  check(!C.looking('e').update(dt, ctx()).done, 'looking без ctx.view — нет');
  check(C.looking('e').update(dt, ctx({ view: { x: 0, z: 0, yaw: 80 * DEG } })).done
    && !C.looking('e').update(dt, ctx({ view: { x: 0, z: 0, yaw: 180 * DEG } })).done, 'looking: камера в 10° от знака — да, назад — нет');
  const fake = (twa, u = 0) => ctx({ boat: { aw: { twa: twa * DEG }, u } });
  check(C.twaAbove(30).update(dt, fake(-40)).done && !C.twaAbove(30).update(dt, fake(20)).done
    && C.twaBelow(22).update(dt, fake(-10)).done && !C.twaBelow(22).update(dt, fake(25)).done, 'twaAbove / twaBelow по модулю угла');
  check(C.astern(0.2).update(dt, fake(0, -0.5)).done && !C.astern(0.2).update(dt, fake(0, 0.5)).done, 'astern: −0.5 м/с — задний ход, +0.5 — нет');
  check(C.pointOfSailIs('irons').update(dt, fake(5)).done, "pointOfSailIs('irons'): 5° к ветру");
  check(C.reach('e', 12).update(dt, ctx()).target.r === 12, 'reach отдаёт радиус в target (кольцо зоны)');
}

out('\n=== Парус, снос, смена ветра ===');
{
  const fake = (extra) => ({ boat: { sail: { status: 'ok' }, speed: 2, leeway: 0, ...extra }, wind: null, mark: () => null, advice: null, assist: null });
  check(C.crewWindward().update(dt, fake({ crewPos: 2, aw: { twa: 0.8 } })).done && C.crewWindward().update(dt, fake({ crewPos: -1, aw: { twa: -0.8 } })).done
    && !C.crewWindward().update(dt, fake({ crewPos: -2, aw: { twa: 0.8 } })).done, 'crewWindward: рулевой на борту, откуда дует ветер');
  check(C.sailIs('luff').update(dt, fake({ sail: { status: 'luff' } })).done && !C.sailIs('luff').update(dt, fake({})).done, "sailIs('luff')");
  check(C.leewayAbove(8).update(dt, fake({ leeway: -10 * DEG })).done && !C.leewayAbove(8).update(dt, fake({ leeway: 5 * DEG })).done
    && C.leewayBelow(4).update(dt, fake({ leeway: 2 * DEG })).done && !C.leewayBelow(4).update(dt, fake({ leeway: 2 * DEG, speed: 0.1 })).done,
  'leewayAbove / leewayBelow по модулю, на месте не считается');
  const w = new Wind({ speed: 6, dirDeg: 0, gusts: false, gustStrength: 0, shiftDeg: 0 });
  w.setTarget({ speed: 10 }, 10);
  for (let i = 0; i < 500; i++) w.update(0.01);
  const mid = w.baseSpeed;
  for (let i = 0; i < 600; i++) w.update(0.01);
  check(Math.abs(mid - 8) < 0.05 && w.baseSpeed === 10 && !w.ramp, `setTarget: 6 → 10 м/с за 10 с (на 5 с — ${mid.toFixed(2)}, в конце — ${w.baseSpeed})`);
  w.setTarget({ speed: 7, gusts: true }, 0);
  check(w.baseSpeed === 7 && w.gusts, 'setTarget без ramp — сразу');
}

out('\n=== Старт по отсчёту (startGate) ===');
{
  // ворота G1 (230, −12) — G2 (230, 12), идём на восток; лодку ставим руками
  const b = { x: 220, z: 0 };
  const ctx = { boat: b, mark: (id) => MARKS[id] };
  const run = (c, path) => { let r; for (const [x, secs] of path) { b.x = x; for (let t = 0; t < secs; t += 0.1) r = c.update(0.1, ctx); } return r; };
  let c = C.startGate('G1', 'G2', 10);
  let r = run(c, [[220, 3]]);
  check(!r.done && Math.abs(r.target.countdown - 7) < 0.15 && !r.target.early, `отсчёт идёт: ${r.target.countdown.toFixed(1)} с`);
  r = run(c, [[240, 1]]);
  check(!r.done && r.target.early, 'пересекли до сигнала — фальстарт');
  r = run(c, [[240, 8]]);
  check(!r.done && r.target.countdown === 0 && r.target.early, 'после сигнала за линией — всё ещё фальстарт');
  r = run(c, [[220, 1], [240, 0.2]]);
  check(r.done, 'вернулись за линию и пересекли снова — старт засчитан');
  c = C.startGate('G1', 'G2', 10);
  r = run(c, [[220, 10.1], [240, 0.2]]);
  check(r.done, 'пересекли после сигнала — сразу старт');
  // время гонки — от сигнала
  const Q = { id: 'cd', kind: 'lesson', ru: { title: 'Отсчёт' }, steps: [{ ru: { task: 'Старт' }, check: { startGate: ['G1', 'G2', 10] } }] };
  const rr = createQuestRunner([Q]), bb = new Boat();
  bb.reset(220, 0, 90 * DEG);
  const cx = { boat: bb, wind: null, mark: (id) => MARKS[id], advice: null, assist: null };
  rr.start('cd', bb);
  for (let i = 0; i < 120; i++) rr.update(0.1, cx);
  check(Math.abs(rr.time - 2) < 0.15, `время гонки считается от сигнала: ${rr.time.toFixed(1)} с через 12 с после старта урока`);
}

out('\n=== Пределы телеграфа ===');
{
  const wind = new Wind({ speed: 7, dirDeg: 0, gusts: false, gustStrength: 0, shiftDeg: 0 });
  const boat = new Boat(); boat.reset(0, 0, 60 * DEG);
  const a = createAssist();
  wind.update(dt); a.controls(dt, boat, wind, {});
  a.telegraph = 0; a.setRange(0, 1);
  a.request(1, boat); a.request(1, boat); a.controls(dt, boat, wind, {});
  check(a.telegraph === 1 && a.hint === HINT_CAP && !a.locked, `предел «средний»: ход ${a.telegraph}, подсказка «${a.hint}»`);
  a.setRange(2, 2);
  a.request(-1, boat); a.controls(dt, boat, wind, {});
  check(a.telegraph === 2 && a.locked, `ход зафиксирован на полном: ${a.telegraph}, locked ${a.locked}`);
  a.setRange();
  a.request(-1, boat);
  check(a.telegraph === 1 && a.tgMin === 0 && a.tgMax === 2, 'setRange() — снова 0…2');
}

out('\n=== Событие stuck ===');
{
  const Q = { id: 'stk', kind: 'lesson', ru: { title: 'Застрял' },
    steps: [{ ru: { task: 'Далеко' }, stuck: { after: 5, ru: { say: 'Подсказка' } }, check: { reach: 'B' } }] };
  const rr = createQuestRunner([Q]), b = new Boat();
  b.reset(0, 0, 0);
  const ctx = { boat: b, wind: null, mark: (id) => MARKS[id], advice: null, assist: null };
  rr.start('stk', b);
  let n = 0;
  for (let i = 0; i < 120; i++) n += rr.update(0.1, ctx).filter((e) => e.type === 'stuck').length;
  check(n === 1, `за 12 с шага — одно событие stuck (${n})`);
  rr.retry(b);
  n = 0;
  for (let i = 0; i < 40; i++) n += rr.update(0.1, ctx).filter((e) => e.type === 'stuck').length;
  check(n === 0, 'после повтора шага таймер с нуля: за 4 с событий нет');
}

out('\n=== Синтетический урок: осмотреться, выйти из мёртвого угла (ветер 6 м/с с севера) ===');
{
  const Q = { id: 'irons', kind: 'lesson', ru: { title: 'Носом к ветру' },
    setup: { telegraph: { start: 2, min: 2, max: 2 } },
    steps: [
      { ru: { task: 'Посмотрите на знак A' }, bot: { look: true, irons: true }, check: { hold: [{ looking: ['A'] }, 1] } },
      { ru: { task: 'Лодка пятится' }, bot: { irons: true }, check: { astern: 0.2 } },
      { ru: { task: 'Нос от ветра на 30°' }, bot: { twa: 60 }, check: { twaAbove: 30 } },
      { ru: { task: '2 узла вперёд' }, bot: { twa: 60 }, check: { speedAbove: 2 } },
    ] };
  const rr = simulate(Q, { marks: MARKS, start: { x: 0, z: 0, hdg: 0 }, wind: { speed: 6 }, maxTime: 120 });
  out('  ' + rr.log.join(' | '));
  check(rr.runner.state === 'done', `пройден (${rr.runner.state}, шаг ${rr.runner.stepIndex}, ${rr.t.toFixed(0)} с)`);
}

// --- настоящие уроки (на своих знаках, как в песочнице) и миссии (на знаках демо-карты), src/tutorial/quests.js ---
// Навигационные знаки плана строятся вместе с миром (нужен three) — их координаты здесь вручную, с демо-карты
const NAV = {
  'lateral-red@Маячная бухточка': { x: 137.1, z: -153.7 }, 'lateral-green@Маячная бухточка': { x: 142.9, z: -126.3 },
  'lateral-red@бухта Сирены': { x: -133.1, z: -222.8 }, 'lateral-green@бухта Сирены': { x: -106.9, z: -317.2 },
};
const DEMO_MARKS = { ...Object.fromEntries(DEMO.marks.map((m) => [m.id, m])), ...Object.fromEntries(Object.entries(NAV).map(([k, v]) => [k, { ...v, kind: 'point' }])) };
// урок — в песочнице: только его знаки; ветер урока не гуляет, если shiftDeg не задан (как в main.js)
const lessonMarks = (q) => Object.fromEntries((q.marks ?? []).map((m) => [m.id, m]));
const lessonWind = (q) => ({ ...q.setup.wind, shiftDeg: q.setup.wind.shiftDeg ?? 0 });
out('\n=== Уроки курса (бот, ветер урока) ===');
check(LESSONS.every((q) => MAPS[q.setup.world?.map] && Array.isArray(q.marks)), 'у каждого урока карта из src/maps/index.js и список знаков');
// id знаков в условиях шагов: первый аргумент мест (у gate — оба), вложенные условия — рекурсивно
const MARK_ARGS = { reach: 1, facing: 1, looking: 1, stopNear: 1, touched: 1, round: 1, gate: 2 };
const markIds = (spec) => {
  if (!spec || typeof spec !== 'object') return [];
  const [k, v] = Object.entries(spec)[0];
  const args = Array.isArray(v) ? v : [v];
  if (MARK_ARGS[k]) return args.slice(0, MARK_ARGS[k]).filter((a) => typeof a === 'string');
  return args.flatMap((a) => (a && typeof a === 'object' && !Array.isArray(a) ? markIds(a) : []));
};
{
  const missing = LESSONS.flatMap((q) => q.steps.flatMap((st) => [st.check, st.penalty].flatMap(markIds))
    .filter((id) => !q.marks.some((m) => m.id === id)).map((id) => `${q.id}: ${id}`));
  check(!missing.length, `знаки из условий есть в marks урока: ${missing.length ? missing.join(', ') : 'да'}`);
}
// урок с режимами (variants) — каждым режимом
for (const [q, variant] of LESSONS.flatMap((q) => (q.variants ? q.variants.map((v) => [q, v.id]) : [[q, null]]))) {
  const s = q.setup;
  const r = simulate(q, { marks: lessonMarks(q), start: { x: s.x, z: s.z, hdg: s.hdg }, wind: lessonWind(q), maxTime: 900, variant });
  const res = r.runner.result;
  check(r.runner.state === 'done', `${(variant ? `${q.id}:${variant}` : q.id).padEnd(10)} ${r.runner.state === 'done' ? `${res.time.toFixed(0)} с, штрафов ${res.penalties}` : `${r.runner.state}, шаг ${r.runner.stepIndex}`}  [${r.log.filter((l) => !l.includes('start')).map((l) => l.split('s ')[0]).join(', ')}]  макс. уход ${r.span}`);
}
out('\n=== Миссии (бот от зоны старта, ассистент, ветер 7 м/с с разных сторон) ===');
for (const q of MISSIONS) {
  const z = DEMO_MARKS[q.zone.mark];
  const times = [];
  for (const dirDeg of [0, 90, 180, 270]) {
    const r = simulate(q, { marks: DEMO_MARKS, start: { x: z.x, z: z.z, hdg: 0 }, wind: { speed: 7, dirDeg }, maxTime: 1500 });
    times.push(r.runner.state === 'done' ? `${dirDeg}°: ${r.runner.result.time.toFixed(0)} с` : `${dirDeg}°: шаг ${r.runner.stepIndex}, ${r.closest}`);
    if (r.runner.state !== 'done') fails++;
  }
  out(`${times.some((t) => !/ с$/.test(t)) ? 'FAIL' : 'ok  '} ${q.id.padEnd(10)} ${times.join(' | ')}`);
}

// квесты — чистые данные (условия { имя: [аргументы] }, docs/quest-conditions.md): их прочтёт любой движок
out('\n=== Квесты — чистые данные ===');
{
  const bad = [];
  const walk = (v, path) => {
    if (typeof v === 'function' || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) bad.push(path);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === 'object') {
      if (Object.getPrototypeOf(v) !== Object.prototype) bad.push(path);
      else for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    }
  };
  QUESTS.forEach((q) => walk(q, q.id));
  check(!bad.length, `без функций, undefined и NaN: ${bad.length ? bad.join(', ') : 'да'}`);
  const errs = [];
  for (const q of QUESTS) q.steps.forEach((st, i) => {
    for (const k of ['check', 'penalty']) if (st[k] !== undefined) try { C.build(st[k], `${q.id}.steps[${i}].${k}`); } catch (e) { errs.push(e.message); }
  });
  check(!errs.length, `все условия собираются: ${errs.length ? errs.join('; ') : 'да'}`);
  const throws = (spec) => { try { C.build(spec); return false; } catch { return true; } };
  check(throws({ reahc: ['A'] }) && throws({ reach: 'A', gate: ['A', 'B'] }) && throws({ hold: ['beam', 10] }) && throws(null),
    'опечатка, два ключа, не объект на месте условия — ошибка');
  // JSON-копия урока проходится так же, как оригинал
  const q = LESSONS[0], s = q.setup, run = (qq) => simulate(qq, { marks: lessonMarks(q), start: { x: s.x, z: s.z, hdg: s.hdg }, wind: lessonWind(q) });
  const a = run(q).runner.result, b = run(JSON.parse(JSON.stringify(q))).runner.result;
  check(a && b && a.time === b.time && a.penalties === b.penalties, `JSON-копия «${q.id}»: ${b ? b.time.toFixed(1) : '—'} с, как оригинал`);
}

// ссылки «Подробнее» — на существующие разделы учебника (jsc: read() читает файл от корня проекта)
if (typeof read === 'function') {
  const html = read('manual.html');
  const bad = [...LESSONS, ...MISSIONS].flatMap((q) => q.steps.map((st) => st.manual).filter((m) => m && !html.includes(`id="${m.slice(1)}"`)));
  check(!bad.length, `ссылки на manual.html: ${bad.length ? 'нет разделов ' + bad.join(', ') : 'все разделы есть'}`);
  // файлы брифингов (src/tutorial/dialogs/ru/ — основной язык) на месте
  const missing = [...LESSONS, ...MISSIONS].flatMap((q) => (q.dialogs ?? []).map((d) => d.file)).filter((f) => { try { return !read(`src/tutorial/dialogs/ru/${f}`); } catch { return true; } });
  check(!missing.length, `файлы брифингов: ${missing.length ? 'нет ' + missing.join(', ') : 'все на месте'}`);
}

// --- прогресс ---
out('\n=== Брифинги: события dialog ===');
{
  const D = { id: 'dlg', kind: 'lesson', ru: { title: 'Диалоги' },
    dialogs: [{ on: 'start', file: 'a.html' }, { on: { step: 1 }, file: 'b.html' }],
    steps: [{ ru: { task: '1' }, check: { reach: 'A' } }, { ru: { task: '2' }, check: { reach: 'C' } }] };
  const rr = createQuestRunner([D]), b = new Boat();
  b.reset(0, 0, 0);
  const ctx = { boat: b, wind: new Wind({ speed: 7, dirDeg: 0, gusts: false }), mark: (id) => MARKS[id], advice: null, assist: null };
  const files = (evs) => evs.filter((e) => e.type === 'dialog').map((e) => e.dialog.file).join(',');
  rr.start('dlg', b);
  let ev = rr.update(0.01, ctx);
  check(files(ev) === 'a.html' && ev.some((e) => e.type === 'start') && ev.some((e) => e.type === 'step' && e.step === 0), `старт: события start/step 0 и диалог a.html дошли (${ev.map((e) => e.type).join(' ')})`);
  b.reset(MARKS.A.x, MARKS.A.z, 0);
  ev = rr.update(0.01, ctx);
  check(files(ev) === 'b.html', `чекпоинт 1: диалог b.html (${files(ev) || 'нет'})`);
  rr.retry(b);
  ev = rr.update(0.01, ctx);
  check(files(ev) === '' && ev.some((e) => e.type === 'step' && e.retry), 'повтор шага: диалог не повторяется, step с retry');
  b.reset(0, 0, 0);
  rr.start('dlg', b);
  check(files(rr.update(0.01, ctx)) === 'a.html', 'новый старт — диалоги снова');
}

out('\n=== Прогресс (заглушка хранилища) ===');
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };
let st = mem();
let p = createProgress({ storage: st });
const order = ['l1', 'l2', 'l3'];
check(p.unlocked(order, 'l1') && !p.unlocked(order, 'l2'), 'открыт только первый урок');
p.started('l1'); p.started('l1');
check(p.record('l1', 120) === true, 'первое прохождение — рекорд');
check(p.record('l1', 150) === false && p.best('l1') === 120, 'медленнее — рекорд прежний');
check(p.entry('l1').tries === 3, `попыток ${p.entry('l1').tries} (2 старта + повтор)`);
p = createProgress({ storage: st, knownIds: order });
check(p.isDone('l1') && p.unlocked(order, 'l2') && !p.unlocked(order, 'l3'), 'после перезагрузки: l1 пройден, открыт l2');
st.setItem(PROGRESS_KEY, '{битый');
check(!createProgress({ storage: st }).isDone('l1'), 'битый JSON — начинаем с нуля без ошибки');
st.setItem(PROGRESS_KEY, JSON.stringify({ v: 99, done: { l1: { best: 5 } } }));
check(!createProgress({ storage: st }).isDone('l1'), 'чужая версия — сброс');
st.setItem(PROGRESS_KEY, JSON.stringify({ v: 1, done: { l1: { best: 5 }, old: { best: 7 } } }));
check(createProgress({ storage: st, knownIds: order }).best('old') === null, 'незнакомый id отброшен');
const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
p = createProgress({ storage: throwing });
p.record('l1', 10);
check(p.isDone('l1'), 'хранилище бросает исключения — прогресс в памяти');
st = mem();
p = createProgress({ storage: st, unlockAll: true });
p.record('l1', 10);
check(p.unlocked(order, 'l3') && !st.m.size, '?quests=all: всё открыто, ничего не записано');
p = createProgress({ storage: st }); p.record('l1', 10); p.reset();
check(!createProgress({ storage: st }).isDone('l1'), 'сброс прогресса сохраняется');

out(fails ? `\n${fails} проверок не прошло` : '\nвсё ок');
