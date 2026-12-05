// Запуск: jsc -m src/debug/run-drift.mjs  (из корня проекта)
// Смена погоды (src/physics/weather-drift.js): число смен за сутки, пределы силы, штиль/шторм при больших поворотах,
// плавность направления, отмена правкой, цель для сохранения.
import { createWeatherDrift } from '../physics/weather-drift.js';

const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
let fails = 0;
const check = (ok, msg) => { out(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const presets = JSON.parse(read('src/data/weather-presets.json'));
const P = presets.presets;
const dAng = (a, b) => ((b - a + 540) % 360) - 180;

function run(seed, days, daySeconds = 600) {
  const wind = { baseSpeed: 7, baseDirDeg: 0, gusts: true, gustStrength: 0.3, shiftDeg: 12 };
  const marks = [];
  const drift = createWeatherDrift({ presets, wind, preset: 'moderate', seed, daySeconds, onPreset: (id) => marks.push(id) });
  const dt = 1 / 60;
  const events = [];
  let maxStep = 0, outOfRange = 0, prevDir = wind.baseDirDeg, cur = null;
  for (let t = 0; t < days * daySeconds; t += dt) {
    const had = drift.event, m0 = marks.length;
    drift.update(dt, daySeconds);
    if (drift.event && !had) { cur = { at: t, from: prevDir, marks: m0 }; events.push(cur); }
    if (!drift.event && had) {
      cur.delta = dAng(cur.from, wind.baseDirDeg);
      cur.mids = marks.slice(cur.marks).filter((id) => id === 'calm' || id === 'storm');
      cur.end = wind.baseSpeed; cur.preset = drift.preset;
    }
    maxStep = Math.max(maxStep, Math.abs(dAng(prevDir, wind.baseDirDeg)));
    prevDir = wind.baseDirDeg;
    if (!drift.event && t > daySeconds && (wind.baseSpeed < P.light.speed - 1e-6 || wind.baseSpeed > P.strong.speed + 1e-6)) outOfRange++;
  }
  return { events: events.filter((e) => e.delta !== undefined), maxStep, outOfRange, drift, wind };
}

const r = run(7, 20);
const perDay = r.events.length / 20;
check(perDay >= 1 && perDay <= 2, `смен за сутки в среднем ${perDay.toFixed(2)} (1…2)`);
check(r.outOfRange === 0, 'вне смены сила только в пресетах light…strong');
check(r.events.every((e) => ['light', 'moderate', 'fresh', 'strong'].includes(e.preset) && Math.abs(e.end - P[e.preset].speed) < 1e-6),
  'смена приходит ровно в пресет из light…strong');
const big = r.events.filter((e) => Math.abs(e.delta) > 90.5), small = r.events.filter((e) => Math.abs(e.delta) < 89.5);
check(big.length > 0 && big.every((e) => e.mids.length === 1), `поворот > 90° — через штиль или шторм (${big.length} шт.: ${big.map((e) => e.mids[0]).join(', ')})`);
check(small.every((e) => e.mids.length === 0), `поворот ≤ 90° — без них (${small.length} шт.)`);
check(r.maxStep < 0.5, `направление без скачков: макс. ${r.maxStep.toFixed(3)}° за шаг`);

// длина суток масштабирует расписание
const fast = run(7, 20, 60);
check(fast.events.length === r.events.length, `сутки 60 с — столько же смен (${fast.events.length})`);

// правка с панели отменяет смену; во время смены settled() — её цель
{
  const wind = { baseSpeed: 7, baseDirDeg: 100, gusts: true, gustStrength: 0.3, shiftDeg: 12 };
  const drift = createWeatherDrift({ presets, wind, preset: 'moderate', seed: 3 });
  check(drift.settled() === null, 'вне смены settled() — null');
  drift.trigger();
  drift.update(5);
  const s = drift.settled();
  check(s && s.preset !== 'moderate' && s.baseSpeed === P[s.preset].speed && s.clouds === presets.clouds[s.preset], `settled() — цель смены (${s?.preset}, ${s?.baseDirDeg.toFixed(0)}°)`);
  const before = { ...wind };
  drift.interrupt('fresh');
  drift.update(5);
  check(!drift.event && drift.preset === 'fresh' && wind.baseSpeed === before.baseSpeed && wind.baseDirDeg === before.baseDirDeg,
    'interrupt() — смена отменена, ветер не тронут, пресет с панели');
  check(drift.next > 0.3 * 600, `следующая смена через ${drift.next.toFixed(0)} с`);
}

out(fails ? `\n${fails} FAIL` : '\nвсё ok');
