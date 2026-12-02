// Условия шагов обучающих квестов. Без three и DOM: тестируется в jsc (src/debug/run-quests.mjs).
// Условие — фабрика: создаёт объект { update(dt, ctx) → { done, progress?, target?, fail? }, reset() }.
// ctx = { boat, wind, mark(id) → { x, z } | null, advice (src/physics/trim.js) | null, assist | null,
//         view? — камера: { x, z, yaw } (позиция и азимут взгляда, 0 = север) }.
// «Защёлкивающиеся» условия (дойти, обогнуть, сделать повороты) после выполнения остаются done;
// мгновенные (курс, крен, скорость) — только пока выполняются: их держат через hold().
// В квестах (src/tutorial/quests.js) условия — данные: { имя: [аргументы] }, собирает их build().
// Формат и справочник всех условий — docs/quest-conditions.md.
import { DEG } from '../config.js';
import { pointOfSail } from '../physics/trim.js';

const RES = { done: false, progress: 0, target: null, fail: '' };
const res = (done, progress = done ? 1 : 0, target = null, fail = '') => ({ ...RES, done, progress, target, fail });
const latch = (fn) => {
  let ok = false;
  return { update(dt, ctx) { if (ok) return res(true); const r = fn(dt, ctx); ok = r.done; return r; }, reset() { ok = false; fn.reset?.(); } };
};
const dist = (b, m) => Math.hypot(b.x - m.x, b.z - m.z);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// пеленг с точки p на знак m: 0 — север, по часовой (как boat.psi и runner.target)
const bearing = (p, m) => Math.atan2(m.x - p.x, -(m.z - p.z));
const instant = (pred) => ({ update: (dt, ctx) => res(!!pred(ctx)), reset() {} });

// дойти до знака: центр лодки ближе r
export function reach(id, r = 10) {
  return latch((dt, ctx) => {
    const m = ctx.mark(id), d = dist(ctx.boat, m);
    return res(d < r, 0, { marks: [id], x: m.x, z: m.z, r });
  });
}

// нос на знак: курс отличается от пеленга на знак меньше deg
export function facing(id, deg = 15) {
  return { update(dt, ctx) {
    const m = ctx.mark(id);
    return res(Math.abs(wrap(bearing(ctx.boat, m) - ctx.boat.psi)) < deg * DEG, 0, { marks: [id], x: m.x, z: m.z });
  }, reset() {} };
}

// камера смотрит на знак: азимут взгляда (ctx.view) отличается от пеленга с камеры на знак меньше deg.
// Без ctx.view (прогон без подсказки бота) не выполняется
export function looking(id, deg = 25) {
  return { update(dt, ctx) {
    const m = ctx.mark(id), v = ctx.view;
    return res(!!v && Math.abs(wrap(bearing(v, m) - v.yaw)) < deg * DEG, 0, { marks: [id], x: m.x, z: m.z });
  }, reset() {} };
}

// пройти ворота между знаками a (слева) и b (справа): центр лодки пересекает отрезок ab в нужную сторону
export function gate(a, b) {
  let prev = null;
  const fn = (dt, ctx) => {
    const A = ctx.mark(a), B = ctx.mark(b), p = ctx.boat;
    const ex = B.x - A.x, ez = B.z - A.z, L2 = ex * ex + ez * ez;
    const cross = ex * (p.z - A.z) - ez * (p.x - A.x);
    const t = ((p.x - A.x) * ex + (p.z - A.z) * ez) / L2;
    const crossed = prev !== null && prev > 0 && cross <= 0 && t > -0.05 && t < 1.05;
    prev = cross;
    return res(crossed, 0, { marks: [a, b], x: (A.x + B.x) / 2, z: (A.z + B.z) / 2, gate: [a, b] });
  };
  fn.reset = () => { prev = null; };
  return latch(fn);
}

// старт по отсчёту: ворота a→b (как gate) засчитываются, если пересечены после secs секунд от начала шага.
// Пересечение раньше — фальстарт: нужно вернуться за линию (пересечь её обратно) и стартовать снова.
// target: countdown — секунд до сигнала (0 — старт дан), early — фальстарт, ждём возврата
export function startGate(a, b, secs = 10) {
  let prev = null, t = 0, early = false;
  const fn = (dt, ctx) => {
    t += dt;
    const A = ctx.mark(a), B = ctx.mark(b), p = ctx.boat;
    const ex = B.x - A.x, ez = B.z - A.z, L2 = ex * ex + ez * ez;
    const cross = ex * (p.z - A.z) - ez * (p.x - A.x);
    const s = ((p.x - A.x) * ex + (p.z - A.z) * ez) / L2, inside = s > -0.05 && s < 1.05;
    const fwd = prev !== null && prev > 0 && cross <= 0 && inside, back = prev !== null && prev <= 0 && cross > 0;
    prev = cross;
    const countdown = Math.max(0, secs - t);
    let done = false;
    if (fwd) { if (countdown > 0) early = true; else if (!early) done = true; }
    // вернулся за линию (в том числе обходом знака) — фальстарт снят
    if (early && (back || (cross > 0 && !inside))) early = false;
    return res(done, 0, { marks: [a, b], x: (A.x + B.x) / 2, z: (A.z + B.z) / 2, gate: [a, b], countdown, early });
  };
  fn.reset = () => { prev = null; t = 0; early = false; };
  return latch(fn);
}

// обогнуть знак: side 'port' — знак слева (обход против часовой стрелки на карте), 'starboard' — справа.
// Пока лодка ближе r, копятся угол вокруг знака (нужно deg, по умолчанию 160°) и поворот лодки в ту же
// сторону (нужно turn, 60°): прямой проход мимо знака заметает до ~170°, но курс не меняет
// clear — с какого расстояния обходить (подсказка боту прогона, для острова больше знака)
export function round(id, side = 'port', { r = 40, deg = 160, turn = 60, clear } = {}) {
  let prevA = null, prevPsi = 0, acc = 0, yaw = 0;
  const sgn = side === 'port' ? -1 : 1; // x — восток, z — юг: atan2(dz, dx) и курс растут по часовой на карте
  const fn = (dt, ctx) => {
    const m = ctx.mark(id), b = ctx.boat;
    const target = { marks: [id], x: m.x, z: m.z, round: side, clear };
    const progress = () => Math.max(0, Math.min(1, Math.min(acc / (deg * DEG), yaw / (turn * DEG))));
    if (dist(b, m) > r) { prevA = null; acc = 0; yaw = 0; return res(false, 0, target); }
    const a = Math.atan2(b.z - m.z, b.x - m.x);
    if (prevA !== null) { acc += sgn * wrap(a - prevA); yaw += sgn * wrap(b.psi - prevPsi); }
    prevA = a; prevPsi = b.psi;
    return res(acc >= deg * DEG && yaw >= turn * DEG, progress(), target);
  };
  fn.reset = () => { prevA = null; acc = 0; yaw = 0; };
  return latch(fn);
}

// курс к ветру: 'irons' мёртвый угол (носом к ветру), 'beat' бейдевинд, 'beam' галфвинд, 'broad' бакштаг, 'run' фордевинд (с гистерезисом, как в HUD)
const POINT_IDX = { irons: 0, beat: 1, beam: 2, broad: 3, run: 4 };
export function pointOfSailIs(kind) {
  let prev = -1;
  return {
    update(dt, ctx) { prev = pointOfSail(Math.abs(ctx.boat.aw.twa) / DEG, prev); return res(prev === POINT_IDX[kind]); },
    reset() { prev = -1; },
  };
}

// условие держится secs секунд подряд; короткий провал (до grace) не сбрасывает счёт
export function hold(cond, secs, grace = 0.7) {
  let t = 0, gap = 0, ok = false;
  return {
    update(dt, ctx) {
      if (ok) return res(true);
      const r = cond.update(dt, ctx);
      if (r.done) { t += dt; gap = 0; } else if ((gap += dt) > grace) t = 0;
      ok = t >= secs;
      return res(ok, Math.min(1, t / secs), r.target);
    },
    reset() { t = gap = 0; ok = false; cond.reset(); },
  };
}

// повороты: n штук с начала шага ('tack' — оверштаг, 'gybe' — фордевинд)
function maneuvers(type, n) {
  let start = null, got = 0;
  return {
    update(dt, ctx) {
      const m = ctx.boat.maneuver;
      if (start === null) start = m.count;
      if (m.count !== start) { if (m.type === type) got++; start = m.count; }
      return res(got >= n, Math.min(1, got / n));
    },
    reset() { start = null; got = 0; },
  };
}
export const tacks = (n = 1) => maneuvers('tack', n);
export const gybes = (n = 1) => maneuvers('gybe', n);

// рифы взяты: цель и само положение паруса не меньше n
export const reefed = (n = 1) => instant(({ boat }) => Math.min(2, boat.sail.reefTarget) >= n && boat.sail.reefLevel >= n - 0.01);
// остановиться у знака: ближе r и медленнее v, м/с (0.5 м/с ≈ 1 уз: носом к ветру лодка гасит ход ~30 с)
export function stopNear(id, r = 25, v = 0.5) {
  return latch((dt, ctx) => {
    const m = ctx.mark(id), b = ctx.boat;
    return res(dist(b, m) < r && b.speed < v, 0, { marks: [id], x: m.x, z: m.z });
  });
}
export const heelBelow = (deg) => instant(({ boat }) => Math.abs(boat.phi) < deg * DEG);
export const speedAbove = (kn) => instant(({ boat }) => boat.u * 1.944 > kn);
export const speedBelow = (kn) => instant(({ boat }) => boat.speed * 1.944 < kn);
export const boardBelow = (f) => instant(({ boat }) => boat.board < f);
export const boardAbove = (f) => instant(({ boat }) => boat.board > f);
export const telegraphIs = (t) => instant(({ assist }) => !!assist && assist.telegraph === t);
// парус (boat.sail.status): 'luff' — полощет, 'stall' — перетянут, 'ok' — работает, 'run' — ветер сзади, 'gybe' — переброс
export const sailIs = (status) => instant(({ boat }) => boat.sail.status === status);
// дрейф: угол между носом и направлением движения (boat.leeway), больше / меньше deg; на месте (< 0.3 м/с) — не считается
export const leewayAbove = (deg) => instant(({ boat }) => boat.speed > 0.3 && Math.abs(boat.leeway) > deg * DEG);
export const leewayBelow = (deg) => instant(({ boat }) => boat.speed > 0.3 && Math.abs(boat.leeway) < deg * DEG);
// рулевой на наветренном борту (на банке или на откренке): борт рулевого совпадает с бортом, откуда дует ветер
export const crewWindward = () => instant(({ boat }) => !!boat.crewPos && Math.sign(boat.crewPos) === Math.sign(boat.aw.twa));
// угол к истинному ветру: больше / меньше deg (нос отошёл от ветра / упёрлись в ветер)
export const twaAbove = (deg) => instant(({ boat }) => Math.abs(boat.aw.twa) > deg * DEG);
export const twaBelow = (deg) => instant(({ boat }) => Math.abs(boat.aw.twa) < deg * DEG);
// задний ход: лодку пятит ветром (носом к ветру), быстрее kn узлов
export const astern = (kn = 0.2) => instant(({ boat }) => boat.u * 1.944 < -kn);
// канал настроен по советчику: шкот в пределах tol° от оптимума, экипаж там, где советует советчик
export function trimmed(ch, tol = 5) {
  return instant(({ boat, advice }) => {
    if (!advice) return false;
    if (ch === 'sheet') return Math.abs(boat.sail.sheet - advice.sheet) < tol * DEG && boat.sail.status !== 'luff';
    if (ch === 'crew') return boat.crewPos === advice.crewPos;
    if (ch === 'board') return Math.abs(boat.board - advice.board) < 0.15;
    return false;
  });
}

// все условия выполнены одновременно (защёлкнутые остаются выполненными)
export function all(...cs) {
  return {
    update(dt, ctx) {
      const rs = cs.map((c) => c.update(dt, ctx));
      return res(rs.every((r) => r.done), rs.reduce((a, r) => a + r.progress, 0) / rs.length, rs.find((r) => !r.done && r.target)?.target ?? null);
    },
    reset() { cs.forEach((c) => c.reset()); },
  };
}
export function any(...cs) {
  return {
    update(dt, ctx) {
      const rs = cs.map((c) => c.update(dt, ctx));
      return res(rs.some((r) => r.done), Math.max(...rs.map((r) => r.progress)), rs.find((r) => r.target)?.target ?? null);
    },
    reset() { cs.forEach((c) => c.reset()); },
  };
}
// по очереди: следующее условие начинает считаться, когда выполнено предыдущее
export function seq(...cs) {
  let i = 0;
  return {
    update(dt, ctx) {
      while (i < cs.length) {
        const r = cs[i].update(dt, ctx);
        if (!r.done) return res(false, (i + r.progress) / cs.length, r.target);
        i++;
      }
      return res(true);
    },
    reset() { i = 0; cs.forEach((c) => c.reset()); },
  };
}

// касание знака (или любого знака kind 'mark', если id не задан): срабатывает на каждое новое касание
export function touched(id) {
  let seen = null;
  return {
    update(dt, { boat }) {
      const k = boat.contact;
      if (seen === null) seen = k.count;
      const hit = k.count !== seen && (id ? k.id === id : k.kind === 'mark');
      seen = k.count;
      return res(hit);
    },
    reset() { seen = null; },
  };
}

// --- условия как данные ---
// spec — объект с одним ключом: имя фабрики → массив аргументов (один аргумент можно без массива).
// { reach: ['sk-s', 10] }, { tacks: 1 }, { hold: [{ pointOfSailIs: 'beam' }, 10] }
const FACTORIES = {
  reach, gate, round, pointOfSailIs, hold, tacks, gybes, reefed, stopNear, heelBelow, speedAbove, speedBelow,
  boardBelow, boardAbove, telegraphIs, trimmed, all, any, seq, touched, facing, looking, twaAbove, twaBelow, astern,
  startGate, sailIs, leewayAbove, leewayBelow, crewWindward,
};
// какие аргументы — сами условия (собираются рекурсивно): индексы или 'all'
const NESTED = { hold: [0], all: 'all', any: 'all', seq: 'all' };

// собрать условие из данных; path — где оно лежит (для сообщения об ошибке)
export function build(spec, path = 'условие') {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error(`${path}: ожидается объект { имя: [аргументы] }`);
  const keys = Object.keys(spec);
  if (keys.length !== 1) throw new Error(`${path}: в условии должен быть ровно один ключ, а не ${keys.length} (${keys.join(', ')})`);
  const name = keys[0], factory = FACTORIES[name];
  if (!factory) throw new Error(`${path}: неизвестное условие '${name}'`);
  const raw = spec[name], args = Array.isArray(raw) ? raw : [raw];
  const nested = NESTED[name];
  const built = args.map((a, i) => (nested === 'all' || nested?.includes(i) ? build(a, `${path}.${name}[${i}]`) : a));
  return factory(...built);
}
