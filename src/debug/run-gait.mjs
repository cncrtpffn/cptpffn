// Запуск: jsc -m src/debug/run-gait.mjs  (из корня проекта)
// Походка моряка (src/scene/sailor-gait.js): ход вперёд, назад, поворот на месте, поворот на ходу, остановка.
import { createGait } from '../scene/sailor-gait.js';
const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
let fails = 0;
const check = (ok, s) => { if (!ok) { fails++; out('  ОШИБКА: ' + s); } };
const dt = 1 / 60, g = createGait();
let x = 0, z = 0, yaw = 0, r, maxY = 0;
const run = (secs, fn) => { for (let i = 0; i < secs / dt; i++) { fn(); r = g.update(dt, x, z, yaw); maxY = Math.max(maxY, r.y); } };

run(2, () => { z += 0.8 * dt; });
out(`вперёд 0.8 м/с: наклон ${r.pitch.toFixed(3)}, шагов ${r.step.toFixed(1)}, подъём до ${maxY.toFixed(3)} м`);
check(r.pitch > 0.08 && !r.back, 'вперёд — корпус наклонён вперёд');
check(Math.abs(r.step - 1.6 / 0.35) < 0.3, '1.6 м — около 4.6 шага');
check(maxY > 0.02 && maxY <= 0.0251, 'подъём на шаге ~2.5 см');

let s0 = r.step;
run(2, () => { z -= 0.5 * dt; });
out(`назад 0.5 м/с: наклон ${r.pitch.toFixed(3)}, шагов за 1 м ${(r.step - s0).toFixed(1)}`);
check(r.pitch < -0.02 && r.back, 'назад — корпус откинут');
check(r.step - s0 > 1 / 0.35 + 1, 'назад шаг короче');

s0 = r.step;
run(1, () => { yaw += 1.5 * dt; });
out(`поворот на месте 1.5 рад/с: топчется ${r.turning}, шагов ${(r.step - s0).toFixed(1)}`);
check(r.turning && r.step - s0 > 2.5, 'поворот на месте — шаги топтания');

run(1.5, () => {});
out(`стоит: подъём ${r.y.toFixed(4)}, наклон ${r.pitch.toFixed(4)}, крен ${r.roll.toFixed(4)}`);
check(Math.abs(r.y) < 1e-3 && Math.abs(r.pitch) < 1e-3 && Math.abs(r.roll) < 1e-3, 'остановился — добавки затухли');

// поворот налево (yaw растёт) на ходу: средний крен за 2 с — налево (rotation.z < 0)
let roll = 0, n = 0;
run(2, () => { yaw += dt; x += 0.8 * dt * Math.sin(yaw); z += 0.8 * dt * Math.cos(yaw); roll += r?.roll ?? 0; n++; });
out(`поворот налево на ходу: средний крен ${(roll / n).toFixed(3)}`);
check(roll / n < -0.05, 'в поворот — крен внутрь');

g.reset(100, 100, 0); r = g.update(dt, 100, 100, 0);
check(r.speed === 0 && r.y === 0, 'reset — без скачка');

out(fails ? `ОШИБОК: ${fails}` : 'всё в порядке');
