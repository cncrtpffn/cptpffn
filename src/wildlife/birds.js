import { SPECIES } from './species.js';
import { clamp, wrapPi, range, pick, turnTo } from './math.js';
import { boilingNear, claim, release } from './fish.js';

// Поведение птиц (docs/changes/wildlife). У вида: populate (раз в секунду — кого добавить и убрать вокруг лодки),
// think (решения, раз в 0.25–3 с; возвращает паузу до следующего), move (каждый кадр), show (отладочная сцена).
// Числа — в species.js (beh). Без boids: у каждой птицы своя орбита, точка или место за кормой.

const P = [0, 0, 0];

// Вода под птицей: события land (села), lift (взлетела с воды), patter (шаг разбега), dive — брызги в сцене; кольца.
// села на воду: всплеск, кольцо и второе, поменьше, вслед; юз — скорость skid гасится в move
function splashDown(sim, a) {
  const sy = sim.surface(a);
  sim.emit('land', a.sp, a.x, sy, a.z);
  sim.addRing(a.x, a.z, 1); sim.addRing(a.x, a.z, 0.6, 0.3);
}
// взлёт с воды: всплеск, кольцо и разбег (patter в move); B — beh вида: run — сколько секунд, step — шаг шлепков
function liftOff(sim, a, B) {
  sim.emit('lift', a.sp, a.x, a.y, a.z);
  sim.addRing(a.x, a.z, 0.9);
  a.patter = B.run; a.patterT = B.step;
}
// разбег: бежит по воде, понемногу поднимаясь (лапы у воды, к концу — на 0.6 м), шлепок каждые B.step с
function patter(sim, a, dt, B) {
  if (a.patter <= 0) return;
  const sy = sim.surface(a), top = sy + 0.1 + 0.5 * (1 - a.patter / B.run);
  if (a.y > top) { a.y = top; a.vy = Math.min(a.vy, 0.4); }
  a.patter -= dt; a.patterT -= dt;
  if (a.patterT <= 0) { a.patterT += B.step; sim.emit('patter', a.sp, a.x, sy, a.z); sim.addRing(a.x, a.z, 0.45); }
}
// юз после посадки на воду: скорость a.v гаснет за ~0.6 с
function skid(a, dt) {
  if (a.v <= 0.05) return;
  a.x += Math.sin(a.psi) * a.v * dt; a.z -= Math.cos(a.psi) * a.v * dt;
  a.v = Math.max(0, a.v - 3 * dt);
}

// ---- чайка ----------------------------------------------------------------------------------------------------
// Состояния: soar — парит кругами над колонией (редкие взмахи), transit — летит к цели (next: perch | raft | soar),
// perch — сидит на камне, причале или буе лицом к ветру, raft — сидит на воде, paddle — ночью отплывает от лодки,
// follow — идёт за кормой лодки, feed — кормится над кипением косяка: круги и нырки к воде.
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

function enterRaft(sim, a, skidV = 0) {
  a.st = 'raft'; a.t = 0; a.until = range(sim, G.stay.raft); a.v = skidV; a.vy = 0; a.pitch = 0; a.roll = 0;
  sim.setPose(a, 'swim', 5);
}

// свободная точка посадки колонии не ближе minD к лодке
function freePerch(sim, c, minD) {
  if (!c) return null;
  for (let n = 0; n < 6 && c.perches.length; n++) {
    const p = pick(sim, c.perches);
    if (!p.by && sim.boatDist(p.x, p.z) >= minD) return p;
  }
  return null;
}
function raftSpot(sim, c, minD, out) {
  if (!c) return null;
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
  else if (raftSpot(sim, c, 0, P)) { a.tx = P[0]; a.tz = P[2]; a.next = 'raft'; } // ночью — на воду у колонии, хоть и близко к лодке
  else if (sim.habitats.toLand(a.x, a.z) >= 10) { a.tx = a.x; a.tz = a.z; a.next = 'raft'; } // или на воду под собой
  else { sim.kill(a); return; }
  a.st = 'transit'; a.t = 0;
  sim.setPose(a, 'fly', 4);
}

function takeOff(sim, a) {
  if (a.perch && a.perch.by === a) a.perch.by = null;
  if (a.st === 'raft' || a.st === 'paddle') liftOff(sim, a, G);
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

function startFeed(sim, a, school) {
  if (a.perch && a.perch.by === a) a.perch.by = null;
  a.perch = null;
  claim(a, school);
  a.st = 'feed'; a.t = 0; a.sub = 0; a.r = range(sim, G.feed.r); a.h = range(sim, G.feed.up); a.dive = range(sim, G.feed.dive);
  a.dir = a.k < 0.5 ? 1 : -1; a.theta = Math.atan2(a.z - school.z, a.x - school.x);
  sim.setPose(a, 'fly', 4);
}
// днём чайка замечает кипение в see м и летит кормиться
function tryFeed(sim, a) {
  if (sim.fly < 0.5) return false;
  const s = boilingNear(sim, a.x, a.z, G.feed.see, 'gull');
  if (!s) return false;
  if (a.st === 'perch' || a.st === 'raft') takeOff(sim, a);
  startFeed(sim, a, s);
  return true;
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
    for (const c of sim.habitats.colonies) sim.trim('gull', c, Math.round(c.size * sim.density));
  },

  think(sim, a, ctx) {
    const b = ctx.boat, d = sim.boatDist(a.x, a.z);
    if (a.st === 'perch' || a.st === 'raft' || a.st === 'paddle') {
      const thr = Math.min(G.startle.max, G.startle.base + G.startle.perSpeed * Math.abs(b.u));
      if (a.st !== 'paddle' && sim.rng() < 0.3 && tryFeed(sim, a)) return 1;
      if (d < thr) {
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
      if (tryFeed(sim, a)) return 1;
      if (b.u > G.follow.minSpeed && !b.capsized && d < 300 && followers(sim) < (nearPort(sim, ctx) ? G.follow.maxPort : G.follow.max)
        && sim.rng() < G.follow.chance) { startFollow(sim, a); return 2; }
      if (a.t > a.until) goRest(sim, a, 30);
      return sim.rand(1, 3);
    }
    if (a.st === 'feed') {
      if (!a.school || a.school.st !== 'boil' || !a.school.on || sim.fly < 0.5 || a.t > 120) { release(a); goRest(sim, a, 30); }
      return 1;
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
          if (!c) { sim.kill(a); break; }
          const th = Math.atan2(a.z - c.z, a.x - c.x);
          tx = c.x + Math.cos(th) * c.r; tz = c.z + Math.sin(th) * c.r; ty = c.h;
          if (Math.hypot(tx - a.x, tz - a.z) < 10) { enterSoar(sim, a, c); break; }
        }
        const dh = Math.hypot(tx - a.x, tz - a.z), d = Math.hypot(dh, ty - a.y);
        if (a.next === 'perch' && d < 2.5) {
          sim.setPose(a, 'flare', 5);
          if (sim.homeIn(a, tx, ty, tz, dt)) { enterPerch(sim, a, a.perch); a.x = tx; a.y = ty; a.z = tz; }
        } else if (a.next !== 'soar' && d < 16) {
          // заход на посадку: тормозит, задирает крылья и выпускает лапы
          sim.flyTo(a, tx, ty, tz, Math.max(1.2, G.speed * d / 16), dt, G.turn * 2, false);
          if (d < 9) sim.setPose(a, 'flare', 5);
          if (a.next === 'raft' && a.y < ty + 0.3 && dh < 1.5) { splashDown(sim, a); enterRaft(sim, a, Math.min(a.v, 2)); }
        } else {
          // над самой целью (у склона) — снижается, не глядя на землю впереди
          sim.flyTo(a, tx, ty + clamp((d - 16) * 0.3, 0, 25), tz, G.speed, dt, G.turn, dh < 20 ? 'below' : true);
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
        // после посадки — юз; сносит ветром по чуть-чуть, клювом к ветру
        skid(a, dt);
        if (sim.habitats.toLand(a.x, a.z) > 8) { a.x -= Math.sin(w.dir) * 0.06 * dt; a.z += Math.cos(w.dir) * 0.06 * dt; }
        a.psi = turnTo(a.psi, w.dir, 0.5, dt);
        a.y = sim.surface(a);
        break;
      }
      case 'feed': {
        const sc = a.school;
        if (!sc) break;
        if (a.sub === 1) {
          // нырок к воде: крылья подняты и сложены наполовину, у воды — всплеск
          const sy = sim.surface(a);
          sim.flyTo(a, a.tx, sy, a.tz, 12, dt, G.turn * 3, false);
          sim.setPose(a, 'plunge', 8);
          if (a.y < sy + 0.35) {
            a.y = sy + 0.35; a.sub = 2; a.vy = 3;
            sim.emit('splash', 'gull', a.x, sy, a.z); sim.addRing(a.x, a.z, 1.2); sim.addRing(a.x, a.z, 0.7, 0.3);
          }
          break;
        }
        if (a.sub === 2 && a.y > a.h - 1) a.sub = 0;
        a.theta += a.dir * 7 / a.r * dt;
        const th = a.theta + a.dir * 0.5;
        const far = Math.hypot(sc.x - a.x, sc.z - a.z) > a.r + 25;
        sim.flyTo(a, sc.x + Math.cos(th) * a.r, far ? Math.max(a.h, a.y) : a.h + 1.5 * Math.sin(a.theta), sc.z + Math.sin(th) * a.r, far ? G.speed * 1.2 : 7, dt, G.turn * (far ? 1 : 2.5), a.sub === 0);
        sim.setPose(a, a.sub === 2 || a.vy > 0.8 ? 'fly' : 'glide', 4);
        a.dive -= dt;
        if (a.sub === 0 && a.dive <= 0 && !far) {
          a.sub = 1; a.dive = range(sim, G.feed.dive);
          a.tx = sc.x + sim.rand(-4, 4); a.tz = sc.z + sim.rand(-4, 4);
        }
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
    // разбег по воде после взлёта — поверх полёта (держит лапы у воды)
    if (a.on) patter(sim, a, dt, G);
  },

  show(sim, ctx, kind) {
    if (kind !== 'scene' && kind !== 'gull') return;
    const b = ctx.boat, fx = Math.sin(b.psi), fz = -Math.cos(b.psi);
    const home = nearestTo(sim, b.x, b.z);
    const make = () => {
      const a = sim.spawnOrEvict('gull');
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

// ---- баклан ---------------------------------------------------------------------------------------------------
// Состояния: perch — сидит на камне или буе (после нырков сушит раскрытые крылья), transit — низко и прямо летит
// (next: perch | swim), swim — плывёт низко в воде, under — под водой (не виден), выныривает в 10–30 м.
// У кипения ныряет циклами. На воде от лодки ныряет или взлетает, с камня — улетает.
const C = SPECIES.cormorant.beh;
const roosts = (sim) => sim.habitats.colonies.filter((c) => C.quota[c.type]);

function cormPerch(sim, a, p) {
  a.st = 'perch'; a.t = 0; a.perch = p; p.by = a; a.v = a.vy = a.pitch = a.roll = 0;
  a.until = range(sim, C.stay.perch);
  // мокрый после воды — сушит крылья
  a.sub = a.sub === 1 ? 1 : 0;
  sim.setPose(a, a.sub ? 'dry' : 'perch', 3);
  if (a.sub) a.dive = range(sim, C.dry);
}
function cormSwim(sim, a, skidV = 0) {
  a.st = 'swim'; a.t = 0; a.until = range(sim, C.stay.swim); a.dive = range(sim, C.diveEvery);
  a.v = skidV; a.vy = 0; a.pitch = 0; a.roll = 0; a.hidden = false;
  sim.setPose(a, 'swim', 5);
}
function cormDive(sim, a) {
  a.st = 'under'; a.t = 0; a.hidden = true; a.sub = 1;
  a.until = range(sim, a.school ? C.underBoil : C.under);
  sim.emit('dive', 'cormorant', a.x, a.y, a.z); sim.addRing(a.x, a.z, 0.9); sim.addRing(a.x, a.z, 0.55, 0.35);
}
function cormFly(sim, a, next, x, z, perch = null) {
  if (a.perch && a.perch.by === a) a.perch.by = null;
  a.perch = perch; if (perch) perch.by = a;
  const fromWater = a.st === 'swim';
  a.st = 'transit'; a.next = next; a.tx = x; a.tz = z; a.t = 0; a.hidden = false;
  if (a.v < 3) {
    // с воды — разбег по воде, на нём набирает скорость
    if (fromWater) { liftOff(sim, a, C); a.v = 3; a.vy = 0.3; } else { a.v = 5; a.vy = 1.5; }
    sim.emit('takeoff', 'cormorant', a.x, a.y, a.z);
  }
  sim.setPose(a, 'fly', 5);
}
// домой на камень (свободная точка колонии) или, если некуда, — на воду у колонии
function cormHome(sim, a, minD = 25) {
  const c = a.home;
  const p = c && freePerch(sim, c, minD);
  if (p) { sim.perchPos(p, P); cormFly(sim, a, 'perch', P[0], P[2], p); return; }
  if (c && raftSpot(sim, c, minD, P)) { cormFly(sim, a, 'swim', P[0], P[2]); return; }
  sim.kill(a);
}
function cormFish(sim, a) {
  const s = sim.fly > 0.5 && boilingNear(sim, a.x, a.z, C.see, 'cormorant');
  if (!s) return false;
  claim(a, s);
  cormFly(sim, a, 'swim', s.x + sim.rand(-5, 5), s.z + sim.rand(-5, 5));
  return true;
}

function spawnCorm(sim, c, ctx) {
  const night = sim.fly < 0.5, onRock = night || sim.rng() < 0.65;
  const p = onRock ? freePerch(sim, c, 40) : null;
  if (!p && !raftSpot(sim, c, 40, P)) return null;
  let x, y, z;
  if (p) { sim.perchPos(p, P); [x, y, z] = P; } else { x = P[0]; z = P[2]; y = 0; }
  if (!sim.initial && sim.visible(x, y, z) && sim.boatDist(x, z) < 0.8 * sim.radius) return null;
  const a = sim.spawn('cormorant');
  if (!a) return null;
  sim.adopt(a, c);
  a.x = x; a.y = y; a.z = z; a.psi = ctx.wind.dir + sim.rand(-0.5, 0.5);
  if (p) {
    a.sub = !night && sim.rng() < 0.35 ? 1 : 0;
    cormPerch(sim, a, p); sim.snapPose(a, a.sub ? 'dry' : 'perch');
  } else if (!sim.initial) { cormSwim(sim, a); cormDive(sim, a); a.until = sim.rand(1, 6); } // всплывёт
  else { cormSwim(sim, a); sim.snapPose(a, 'swim'); a.y = ctx.surface(x, z); }
  return a;
}

const cormorant = {
  populate(sim, ctx) {
    const R = sim.radius + sim.slack;
    for (const c of roosts(sim)) {
      if (!c.near) continue;
      const quota = Math.round(C.quota[c.type] * sim.density);
      for (let tries = 0; (c.n.cormorant ?? 0) < quota && tries < quota + 2; tries++) spawnCorm(sim, c, ctx);
      sim.trim('cormorant', c, quota);
    }
    for (const a of sim.pools.cormorant) {
      if (a.on && (sim.boatDist(a.x, a.z) > R + 150 || (!a.home?.near && sim.boatDist(a.x, a.z) > R))) sim.kill(a);
    }
  },

  think(sim, a, ctx) {
    const d = sim.boatDist(a.x, a.z);
    switch (a.st) {
      case 'perch': {
        if (d < C.startle.perch && sim.fly > 0.5) {
          if (raftSpot(sim, a.home, range(sim, C.flee), P)) cormFly(sim, a, 'swim', P[0], P[2]); else cormHome(sim, a, 60);
          return 1;
        }
        if (a.sub && a.t > a.dive) { a.sub = 0; sim.setPose(a, 'perch', 2); }
        if (sim.rng() < 0.3) a.yawT = sim.rand(-1, 1);
        if (sim.fly > 0.5 && sim.day > 0.6) {
          if (sim.rng() < 0.3 && cormFish(sim, a)) return 1;
          if (a.t > a.until && raftSpot(sim, a.home, 30, P)) cormFly(sim, a, 'swim', P[0], P[2]);
        }
        return sim.rand(0.5, 1.5);
      }
      case 'swim': {
        if (d < C.startle.swim) {
          if (sim.rng() < 0.6 || sim.fly < 0.5) cormDive(sim, a);
          else { const away = Math.atan2(a.x - ctx.boat.x, -(a.z - ctx.boat.z)), f = range(sim, C.flee); cormFly(sim, a, 'swim', a.x + Math.sin(away) * f, a.z - Math.cos(away) * f); }
          return 1;
        }
        if (a.school && (a.school.st !== 'boil' || !a.school.on)) release(a);
        if (!a.school && sim.rng() < 0.3) cormFish(sim, a);
        // вечером — на камни; днём после рыбалки — сушиться
        if ((sim.day < 0.6 || a.t > a.until) && !a.school && sim.fly > 0.5) { cormHome(sim, a); return 1; }
        return sim.rand(0.5, 1.5);
      }
      case 'under': {
        if (a.t > a.until) {
          // выныривает в 10–30 м — там, где вода (у кипения — рядом с косяком)
          for (let n = 0; n < 6; n++) {
            const ang = sim.rng() * 6.28, r = range(sim, C.surface);
            const cx = a.school ? a.school.x : a.x, cz = a.school ? a.school.z : a.z;
            const x = cx + Math.cos(ang) * (a.school ? r * 0.4 : r), z = cz + Math.sin(ang) * (a.school ? r * 0.4 : r);
            if (sim.habitats.toLand(x, z) >= 4 && Math.hypot(x - ctx.boat.x, z - ctx.boat.z) > 10) { a.x = x; a.z = z; break; }
          }
          a.y = ctx.surface(a.x, a.z); a.psi = sim.rng() * 6.28;
          cormSwim(sim, a); sim.snapPose(a, 'swim'); a.grow = Math.min(a.grow, 0.6);
          if (a.school) a.dive = sim.rand(2, 5);
          sim.emit('surface', 'cormorant', a.x, a.y, a.z); sim.addRing(a.x, a.z, 0.6);
        }
        return 0.5;
      }
      default: return 1;
    }
  },

  move(sim, a, dt, ctx) {
    switch (a.st) {
      case 'perch':
        sim.perchPos(a.perch, P); a.x = P[0]; a.y = P[1]; a.z = P[2];
        a.psi = turnTo(a.psi, ctx.wind.dir, 0.6, dt);
        break;
      case 'swim':
        skid(a, dt);
        a.x += Math.sin(a.psi) * 0.4 * dt; a.z -= Math.cos(a.psi) * 0.4 * dt;
        if (sim.habitats.toLand(a.x, a.z) < 3) a.psi = wrapPi(a.psi + 2 * dt);
        a.y = sim.surface(a);
        a.dive -= dt;
        if (a.dive <= 0 && sim.fly > 0.3) cormDive(sim, a);
        break;
      case 'transit': {
        let tx = a.tx, tz = a.tz, ty;
        if (a.next === 'perch') { sim.perchPos(a.perch, P); [tx, ty, tz] = P; } else ty = 0;
        const dh = Math.hypot(tx - a.x, tz - a.z), d = Math.hypot(dh, ty - a.y);
        // низко над водой, над сушей — выше земли; на воду садится «юзом»
        const low = sim.habitats.ground(a.x, a.z) > 0 ? sim.floor(a.x, a.z, a.psi) : 1.5 + a.k * 1.5;
        if (a.next === 'perch' && d < 2.5) {
          sim.setPose(a, 'flare', 6);
          if (sim.homeIn(a, tx, ty, tz, dt)) { a.x = tx; a.y = ty; a.z = tz; cormPerch(sim, a, a.perch); }
        } else if (d < 14) {
          sim.flyTo(a, tx, ty, tz, Math.max(2, C.speed * d / 14), dt, C.turn * 2.5, false);
          if (d < 6) sim.setPose(a, 'flare', 6);
          if (a.next === 'swim' && dh < 2 && a.y < ty + 0.5) { splashDown(sim, a); cormSwim(sim, a, Math.min(a.v, 2.5)); }
        } else {
          sim.flyTo(a, tx, Math.max(ty, low), tz, C.speed, dt, C.turn, dh < 20 ? 'below' : true);
          sim.setPose(a, 'fly', 4);
        }
        patter(sim, a, dt, C);
        break;
      }
      default: break;
    }
  },

  show(sim, ctx, kind) {
    if (kind !== 'cormorant') return;
    const b = ctx.boat, a = sim.spawn('cormorant') ?? null;
    if (!a) return;
    a.grow = 1; const home = nearestTo(sim, b.x, b.z); if (home) sim.adopt(a, home);
    a.x = b.x + Math.sin(b.psi) * 30; a.z = b.z - Math.cos(b.psi) * 30; a.y = ctx.surface(a.x, a.z);
    cormSwim(sim, a); sim.snapPose(a, 'swim');
  },
};

export const BIRDS = { gull, cormorant };
