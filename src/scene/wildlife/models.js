import * as THREE from 'three';
import { mulberry32 } from '../../wildlife/math.js';

// Модели живности (docs/changes/wildlife): низкополигональные, плоские грани, цвета вершин — в стиле лодки и буёв.
// Оси: вперёд −Z, вверх +Y, правое крыло +X; начало — центр тела; размеры реальные, м.
// Атрибуты вершин для анимации (material.js):
//   aJoint = (часть: 0 тело, ±1 крыло или передний ласт, ±2 лапа; доля «кисти» за запястьем;
//             шея 0..1 + голова 0..1; s вдоль тела: −1 нос … +1 хвост)
//   aFold  = сложенное положение: крылья вдоль боков, лапы выпущены (у прочих вершин — как position)
// rig — опорные точки вида для шейдера: wing (x и y плеча, плечо→запястье), hip (бедро; у тюленя — корень ласта),
// neck, head (шарниры шеи и головы), body (полудлина, размах хвоста, волна ползка — м).

const V = (p, j, f) => ({ p, j, f });
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => mul(a, 1 / Math.hypot(a[0], a[1], a[2]));
const mirror = (p) => [-p[0], p[1], p[2]];
const sOf = (z, half) => Math.max(-1, Math.min(1, z / half));
const UP = [0, 1, 0], DOWN = [0, -1, 0], FWD = [0, 0, -1];
const _c = new THREE.Color();

class Build {
  constructor() { this.pos = []; this.col = []; this.joint = []; this.fold = []; }

  // want — куда должна смотреть грань: порядок вершин развернётся сам; вырожденные треугольники пропускаются
  tri(a, b, c, color, want) {
    const n = cross(sub(b.p, a.p), sub(c.p, a.p));
    if (dot(n, n) < 1e-16) return;
    if (want && dot(n, want) < 0) [b, c] = [c, b];
    _c.set(color);
    for (const v of [a, b, c]) {
      const f = v.f ?? v.p;
      this.pos.push(v.p[0], v.p[1], v.p[2]);
      this.col.push(_c.r, _c.g, _c.b);
      this.joint.push(v.j[0], v.j[1], v.j[2], v.j[3]);
      this.fold.push(f[0], f[1], f[2]);
    }
  }

  quad(a, b, c, d, color, want) { this.tri(a, b, c, color, want); this.tri(a, c, d, color, want); }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aJoint', new THREE.Float32BufferAttribute(this.joint, 4));
    g.setAttribute('aFold', new THREE.Float32BufferAttribute(this.fold, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

// Тело — «лофт» по кольцам от носа к хвосту: { z, y, w, h, nw } (w = h = 0 — точка); nw — вес шеи и головы.
// Кольцо из n вершин, первая — под углом a0 (π/2 — сверху). paint(i, k, nrm) → цвет грани: i — участок от кольца i
// к i + 1, k — грань по кругу, nrm — её нормаль.
function loft(b, rings, { n = 6, a0 = Math.PI / 2, half, paint }) {
  const ang = (k) => a0 + (k / n) * Math.PI * 2;
  const R = rings.map((r) => Array.from({ length: n }, (_, k) => {
    const p = [Math.cos(ang(k)) * r.w / 2, r.y + Math.sin(ang(k)) * r.h / 2, r.z];
    return V(p, [0, 0, r.nw ?? 0, sOf(r.z, half)]);
  }));
  for (let i = 0; i < R.length - 1; i++) {
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n, am = ang(k + 0.5);
      const want = [Math.cos(am), Math.sin(am), 0];
      const a = R[i][k], a1 = R[i][k1], b1 = R[i + 1][k1], b0 = R[i + 1][k];
      // нормаль грани для раскраски: по невырожденному треугольнику (у носа и хвоста одна из пар — точка)
      let nrm = cross(sub(b1.p, a.p), sub(b0.p, a.p));
      if (dot(nrm, nrm) < 1e-16) nrm = cross(sub(a1.p, a.p), sub(b1.p, a.p));
      if (dot(nrm, want) < 0) nrm = mul(nrm, -1);
      b.quad(a, a1, b1, b0, paint(i, k, norm(nrm)), want);
    }
  }
}

// Крыло: станции от корня к концу { x, le, te, y, t, h } — размах, передняя и задняя кромки по z, высота, толщина
// передней кромки, доля кисти; последняя станция — точка. Верх и низ — отдельные поверхности (свои цвета), передняя
// кромка — узкая полоса. F — сложенное крыло на боку: от плеча (z0) до кончика (z1), нижний край y0…y1 (это передняя
// кромка: хорда встаёт вверх, сжатая в kc раз, — тогда наружу смотрит верх крыла), отступ от оси w0…w1.
// Левое крыло — зеркало правого.
function wings(b, st, F, { top, bottom, half }) {
  const x0 = st[0].x, x1 = st[st.length - 1].x;
  const mk = (s, dy, z, side) => {
    const t = (s.x - x0) / (x1 - x0);
    const f = [F.w0 + (F.w1 - F.w0) * t * t + dy * 1.2, F.y0 + (F.y1 - F.y0) * t + (z - s.le) * F.kc, F.z0 + (F.z1 - F.z0) * t];
    return V([side * s.x, s.y + dy, z], [side, s.h, 0, sOf(z, half)], [side * f[0], f[1], f[2]]);
  };
  for (const side of [1, -1]) {
    for (let i = 0; i < st.length - 1; i++) {
      const s0 = st[i], s1 = st[i + 1];
      const T0 = mk(s0, s0.t / 2, s0.le, side), B0 = mk(s0, -s0.t / 2, s0.le, side), E0 = mk(s0, 0, s0.te, side);
      const T1 = mk(s1, s1.t / 2, s1.le, side), B1 = mk(s1, -s1.t / 2, s1.le, side), E1 = mk(s1, 0, s1.te, side);
      b.quad(T0, E0, E1, T1, top[i], UP);
      b.quad(B0, B1, E1, E0, bottom[i], DOWN);
      b.quad(T0, T1, B1, B0, top[i], FWD);
    }
  }
}

// Плоская деталь (хвост, ласт): треугольники tris (точки правой стороны и середины), верх и низ раздвинуты на th
// вдоль nrm; mirror — добавить зеркальную копию слева. j(p) — атрибут aJoint вершины.
function plate(b, tris, { th, nrm = UP, top, bottom = top, mirrored = false, j }) {
  const off = mul(nrm, th / 2);
  const sides = mirrored ? [1, -1] : [1];
  for (const side of sides) {
    for (const t of tris) {
      const P = t.map((p) => (side < 0 ? mirror(p) : p));
      const wantT = side < 0 ? mirror(nrm) : nrm;
      const vt = P.map((p) => V(add(p, side < 0 ? mirror(off) : off), j(p, side)));
      const vb = P.map((p) => V(sub(p, side < 0 ? mirror(off) : off), j(p, side)));
      b.tri(vt[0], vt[1], vt[2], top, wantT);
      b.tri(vb[0], vb[1], vb[2], bottom, mul(wantT, -1));
    }
  }
}

// веер из первой точки контура
const fan = (pts) => pts.slice(1, -1).map((p, i) => [pts[0], p, pts[i + 2]]);

// мир на насесте → модель: тело наклонено на pitch (нос вверх), лапы должны встать вертикально под ним
const unpitch = (p, a) => [p[0], p[1] * Math.cos(a) + p[2] * Math.sin(a), -p[1] * Math.sin(a) + p[2] * Math.cos(a)];

// Лапы: трёхгранная палка от бедра до пятки и ступня-треугольник (с обеих сторон). tuck — поджатая лапа
// { hip, heel } (в полёте, внутри тела), out — выпущенная { hip, foot: [x, z] }: ступня на опоре y = −stand
// при наклоне тела pitch. Пальцы — вперёд на toe, шириной 2·foot.
function legs(b, tuck, out, { r, color, foot, toe, stand, pitch = 0, half }) {
  const heelOut = unpitch([out.foot[0], -stand + 0.006, out.foot[1]], pitch);
  const toesOut = [-1, 1].map((s) => unpitch([out.foot[0] + s * foot, -stand + 0.003, out.foot[1] - toe], pitch));
  const toesTuck = [-1, 1].map((s) => add(tuck.heel, [s * foot * 0.5, 0, toe * 0.6]));
  // три точки вокруг отрезка a→c на каждом конце; рамка (u, v, d) правая — порядок совпадает в обоих положениях
  const prism = (a, c) => {
    const d = norm(sub(c, a)), u = norm(cross(d, [1, 0, 0])), v = cross(d, u);
    const ring = (p) => [0, 1, 2].map((k) => add(p, add(mul(u, r * Math.cos(k * 2.094)), mul(v, r * Math.sin(k * 2.094)))));
    return { pts: [...ring(a), ...ring(c)], u, v };
  };
  for (const side of [1, -1]) {
    const m = (p) => (side < 0 ? mirror(p) : p);
    const rt = prism(tuck.hip, tuck.heel), ro = prism(out.hip, heelOut);
    const j = (p) => [2 * side, 0, 0, sOf(p[2], half)];
    const vs = rt.pts.map((p, i) => V(m(p), j(p), m(ro.pts[i])));
    for (let k = 0; k < 3; k++) {
      const k1 = (k + 1) % 3, am = (k + 0.5) * 2.094;
      const want = m(add(mul(rt.u, Math.cos(am)), mul(rt.v, Math.sin(am))));
      b.quad(vs[k], vs[k1], vs[k1 + 3], vs[k + 3], color, want);
    }
    const heel = V(m(tuck.heel), j(tuck.heel), m(heelOut));
    const tl = V(m(toesTuck[0]), j(toesTuck[0]), m(toesOut[0])), tr = V(m(toesTuck[1]), j(toesTuck[1]), m(toesOut[1]));
    b.tri(heel, tl, tr, color, UP);
    b.tri(heel, tl, tr, color, DOWN);
  }
}

// Глаза — тёмные треугольники на боках головы: c — центр правого, size — размер, tilt — наклон грани головы
// (0 — вертикальная), nw — вес головы.
function eyes(b, c, { size, color, tilt = 0, nw = 2, half }) {
  for (const side of [1, -1]) {
    const n = [side * Math.cos(tilt), Math.sin(tilt), 0], up = [-side * Math.sin(tilt), Math.cos(tilt), 0];
    const o = [side * c[0], c[1], c[2]];
    const p = [add(o, mul(up, 0.6 * size)), add(add(o, mul(up, -0.4 * size)), [0, 0, -0.5 * size]),
      add(add(o, mul(up, -0.4 * size)), [0, 0, 0.5 * size])];
    const v = p.map((q) => V(q, [0, 0, nw, sOf(q[2], half)]));
    b.tri(v[0], v[1], v[2], color, n);
  }
}

const bodyJoint = (half) => (p) => [0, 0, 0, sOf(p[2], half)];

// ---- виды ----------------------------------------------------------------------------------------------------

// Серебристая чайка: L 0.60, размах 1.40. Белая, спина и крылья серые, концы крыльев чёрные, клюв жёлтый с красным пятном.
function gull() {
  const b = new Build(), half = 0.3;
  const WHITE = 0xf2f3ef, GRAY = 0xa2acb4, BLACK = 0x202022, YELLOW = 0xeec03a, RED = 0xd2452e, PINK = 0xd99f95, EYE = 0x2a2c2e;
  loft(b, [
    { z: -0.300, y: 0.038, w: 0, h: 0, nw: 2 }, // кончик клюва
    { z: -0.272, y: 0.043, w: 0.011, h: 0.015, nw: 2 },
    { z: -0.245, y: 0.047, w: 0.016, h: 0.021, nw: 2 }, // основание клюва
    { z: -0.215, y: 0.052, w: 0.046, h: 0.050, nw: 2 }, // лоб
    { z: -0.170, y: 0.050, w: 0.050, h: 0.052, nw: 2 }, // затылок
    { z: -0.128, y: 0.032, w: 0.058, h: 0.062, nw: 1 }, // шея
    { z: -0.070, y: 0.006, w: 0.100, h: 0.100 }, // грудь
    { z: 0.010, y: 0.000, w: 0.110, h: 0.095 },
    { z: 0.090, y: 0.012, w: 0.074, h: 0.064 },
    { z: 0.170, y: 0.026, w: 0, h: 0 }, // основание хвоста
  ], {
    half,
    paint: (i, k, n) => (i === 0 ? (n[1] < -0.3 ? RED : YELLOW) : i === 1 ? YELLOW : i >= 6 && n[1] > 0.45 ? GRAY : WHITE),
  });
  wings(b, [
    { x: 0.030, le: -0.075, te: 0.085, y: 0.030, t: 0.024, h: 0 },
    { x: 0.200, le: -0.088, te: 0.088, y: 0.030, t: 0.020, h: 0 },
    { x: 0.360, le: -0.098, te: 0.062, y: 0.030, t: 0.014, h: 0 }, // запястье
    { x: 0.520, le: -0.065, te: 0.070, y: 0.030, t: 0.008, h: 1 },
    { x: 0.700, le: 0.040, te: 0.040, y: 0.030, t: 0, h: 1 },
  ], { z0: -0.075, z1: 0.315, y0: -0.02, y1: 0.045, w0: 0.058, w1: 0.012, kc: 0.32 },
  { top: [GRAY, GRAY, GRAY, BLACK], bottom: [WHITE, WHITE, WHITE, BLACK], half });
  plate(b, fan([[0.035, 0.030, 0.11], [0.055, 0.024, 0.285], [0, 0.024, 0.30], [-0.055, 0.024, 0.285], [-0.035, 0.030, 0.11]]),
    { th: 0.006, top: WHITE, j: bodyJoint(half) });
  legs(b, { hip: [0.022, -0.010, 0.03], heel: [0.020, -0.008, 0.11] }, { hip: [0.024, -0.035, 0.02], foot: [0.03, 0.005] },
    { r: 0.006, color: PINK, foot: 0.022, toe: 0.045, stand: 0.17, half });
  eyes(b, [0.0228, 0.061, -0.203], { size: 0.008, color: EYE, half });
  return { b, rig: { kind: 'bird', wing: [0.04, 0.03, 0.32], hip: [0.024, -0.035, 0.02], neck: [0, 0.02, -0.09], head: [0, 0.045, -0.15], body: [half, 0, 0] } };
}

// Большой баклан: L 0.85, размах 1.40. Чёрный, спина и кроющие бронзовые, белые щёки и горло, клюв крючком,
// жёлтая кожа в углу рта. Стоит «столбиком» (тело под 40°), лапы далеко сзади.
function cormorant() {
  const b = new Build(), half = 0.425;
  const BLACK = 0x1d2120, BRONZE = 0x4b4537, WHITE = 0xe6e3da, GAPE = 0xd6a23c, BILL = 0x5f5b52, EYE = 0x0e1512;
  loft(b, [
    { z: -0.425, y: 0.016, w: 0, h: 0, nw: 2 }, // крючок клюва
    { z: -0.365, y: 0.030, w: 0.016, h: 0.020, nw: 2 },
    { z: -0.335, y: 0.036, w: 0.044, h: 0.046, nw: 2 }, // голова
    { z: -0.290, y: 0.034, w: 0.042, h: 0.045, nw: 2 },
    { z: -0.220, y: 0.026, w: 0.044, h: 0.050, nw: 1 }, // шея
    { z: -0.150, y: 0.014, w: 0.070, h: 0.075, nw: 0.35 },
    { z: -0.080, y: 0.000, w: 0.120, h: 0.118 }, // грудь
    { z: 0.040, y: 0.000, w: 0.130, h: 0.112 },
    { z: 0.150, y: 0.012, w: 0.082, h: 0.072 },
    { z: 0.235, y: 0.022, w: 0, h: 0 },
  ], {
    half,
    paint: (i, k, n) => {
      if (i === 0) return BILL;
      if (i === 1) return n[1] < -0.3 ? GAPE : BLACK;
      if ((i === 2 && n[1] < 0.3) || (i === 3 && n[1] < -0.3)) return WHITE; // щёки и горло
      return i >= 6 && n[1] > 0.45 ? BRONZE : BLACK;
    },
  });
  wings(b, [
    { x: 0.035, le: -0.100, te: 0.100, y: 0.030, t: 0.026, h: 0 },
    { x: 0.210, le: -0.104, te: 0.108, y: 0.030, t: 0.022, h: 0 },
    { x: 0.370, le: -0.110, te: 0.080, y: 0.030, t: 0.016, h: 0 },
    { x: 0.540, le: -0.080, te: 0.075, y: 0.030, t: 0.010, h: 1 },
    { x: 0.700, le: 0.020, te: 0.020, y: 0.030, t: 0, h: 1 },
  ], { z0: -0.10, z1: 0.30, y0: -0.03, y1: 0.04, w0: 0.068, w1: 0.016, kc: 0.3 },
  { top: [BRONZE, BRONZE, BLACK, BLACK], bottom: [BLACK, BLACK, BLACK, BLACK], half });
  plate(b, fan([[0.030, 0.030, 0.18], [0.050, 0.022, 0.40], [0, 0.022, 0.425], [-0.050, 0.022, 0.40], [-0.030, 0.030, 0.18]]),
    { th: 0.008, top: BLACK, j: bodyJoint(half) });
  legs(b, { hip: [0.030, -0.010, 0.10], heel: [0.025, 0.000, 0.17] }, { hip: [0.035, -0.045, 0.10], foot: [0.04, 0.035] },
    { r: 0.007, color: 0x1a1a1a, foot: 0.026, toe: 0.05, stand: 0.24, pitch: 0.7, half });
  eyes(b, [0.0215, 0.044, -0.325], { size: 0.008, color: EYE, half });
  return { b, rig: { kind: 'bird', wing: [0.04, 0.03, 0.33], hip: [0.035, -0.045, 0.10], neck: [0, 0.01, -0.16], head: [0, 0.03, -0.28], body: [half, 0, 0] } };
}

// Деревенская ласточка: L 0.18 с косицами, размах 0.33. Спина тёмно-синяя, лоб и горло рыжие, синий «галстук»,
// брюхо кремовое, хвост вилкой с длинными косицами. Лапы крошечные — не моделируем, сидит брюшком на опоре.
function swallow() {
  const b = new Build(), half = 0.09;
  const BLUE = 0x1c2847, RUFOUS = 0xa5432a, CREAM = 0xeadbc0, DUSK = 0x8f897f, BEAK = 0x151515;
  loft(b, [
    { z: -0.062, y: 0.006, w: 0, h: 0, nw: 2 }, // клюв
    { z: -0.050, y: 0.008, w: 0.016, h: 0.016, nw: 2 },
    { z: -0.034, y: 0.006, w: 0.021, h: 0.021, nw: 1 },
    { z: -0.012, y: 0.000, w: 0.026, h: 0.026 },
    { z: 0.018, y: 0.002, w: 0.018, h: 0.017 },
    { z: 0.040, y: 0.004, w: 0, h: 0 },
  ], {
    half,
    paint: (i, k, n) => {
      if (n[1] > 0.1) return i === 0 ? RUFOUS : BLUE;
      return i === 0 ? BEAK : i === 1 ? RUFOUS : i === 2 ? BLUE : CREAM;
    },
  });
  wings(b, [
    { x: 0.008, le: -0.012, te: 0.014, y: 0.004, t: 0.006, h: 0 },
    { x: 0.050, le: -0.017, te: 0.014, y: 0.004, t: 0.005, h: 0 }, // запястье
    { x: 0.110, le: -0.006, te: 0.016, y: 0.004, t: 0.003, h: 1 },
    { x: 0.165, le: 0.046, te: 0.046, y: 0.004, t: 0, h: 1 },
  ], { z0: -0.012, z1: 0.075, y0: -0.004, y1: 0.008, w0: 0.0145, w1: 0.003, kc: 0.3 },
  { top: [BLUE, BLUE, BLUE], bottom: [DUSK, DUSK, DUSK], half });
  // хвост: вилка, внешние перья — длинные косицы
  const rc = [0, 0.005, 0.022], rr = [0.0085, 0.005, 0.026], tip = [0.024, 0.0035, 0.118], fork = [0, 0.0045, 0.058];
  plate(b, [[rc, rr, fork], [rr, tip, fork]], { th: 0.002, top: BLUE, bottom: 0x2a2f3a, mirrored: true, j: bodyJoint(half) });
  return { b, rig: { kind: 'bird', wing: [0.009, 0.004, 0.042], hip: [0, 0, 0], neck: [0, 0.002, -0.02], head: [0, 0.006, -0.036], body: [half, 0, 0] } };
}

// Серая ворона: L 0.47, размах 0.95. Голова, «нагрудник», крылья и хвост чёрные, спина и брюхо серые.
function crow() {
  const b = new Build(), half = 0.235;
  const BLACK = 0x1c1c1f, GRAY = 0x8f8d88, EYE = 0x0c0c0c;
  loft(b, [
    { z: -0.235, y: 0.034, w: 0, h: 0, nw: 2 }, // кончик клюва
    { z: -0.180, y: 0.045, w: 0.019, h: 0.026, nw: 2 },
    { z: -0.150, y: 0.050, w: 0.046, h: 0.050, nw: 2 }, // лоб
    { z: -0.105, y: 0.046, w: 0.050, h: 0.054, nw: 1.5 }, // затылок
    { z: -0.055, y: 0.012, w: 0.086, h: 0.090 }, // грудь
    { z: 0.015, y: 0.000, w: 0.090, h: 0.084 },
    { z: 0.075, y: 0.012, w: 0.060, h: 0.054 },
    { z: 0.120, y: 0.020, w: 0, h: 0 },
  ], { half, paint: (i, k, n) => (i <= 2 ? BLACK : i === 3 ? (n[1] > 0.4 ? GRAY : BLACK) : GRAY) });
  wings(b, [
    { x: 0.030, le: -0.058, te: 0.070, y: 0.028, t: 0.020, h: 0 },
    { x: 0.140, le: -0.064, te: 0.078, y: 0.028, t: 0.017, h: 0 },
    { x: 0.250, le: -0.070, te: 0.062, y: 0.028, t: 0.012, h: 0 }, // запястье
    { x: 0.370, le: -0.050, te: 0.066, y: 0.028, t: 0.008, h: 1 },
    { x: 0.475, le: 0.015, te: 0.015, y: 0.028, t: 0, h: 1 },
  ], { z0: -0.06, z1: 0.20, y0: -0.018, y1: 0.034, w0: 0.048, w1: 0.012, kc: 0.3 },
  { top: [BLACK, BLACK, BLACK, BLACK], bottom: [BLACK, BLACK, BLACK, BLACK], half });
  plate(b, fan([[0.026, 0.026, 0.09], [0.045, 0.020, 0.225], [0, 0.020, 0.235], [-0.045, 0.020, 0.225], [-0.026, 0.026, 0.09]]),
    { th: 0.006, top: BLACK, j: bodyJoint(half) });
  legs(b, { hip: [0.020, -0.012, 0.03], heel: [0.018, -0.010, 0.085] }, { hip: [0.022, -0.030, 0.015], foot: [0.025, 0.0] },
    { r: 0.0055, color: 0x161616, foot: 0.016, toe: 0.04, stand: 0.15, half });
  eyes(b, [0.0228, 0.058, -0.14], { size: 0.007, color: EYE, half });
  return { b, rig: { kind: 'bird', wing: [0.035, 0.028, 0.215], hip: [0.022, -0.030, 0.015], neck: [0, 0.02, -0.06], head: [0, 0.04, -0.10], body: [half, 0, 0] } };
}

// Обыкновенный тюлень: L 1.60. Серый с тёмными пятнами по граням, светлое брюхо, круглая голова, тёмный нос.
// Задние ласты — веером назад, передние — короткие у плеч.
function seal() {
  const b = new Build(), half = 0.8;
  const GRAY = 0x8b8b85, SPOT = 0x6a6b66, BELLY = 0xbab4a6, NOSE = 0x2b2b2b, EYE = 0x101010, FLIP = 0x6c6c66;
  const rng = mulberry32(11);
  loft(b, [
    { z: -0.800, y: 0.020, w: 0, h: 0, nw: 2 }, // нос
    { z: -0.760, y: 0.025, w: 0.110, h: 0.090, nw: 2 }, // морда
    { z: -0.665, y: 0.040, w: 0.200, h: 0.185, nw: 2 }, // голова
    { z: -0.565, y: 0.035, w: 0.215, h: 0.195, nw: 1.7 },
    { z: -0.460, y: 0.020, w: 0.260, h: 0.240, nw: 1.2 }, // шея
    { z: -0.300, y: 0.000, w: 0.400, h: 0.340 }, // плечи
    { z: -0.050, y: 0.000, w: 0.440, h: 0.380 },
    { z: 0.220, y: 0.000, w: 0.340, h: 0.280 }, // бёдра
    { z: 0.440, y: 0.000, w: 0.150, h: 0.110 },
    { z: 0.520, y: 0.000, w: 0, h: 0 },
  ], {
    n: 8, half,
    paint: (i, k, n) => (i === 0 ? (n[1] > -0.2 ? NOSE : GRAY) : n[1] < -0.45 ? BELLY : i >= 3 && rng() < 0.22 ? SPOT : GRAY),
  });
  plate(b, fan([[0.010, 0, 0.44], [0.065, 0, 0.44], [0.130, 0, 0.80], [0.075, 0, 0.755], [0.020, 0, 0.79]]),
    { th: 0.02, top: FLIP, mirrored: true, j: bodyJoint(half) });
  // передние ласты: плоскость наклонена наружу-вниз, вершины помечены как «ласт» (±1) — шевелятся при ползке
  const fl = [[0.150, -0.100, -0.36], [0.160, -0.110, -0.25], [0.270, -0.160, -0.21], [0.250, -0.150, -0.29]];
  plate(b, fan(fl), { th: 0.024, nrm: norm([0.45, 1, 0]), top: FLIP, mirrored: true, j: (p, side) => [side, 0, 0, sOf(p[2], half)] });
  eyes(b, [0.093, 0.081, -0.65], { size: 0.035, color: EYE, tilt: 0.42, half });
  return { b, rig: { kind: 'seal', wing: [0, 0, 0], hip: [0.155, -0.105, -0.30], neck: [0, 0, 0], head: [0, 0.02, -0.50], body: [half, 0.12, 0.05] } };
}

// Мелкая стайная рыбка (шпрот, сельдь): L 0.22. Спина сине-зелёная, бока серебристые, хвост вилкой.
function fish() {
  const b = new Build(), half = 0.11;
  const BACK = 0x2d5e6a, SILVER = 0xc6cfd2, BELLY = 0xe4e7e4, FIN = 0x46636a;
  loft(b, [
    { z: -0.110, y: 0.000, w: 0, h: 0 },
    { z: -0.078, y: 0.002, w: 0.018, h: 0.032 },
    { z: -0.020, y: 0.002, w: 0.024, h: 0.046 },
    { z: 0.040, y: 0.002, w: 0.015, h: 0.028 },
    { z: 0.074, y: 0.002, w: 0.006, h: 0.012 },
    { z: 0.084, y: 0.002, w: 0, h: 0 },
  ], { n: 4, a0: Math.PI / 4, half, paint: (i, k, n) => (n[1] > 0.5 ? BACK : n[1] < -0.5 ? BELLY : SILVER) });
  // хвост — вертикальная вилка, видна с обеих сторон
  const T = (p) => V(p, [0, 0, 0, sOf(p[2], half)]);
  const root = T([0, 0.002, 0.072]), up = T([0, 0.032, 0.11]), fork = T([0, 0.002, 0.096]), lo = T([0, -0.028, 0.11]);
  for (const s of [1, -1]) { b.tri(root, up, fork, FIN, [s, 0, 0]); b.tri(root, fork, lo, FIN, [s, 0, 0]); }
  return { b, rig: { kind: 'fish', wing: [0, 0, 0], hip: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], body: [half, 0.022, 0] } };
}

const BUILDERS = { gull, cormorant, swallow, crow, seal, fish };
export const MODEL_IDS = Object.keys(BUILDERS);

// { geometry, rig, tris } вида sp; геометрия своя на каждый вызов (у InstancedMesh на ней свои атрибуты инстансов)
export function buildModel(sp) {
  const { b, rig } = BUILDERS[sp]();
  return { geometry: b.geometry(), rig, tris: b.pos.length / 9 };
}

// Метка на воде (кольцо, пятно ряби): единичный диск, нормаль вверх; рисунок — в шейдере (material.js). Кольца
// по радиусу — чтобы диск ложился на волну (вершины смещает шейдер воды)
export const ringGeometry = () => new THREE.RingGeometry(0, 1, 28, 6).rotateX(-Math.PI / 2);
