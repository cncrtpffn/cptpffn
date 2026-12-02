// Запуск: jsc -m src/debug/run-irons.mjs  (из корня проекта)
// Выход из мёртвого угла (урок 4): лодка стоит носом к ветру, авто-матрос на полном ходу, руль до упора.
// Пятится ли лодка, разворачивает ли её рулём на заднем ходу и за сколько она набирает 2 уз вперёд.
import { Boat } from '../physics/boat.js';
import { Wind } from '../physics/wind.js';
import { Waves } from '../physics/waves.js';
import { createAssist } from '../physics/assist.js';
import { DEG } from '../config.js';

const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
const f = (x, d = 1) => x.toFixed(d).padStart(7);
const dt = 1 / 120;

// u0 — стартовая продольная скорость, м/с; rudder — доля полного руля (знак — сторона)
function run(u0, rudder, tws = 6, secs = 40) {
  const wind = new Wind({ speed: tws, dirDeg: 90, gusts: false, gustStrength: 0, shiftDeg: 0 });
  const waves = new Waves(); waves.configure(0, 0, tws);
  const boat = new Boat(); boat.reset(0, 0, 90 * DEG); boat.u = u0;
  const assist = createAssist(); assist.telegraph = 2;
  out(`\n=== u0 ${u0} м/с, руль ${rudder > 0 ? '+' : ''}${rudder}, ветер ${tws} м/с ===`);
  out('     t      u    twa    psi');
  let t = 0, minU = u0, at2 = -1, printAt = 0;
  while (t < secs) {
    wind.update(dt); waves.update(dt);
    boat.step(dt, assist.controls(dt, boat, wind, { rudder }), wind, waves, null, null);
    t += dt;
    minU = Math.min(minU, boat.u);
    if (at2 < 0 && boat.u * 1.944 > 2) at2 = t;
    if (t >= printAt) { out(`${f(t)}${f(boat.u * 1.944, 2)}${f(boat.aw.twa / DEG, 0)}${f(boat.psi / DEG, 0)}`); printAt += 2; }
  }
  out(`мин. u ${(minU * 1.944).toFixed(2)} уз${minU < -0.05 ? ' (пятится)' : ''}; 2 уз вперёд — ${at2 < 0 ? 'не набрала' : at2.toFixed(1) + ' с'}`);
}
for (const u0 of [0, -0.5]) for (const rud of [1, -1]) run(u0, rud);
run(0, 0);
