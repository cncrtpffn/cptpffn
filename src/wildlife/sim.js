import { SPECIES } from './species.js';
import { writePose } from './pose.js';
import { composePose, mulberry32, smoothstep, clamp, wrapPi, turnTo } from './math.js';
import { BIRDS } from './birds.js';
import { LANDBIRDS } from './landbirds.js';
import { fish, release } from './fish.js';
import { seal } from './seals.js';
import { SCHOOL } from './species.js';

// Ядро живности (docs/changes/wildlife): пулы особей, активация вокруг лодки, решения и движение, запись поз прямо
// в массивы InstancedMesh. Без three и DOM; случайность — только из сида.
//
//   const sim = createWildlifeSim({ habitats, caps, radius, seed });
//   sim.bind(sp, { matrix, pose, look, color });   // массивы InstancedMesh вида sp (матрицы 16, позы 4, цвета 3)
//   sim.update(dt, ctx);                           // dt = 0 — пауза: ничего не меняется
//   sim.bind('ring', { matrix, mark });          // метки на воде: кольца, за ними пятна ряби косяков (mark — по 2:
//                                                  // прозрачность и вид, 0 — кольцо, 1 — рябь); высоту даёт шейдер воды
//   sim.count[sp] — сколько особей записано подряд с 0; sim.events — всплески, взлёты, крики за кадр; sim.stats
//
// ctx (один объект, сцена обновляет поля каждый кадр):
//   boat { x, y, z, psi, u, heel, capsized }, wind { dir (откуда), speed }, sunElev (рад),
//   cam { x, y, z, fx, fy, fz } (позиция и направление взгляда), anchors (Float32Array матриц 4×4: 0 — лодка, n + 1 — буй n),
//   surface(x, z) — высота воды, ground(x, z) — высота суши, seaH — значимая высота волны (гасит кольца).
// Особь — объект с одинаковыми полями (см. agent()); состояние st и его логика — в модуле вида (birds.js, landbirds.js, seals.js, fish.js).

const DEG = Math.PI / 180;
const POSE_KEYS = ['hz', 'amp', 'raise', 'crawl', 'fold', 'legs', 'bend', 'look', 'pitch', 'y'];
const BEHAVIORS = { ...BIRDS, ...LANDBIRDS, seal, fish };
const NOT_AGENTS = new Set(['ring', 'school']);
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function agent(sp) {
  return {
    sp, on: false, st: '', t: 0, think: 0, x: 0, y: 0, z: 0, psi: 0, pitch: 0, roll: 0, v: 0, vy: 0,
    phase: 0, yaw: 0, yawT: 0, pose: Object.fromEntries(POSE_KEYS.map((k) => [k, 0])), target: null, rate: 3,
    grow: 1, size: 1, tint: [1, 1, 1], k: 0, home: null, perch: null, tx: 0, ty: 0, tz: 0,
    cx: 0, cz: 0, r: 20, h: 15, dir: 1, theta: 0, until: 0, flap: 0, side: 0, surfAge: 0, sy: 0, next: '',
    vx: 0, vz: 0, hidden: false, school: null, sub: 0, dive: 0, wary: 0, patter: 0, patterT: 0,
  };
}

// Предел плотности: выше него ни одно место не наберёт больше особей — упрётся в пул вида. Для вида — пул, делённый
// на самую большую квоту одного места на этой карте; берём наибольший по видам (рыба — косяками, не квотами).
export function densityLimit(habitats, caps) {
  const place = {
    gull: habitats.colonies.map((c) => c.size),
    cormorant: habitats.colonies.map((c) => SPECIES.cormorant.beh.quota[c.type] ?? 0),
    swallow: habitats.colonies.map((c) => SPECIES.swallow.beh.quota[c.type] ?? 0),
    crow: habitats.colonies.map((c) => SPECIES.crow.beh.quota[c.type] ?? 0),
    seal: (habitats.haulouts ?? []).map((h) => SPECIES.seal.beh.quota[h.type] ?? 0),
  };
  let lim = 1;
  for (const sp in place) {
    const q = Math.max(0, ...place[sp]);
    if (q && caps[sp]) lim = Math.max(lim, caps[sp] / q);
  }
  return Math.ceil(lim * 10) / 10;
}

export function createWildlifeSim({ habitats, caps, radius = 350, seed = 1, density = 1 }) {
  const rng = mulberry32(seed >>> 0 || 1);
  const pools = {}, bound = {}, count = {};
  for (const sp in caps) { if (NOT_AGENTS.has(sp)) continue; pools[sp] = Array.from({ length: caps[sp] }, () => agent(sp)); count[sp] = 0; }
  // кольца на воде (от рыбы, нырков) и косяки — не особи: свои пулы
  const rings = Array.from({ length: caps.ring ?? 0 }, () => ({ on: false, x: 0, z: 0, t: 0, life: 1, size: 1, grow: 0.7 }));
  count.ring = 0;
  const schools = Array.from({ length: caps.school ?? 0 }, () => fish.newSchool());
  const events = { n: 0, list: Array.from({ length: 64 }, () => ({ type: '', sp: '', x: 0, y: 0, z: 0 })) };
  const stats = { ms: 0, active: 0, thinks: 0 };
  let popTimer = 0, budget = 0;

  const sim = {
    habitats, pools, count, events, stats, radius, density, rng, schools, ringFade: 1,
    time: 0, initial: true, day: 1, fly: 1, dusk: 0, ctx: null, slack: 60,
    rand: (a, b) => a + (b - a) * rng(),
    emit(type, sp, x, y, z) {
      if (events.n >= events.list.length) return;
      const e = events.list[events.n++];
      e.type = type; e.sp = sp; e.x = x; e.y = y; e.z = z;
    },
    // приписать особь к месту (колонии): счётчик по видам в home.n
    adopt(a, home) { a.home = home; home.n[a.sp] = (home.n[a.sp] ?? 0) + 1; },
    // свободная особь вида sp (null — пул полон); сразу на месте, если это первое заполнение, иначе «вырастает»
    spawn(sp) {
      const a = pools[sp].find((p) => !p.on);
      if (!a) return null;
      a.on = true; a.st = ''; a.t = 0; a.hidden = false; a.school = null; a.sub = 0; a.wary = 0; a.next = ''; a.vx = a.vz = 0; a.patter = 0; a.think = rng() * 0.5; a.grow = sim.initial ? 1 : 0;
      a.k = rng(); a.size = 0.92 + 0.16 * rng(); a.phase = rng() * 6.28; a.yaw = a.yawT = 0;
      a.home = null; a.perch = null; a.v = 0; a.vy = 0; a.pitch = a.roll = 0; a.flap = 0; a.surfAge = 0;
      a.tint[0] = a.tint[1] = a.tint[2] = 1;
      return a;
    },
    // для отладочных сцен: пул полон — освобождаем самую дальнюю особь
    spawnOrEvict(sp) {
      let a = sim.spawn(sp);
      if (a) return a;
      let far = null;
      for (const q of pools[sp]) if (q.on && (!far || sim.boatDist(q.x, q.z) > sim.boatDist(far.x, far.z))) far = q;
      if (far) sim.kill(far);
      return sim.spawn(sp);
    },
    // плотность уменьшили — лишняя особь места home уходит (только вне кадра)
    trim(sp, home, quota) {
      if ((home.n[sp] ?? 0) <= quota) return;
      const a = pools[sp].find((q) => q.on && q.home === home && !sim.visible(q.x, q.y, q.z));
      if (a) sim.kill(a);
    },
    kill(a) {
      if (a.perch && a.perch.by === a) a.perch.by = null;
      if (a.home?.n) a.home.n[a.sp]--;
      if (a.school) release(a);
      a.on = false; a.perch = null; a.home = null;
    },
    // кольцо на воде: size — множитель радиуса, delay — через сколько секунд появится; гаснет при волне (ringFade).
    // Высоты нет: кольцо лежит на волне, его смещает шейдер воды (water.surface)
    addRing(x, z, size = 1, delay = 0) {
      if (sim.ringFade <= 0.01) return;
      const r = rings.find((q) => !q.on);
      if (!r) return;
      r.on = true; r.x = x; r.z = z; r.t = -delay; r.size = size;
      r.life = sim.rand(SCHOOL.ring.life[0], SCHOOL.ring.life[1]); r.grow = sim.rand(SCHOOL.ring.grow[0], SCHOOL.ring.grow[1]);
    },
    setPose(a, name, rate = 3) { a.target = SPECIES[a.sp].poses[name]; a.rate = rate; },
    snapPose(a, name) {
      const p = SPECIES[a.sp].poses[name];
      a.target = p; for (const k of POSE_KEYS) a.pose[k] = p[k] ?? 0;
    },
    // позиция точки посадки (с якорем — по его матрице) в out = [x, y, z]
    perchPos(p, out) {
      if (p.anchor < 0) { out[0] = p.x; out[1] = p.y; out[2] = p.z; return out; }
      const m = sim.ctx.anchors, o = p.anchor * 16;
      out[0] = m[o] * p.lx + m[o + 4] * p.ly + m[o + 8] * p.lz + m[o + 12];
      out[1] = m[o + 1] * p.lx + m[o + 5] * p.ly + m[o + 9] * p.lz + m[o + 13];
      out[2] = m[o + 2] * p.lx + m[o + 6] * p.ly + m[o + 10] * p.lz + m[o + 14];
      return out;
    },
    // видно ли точку камере (грубо: конус взгляда, до 450 м)
    visible(x, y, z) {
      const c = sim.ctx.cam, dx = x - c.x, dy = y - c.y, dz = z - c.z, d = Math.hypot(dx, dy, dz);
      return d < 450 && (dx * c.fx + dy * c.fy + dz * c.fz) > 0.55 * d;
    },
    boatDist(x, z) { const b = sim.ctx.boat; return Math.hypot(x - b.x, z - b.z); },
    // нижний предел полёта: над сушей — земля под птицей и в ahead м впереди + land, над водой sea (у вида может быть свой)
    floor(x, z, psi, land = 8, sea = 1.5, ahead = 20) {
      const g = Math.max(habitats.ground(x, z), habitats.ground(x + Math.sin(psi) * ahead, z - Math.cos(psi) * ahead));
      return g > 0 ? g + land : sea;
    },
    // высота воды под особью: рядом с лодкой каждый кадр, дальше — раз в 3 кадра (бюджет heightAt)
    surface(a) {
      if (a.surfAge-- <= 0) { a.sy = sim.ctx.surface(a.x, a.z); a.surfAge = sim.boatDist(a.x, a.z) < 150 ? 0 : 2; }
      return a.sy ?? 0;
    },
    // Полёт к точке: поворот с ограниченной скоростью и креном, набор высоты, уход от рангоута и камеры.
    // floorOn — держаться выше земли (на заходе на посадку выключается; 'below' — только над землёй под собой, без
    // взгляда вперёд: над самой целью у склона); toBoat — садится на лодку (рангоут не обходит)
    flyTo(a, tx, ty, tz, v, dt, turn, floorOn = true, toBoat = false) {
      const want = Math.atan2(tx - a.x, -(tz - a.z));
      const w = clamp(wrapPi(want - a.psi) * 1.6, -turn, turn);
      a.psi = wrapPi(a.psi + w * dt);
      a.roll += (clamp(Math.atan(v * w / 9.8), -0.75, 0.75) - a.roll) * Math.min(1, dt * 4);
      a.v += (v - a.v) * Math.min(1, dt * 1.5);
      a.x += Math.sin(a.psi) * a.v * dt; a.z -= Math.cos(a.psi) * a.v * dt;
      const vy = clamp((ty - a.y) * 0.9, -3.5, 3);
      a.vy += (vy - a.vy) * Math.min(1, dt * 3);
      a.y += a.vy * dt;
      a.pitch += (Math.atan2(a.vy, Math.max(2, a.v)) * 0.7 - a.pitch) * Math.min(1, dt * 4);
      if (floorOn) {
        const f = floorOn === 'below' ? sim.floor(a.x, a.z, a.psi, 2, 1.5, 0) : sim.floor(a.x, a.z, a.psi);
        if (a.y < f) a.y += (f - a.y) * Math.min(1, dt * 6);
      }
      if (!toBoat) sim.avoid(a, sim.ctx.boat.x, sim.ctx.boat.y + 4.5, sim.ctx.boat.z, 6);
      sim.avoid(a, sim.ctx.cam.x, sim.ctx.cam.y, sim.ctx.cam.z, 6);
    },
    // последние метры посадки — прямо в точку с торможением: по кругу на малой скорости в неё не попасть
    // (радиус разворота больше порога посадки). true — на месте
    homeIn(a, tx, ty, tz, dt) {
      const dx = tx - a.x, dy = ty - a.y, dz = tz - a.z, d = Math.hypot(dx, dy, dz);
      const st = Math.min(d, Math.max(1, d * 1.6) * dt);
      if (d > 1e-4) { a.x += dx / d * st; a.y += dy / d * st; a.z += dz / d * st; }
      if (Math.hypot(dx, dz) > 0.3) a.psi = turnTo(a.psi, Math.atan2(dx, -dz), 6, dt);
      const k = Math.min(1, dt * 5);
      a.pitch *= 1 - k; a.roll *= 1 - k; a.v = st / Math.max(dt, 1e-4); a.vy = 0;
      return d - st < 0.05;
    },
    avoid(a, x, y, z, r) {
      const dx = a.x - x, dy = a.y - y, dz = a.z - z, d = Math.hypot(dx, dy, dz);
      if (d < r && d > 1e-3) { const k = (r - d) / d; a.x += dx * k; a.y += dy * k; a.z += dz * k; }
    },
  };

  function blend(a, dt) {
    const p = a.target;
    if (!p) return;
    const k = 1 - Math.exp(-dt * a.rate);
    for (const key of POSE_KEYS) a.pose[key] += ((p[key] ?? 0) - a.pose[key]) * k;
  }

  function write() {
    let active = 0;
    for (const sp in pools) {
      const b = bound[sp], s = SPECIES[sp];
      if (!b) continue;
      let n = 0;
      for (const a of pools[sp]) {
        if (!a.on || a.hidden) continue;
        writePose(s.kind, a.pose, a.phase, a.yaw, b.pose, b.look, n);
        const g = a.grow < 1 ? a.grow * a.grow * (3 - 2 * a.grow) : 1;
        composePose(b.matrix, n * 16, a.x, a.y + a.pose.y * s.scale * a.size, a.z, a.psi, a.pitch + a.pose.pitch, a.roll, s.scale * a.size * g);
        if (b.color) { b.color[n * 3] = a.tint[0]; b.color[n * 3 + 1] = a.tint[1]; b.color[n * 3 + 2] = a.tint[2]; }
        n++;
      }
      count[sp] = n; active += n;
    }
    stats.active = active;
    const b = bound.ring;
    let n = 0;
    if (b) {
      for (const r of rings) {
        if (!r.on || r.t < 0) continue;
        const rad = (SCHOOL.ring.r0 + r.grow * r.t) * r.size, k = r.t / r.life;
        composePose(b.matrix, n * 16, r.x, 0, r.z, 0, 0, 0, rad);
        b.mark[n * 2] = (1 - k) * (1 - 0.5 * k) * 0.9 * sim.ringFade; b.mark[n * 2 + 1] = 0;
        n++;
      }
      // рябь над косяком у поверхности
      for (const s of schools) {
        if (!s.on || s.rip * sim.ringFade < 0.01) continue;
        composePose(b.matrix, n * 16, s.x, 0, s.z, 0, 0, 0, SCHOOL.ripple.r);
        b.mark[n * 2] = s.rip * sim.ringFade; b.mark[n * 2 + 1] = 1;
        n++;
      }
    }
    count.ring = n;
  }

  function update(dt, ctx) {
    sim.ctx = ctx;
    events.n = 0;
    if (!(dt > 0)) { stats.ms = 0; return; }
    const t0 = now();
    dt = Math.min(dt, 0.1);
    sim.time += dt;
    const e = ctx.sunElev / DEG;
    sim.day = smoothstep(-6, 2, e); sim.fly = smoothstep(-5, -1, e); sim.dusk = Math.exp(-(((e - 4) / 8) ** 2));
    popTimer -= dt;
    if (sim.initial || popTimer <= 0) {
      popTimer = 1;
      const R = sim.radius + sim.slack;
      for (const c of habitats.colonies) c.near = Math.hypot(c.x - ctx.boat.x, c.z - ctx.boat.z) < R;
      for (const sp in pools) BEHAVIORS[sp]?.populate(sim, ctx);
    }
    sim.ringFade = 1 - smoothstep(SCHOOL.ring.seaFade[0], SCHOOL.ring.seaFade[1], ctx.seaH ?? 0);
    for (const r of rings) {
      if (!r.on) continue;
      r.t += dt;
      if (r.t > r.life) r.on = false;
    }
    for (const sp in pools) BEHAVIORS[sp]?.tick?.(sim, dt, ctx);
    budget = 24; stats.thinks = 0;
    for (const sp in pools) {
      const B = BEHAVIORS[sp];
      if (!B) continue;
      for (const a of pools[sp]) {
        if (!a.on) continue;
        a.t += dt;
        a.think -= dt;
        if (a.think <= 0 && budget > 0) { budget--; stats.thinks++; a.think = B.think(sim, a, ctx); }
        if (!a.on) continue;
        B.move(sim, a, dt, ctx);
        blend(a, dt);
        a.phase = (a.phase + 2 * Math.PI * a.pose.hz * dt) % (2 * Math.PI * 64);
        if (a.grow < 1) a.grow = Math.min(1, a.grow + dt / 1.2);
        a.yaw += (a.yawT - a.yaw) * Math.min(1, dt * 5);
      }
    }
    sim.initial = false;
    write();
    stats.ms = now() - t0;
  }

  return {
    sim, pools, count, events, stats, update, write,
    bind(sp, arrays) { bound[sp] = arrays; },
    set density(v) { sim.density = v; }, get density() { return sim.density; },
    // отладочные сцены у лодки: kind — 'scene' (что есть у видов), имя вида или сцены
    show(kind) { for (const sp in pools) BEHAVIORS[sp]?.show?.(sim, sim.ctx, kind); },
    // всё заново (лодку перенесли): особи исчезают, на следующем кадре места заполняются сразу
    reset() {
      for (const sp in pools) for (const a of pools[sp]) if (a.on) sim.kill(a);
      for (const c of habitats.colonies) c.n = {};
      for (const c of habitats.colonies) for (const p of c.perches) p.by = null;
      for (const p of habitats.buoyPerches) p.by = null;
      for (const p of habitats.boatPerches ?? []) p.by = null;
      for (const h of habitats.haulouts ?? []) { h.n = {}; for (const p of h.spots) p.by = null; }
      for (const r of rings) r.on = false;
      for (const s of schools) s.on = false;
      sim.initial = true;
    },
  };
}
