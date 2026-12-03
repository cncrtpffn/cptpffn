import { SPECIES } from './species.js';
import { clamp, wrapPi } from './math.js';

// Поведение птиц (docs/changes/wildlife). У вида: populate (раз в секунду — кого добавить и убрать вокруг лодки),
// think (решения, раз в 0.25–3 с; возвращает паузу до следующего), move (каждый кадр), show (отладочная сцена).
// Числа — в species.js (beh). Без boids: у каждой птицы своя орбита, точка или место за кормой.

const P = [0, 0, 0];
const pick = (sim, list) => list[Math.floor(sim.rng() * list.length)];
const range = (sim, [a, b]) => sim.rand(a, b);
// поворот курса к углу want со скоростью rate, рад/с
const turnTo = (psi, want, rate, dt) => wrapPi(psi + clamp(wrapPi(want - psi), -rate * dt, rate * dt));

// ---- чайка ----------------------------------------------------------------------------------------------------
// Состояния: soar — парит кругами над колонией (редкие взмахи), transit — летит к цели (next: perch | raft | soar),
// perch — сидит на камне, причале или буе лицом к ветру, raft — сидит на воде, paddle — ночью отплывает от лодки,
// follow — идёт за кормой лодки.
const G = SPECIES.gull.beh;

function enterSoar(sim, a, c) {
  a.st = 'soar'; a.t = 0; a.cx = c.x; a.cz = c.z; a.r = c.r * (0.8 + 0.5 * a.k); a.h = c.h + sim.rand(-4, 6);
  a.dir = a.k < 0.5 ? 1 : -1; a.theta = Math.atan2(a.z - a.cz, a.x - a.cx); a.until = range(sim, G.stay.soar);
  sim.setPose(a, 'glide', 3);
}

function enterPerch(sim, a, p) {
  a.st = 'perch'; a.t = 0; a.perch = p; p.by = a; a.until = range(sim, G.stay.perch);
  a.v = 0; a.vy = 0; a.pitch = 0; a.roll = 0;
  sim.setPose(a, 'perch', 5);
}

function enterRaft(sim, a) {
  a.st = 'raft'; a.t = 0; a.until = range(sim, G.stay.raft); a.v = 0; a.vy = 0; a.pitch = 0; a.roll = 0;
  sim.setPose(a, 'swim', 5);
}

// свободная точка посадки колонии не ближе minD к лодке
function freePerch(sim, c, minD) {
  for (let n = 0; n < 6 && c.perches.length; n++) {
    const p = pick(sim, c.perches);
    if (!p.by && sim.boatDist(p.x, p.z) >= minD) return p;
  }
  return null;
}
function raftSpot(sim, c, minD, out) {
  for (let n = 0; n < 6 && c.rafts.length; n++) {
    const r = pick(sim, c.rafts);
    out[0] = r.x + sim.rand(-6, 6); out[2] = r.z + sim.rand(-6, 6);
    if (sim.boatDist(out[0], out[2]) >= minD) return out;
  }
  return null;
}

// куда сесть: точка на камне/буе или вода у берега; иначе — снова круги над колонией
function goRest(sim, a, minD) {
  const c = a.home;
  if (!c) { sim.kill(a); return; }
  const p = sim.rng() < 0.6 ? freePerch(sim, c, minD) : null;
  if (p) { p.by = a; a.perch = p; a.next = 'perch'; }
  else if (raftSpot(sim, c, minD, P)) { a.tx = P[0]; a.tz = P[2]; a.next = 'raft'; }
  else if (sim.fly > 0.5) { a.next = 'soar'; }
  else { a.tx = a.x; a.tz = a.z; a.next = 'raft'; } // ночью сесть на воду где есть
  a.st = 'transit'; a.t = 0;
  sim.setPose(a, 'fly', 4);
}

function takeOff(sim, a) {
  if (a.perch && a.perch.by === a) a.perch.by = null;
  a.perch = null;
  a.vy = 2; a.v = 4;
  sim.setPose(a, 'fly', 6);
  sim.emit('takeoff', 'gull', a.x, a.y, a.z);
}

function followers(sim) {
  let n = 0;
  for (const a of sim.pools.gull) if (a.on && a.st === 'follow') n++;
  return n;
}
function nearPort(sim, ctx) {
  return sim.habitats.colonies.some((c) => c.type === 'port' && Math.hypot(c.x - ctx.boat.x, c.z - ctx.boat.z) < G.follow.portDist);
}
function startFollow(sim, a) {
  a.st = 'follow'; a.t = 0; a.until = range(sim, G.follow.time);
  a.r = range(sim, G.follow.back); a.h = range(sim, G.follow.up); a.side = a.k < 0.5 ? -1 : 1;
  sim.setPose(a, 'fly', 3);
}

// новая чайка колонии c: доля состояний по времени суток; null — некуда или нельзя (появилась бы на виду)
function spawnGull(sim, c, ctx) {
  const night = sim.fly < 0.5, s = G.share;
  const r = sim.rng() * (night ? s.perch + s.raft : 1);
  let st = night ? (r < s.perch ? 'perch' : 'raft') : r < s.soar ? 'soar' : r < s.soar + s.perch ? 'perch' : 'raft';
  let perch = null;
  if (st === 'perch') { perch = freePerch(sim, c, 30); if (!perch) st = night ? 'raft' : 'soar'; }
  if (st === 'raft' && !raftSpot(sim, c, 30, P)) st = night ? null : 'soar';
  if (!st) return null;
  let x, y, z, th = 0;
  if (st === 'perch') { sim.perchPos(perch, P); [x, y, z] = P; }
  else if (st === 'raft') { x = P[0]; z = P[2]; y = 0; }
  else { th = sim.rng() * 6.28; x = c.x + Math.cos(th) * c.r; z = c.z + Math.sin(th) * c.r; y = c.h; }
  if (!sim.initial && sim.visible(x, y, z) && sim.boatDist(x, z) < 0.8 * sim.radius) return null;
  const a = sim.spawn('gull');
  if (!a) return null;
  sim.adopt(a, c);
  a.x = x; a.y = y; a.z = z; a.psi = ctx.wind.dir + sim.rand(-0.4, 0.4);
  if (st === 'perch') { enterPerch(sim, a, perch); sim.snapPose(a, 'perch'); }
  else if (st === 'raft') { enterRaft(sim, a); sim.snapPose(a, 'swim'); a.y = ctx.surface(x, z); }
  else { enterSoar(sim, a, c); a.theta = th; a.psi = th + a.dir * Math.PI / 2 + Math.PI / 2; a.v = G.soar; sim.snapPose(a, 'glide'); }
  // молодые чайки — буроватые
  if (sim.rng() < 0.15) { a.tint[0] = 0.85; a.tint[1] = 0.75; a.tint[2] = 0.62; }
  return a;
}

const gull = {
  populate(sim, ctx) {
    const R = sim.radius + sim.slack;
    for (const c of sim.habitats.colonies) {
      c.near = Math.hypot(c.x - ctx.boat.x, c.z - ctx.boat.z) < R;
      if (!c.near) continue;
      const quota = Math.round(c.size * sim.density);
      for (let tries = 0; (c.n.gull ?? 0) < quota && tries < quota + 2; tries++) spawnGull(sim, c, ctx);
    }
    for (const a of sim.pools.gull) {
      if (!a.on) continue;
      const d = sim.boatDist(a.x, a.z);
      if ((d > R && a.st !== 'follow' && !a.home?.near) || d > R + 150) sim.kill(a);
    }
    // плотность уменьшили — лишние улетают из колоний (за кадром исчезают)
    for (const c of sim.habitats.colonies) {
      const quota = Math.round(c.size * sim.density);
      if ((c.n.gull ?? 0) <= quota) continue;
      const a = sim.pools.gull.find((g) => g.on && g.home === c && !sim.visible(g.x, g.y, g.z));
      if (a) sim.kill(a);
    }
  },

  think(sim, a, ctx) {
    const b = ctx.boat, d = sim.boatDist(a.x, a.z);
    if (a.st === 'perch' || a.st === 'raft' || a.st === 'paddle') {
      const thr = Math.min(G.startle.max, G.startle.base + G.startle.perSpeed * Math.abs(b.u));
      if (d < thr) {
        if (a.home) a.home.spooked = sim.time + 60;
        if (sim.fly > 0.5) { takeOff(sim, a); goRest(sim, a, range(sim, G.flee)); return 1; }
        if (a.st !== 'perch') { a.st = 'paddle'; a.t = 0; return 1; } // ночью отплывает
      }
      if (a.st === 'paddle' && a.t > 6) enterRaft(sim, a);
      if (sim.rng() < 0.4) a.yawT = sim.rand(-1.1, 1.1);
      if (a.t > a.until && sim.fly > 0.5 && a.st !== 'paddle') {
        takeOff(sim, a);
        if (sim.rng() < 0.6) { a.next = 'soar'; a.st = 'transit'; a.t = 0; } else goRest(sim, a, 30);
      }
      return sim.rand(0.4, 1.2);
    }
    if (a.st === 'soar') {
      if (sim.fly < 0.5) { goRest(sim, a, 30); return 1; }
      if (b.u > G.follow.minSpeed && !b.capsized && d < 300 && followers(sim) < (nearPort(sim, ctx) ? G.follow.maxPort : G.follow.max)
        && sim.rng() < G.follow.chance) { startFollow(sim, a); return 2; }
      if (a.t > a.until) goRest(sim, a, 30);
      return sim.rand(1, 3);
    }
    if (a.st === 'follow') {
      if (a.t > a.until || b.capsized || sim.fly < 0.5 || (b.u < 0.4 && a.t > 15)) {
        a.home ??= nearest(sim, a);
        if (a.home) { a.st = 'transit'; a.next = 'soar'; a.t = 0; } else sim.kill(a);
      }
      return 1;
    }
    return 1;
  },

  move(sim, a, dt, ctx) {
    const w = ctx.wind;
    switch (a.st) {
      case 'soar': {
        a.theta += a.dir * a.v / a.r * dt;
        const th = a.theta + a.dir * 0.35;
        sim.flyTo(a, a.cx + Math.cos(th) * a.r, a.h + 3 * Math.sin(a.theta * 0.6 + a.k * 6), a.cz + Math.sin(th) * a.r, G.soar, dt, G.turn);
        flapBursts(sim, a, dt);
        break;
      }
      case 'transit': {
        let tx, ty, tz;
        if (a.next === 'perch') { sim.perchPos(a.perch, P); [tx, ty, tz] = P; }
        else if (a.next === 'raft') { tx = a.tx; tz = a.tz; ty = 0; }
        else {
          const c = a.home;
          const th = Math.atan2(a.z - c.z, a.x - c.x);
          tx = c.x + Math.cos(th) * c.r; tz = c.z + Math.sin(th) * c.r; ty = c.h;
          if (Math.hypot(tx - a.x, tz - a.z) < 10) { enterSoar(sim, a, c); break; }
        }
        const dh = Math.hypot(tx - a.x, tz - a.z), d = Math.hypot(dh, ty - a.y);
        if (a.next !== 'soar' && d < 16) {
          // заход на посадку: тормозит, задирает крылья и выпускает лапы
          sim.flyTo(a, tx, ty, tz, Math.max(1.2, G.speed * d / 16), dt, G.turn * 2, false);
          if (d < 9) sim.setPose(a, 'flare', 5);
          if (d < 0.7 || (a.next === 'raft' && a.y < ty + 0.3 && dh < 1.5)) {
            if (a.next === 'perch') { enterPerch(sim, a, a.perch); a.x = tx; a.y = ty; a.z = tz; } else { enterRaft(sim, a); }
          }
        } else {
          sim.flyTo(a, tx, ty + clamp((d - 16) * 0.3, 0, 25), tz, G.speed, dt, G.turn);
          flapBursts(sim, a, dt);
        }
        break;
      }
      case 'perch': {
        sim.perchPos(a.perch, P);
        a.x = P[0]; a.y = P[1]; a.z = P[2];
        a.psi = turnTo(a.psi, w.dir, 0.8, dt);
        break;
      }
      case 'paddle': {
        const away = Math.atan2(a.x - ctx.boat.x, -(a.z - ctx.boat.z));
        a.psi = turnTo(a.psi, away, 1.5, dt);
        a.x += Math.sin(a.psi) * 0.7 * dt; a.z -= Math.cos(a.psi) * 0.7 * dt;
        a.y = sim.surface(a);
        break;
      }
      case 'raft': {
        // сносит ветром по чуть-чуть, клювом к ветру
        a.x -= Math.sin(w.dir) * 0.06 * dt; a.z += Math.cos(w.dir) * 0.06 * dt;
        a.psi = turnTo(a.psi, w.dir, 0.5, dt);
        a.y = sim.surface(a);
        break;
      }
      case 'follow': {
        const b = ctx.boat, fx = Math.sin(b.psi), fz = -Math.cos(b.psi);
        const tt = sim.time * 0.35 + a.k * 6;
        // на малом ходу закладывает «восьмёрки» за кормой, на ходу держится в следе
        const slow = b.u < 2;
        const side = a.side * (slow ? 10 : 4) * Math.sin(tt), along = slow ? 0.6 * a.r * Math.sin(2 * tt) : 2 * Math.sin(tt * 1.7);
        const back = a.r + along;
        const tx = b.x - fx * back - fz * side, tz = b.z - fz * back + fx * side, ty = b.y + a.h + 1.5 * Math.sin(tt * 1.3);
        const d = Math.hypot(tx - a.x, tz - a.z);
        sim.flyTo(a, tx, ty, tz, clamp(Math.abs(b.u) + d * 0.6, 5, 15), dt, G.turn * 1.5);
        flapBursts(sim, a, dt);
        break;
      }
      default: break;
    }
  },

  show(sim, ctx, kind) {
    if (kind !== 'scene' && kind !== 'gull') return;
    const b = ctx.boat, fx = Math.sin(b.psi), fz = -Math.cos(b.psi);
    const home = nearestTo(sim, b.x, b.z);
    const make = () => {
      let a = sim.spawn('gull');
      if (!a) { // пул полон — освобождаем самую дальнюю
        let far = null;
        for (const g of sim.pools.gull) if (g.on && (!far || sim.boatDist(g.x, g.z) > sim.boatDist(far.x, far.z))) far = g;
        if (far) sim.kill(far);
        a = sim.spawn('gull');
      }
      if (a) { a.grow = 1; if (home) sim.adopt(a, home); }
      return a;
    };
    for (let i = 0; i < 2; i++) {
      const a = make(); if (!a) return;
      a.x = b.x - fx * 12 + i * 3; a.z = b.z - fz * 12; a.y = b.y + 7; a.psi = b.psi; a.v = 8;
      startFollow(sim, a); sim.snapPose(a, 'fly');
    }
    for (let i = 0; i < 3; i++) {
      const a = make(); if (!a) return;
      const s = (i - 1) * 6;
      a.x = b.x + fx * (30 + i * 4) - fz * s; a.z = b.z + fz * (30 + i * 4) + fx * s;
      a.y = ctx.surface(a.x, a.z); a.psi = ctx.wind.dir; enterRaft(sim, a); sim.snapPose(a, 'swim');
    }
    for (let i = 0; i < 2; i++) {
      const a = make(); if (!a) return;
      enterSoar(sim, a, { x: b.x, z: b.z, r: 22, h: 14 });
      a.theta = i * Math.PI; a.x = b.x + Math.cos(a.theta) * 22; a.z = b.z + Math.sin(a.theta) * 22; a.y = 14;
      a.psi = a.theta + a.dir * Math.PI / 2 + Math.PI / 2; a.v = G.soar; a.until = 40; sim.snapPose(a, 'glide');
    }
  },
};

// редкие взмахи на планировании: 1–2 с машет, 3–8 с парит
function flapBursts(sim, a, dt) {
  a.flap -= dt;
  if (a.flap < -sim.rand(3, 8)) a.flap = sim.rand(1, 2);
  sim.setPose(a, a.flap > 0 || a.vy > 1.2 ? 'fly' : 'glide', 3);
}

const nearestTo = (sim, x, z) => {
  let best = null, bd = Infinity;
  for (const c of sim.habitats.colonies) { const d = Math.hypot(c.x - x, c.z - z); if (d < bd) { bd = d; best = c; } }
  return best;
};
function nearest(sim, a) {
  const c = nearestTo(sim, a.x, a.z);
  if (c) sim.adopt(a, c);
  return c;
}

export const BIRDS = { gull };
