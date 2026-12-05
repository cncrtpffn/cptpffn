// Ходьба моряка (у модели нет ног — «скользит» с покачиванием): по тому, как сдвинулась и повернулась
// точка посадки за кадр, считает шаги и отдаёт добавки к позе — подъём на шаге, раскачку с ноги на ногу,
// мах рук (swing → sailor.update), наклон по ходу (вперёд — корпус вперёд, назад — чуть назад и шаг короче),
// крен в поворот и топтание на месте при повороте без хода. Кто двигает моряка (путь по лодке, стенд), тот и вызывает update каждый кадр
// и прибавляет результат к своей позе. Без three: только числа.
// СК — любая с осью Y вверх; yaw — поворот вокруг Y, лицо при yaw = 0 смотрит на +Z (как у sailor.js).

const STRIDE = 0.35;       // м, длина шага вперёд (подъём — раз за шаг)
const STRIDE_BACK = 0.22;  // м, назад шаг короче
const TURN_STRIDE = 0.45;  // рад поворота на месте — один шаг топтания
const BOB = 0.025;         // м, подъём на шаге
const SWAY = 0.07;         // рад, раскачка с ноги на ногу (крен)
const TWIST = 0.05;        // рад, доворот корпуса за шагом (рыскание)
const LEAN_FWD = 0.1;      // рад, наклон вперёд на полном ходу
const LEAN_BACK = -0.06;   // рад, назад — корпус чуть откинут
const ARM = 1.0;           // мах рук на полном ходу вперёд (sailor.update ctx.swing), назад — ARM_BACK
const ARM_BACK = 0.7;
const BANK = 0.12;         // рад крена на 1 рад/с поворота при ходе (в поворот)
const FULL_SPEED = 0.8;    // м/с — полная амплитуда
const FULL_TURN = 1.5;     // рад/с — полная амплитуда топтания
const K_VEL = 10, K_AMP = 8; // 1/с: сглаживание скорости и амплитуды (стоп и старт мягкие)

export function createGait() {
  let px = 0, pz = 0, pyaw = 0, init = false;
  let vF = 0, vS = 0, vYaw = 0; // сглаженные: скорость вперёд (по лицу), вбок, поворота
  let phase = 0, amp = 0;
  const out = { y: 0, pitch: 0, roll: 0, yaw: 0, swing: 0, speed: 0, back: false, turning: false, step: 0 };

  // сброс без скачка: следующий кадр считается от этой позы
  function reset(x, z, yaw) {
    px = x; pz = z; pyaw = yaw; init = true;
    vF = vS = vYaw = 0; amp = 0;
  }

  // dt — шаг кадра; x, z, yaw — поза точки посадки в этом кадре (без добавок ходьбы)
  function update(dt, x, z, yaw) {
    if (!init) reset(x, z, yaw);
    if (dt > 0) {
      const dx = x - px, dz = z - pz;
      let dyaw = yaw - pyaw;
      dyaw -= 2 * Math.PI * Math.round(dyaw / (2 * Math.PI));
      const fx = Math.sin(yaw), fz = Math.cos(yaw); // лицо
      const f = dx * fx + dz * fz, s = dx * fz - dz * fx; // вперёд и вбок (вправо от лица — к −X при yaw = 0)
      const k = Math.min(1, dt * K_VEL);
      vF += (f / dt - vF) * k; vS += (s / dt - vS) * k; vYaw += (dyaw / dt - vYaw) * k;
      // шаги: путь по длине (назад — шаг короче) и топтание при повороте
      const back = f < 0;
      phase += Math.hypot(dx, dz) / (back ? STRIDE_BACK : STRIDE) + Math.abs(dyaw) / TURN_STRIDE;
      const speed = Math.hypot(vF, vS);
      const want = Math.min(1, Math.max(speed / FULL_SPEED, Math.abs(vYaw) / FULL_TURN));
      amp += (want - amp) * Math.min(1, dt * K_AMP);
    }
    px = x; pz = z; pyaw = yaw;

    const speed = Math.hypot(vF, vS), w = Math.PI * phase; // phase — шаги; полшага — одна нога
    const moving = Math.min(1, speed / FULL_SPEED);
    out.speed = speed;
    out.back = vF < -0.05;
    out.turning = Math.abs(vYaw) > 0.2 && speed < 0.15;
    out.step = phase;
    out.y = BOB * amp * Math.abs(Math.sin(w));
    out.roll = SWAY * amp * Math.sin(w) - BANK * vYaw * moving; // rotation.z > 0 — верх к −X: поворот налево (к +X) — крен налево
    out.yaw = TWIST * amp * Math.sin(w);
    // руки машут при ходе (не при топтании на месте) в такт раскачке; назад мах меньше
    out.swing = (vF >= 0 ? ARM : ARM_BACK) * Math.min(amp, moving) * Math.sin(w);
    out.pitch = vF >= 0 ? LEAN_FWD * Math.min(1, vF / FULL_SPEED) : LEAN_BACK * Math.min(1, -vF / FULL_SPEED);
    return out;
  }

  return { reset, update, state: out };
}
