// Запуск: jsc -m src/debug/run-bowspray.mjs  (из корня проекта)
// Как часто срабатывают брызги от носа (условие и пороги из scene/spray.js) на разных ветрах и курсах.
import { Boat } from '../physics/boat.js';
import { Wind } from '../physics/wind.js';
import { Waves } from '../physics/waves.js';
import { createAssist } from '../physics/assist.js';
import { DEG, SEA } from '../config.js';

const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
const STEP = 1 / 120, FRAME = 2; // кадр 60 Гц = 2 шага физики

// точка у форштевня (0, 0.1, -2.9) в мир: Euler YXZ (theta, -psi, -phi), как в boat-mesh.js
function bowWorld(b) {
  let x = 0, y = 0.1, z = -2.9;
  const rz = -b.phi, rx = b.theta, ry = -b.psi;
  [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
  [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
  [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
  return { x: b.x + x, y: b.y + y, z: b.z + z };
}

function run(tws, twaDeg, opts = {}, secs = 180) {
  const wind = new Wind({ speed: tws, dirDeg: 0, gusts: false, gustStrength: 0, shiftDeg: 0 });
  const waves = new Waves();
  if (opts.ampPower) waves.ampPower = opts.ampPower;
  const H = Math.min(1, 0.006 * tws * tws) * SEA.maxHeight;
  waves.configure(H, 0, tws); waves.settle?.();
  const boat = new Boat(); boat.reset(0, 0, wind.dir - twaDeg * DEG);
  const assist = createAssist(); assist.telegraph = 2;
  const ctl = { rudder: 0, rudderAngle: 0 };
  let prev = null, cooldown = 0, slams = 0, frames = 0, maxRate = 0, sumK = 0;
  const rates = [];
  for (let i = 0; i < secs / STEP; i++) {
    let err = wind.dir - twaDeg * DEG - boat.psi; err = Math.atan2(Math.sin(err), Math.cos(err));
    ctl.rudderAngle = Math.max(-35 * DEG, Math.min(35 * DEG, 1.2 * err - 1.6 * boat.r));
    wind.update(STEP); waves.configure(H, 0, tws); waves.update(STEP);
    boat.step(STEP, assist.controls(STEP, boat, wind, ctl), wind, waves, null, null);
    if (i % FRAME || i * STEP < 20) continue; // 20 с на разгон
    const dt = FRAME * STEP; frames++;
    cooldown -= dt;
    const bw = bowWorld(boat);
    const imm = waves.heightAt(bw.x, bw.z) - bw.y;
    if (prev !== null && !boat.capsized) {
      const rate = (imm - prev) / dt;
      if (rate > maxRate) maxRate = rate;
      if (rate > 0) rates.push(rate);
      if (rate > (opts.thr ?? 0.4) && imm > -0.3 && boat.u > 1 && cooldown <= 0) {
        slams++; cooldown = 0.3; sumK += Math.min(1, Math.max(0.2, rate * boat.u / (opts.kDiv ?? 2.2)));
      }
    }
    prev = imm;
  }
  rates.sort((a, b) => a - b);
  const p95 = rates[Math.floor(rates.length * 0.95)] || 0;
  const mins = frames * FRAME * STEP / 60;
  out(`tws ${String(tws).padStart(2)} twa ${String(twaDeg).padStart(3)} H ${H.toFixed(2)} u ${(boat.u * 1.944).toFixed(1)}уз | ударов/мин ${(slams / mins).toFixed(1).padStart(5)}  ср.k ${(slams ? sumK / slams : 0).toFixed(2)}  rate p95 ${p95.toFixed(2)} max ${maxRate.toFixed(2)}${boat.capsized ? ' ОПРОКИНУЛАСЬ' : ''}`);
}

// до гладких волн (ampPower 1) срабатывало с порогом 0.9 и делителем 5 — для сравнения
const variants = [['ровный спектр, прежние пороги', { ampPower: 1, thr: 0.9, kDiv: 5 }], ['текущие волны и пороги', {}]];
for (const [name, o] of variants) {
  out(`\n=== ${name} ===`);
  for (const tws of [5, 7, 9, 11]) for (const twa of [50, 90, 140]) run(tws, twa, o);
}
