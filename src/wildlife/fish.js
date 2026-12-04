import { SCHOOL } from './species.js';
import { range } from './math.js';

// Косяки мелкой рыбы и прыгающие рыбки (docs/changes/wildlife). Сам косяк не рисуется (вода непрозрачная): он
// невидимо бродит, потом «кипит» у поверхности — выпрыгивают рыбки (особи вида fish), расходятся кольца, вода над
// косяком рябит (rip — сила пятна ряби, разгорается ещё до кипения), — и рассыпается от лодки, от толпы хищников или
// со временем. Кипение — приманка: хищники занимают места (slots).


function school() {
  return { on: false, st: '', t: 0, until: 0, x: 0, z: 0, tx: 0, tz: 0, taken: { gull: 0, cormorant: 0, seal: 0 }, crowdT: 0, jumpAcc: 0, ringAcc: 0, rip: 0 };
}

// кипящий косяк в пределах range от (x, z) со свободным местом для вида sp (или null)
export function boilingNear(sim, x, z, dist, sp) {
  let best = null, bd = dist;
  for (const s of sim.schools) {
    if (!s.on || s.st !== 'boil' || s.taken[sp] >= SCHOOL.slots[sp]) continue;
    const d = Math.hypot(s.x - x, s.z - z);
    if (d < bd) { bd = d; best = s; }
  }
  return best;
}
export function claim(a, s) { a.school = s; s.taken[a.sp]++; }
export function release(a) { const s = a.school; if (s && s.taken[a.sp] > 0) s.taken[a.sp]--; a.school = null; }

function startBoil(sim, s) { s.st = 'boil'; s.t = 0; s.until = range(sim, SCHOOL.boil) * (1 + 0.5 * sim.dusk); s.crowdT = 0; }
function startRoam(sim, s, first = false) {
  s.st = 'roam'; s.t = 0;
  // в сумерках кипит чаще
  s.until = range(sim, SCHOOL.roam) * (1 - 0.5 * sim.dusk) * (first ? sim.rng() : 1);
  s.tx = s.x; s.tz = s.z;
}
// рассыпался: уходит на 60–150 м в сторону, где вода глубже у берега
function scatter(sim, s) {
  sim.emit('scatter', 'school', s.x, 0, s.z);
  for (let n = 0; n < 8; n++) {
    const a = sim.rng() * 6.28, d = range(sim, SCHOOL.move);
    const x = s.x + Math.cos(a) * d, z = s.z + Math.sin(a) * d;
    if (sim.habitats.toLand(x, z) >= 30) { startRoam(sim, s); s.tx = x; s.tz = z; return; }
  }
  startRoam(sim, s);
}

// кольца от рыбы у поверхности, накопленные в ringAcc
function rings(sim, s) {
  for (; s.ringAcc >= 1; s.ringAcc--) {
    const ang = sim.rng() * 6.28, r = sim.rand(0, 6);
    sim.addRing(s.x + Math.cos(ang) * r, s.z + Math.sin(ang) * r, sim.rand(0.6, 1.2));
  }
}

function jump(sim, s, ctx) {
  const a = sim.spawn('fish');
  if (!a) return;
  const ang = sim.rng() * 6.28, r = sim.rand(0, 5), dir = sim.rng() * 6.28, hv = sim.rand(0.8, 2);
  a.x = s.x + Math.cos(ang) * r; a.z = s.z + Math.sin(ang) * r;
  a.sy = ctx.surface(a.x, a.z); a.y = a.sy - 0.12;
  a.vx = Math.sin(dir) * hv; a.vz = -Math.cos(dir) * hv; a.vy = sim.rand(2.3, 3.8);
  a.psi = dir; a.grow = 1; a.st = 'jump';
  a.size = sim.rand(0.75, 1.1);
  sim.snapPose(a, 'jump');
  sim.emit('splash', 'fish', a.x, a.sy, a.z);
  sim.addRing(a.x, a.z, 0.7);
}

export const fish = {
  // раз в кадр: косяки вокруг лодки и их кипение
  tick(sim, dt, ctx) {
    const R = sim.radius + sim.slack, b = ctx.boat;
    for (const s of sim.schools) {
      if (!s.on || Math.hypot(s.x - b.x, s.z - b.z) <= R + 100) continue;
      // пул косяков переиспользуется — хищники отпускают его сейчас, а не когда-нибудь потом
      for (const sp in sim.pools) for (const a of sim.pools[sp]) if (a.school === s) release(a);
      s.on = false;
    }
    sim.schoolTimer = (sim.schoolTimer ?? 0) - dt;
    if (sim.initial || sim.schoolTimer <= 0) {
      sim.schoolTimer = 2;
      const free = sim.schools.find((s) => !s.on);
      const spots = sim.habitats.schoolSpots;
      if (free && spots.length) {
        for (let n = 0; n < 6; n++) {
          const p = spots[Math.floor(sim.rng() * spots.length)], d = Math.hypot(p.x - b.x, p.z - b.z);
          if (d < sim.radius && d > 60) {
            free.on = true; free.x = p.x; free.z = p.z; free.rip = 0; free.taken.gull = free.taken.cormorant = free.taken.seal = 0;
            startRoam(sim, free, true);
            break;
          }
        }
      }
    }
    const RP = SCHOOL.ripple;
    for (const s of sim.schools) {
      if (!s.on) continue;
      s.t += dt;
      // рябь: рыба поднимается перед кипением, у поверхности — полная, рассыпалась — гаснет вслед за косяком
      const rising = s.st === 'roam' && s.until - s.t < RP.rise;
      s.rip += ((s.st === 'boil' ? 1 : rising ? RP.riseK : 0) - s.rip) * (1 - Math.exp(-dt / RP.tau));
      if (s.st === 'roam') {
        const dx = s.tx - s.x, dz = s.tz - s.z, d = Math.hypot(dx, dz);
        if (d > 1) { s.x += dx / d * 0.6 * dt; s.z += dz / d * 0.6 * dt; }
        if (rising) { s.ringAcc += dt * range(sim, SCHOOL.rings) * RP.riseRings; rings(sim, s); }
        if (s.t > s.until) startBoil(sim, s);
        continue;
      }
      // кипение
      const crowd = s.taken.gull + s.taken.cormorant + s.taken.seal;
      s.crowdT = crowd > SCHOOL.crowd ? s.crowdT + dt : 0;
      if (s.t > s.until || Math.hypot(s.x - b.x, s.z - b.z) < SCHOOL.scare || s.crowdT > SCHOOL.crowdTime) { scatter(sim, s); continue; }
      s.jumpAcc += dt * range(sim, SCHOOL.jumps);
      s.ringAcc += dt * range(sim, SCHOOL.rings);
      for (; s.jumpAcc >= 1; s.jumpAcc--) jump(sim, s, ctx);
      rings(sim, s);
    }
  },
  populate() {},
  think() { return 10; },
  // рыбка в прыжке: по баллистике, нос по скорости; ушла под воду — всплеск, кольцо, пропала
  move(sim, a, dt) {
    a.vy -= 9.8 * dt;
    a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt;
    a.pitch = Math.atan2(a.vy, Math.hypot(a.vx, a.vz));
    if (a.vy < 0 && a.y < a.sy - 0.15) {
      sim.emit('splash', 'fish', a.x, a.sy, a.z);
      sim.addRing(a.x, a.z, 0.8);
      sim.kill(a);
    }
  },
  // отладка: косяк закипает впереди лодки в 45 м
  show(sim, ctx, kind) {
    if (kind !== 'scene' && kind !== 'school') return;
    const b = ctx.boat, s = sim.schools.find((q) => !q.on) ?? sim.schools[0];
    if (!s) return;
    if (s.on) for (const sp in sim.pools) for (const a of sim.pools[sp]) if (a.school === s) release(a);
    s.taken.gull = s.taken.cormorant = s.taken.seal = 0;
    s.on = true; s.rip = 0; s.x = b.x + Math.sin(b.psi) * 45; s.z = b.z - Math.cos(b.psi) * 45;
    startBoil(sim, s);
  },
  newSchool: school,
};
