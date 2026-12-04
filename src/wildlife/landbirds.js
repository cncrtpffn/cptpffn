import { SPECIES } from './species.js';
import { wrapPi, range, pick, turnTo } from './math.js';

// Сухопутные птицы (docs/changes/wildlife): ласточки и вороны. Живут только днём: в сумерках улетают на ночёвку
// к своему посёлку и пропадают, утром появляются снова (вне кадра).
//
// Ласточка: hawk — охотится над водой у посёлка (резкие повороты, рывки взмахов), часть вьётся у близкой лодки;
// guest — летит к лодке и садится на точку (BOAT_PERCHES), onboat — сидит (позиция — якорь лодки × точка),
// leave — улетает по ветру; roost — на ночёвку.
// Ворона: walk — ходит у воды (кивки, клюёт), perch — сидит на камне, hop — перелетает, roost — на ночёвку.

const P = [0, 0, 0];
const villages = (sim, quota) => sim.habitats.colonies.filter((c) => quota[c.type] && c.near);

// улететь на ночёвку: к колонии вверх, там пропасть (или пропасть сразу вне кадра)
function roost(sim, a, pose = 'fly') {
  if (a.perch && a.perch.by === a) a.perch.by = null;
  a.perch = null;
  a.st = 'roost'; a.t = 0;
  const c = a.home;
  a.tx = c ? c.x : a.x; a.tz = c ? c.z : a.z;
  if (a.v < 2) { a.v = 4; a.vy = 2; }
  sim.setPose(a, pose, 4);
}
function moveRoost(sim, a, dt, v, turn) {
  sim.flyTo(a, a.tx, sim.floor(a.x, a.z, a.psi) + 12, a.tz, v, dt, turn, true);
  if (Math.hypot(a.tx - a.x, a.tz - a.z) < 15 || (!sim.visible(a.x, a.y, a.z) && a.t > 3) || a.t > 40) sim.kill(a);
}

// ---- ласточка -------------------------------------------------------------------------------------------------
const W = SPECIES.swallow.beh;

// новая точка охоты: над водой у центра охоты (a.cx, a.cz) или вокруг близкой лодки
function hawkTarget(sim, a, ctx) {
  const b = ctx.boat;
  if (sim.boatDist(a.cx, a.cz) < W.boatNear + W.area && sim.rng() < W.boatShare) {
    const ang = sim.rng() * 6.28, r = sim.rand(6, 15);
    a.tx = b.x + Math.cos(ang) * r; a.tz = b.z + Math.sin(ang) * r; a.ty = sim.rand(1, 4);
  } else {
    // над водой не нашлось — к центру охоты (он на воде), а не на камень: иначе взмывает над ним
    let n = 0;
    for (; n < 4; n++) {
      const ang = sim.rng() * 6.28, r = sim.rand(0, W.area);
      a.tx = a.cx + Math.cos(ang) * r; a.tz = a.cz + Math.sin(ang) * r;
      if (sim.habitats.toLand(a.tx, a.tz) >= 15) break;
    }
    if (n === 4) { a.tx = a.cx; a.tz = a.cz; }
    a.ty = range(sim, W.low);
  }
  a.v = Math.max(a.v, range(sim, W.speed) * 0.8);
  a.flap = range(sim, W.retarget);
}

function spawnSwallow(sim, c, ctx) {
  const spot = c.rafts.length ? pick(sim, c.rafts) : null;
  if (!spot) return null;
  const x = spot.x + sim.rand(-10, 10), z = spot.z + sim.rand(-10, 10), y = range(sim, W.low);
  if (!sim.initial && sim.visible(x, y, z) && sim.boatDist(x, z) < 0.8 * sim.radius) return null;
  const a = sim.spawn('swallow');
  if (!a) return null;
  sim.adopt(a, c);
  a.x = x; a.y = y; a.z = z; a.cx = spot.x; a.cz = spot.z; a.psi = sim.rng() * 6.28; a.v = 8;
  a.st = 'hawk'; a.t = 0;
  hawkTarget(sim, a, ctx);
  sim.snapPose(a, 'fly');
  return a;
}

// можно ли гостю сидеть: лодка не опрокинута, крен небольшой, борт с точкой не у воды, ветер не сильный
function boatOk(sim, a, ctx) {
  const b = ctx.boat, G = W.guest;
  if (b.capsized || Math.abs(b.heel) > G.heelOff || ctx.wind.speed > G.wind) return false;
  if (a.perch) { sim.perchPos(a.perch, P); if (P[1] - ctx.surface(P[0], P[2]) < 0.3) return false; }
  return true;
}
function freeBoatPerch(sim) {
  const list = sim.habitats.boatPerches ?? [];
  for (let n = 0; n < 6 && list.length; n++) { const p = pick(sim, list); if (!p.by) return p; }
  return null;
}
// гость прилетает с наветра из-за кадра
function spawnGuest(sim, ctx) {
  const b = ctx.boat, p = freeBoatPerch(sim);
  if (!p) return null;
  const a = sim.spawn('swallow');
  if (!a) return null;
  for (const off of [0, 1.2, -1.2, Math.PI]) {
    const dir = ctx.wind.dir + off;
    a.x = b.x + Math.sin(dir) * 70; a.z = b.z - Math.cos(dir) * 70; a.y = 6;
    if (!sim.visible(a.x, a.y, a.z)) break;
  }
  a.grow = 1; a.psi = Math.atan2(b.x - a.x, -(b.z - a.z)); a.v = 9;
  a.st = 'guest'; a.t = 0; a.perch = p; p.by = a; a.until = range(sim, W.guest.stay);
  sim.snapPose(a, 'fly');
  return a;
}
function leaveBoat(sim, a, ctx) {
  if (a.perch && a.perch.by === a) a.perch.by = null;
  a.perch = null;
  a.st = 'leave'; a.t = 0; a.v = 3; a.vy = 2;
  const dir = ctx.wind.dir + Math.PI + sim.rand(-0.8, 0.8); // по ветру
  a.tx = a.x + Math.sin(dir) * 200; a.tz = a.z - Math.cos(dir) * 200;
  sim.emit('takeoff', 'swallow', a.x, a.y, a.z);
  sim.setPose(a, 'fly', 6);
}

const swallow = {
  populate(sim, ctx) {
    const R = sim.radius + sim.slack;
    if (sim.day > 0.6) {
      for (const c of villages(sim, W.quota)) {
        const quota = Math.round(W.quota[c.type] * sim.density);
        for (let tries = 0; (c.n.swallow ?? 0) < quota && tries < quota + 2; tries++) spawnSwallow(sim, c, ctx);
        sim.trim('swallow', c, quota);
      }
      // гость: в среднем раз в guest.every с, вдали от суши, на тихом ходу и без крена
      const b = ctx.boat, G = W.guest;
      if (sim.habitats.toLand(b.x, b.z) > G.land && b.u < G.maxSpeed && Math.abs(b.heel) < G.maxHeel && !b.capsized
        && !sim.pools.swallow.some((q) => q.on && (q.st === 'guest' || q.st === 'onboat')) && sim.rng() < 1 / G.every) spawnGuest(sim, ctx);
    }
    for (const a of sim.pools.swallow) {
      if (!a.on || a.st === 'guest' || a.st === 'onboat') continue;
      if (sim.boatDist(a.x, a.z) > R + 150 || (a.st === 'hawk' && !a.home?.near)) sim.kill(a);
    }
  },

  think(sim, a, ctx) {
    const b = ctx.boat;
    if (a.st === 'hawk') {
      if (sim.day < 0.4) roost(sim, a);
      return sim.rand(1, 2);
    }
    if (a.st === 'guest') {
      if (!boatOk(sim, a, ctx) || sim.day < 0.4 || a.t > 60) leaveBoat(sim, a, ctx); // не догнала за минуту — бросает
      return 0.5;
    }
    if (a.st === 'onboat') {
      // поворот (курс меняется быстрее 0.2 рад/с) — вероятно, улетит; резкое торможение (удар) — улетит
      const span = Math.max(0.1, sim.time - a.tx);
      const turning = Math.abs(wrapPi(b.psi - a.cx)) / span > 0.2, hit = (a.cz - b.u) / span > 2;
      a.cx = b.psi; a.cz = b.u; a.tx = sim.time;
      if (!boatOk(sim, a, ctx) || hit || (turning && sim.rng() < 0.5) || a.t > a.until || sim.day < 0.4) { leaveBoat(sim, a, ctx); return 1; }
      if (sim.rng() < 0.35) a.yawT = sim.rand(-1.4, 1.4);
      // перепархивает на другую точку
      if (sim.rng() < W.guest.hop) {
        const p = freeBoatPerch(sim);
        if (p) { a.perch.by = null; a.perch = p; p.by = a; a.st = 'guest'; a.next = ''; a.t = 0; a.v = 2; a.vy = 1.5; sim.setPose(a, 'fly', 8); }
      }
      return 0.5;
    }
    return 1;
  },

  move(sim, a, dt, ctx) {
    switch (a.st) {
      case 'hawk': {
        a.flap -= dt;
        if (a.flap <= 0 || Math.hypot(a.tx - a.x, a.tz - a.z) < 3) hawkTarget(sim, a, ctx);
        const over = sim.habitats.ground(a.x, a.z) > 0;
        sim.flyTo(a, a.tx, a.ty, a.tz, a.v, dt, W.turn, false);
        const f = over ? sim.floor(a.x, a.z, a.psi, 4, 0.5, 6) : 0.5;
        if (a.y < f) a.y += (f - a.y) * Math.min(1, dt * 6);
        // рывки взмахов и короткие планирования
        sim.setPose(a, Math.sin(sim.time * 3 + a.k * 20) > -0.3 ? 'fly' : 'glide', 8);
        break;
      }
      case 'guest': {
        sim.perchPos(a.perch, P);
        const d = Math.hypot(P[0] - a.x, P[1] - a.y, P[2] - a.z);
        if (d < 4) {
          // последние метры — прямо в точку, с торможением, и вместе с точкой: лодка идёт и кренится, по кругу не попасть
          if (a.next === 'near') { a.x += P[0] - a.tx; a.y += P[1] - a.ty; a.z += P[2] - a.tz; }
          a.next = 'near'; a.tx = P[0]; a.ty = P[1]; a.tz = P[2];
          const dx = P[0] - a.x, dy = P[1] - a.y, dz = P[2] - a.z, dn = Math.max(1e-4, Math.hypot(dx, dy, dz)), st = Math.min(dn, Math.max(1, dn * 1.6) * dt);
          a.x += dx / dn * st; a.y += dy / dn * st; a.z += dz / dn * st;
          const k = Math.min(1, dt * 5);
          a.psi = turnTo(a.psi, dn > 1 ? Math.atan2(dx, -dz) : ctx.boat.psi, 6, dt); a.pitch *= 1 - k; a.roll *= 1 - k; a.v = st / dt;
        } else {
          a.next = '';
          const v = d < 6 ? Math.max(1.5, d * 1.5) : 9 + ctx.boat.u;
          sim.flyTo(a, P[0], d < 8 ? P[1] : P[1] + 2, P[2], v, dt, W.turn * (d < 6 ? 2 : 1), false, d < 12);
        }
        if (d < 2) sim.setPose(a, 'flare', 10);
        if (Math.hypot(P[0] - a.x, P[1] - a.y, P[2] - a.z) < 0.12) {
          a.st = 'onboat'; a.t = 0; a.v = a.vy = a.pitch = a.roll = 0; a.cx = ctx.boat.psi; a.cz = ctx.boat.u; a.tx = sim.time;
          sim.setPose(a, 'perch', 10);
        }
        break;
      }
      case 'onboat': {
        sim.perchPos(a.perch, P); a.x = P[0]; a.y = P[1]; a.z = P[2];
        a.psi = ctx.boat.psi; // птица держится прямо и при крене
        break;
      }
      case 'leave':
        sim.flyTo(a, a.tx, 8, a.tz, 10, dt, W.turn, true);
        if (a.t > 4 && (!sim.visible(a.x, a.y, a.z) || sim.boatDist(a.x, a.z) > 150)) sim.kill(a);
        break;
      case 'roost': moveRoost(sim, a, dt, 10, W.turn); break;
      default: break;
    }
  },

  show(sim, ctx, kind) {
    if (kind !== 'swallow' && kind !== 'scene') return;
    if (sim.pools.swallow.some((q) => q.on && (q.st === 'guest' || q.st === 'onboat'))) return;
    if (!sim.pools.swallow.some((q) => !q.on)) for (const q of sim.pools.swallow) { if (q.on) { sim.kill(q); break; } }
    spawnGuest(sim, ctx);
  },
};

// ---- ворона ---------------------------------------------------------------------------------------------------
const K = SPECIES.crow.beh;
const groundPerches = (c) => c.perches.filter((p) => p.anchor < 0);

function crowLand(sim, a, p) {
  a.perch = p; p.by = a; a.cx = p.x; a.cz = p.z;
  a.v = a.vy = a.pitch = a.roll = 0; a.t = 0; a.until = range(sim, K.stay);
  // половина — ходит рядом, половина — сидит на камне
  if (sim.rng() < 0.5) { a.st = 'walk'; a.tx = a.x; a.tz = a.z; a.flap = 0; sim.setPose(a, 'perch', 6); } else { a.st = 'perch'; sim.setPose(a, 'perch', 6); }
}
function crowHop(sim, a, minD) {
  const c = a.home, list = c ? groundPerches(c) : [];
  let p = null;
  for (let n = 0; n < 8 && list.length; n++) {
    const q = pick(sim, list), d = Math.hypot(q.x - a.x, q.z - a.z);
    if (!q.by && d >= K.hop[0] && d <= K.hop[1] * 1.5 && sim.boatDist(q.x, q.z) >= minD) { p = q; break; }
  }
  // рядом подходящих нет — любая свободная подальше от лодки
  if (!p) for (const q of list) if (!q.by && q !== a.perch && sim.boatDist(q.x, q.z) >= minD) { p = q; break; }
  if (!p) { roost(sim, a); return; }
  if (a.perch && a.perch.by === a) a.perch.by = null;
  a.perch = p; p.by = a;
  a.st = 'hop'; a.t = 0; a.v = 3; a.vy = 2.5;
  sim.emit('takeoff', 'crow', a.x, a.y, a.z);
  sim.setPose(a, 'fly', 6);
}

function spawnCrow(sim, c, ctx) {
  const list = groundPerches(c), p = list.length ? pick(sim, list) : null;
  if (!p || p.by) return null;
  if (!sim.initial && sim.visible(p.x, p.y, p.z) && sim.boatDist(p.x, p.z) < 0.8 * sim.radius) return null;
  const a = sim.spawn('crow');
  if (!a) return null;
  sim.adopt(a, c);
  a.x = p.x; a.y = p.y; a.z = p.z; a.psi = sim.rng() * 6.28;
  crowLand(sim, a, p);
  sim.snapPose(a, 'perch');
  return a;
}

const crow = {
  populate(sim, ctx) {
    const R = sim.radius + sim.slack;
    if (sim.day > 0.6) {
      for (const c of villages(sim, K.quota)) {
        const quota = Math.round(K.quota[c.type] * sim.density);
        for (let tries = 0; (c.n.crow ?? 0) < quota && tries < quota + 2; tries++) spawnCrow(sim, c, ctx);
        sim.trim('crow', c, quota);
      }
    }
    for (const a of sim.pools.crow) {
      if (a.on && (sim.boatDist(a.x, a.z) > R + 150 || (!a.home?.near && sim.boatDist(a.x, a.z) > R))) sim.kill(a);
    }
  },

  think(sim, a) {
    const d = sim.boatDist(a.x, a.z);
    if (a.st === 'walk' || a.st === 'perch') {
      if (sim.day < 0.4) { roost(sim, a); return 1; }
      if (d < K.startle) { crowHop(sim, a, K.startle + 20); return 1; }
      if (a.t > a.until) { crowHop(sim, a, K.startle); return 1; }
      if (a.st === 'walk') {
        // шаг в сторону или постоять и клюнуть
        if (sim.rng() < 0.6) { const ang = sim.rng() * 6.28, r = sim.rand(0.5, 3); a.tx = a.cx + Math.cos(ang) * r; a.tz = a.cz + Math.sin(ang) * r; }
        a.yawT = 0; a.flap = sim.rng() < 0.4 ? 1.2 : 0; // клюёт
      } else if (sim.rng() < 0.4) a.yawT = sim.rand(-1, 1);
      return sim.rand(1, 2.5);
    }
    if (a.st === 'hop') {
      if (sim.day < 0.4) roost(sim, a);
      else if (a.t > 30 && a.perch) { sim.perchPos(a.perch, P); a.x = P[0]; a.y = P[1]; a.z = P[2]; crowLand(sim, a, a.perch); } // застряла — села
    }
    return 1;
  },

  move(sim, a, dt, ctx) {
    switch (a.st) {
      case 'walk': {
        const dx = a.tx - a.x, dz = a.tz - a.z, d = Math.hypot(dx, dz);
        if (d > 0.1 && sim.habitats.ground(a.tx, a.tz) > 0.1) {
          a.psi = turnTo(a.psi, Math.atan2(dx, -dz), 4, dt);
          a.x += Math.sin(a.psi) * K.walk * dt; a.z -= Math.cos(a.psi) * K.walk * dt;
          sim.setPose(a, 'walk', 6);
        } else sim.setPose(a, 'perch', 6);
        a.y = sim.habitats.ground(a.x, a.z);
        // клюёт: голова вниз
        if (a.flap > 0) { a.flap -= dt; a.pose.look += (-0.7 - a.pose.look) * Math.min(1, dt * 8); }
        break;
      }
      case 'perch':
        sim.perchPos(a.perch, P); a.x = P[0]; a.y = P[1]; a.z = P[2];
        break;
      case 'hop': {
        sim.perchPos(a.perch, P);
        const d = Math.hypot(P[0] - a.x, P[2] - a.z), dd = Math.hypot(d, P[1] - a.y);
        if (d < 12) {
          sim.flyTo(a, P[0], P[1], P[2], Math.max(1.5, K.speed * dd / 12), dt, K.turn * 2.5, false);
          if (dd < 4) sim.setPose(a, 'flare', 6);
          if (dd < 0.4) { a.x = P[0]; a.y = P[1]; a.z = P[2]; crowLand(sim, a, a.perch); }
        } else {
          sim.flyTo(a, P[0], Math.max(P[1], sim.floor(a.x, a.z, a.psi, 4, 2)) + 2, P[2], K.speed, dt, K.turn, true);
          sim.setPose(a, a.t % 3 < 2.2 ? 'fly' : 'glide', 4);
        }
        break;
      }
      case 'roost': moveRoost(sim, a, dt, K.speed, K.turn); break;
      default: break;
    }
  },
};

export const LANDBIRDS = { swallow, crow };
