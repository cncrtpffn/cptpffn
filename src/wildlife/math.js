// Мелкая математика живности — без three и DOM (чистое ядро, как src/physics).

// генератор с сидом (как в src/scene/terrain/noise.js): повторяемое поведение и места
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export function smoothstep(a, b, v) {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
// угол в (−π, π]
export const wrapPi = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Матрица 4×4 по столбцам (как Matrix4.elements в three) в out[o…o+15]: позиция, курс psi (0 — север,
// по часовой; нос модели смотрит в −Z), тангаж pitch (нос вверх +), крен roll (правое крыло вниз +), масштаб s.
// Порядок поворотов YXZ — как у лодки (boat-mesh.js: euler(theta, −psi, −phi)).
export function composePose(out, o, x, y, z, psi, pitch, roll, s) {
  const ca = Math.cos(-psi), sa = Math.sin(-psi);
  const cb = Math.cos(pitch), sb = Math.sin(pitch);
  const cc = Math.cos(-roll), sc = Math.sin(-roll);
  out[o] = (ca * cc + sa * sb * sc) * s; out[o + 1] = cb * sc * s; out[o + 2] = (ca * sb * sc - sa * cc) * s; out[o + 3] = 0;
  out[o + 4] = (sa * sb * cc - ca * sc) * s; out[o + 5] = cb * cc * s; out[o + 6] = (sa * sc + ca * sb * cc) * s; out[o + 7] = 0;
  out[o + 8] = sa * cb * s; out[o + 9] = -sb * s; out[o + 10] = ca * cb * s; out[o + 11] = 0;
  out[o + 12] = x; out[o + 13] = y; out[o + 14] = z; out[o + 15] = 1;
}

// случайное в [a, b] и случайный элемент списка — от генератора ядра (sim.rand, sim.rng)
export const range = (sim, [a, b]) => sim.rand(a, b);
export const pick = (sim, list) => list[Math.floor(sim.rng() * list.length)];
// поворот курса к углу want со скоростью rate, рад/с
export const turnTo = (psi, want, rate, dt) => wrapPi(psi + clamp(wrapPi(want - psi), -rate * dt, rate * dt));
