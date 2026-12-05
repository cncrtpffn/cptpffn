import { mulberry32 } from '../wildlife/math.js';

// Смена погоды (docs/changes/weather-drift): 1–2 раза за сутки базовый ветер меняет направление и пресет
// в пределах light…strong. Поворот больше 90° — через короткий штиль или шторм. Без three и DOM.
// Длительности заданы для суток в 600 с и масштабируются с их длиной.
const DAY = 600;
const RANGE = ['light', 'moderate', 'fresh', 'strong'];
const T = {
  first: 0.3,          // первая смена — не раньше этой доли суток от старта
  gap: [0.35, 0.75],    // пауза между сменами, доли суток
  move: [40, 80],      // обычная смена, с
  into: 30,            // большая: спад в штиль или разгон в шторм
  hold: [40, 90],      // штиль или шторм держится
  out: 40,             // выход в новый ветер
};
const BIG = 90;         // поворот больше — через штиль или шторм
const BIG_SHARE = 0.3;  // доля больших поворотов
const STORM_P = { strong: 0.7, weak: 0.3 }; // вероятность шторма при новом fresh/strong и при light/moderate

const smooth = (k) => k * k * (3 - 2 * k);
const wrap360 = (a) => ((a % 360) + 360) % 360;

// presets — { presets: { id: { speed, gusts, gustStrength, shiftDeg } }, clouds: { id: тип облаков } }
// (src/data/weather-presets.json); wind — объект Wind: дрейф пишет baseSpeed, baseDirDeg, gusts, gustStrength, shiftDeg
export function createWeatherDrift({ presets, wind, preset = 'moderate', seed = 1, daySeconds = DAY, onPreset = null }) {
  const P = presets.presets, rng = mulberry32(seed);
  const rand = (a, b) => a + (b - a) * rng();
  const d = {
    enabled: true,
    preset,        // текущий пресет: с панели или последний, к которому пришла смена
    next: 0,       // через сколько секунд следующая смена
    event: null,   // { segs: [{ dur, from, to, preset }], i, t, target }
    onPreset,      // (id, облака) — начало участка смены
    get nextIn() { return Math.round(d.event ? 0 : d.next); }, // для панели

    // dt — игровое время (стоит на паузе), daySeconds — длина суток
    update(dt, daySeconds = DAY) {
      if (!d.enabled) return;
      if (!d.event) {
        if ((d.next -= dt) <= 0) d.trigger(daySeconds);
        return;
      }
      const e = d.event;
      e.t += dt;
      while (e.t >= e.segs[e.i].dur) {
        e.t -= e.segs[e.i].dur;
        apply(e.segs[e.i], 1);
        if (++e.i >= e.segs.length) { finish(daySeconds); return; }
        start(e.segs[e.i]);
      }
      apply(e.segs[e.i], e.t / e.segs[e.i].dur);
    },

    // начать смену сейчас
    trigger(daySeconds = DAY) {
      const k = daySeconds / DAY;
      const choices = RANGE.filter((id) => id !== d.preset);
      const target = choices[Math.floor(rng() * choices.length)];
      const big = rng() < BIG_SHARE;
      const delta = (big ? rand(BIG + 1, 180) : rand(20, BIG)) * (rng() < 0.5 ? -1 : 1);
      const from = now(), dir1 = from.dir + delta;
      const goal = { ...P[target], dir: dir1 };
      let segs;
      if (!big) segs = [{ dur: rand(...T.move) * k, from, to: goal, preset: target }];
      else {
        const storm = rng() < (target === 'fresh' || target === 'strong' ? STORM_P.strong : STORM_P.weak);
        const mid = storm ? 'storm' : 'calm';
        // шторм заходит уже на спаде фронта, штиль стоит на месте; в затишье направление доворачивается
        const a = { ...P[mid], dir: from.dir + (storm ? delta / 3 : 0) }, b = { ...P[mid], dir: dir1 };
        segs = [
          { dur: T.into * k, from, to: a, preset: mid },
          { dur: rand(...T.hold) * k, from: a, to: b, preset: null },
          { dur: T.out * k, from: b, to: goal, preset: target },
        ];
      }
      d.event = { segs, i: 0, t: 0, target };
      start(segs[0]);
    },

    // ручная правка с панели: смена отменяется, ветер остаётся как есть, следующая — от «сейчас»
    interrupt(newPreset, daySeconds = DAY) {
      if (newPreset) d.preset = newPreset;
      d.event = null;
      d.next = rand(...T.gap) * daySeconds;
    },

    // во время смены — её цель (в формате полей Wind), чтобы сохранение не запомнило шторм посреди смены
    settled() {
      const e = d.event;
      if (!e) return null;
      const g = e.segs[e.segs.length - 1].to;
      return { preset: e.target, clouds: presets.clouds[e.target], baseSpeed: g.speed, baseDirDeg: wrap360(g.dir),
        gusts: g.gusts, gustStrength: g.gustStrength, shiftDeg: g.shiftDeg };
    },
  };

  const now = () => ({ speed: wind.baseSpeed, dir: wind.baseDirDeg, gusts: wind.gusts, gustStrength: wind.gustStrength, shiftDeg: wind.shiftDeg });
  function start(s) {
    if (!s.preset) return;
    d.preset = s.preset;
    d.onPreset?.(s.preset, presets.clouds[s.preset]);
  }
  function apply(s, k) {
    const a = s.from, b = s.to, m = smooth(Math.min(1, k));
    wind.baseSpeed = a.speed + (b.speed - a.speed) * m;
    wind.baseDirDeg = wrap360(a.dir + (b.dir - a.dir) * m);
    wind.gustStrength = a.gustStrength + (b.gustStrength - a.gustStrength) * m;
    wind.shiftDeg = a.shiftDeg + (b.shiftDeg - a.shiftDeg) * m;
    // порывы выключаются только в конце участка, иначе штиль обрывал бы заходы рывком
    wind.gusts = k >= 1 ? b.gusts : a.gusts || b.gusts;
  }
  function finish(daySeconds) {
    d.event = null;
    d.next = rand(...T.gap) * daySeconds;
  }

  d.next = rand(T.first, T.gap[1]) * daySeconds;
  return d;
}
