import { SPECIES } from './species.js';
import { wrapPi, clamp, range } from './math.js';
import { boilingNear, claim, release } from './fish.js';

// Тюлень (docs/changes/wildlife). Состояния:
//   haul — лежит на лежбище «бананом», поднимает голову и смотрит на лодку; slide — сползает в воду;
//   swim — плывёт, голова над водой; bottle — висит «поплавком»; under — под водой (не виден);
//   return — плывёт к лежбищу и выползает на своё место; curious — подплывает к медленной лодке и смотрит,
//   ныряет и выныривает с другой стороны; hunt — ныряет у кипящего косяка.
// Днём больше лежит, ночью больше в воде. Уплывает от лежбища до roam м — так встречается и в открытом море.

const S = SPECIES.seal.beh;
const headingTo = (a, x, z) => Math.atan2(x - a.x, -(z - a.z));
const inWater = (sim, x, z, sy) => sim.habitats.ground(x, z) < sy - 0.25;

function lookAtBoat(a, b) { a.yawT = clamp(wrapPi(headingTo(a, b.x, b.z) - a.psi), -1.1, 1.1); }

function startSwim(sim, a) {
  a.st = 'swim'; a.t = 0; a.hidden = false; a.v = S.swim; a.pitch = 0;
  a.until = range(sim, S.stay.swim); a.dive = range(sim, S.diveEvery);
  sim.setPose(a, 'swim', 3);
}
// под воду: всплеск и кольцо; until — сколько пробудет внизу
function dive(sim, a, until, then = 'swim') {
  if (a.perch && a.perch.by === a) a.perch.by = null;
  a.perch = null;
  a.st = 'under'; a.t = 0; a.hidden = true; a.until = until; a.next = then; a.pitch = 0;
  sim.emit('dive', 'seal', a.x, a.y, a.z); sim.addRing(a.x, a.z, 1.3); sim.addRing(a.x, a.z, 0.8, 0.35);
}
function startHaul(sim, a, spot) {
  a.st = 'haul'; a.t = 0; a.perch = spot; spot.by = a; a.hidden = false;
  a.x = spot.x; a.y = spot.y; a.z = spot.z; a.psi = spot.psi + sim.rand(-0.25, 0.25); a.pitch = spot.tilt ?? 0;
  a.until = range(sim, S.stay.haul);
  sim.setPose(a, sim.rng() < 0.5 ? 'haul' : 'lie', 2);
}
function startSlide(sim, a, fast) {
  a.st = 'slide'; a.t = 0; a.sub = fast ? 1 : 0;
  if (a.perch) { a.psi = a.perch.psi; if (a.perch.by === a) a.perch.by = null; }
  a.perch = null;
  sim.setPose(a, 'crawl', 5);
}
const freeSpot = (h) => h?.spots.find((p) => !p.by) ?? null;
const curiousNow = (sim) => sim.pools.seal.reduce((n, q) => n + (q.on && (q.st === 'curious' || q.next === 'curious') ? 1 : 0), 0);

// всплыть в точке (x, z) — если там вода, иначе рядом с текущей
function surfaceAt(sim, a, x, z, ctx) {
  if (sim.habitats.toLand(x, z) >= 6) { a.x = x; a.z = z; }
  a.y = ctx.surface(a.x, a.z); a.sy = a.y; a.surfAge = 0; a.hidden = false;
  sim.emit('surface', 'seal', a.x, a.y, a.z); sim.addRing(a.x, a.z, 1);
}

function spawnSeal(sim, h, ctx) {
  const haul = sim.rng() < 0.3 + 0.5 * sim.day;
  const spot = haul ? freeSpot(h) : null;
  let x, z;
  if (spot) {
    if (!sim.initial && sim.visible(spot.x, spot.y, spot.z) && sim.boatDist(spot.x, spot.z) < 0.8 * sim.radius) return null;
  } else {
    // в воде: до 300 м от лежбища, внутри кольца, не у самого берега
    let ok = false;
    for (let n = 0; n < 8 && !ok; n++) {
      const ang = sim.rng() * 6.28, r = sim.rand(20, 300);
      x = h.x + Math.cos(ang) * r; z = h.z + Math.sin(ang) * r;
      ok = sim.habitats.toLand(x, z) >= 12 && sim.boatDist(x, z) < sim.radius && sim.boatDist(x, z) > 30
        && (sim.initial || !sim.visible(x, 0, z) || sim.boatDist(x, z) > 0.8 * sim.radius);
    }
    if (!ok) return null;
  }
  const a = sim.spawn('seal');
  if (!a) return null;
  sim.adopt(a, h);
  const v = sim.rand(0.75, 1.1);
  a.tint[0] = v; a.tint[1] = v; a.tint[2] = v * sim.rand(0.94, 1.02);
  a.size = sim.rand(0.85, 1.12);
  if (spot) { startHaul(sim, a, spot); sim.snapPose(a, a.target === SPECIES.seal.poses.haul ? 'haul' : 'lie'); return a; }
  a.x = x; a.z = z; a.psi = sim.rng() * 6.28;
  if (sim.initial) { a.y = ctx.surface(x, z); startSwim(sim, a); sim.snapPose(a, 'swim'); }
  else { a.y = 0; a.st = 'under'; a.t = 0; a.hidden = true; a.until = sim.rand(1, 6); a.next = 'swim'; } // всплывёт — без всплеска нырка
  return a;
}

export const seal = {
  populate(sim, ctx) {
    const R = sim.radius + sim.slack;
    for (const h of sim.habitats.haulouts ?? []) {
      const d = sim.boatDist(h.x, h.z);
      h.near = d < R + 300;
      if (!h.near) continue;
      const quota = Math.round(S.quota[h.type] * sim.density);
      for (let tries = 0; (h.n.seal ?? 0) < quota && tries < quota + 2; tries++) spawnSeal(sim, h, ctx);
      sim.trim('seal', h, quota);
    }
    for (const a of sim.pools.seal) {
      if (a.on && (sim.boatDist(a.x, a.z) > R + 150 || (!a.home?.near && sim.boatDist(a.x, a.z) > R))) sim.kill(a);
    }
  },

  think(sim, a, ctx) {
    const b = ctx.boat, d = sim.boatDist(a.x, a.z), fastBoat = b.u > S.fastBoat;
    switch (a.st) {
      case 'haul': {
        if (d < S.alert) { lookAtBoat(a, b); sim.setPose(a, 'haul', 3); } else if (sim.rng() < 0.25) {
          a.yawT = sim.rand(-0.6, 0.6); sim.setPose(a, sim.rng() < 0.4 ? 'haul' : 'lie', 1.5);
        }
        if (d < (fastBoat ? S.startleFast : S.startle)) { startSlide(sim, a, true); return 0.5; }
        // ночью и после долгого лежания — в воду
        if (a.t > a.until * (sim.day < 0.4 ? 0.3 : 1)) startSlide(sim, a, false);
        return sim.rand(0.6, 1.4);
      }
      case 'swim':
      case 'bottle': {
        if (a.school && (!a.school.on || a.school.st !== 'boil')) release(a);
        if (a.wary > sim.time && d < 25) { dive(sim, a, range(sim, S.dive)); return 1; }
        // охота у кипения
        if (!a.school && sim.fly > 0.3) {
          const s = boilingNear(sim, a.x, a.z, S.hunt.see, 'seal');
          if (s) { claim(a, s); a.st = 'hunt'; a.t = 0; sim.setPose(a, 'swim', 3); return 1; }
        }
        // любопытство: медленная лодка рядом
        const C = S.curious;
        if (d < C.dist && b.u < C.maxSpeed && !(a.wary > sim.time) && curiousNow(sim) < C.max && sim.rng() < C.chance * 0.3) {
          a.sub = Math.round(range(sim, C.loops));
          dive(sim, a, sim.rand(2, 5), 'curious');
          return 1;
        }
        if (a.st === 'bottle') { if (a.t > a.until) startSwim(sim, a); else lookAtBoat(a, b); return 1; }
        if (d < S.alert) lookAtBoat(a, b); else if (sim.rng() < 0.3) a.yawT = sim.rand(-0.5, 0.5);
        if (sim.rng() < 0.04) { a.st = 'bottle'; a.t = 0; a.until = range(sim, S.stay.bottle); a.v = 0; sim.setPose(a, 'bottle', 2); return 1; }
        // днём после плавания — на лежбище
        if (sim.day > 0.6 && a.t > a.until) {
          const spot = freeSpot(a.home);
          if (spot) { a.st = 'return'; a.t = 0; a.perch = spot; spot.by = a; a.tx = spot.x + Math.sin(spot.psi) * 8; a.tz = spot.z - Math.cos(spot.psi) * 8; }
        }
        return sim.rand(0.8, 1.6);
      }
      case 'return': {
        // лодка близко или не доплыл за 3 минуты (остров на пути) — ныряет и всплывает где-то ещё
        if (d < S.startle || a.t > 180) { if (a.perch?.by === a) a.perch.by = null; a.perch = null; dive(sim, a, range(sim, S.dive)); }
        return 1;
      }
      case 'curious': {
        const C = S.curious;
        lookAtBoat(a, b);
        if (fastBoat) { a.wary = sim.time + C.wary; dive(sim, a, range(sim, S.dive)); return 1; }
        if (d < C.tooClose && b.u > 1) { dive(sim, a, sim.rand(3, 6), 'curious'); return 1; }
        // насмотрелся — нырнёт и вынырнет с другой стороны; петли кончились — уплывает
        if (a.t > a.until) {
          if (--a.sub > 0) dive(sim, a, sim.rand(4, 9), 'curious');
          else { a.wary = sim.time + C.wary; dive(sim, a, range(sim, S.dive)); }
        }
        return 0.5;
      }
      case 'hunt': {
        const s = a.school;
        if (!s || !s.on || s.st !== 'boil') { release(a); startSwim(sim, a); return 1; }
        if (Math.hypot(s.x - a.x, s.z - a.z) < 8) dive(sim, a, range(sim, S.hunt.under), 'hunt');
        return 0.5;
      }
      case 'under': {
        if (a.t < a.until) return 0.5;
        const next = a.next;
        if (next === 'curious') {
          // вынырнуть в 12–20 м от лодки, с другой стороны от прошлого раза
          a.side = a.side > 0 ? -1 : 1;
          const ang = b.psi + a.side * sim.rand(0.9, 2.2), r = range(sim, S.curious.appear);
          surfaceAt(sim, a, b.x + Math.sin(ang) * r, b.z - Math.cos(ang) * r, ctx);
          a.st = 'curious'; a.t = 0; a.until = range(sim, S.curious.look); a.v = 0;
          lookAtBoat(a, b); a.psi = headingTo(a, b.x, b.z);
          sim.setPose(a, 'swim', 4); sim.snapPose(a, 'swim');
          return 0.5;
        }
        if (next === 'hunt' && a.school?.on && a.school.st === 'boil') {
          const ang = sim.rng() * 6.28, r = sim.rand(2, 8);
          surfaceAt(sim, a, a.school.x + Math.cos(ang) * r, a.school.z + Math.sin(ang) * r, ctx);
          a.st = 'hunt'; a.t = 0; sim.snapPose(a, 'swim');
          return 0.5;
        }
        if (a.school) release(a);
        // всплыть в 30–80 м в воде, ближе к своему лежбищу, если далеко ушёл
        const h = a.home, far = h && Math.hypot(a.x - h.x, a.z - h.z) > S.roam;
        const base = far ? headingTo(a, h.x, h.z) : sim.rng() * 6.28;
        for (let n = 0; n < 6; n++) {
          const ang = base + (n ? sim.rand(-1.2, 1.2) : 0), r = sim.rand(30, 80);
          const x = a.x + Math.sin(ang) * r, z = a.z - Math.cos(ang) * r;
          if (sim.habitats.toLand(x, z) >= 10 && sim.boatDist(x, z) > 15) { a.x = x; a.z = z; break; }
        }
        surfaceAt(sim, a, a.x, a.z, ctx);
        a.psi = base; startSwim(sim, a); sim.snapPose(a, 'swim');
        return 1;
      }
      default: return 1;
    }
  },

  move(sim, a, dt, ctx) {
    const b = ctx.boat;
    switch (a.st) {
      case 'haul': break;
      case 'slide': {
        // ползком к воде по направлению лежбища; в воде — всплеск, испуганный сразу ныряет
        const v = a.sub ? 1.4 : 0.7;
        a.x += Math.sin(a.psi) * v * dt; a.z -= Math.cos(a.psi) * v * dt;
        const sy = sim.surface(a), g = sim.habitats.ground(a.x, a.z);
        a.y = Math.max(g, sy - 0.1);
        a.pitch *= Math.max(0, 1 - dt * 2);
        if (inWater(sim, a.x, a.z, sy) || a.t > 12) {
          a.y = sy;
          sim.emit('splash', 'seal', a.x, sy, a.z);
          if (a.sub) dive(sim, a, range(sim, S.dive)); else startSwim(sim, a);
        }
        break;
      }
      case 'swim': case 'hunt': case 'return': case 'curious': case 'bottle': {
        let want = a.psi, v = a.st === 'bottle' ? 0 : S.swim;
        if (a.st === 'hunt' && a.school) { want = headingTo(a, a.school.x, a.school.z); v = S.fast; }
        if (a.st === 'return') {
          const dx = a.tx - a.x, dz = a.tz - a.z;
          want = headingTo(a, a.tx, a.tz);
          if (Math.hypot(dx, dz) < 2) {
            // у лежбища — выползает на место
            a.st = 'climb'; a.t = 0; a.psi = wrapPi(a.perch.psi + Math.PI); sim.setPose(a, 'crawl', 4);
            break;
          }
        }
        if (a.st === 'curious') {
          const d = sim.boatDist(a.x, a.z), [n0, n1] = S.curious.near;
          want = headingTo(a, b.x, b.z);
          v = d > n1 ? 0.9 : d < n0 ? -0.4 : 0;
        }
        if (a.st === 'swim') {
          if (sim.rng() < dt * 0.2) a.yawT = sim.rand(-0.5, 0.5);
          if (a.home && Math.hypot(a.x - a.home.x, a.z - a.home.z) > S.roam) want = headingTo(a, a.home.x, a.home.z);
          else want = a.psi + Math.sin(sim.time * 0.13 + a.k * 40) * 0.25;
        }
        // берег впереди — отворачивает
        const nearSpot = a.st === 'return' && Math.hypot(a.tx - a.x, a.tz - a.z) < 15;
        if (v > 0 && !nearSpot && sim.habitats.toLand(a.x + Math.sin(a.psi) * 6, a.z - Math.cos(a.psi) * 6) < 3) want = a.psi + 1.5;
        a.psi = wrapPi(a.psi + clamp(wrapPi(want - a.psi), -0.8 * dt, 0.8 * dt));
        a.v += (v - a.v) * Math.min(1, dt);
        a.x += Math.sin(a.psi) * a.v * dt; a.z -= Math.cos(a.psi) * a.v * dt;
        a.y = sim.surface(a);
        if (a.st === 'swim') { a.dive -= dt; if (a.dive <= 0) dive(sim, a, range(sim, S.dive) * (sim.day > 0.5 ? 0.6 : 1)); }
        break;
      }
      case 'climb': {
        // выползает к месту лежбища (задом наперёд не бывает — разворот в конце)
        const p = a.perch, dx = p.x - a.x, dz = p.z - a.z, d = Math.hypot(dx, dz);
        a.psi = Math.atan2(dx, -dz);
        const st = Math.min(d, 0.6 * dt);
        if (d > 1e-3) { a.x += dx / d * st; a.z += dz / d * st; }
        a.y = Math.max(sim.habitats.ground(a.x, a.z), sim.surface(a) - 0.1);
        if (d < 0.1 || a.t > 25) startHaul(sim, a, p);
        else if (sim.boatDist(a.x, a.z) < S.startle) { if (p.by === a) p.by = null; a.perch = null; dive(sim, a, range(sim, S.dive)); }
        break;
      }
      default: break;
    }
  },

  // отладка: любопытный тюлень выныривает у лодки
  show(sim, ctx, kind) {
    if (kind !== 'seal' && kind !== 'scene') return;
    const b = ctx.boat, a = sim.spawnOrEvict('seal');
    if (!a) return;
    let home = null, bd = Infinity;
    for (const h of sim.habitats.haulouts ?? []) { const d = Math.hypot(h.x - b.x, h.z - b.z); if (d < bd) { bd = d; home = h; } }
    if (home) sim.adopt(a, home);
    a.grow = 1; a.x = b.x; a.z = b.z; a.sub = 3;
    a.st = 'under'; a.t = 0; a.hidden = true; a.until = 0.1; a.next = 'curious';
  },
};
