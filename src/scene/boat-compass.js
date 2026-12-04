import * as THREE from 'three';
import { DEG } from '../config.js';
import { POINTS, pointOfSail } from '../physics/trim.js';
import { t } from '../i18n/index.js';

// Компас на воде вокруг лодки — мировой двойник развёрнутой розы приборов (#rose): картушка с рисками через 10°,
// буквами и цифрами (север — на −z, в мире не крутится), стрелка вымпельного ветра (куда дует) и жёлтая стрелка на цель.
// update(boat, target, waves), target — runner.target или null (стрелка цели только в задании); enabled — переключатель UI.
// Размеры — в единицах разметки #rose (кольцо r=56), K метров на единицу: кольцо 7 м, лодка 6 м внутри
const R_RING = 7;
const K = R_RING / 56;
const HALF = 60 * K; // полуразмер плоскости картушки: viewBox розы −60…60
const APP = 0x2f7fd1;   // --wind-app из style.css: вымпельный ветер — синий
const TARGET = 0xffc93c; // цвет маркера цели (quest-marker.js)
const DRIFT = 0xfff2c4;  // стрелка сноса: светлая, чтобы не путать с ветром (синий) и целью (жёлтый)
// Лодка всегда поверх компаса, как поверх воды: её материалы пишут этот бит стенсила там, где лодка видна,
// компас там не рисуется. Бит 1 — «дырка» в воде открытых лодок (waterline.js / water.js)
const BOAT_BIT = 2;

// пометить материалы лодки битом BOAT_BIT (вызывать один раз после createBoatMesh)
export function markBoatStencil(group) {
  group.traverse((o) => {
    if (!o.material) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      Object.assign(m, { stencilWrite: true, stencilRef: BOAT_BIT, stencilWriteMask: BOAT_BIT, stencilFuncMask: BOAT_BIT,
        stencilFunc: THREE.AlwaysStencilFunc, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp,
        stencilZPass: THREE.ReplaceStencilOp });
    }
  });
}

// картушка как roseTicks() в src/ui/hud.js: риски через 10°, буквы на 90°, цифры через 30° (в десятках градусов);
// рисуется один раз, верх холста — север. Линии светлые — на воде, а не на белой подложке панели.
// numbers = false — без цифр курса (под секторами остроты и курсов), буквы сторон света остаются
function drawCard(numbers = true) {
  const S = 1024, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  g.scale(S / 120, S / 120); // единицы viewBox
  g.lineCap = 'round';
  g.beginPath(); g.arc(0, 0, 56, 0, Math.PI * 2);
  g.fillStyle = 'rgba(255,255,255,0.1)'; g.fill();
  g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,250,240,0.95)'; g.stroke();
  g.lineWidth = 1; g.strokeStyle = 'rgba(255,250,240,0.85)';
  for (let a = 0; a < 360; a += 10) {
    const r1 = a % 90 === 0 ? 47 : a % 30 === 0 ? 50 : 53, s = Math.sin(a * Math.PI / 180), cy = -Math.cos(a * Math.PI / 180);
    g.beginPath(); g.moveTo(s * r1, cy * r1); g.lineTo(s * 56, cy * 56); g.stroke();
  }
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  const text = (a, r, str, font, fill, outline) => {
    g.save(); g.rotate(a * Math.PI / 180); g.translate(0, -r);
    g.font = font; g.lineWidth = outline; g.strokeStyle = 'rgba(44,52,64,0.55)'; g.strokeText(str, 0, 0);
    g.fillStyle = fill; g.fillText(str, 0, 0);
    g.restore();
  };
  for (let a = 0; a < 360; a += 30) {
    if (a % 90 === 0) {
      const l = 'NESW'[a / 90];
      text(a, 39, l, '800 9px Nunito, system-ui, sans-serif', l === 'N' ? '#6fb0ff' : l === 'S' ? '#ff7a5c' : '#fffaf0', 1.6);
    } else if (numbers) text(a, 42, String(a / 10), '700 6px Nunito, system-ui, sans-serif', 'rgba(255,250,240,0.9)', 1.2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// плоская фигура в XY (+y — куда смотрит) → на воду, +y становится −z (север при rotation.y = 0)
const flat = (pts) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x * K, y * K)))).rotateX(-Math.PI / 2);
// контур, раздвинутый наружу на d (ед. розы): вершины сдвигаются по биссектрисе со срезом-митрой — для обводки
function offset(pts, d) {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n]; area += x1 * y2 - x2 * y1; }
  const out = area > 0 ? 1 : -1; // против часовой — наружная нормаль справа от ребра
  const normal = ([x1, y1], [x2, y2]) => { const l = Math.hypot(x2 - x1, y2 - y1); return [out * (y2 - y1) / l, -out * (x2 - x1) / l]; };
  return pts.map((p, i) => {
    const a = normal(pts[(i + n - 1) % n], p), b = normal(p, pts[(i + 1) % n]);
    const k = d / (1 + a[0] * b[0] + a[1] * b[1]);
    return [p[0] + (a[0] + b[0]) * k, p[1] + (a[1] + b[1]) * k];
  });
}

// --- слои-подсказки для уроков: включаются по отдельности (меню по долгому нажатию на кнопку компаса) ---
export const COMPASS_LAYERS = Object.fromEntries(['sharp', 'points', 'tack', 'turn', 'name', 'drift'].map((k) => [k, t(`layer.${k}`)]));
const FONT = 'Nunito, system-ui, sans-serif';
const INK = 'rgba(255,250,240,0.95)', OUTLINE = 'rgba(44,52,64,0.6)';
const SHARP_COLORS = { dead: 'rgba(233,85,59,0.5)', close: 'rgba(59,178,115,0.4)', free: 'rgba(150,110,220,0.4)' };
// по курсам: мёртвый, бейдевинд, галфвинд, бакштаг, фордевинд (границы — POINTS)
const POINT_COLORS = ['rgba(233,85,59,0.5)', 'rgba(59,178,115,0.42)', 'rgba(255,201,60,0.42)', 'rgba(150,110,220,0.42)', 'rgba(70,120,220,0.45)'];
const POINT_LABELS = ['', 'close', 'beam', 'broad', 'run']; // подписи на воде — 'compass.point.<id>'
const STARBOARD = 'rgba(59,178,115,0.75)', PORT = 'rgba(233,85,59,0.75)'; // как ходовые огни: правый зелёный, левый красный
const R_IN = 24, R_OUT = 56; // полоса секторов: от лодки до внешнего края картушки, ед. розы (риски поверх)

// плоскость на воде с холстом: прямоугольник x0…x1, y0…y1 в ед. розы (+y — куда смотрит слой); px — пикселей на единицу.
// draw(g) рисует в ед. розы, как drawCard: «вверх» слоя — −y холста, углы — по часовой от верха
function canvasPlane(x0, x1, y0, y1, px, draw) {
  const c = document.createElement('canvas');
  c.width = Math.round((x1 - x0) * px); c.height = Math.round((y1 - y0) * px);
  const g = c.getContext('2d');
  g.scale(px, px); g.translate(-x0, y1);
  g.lineCap = 'round'; g.lineJoin = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle';
  draw(g);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const geo = new THREE.PlaneGeometry((x1 - x0) * K, (y1 - y0) * K).translate((x0 + x1) / 2 * K, (y0 + y1) / 2 * K, 0).rotateX(-Math.PI / 2);
  return { geo, tex, canvas: c, g };
}
const rad = (a) => (a - 90) * Math.PI / 180; // угол по часовой от верха → угол холста
function sector(g, r0, r1, a0, a1, fill) {
  g.beginPath(); g.arc(0, 0, r1, rad(a0), rad(a1)); g.arc(0, 0, r0, rad(a1), rad(a0), true); g.closePath();
  g.fillStyle = fill; g.fill();
}
function label(g, str, size) {
  g.font = `800 ${size}px ${FONT}`; g.lineWidth = size * 0.28; g.strokeStyle = OUTLINE; g.strokeText(str, 0, 0);
  g.fillStyle = INK; g.fillText(str, 0, 0);
}
// текст по дуге радиуса r с центром на угле a; на нижней половине — перевёрнут, чтобы читался снаружи-сверху
function arcText(g, str, r, a, size) {
  g.font = `800 ${size}px ${FONT}`;
  const ws = [...str].map((ch) => g.measureText(ch).width), span = ws.reduce((s, w) => s + w, 0) / r;
  const flip = Math.cos(a * Math.PI / 180) < -0.01;
  let ang = a * Math.PI / 180 + (flip ? span / 2 : -span / 2);
  [...str].forEach((ch, i) => {
    const d = ws[i] / r / 2;
    ang += flip ? -d : d;
    g.save(); g.rotate(ang); g.translate(0, -r); if (flip) g.rotate(Math.PI);
    label(g, ch, size);
    g.restore();
    ang += flip ? -d : d;
  });
}
// текст вдоль радиуса, читается от центра наружу
function radialText(g, str, r, a, size) {
  g.save(); g.rotate(a * Math.PI / 180); g.translate(0, -r);
  g.rotate(Math.cos(a * Math.PI / 180) < -0.01 ? Math.PI / 2 : -Math.PI / 2);
  label(g, str, size);
  g.restore();
}
// изогнутая стрелка по дуге r от a0 к a1 (наконечник у a1)
function arcArrow(g, r, a0, a1, color, w) {
  const dir = Math.sign(a1 - a0), back = a1 - dir * 7;
  g.beginPath(); g.arc(0, 0, r, rad(a0), rad(back), dir < 0);
  g.lineWidth = w + 1.4; g.strokeStyle = OUTLINE; g.stroke();
  g.lineWidth = w; g.strokeStyle = color; g.stroke();
  const p = (a, rr) => [Math.sin(a * Math.PI / 180) * rr, -Math.cos(a * Math.PI / 180) * rr];
  g.beginPath(); g.moveTo(...p(a1, r)); g.lineTo(...p(back, r + w * 1.6)); g.lineTo(...p(back, r - w * 1.6)); g.closePath();
  g.lineWidth = 1.2; g.strokeStyle = OUTLINE; g.stroke(); g.fillStyle = color; g.fill();
}

// острота: мёртвый угол ±22°, острые до 90°, полные дальше; верх — откуда дует истинный ветер
const drawSharp = (g) => {
  const dead = POINTS[0][0];
  sector(g, R_IN, R_OUT, -dead, dead, SHARP_COLORS.dead);
  for (const s of [1, -1]) {
    sector(g, R_IN, R_OUT, Math.min(s * dead, s * 90), Math.max(s * dead, s * 90), SHARP_COLORS.close);
    sector(g, R_IN, R_OUT, Math.min(s * 90, s * 180), Math.max(s * 90, s * 180), SHARP_COLORS.free);
    arcText(g, t('compass.sharp'), 35, s * 56, 5);
    arcText(g, t('compass.free'), 35, s * 135, 5);
  }
  arcText(g, t('compass.dead'), 35, 0, 3.6);
};
// курсы по POINTS; фордевинд — общий сектор через корму
const drawPoints = (g) => {
  const rm = (R_IN + R_OUT) / 2; // подписи — по середине полосы
  let a0 = 0;
  POINTS.forEach(([max], i) => {
    const a1 = Math.min(max, 180);
    for (const s of [1, -1]) {
      sector(g, R_IN, R_OUT, Math.min(s * a0, s * a1), Math.max(s * a0, s * a1), POINT_COLORS[i]);
      if (i > 0 && i < 4) radialText(g, t(`compass.point.${POINT_LABELS[i]}`), rm, s * (a0 + a1) / 2, 4.2);
    }
    a0 = max;
  });
  arcText(g, t('compass.dead'), rm, 0, 3.6);
  arcText(g, t('compass.point.run'), rm, 180, 4.2);
};
// галс: половина круга, где нос лодки при ветре справа (twa > 0) — правый галс. Нос с курсом h, ветер с windFrom = h + twa,
// значит при twa > 0 нос левее линии ветра (−x на слое, верх которого — ветер)
const TACK_R0 = 57.5, TACK_R1 = 63;
const drawTack = (g) => {
  sector(g, TACK_R0, TACK_R1, -180, 0, STARBOARD);
  sector(g, TACK_R0, TACK_R1, 0, 180, PORT);
  const rm = (TACK_R0 + TACK_R1) / 2;
  for (const a of [-55, -125]) arcText(g, t('compass.tackStbd'), rm, a, 4.2);
  for (const a of [55, 125]) arcText(g, t('compass.tackPort'), rm, a, 4.2);
};
// привестись / увалиться у носа; верх — нос, side = +1: ветер справа (twa > 0) — приводиться по часовой
const TURN_R = 68;
const drawTurn = (side) => (g) => {
  arcArrow(g, TURN_R, side * 4, side * 40, '#ffb347', 2.2);
  arcArrow(g, TURN_R, -side * 4, -side * 40, '#ffffff', 2.2);
  arcText(g, t('compass.luff'), TURN_R + 6, side * 22, 4.6);
  arcText(g, t('compass.bear'), TURN_R + 6, -side * 22, 4.6);
};

export function createBoatCompass(scene) {
  const group = new THREE.Group();
  group.name = 'boat-compass';
  group.visible = false;
  scene.add(group);
  // всё плоское: прозрачный DoubleSide three иначе рисует в два прохода (задние грани, потом передние),
  // перекидывая side с needsUpdate, — и каждый кадр заново подбирает программу шейдера
  const mat = (opts) => new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    // где видна лодка — не рисовать (markBoatStencil)
    stencilWrite: true, stencilRef: BOAT_BIT, stencilFuncMask: BOAT_BIT, stencilWriteMask: 0, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
    ...opts,
  });
  const cardTex = drawCard();
  let cardTexPlain = null; // без цифр — при первом включении секторов
  const card = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2), mat({ map: cardTex }));
  // стрелка ветра поперёк круга, остриём по ветру (как #rose-app: линия −52…40, наконечник до 53, на розе он внизу)
  const windPts = [[-1.6, -52], [1.6, -52], [1.6, 40], [6, 40], [0, 53], [-6, 40], [-1.6, 40]];
  const wind = new THREE.Mesh(flat(windPts), mat({ color: APP, opacity: 0.95 }));
  // тонкая белая обводка: синяя стрелка на синей воде без неё теряется (≈ 10 см)
  wind.add(new THREE.Mesh(flat(offset(windPts, 0.8)), mat({ color: 0xffffff, opacity: 0.9 })));
  wind.children[0].renderOrder = 3;
  // цель: треугольник на кольце остриём наружу (#rose-target)
  const target = new THREE.Mesh(flat([[0, 59], [-6, 46], [6, 46]]), mat({ color: TARGET, opacity: 0.95 }));
  card.renderOrder = 2; wind.renderOrder = 4; target.renderOrder = 4;
  group.add(card, wind, target);
  let enabled = true;

  // слои создаются при первом включении (холсты и шрифт — только когда нужны)
  const on = Object.fromEntries(Object.keys(COMPASS_LAYERS).map((k) => [k, false]));
  const meshes = {};
  const plane = (p, order) => {
    const m = new THREE.Mesh(p.geo, mat({ map: p.tex }));
    m.renderOrder = order;
    group.add(m);
    return m;
  };
  let nameText = '', namePlane = null, pos = -1;
  const NAME_W = 130, NAME_H = 14, NAME_R = 82; // ед. розы: подпись за кольцом со стороны камеры
  const build = {
    // сектора — под картушкой (риски и цифры поверх)
    sharp: () => plane(canvasPlane(-R_OUT, R_OUT, -R_OUT, R_OUT, 10, drawSharp), 1),
    points: () => plane(canvasPlane(-R_OUT, R_OUT, -R_OUT, R_OUT, 10, drawPoints), 1),
    tack: () => plane(canvasPlane(-TACK_R1, TACK_R1, -TACK_R1, TACK_R1, 8, drawTack), 3),
    turn: () => {
      // только полоса у носа; две текстуры — по борту, откуда ветер (текст не зеркалим)
      const box = [-60, 60, 30, TURN_R + 11];
      const [a, b] = [1, -1].map((s) => canvasPlane(...box, 8, drawTurn(s)));
      const m = plane(a, 3);
      m.userData.tex = { 1: a.tex, [-1]: b.tex };
      return m;
    },
    // снос: стрелка, куда лодка движется на самом деле, и тонкая риска носа для сравнения (за кольцом, по носу)
    drift: () => {
      const g = new THREE.Group();
      const arrow = [[-1.4, 60], [1.4, 60], [1.4, 80], [5, 80], [0, 91], [-5, 80], [-1.4, 80]];
      const m = new THREE.Mesh(flat(arrow), mat({ color: DRIFT, opacity: 0.95 }));
      const edge = new THREE.Mesh(flat(offset(arrow, 0.8)), mat({ color: 0x2c3440, opacity: 0.6 }));
      const bow = new THREE.Mesh(flat([[-0.7, 60], [0.7, 60], [0.7, 88], [-0.7, 88]]), mat({ color: 0xffffff, opacity: 0.7 }));
      edge.renderOrder = 3; m.renderOrder = 4; bow.renderOrder = 3;
      const track = new THREE.Group();
      track.add(edge, m);
      g.add(bow, track);
      g.userData = { bow, track };
      group.add(g);
      return g;
    },
    name: () => {
      namePlane = canvasPlane(-NAME_W / 2, NAME_W / 2, -NAME_H / 2, NAME_H / 2, 12, () => {});
      return plane(namePlane, 3);
    },
  };
  const drawName = (str) => {
    const { canvas: c, g } = namePlane;
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); g.restore();
    // длинные названия («Фордевинд правого галса») ужимаем, чтобы влезали в плоскость
    g.font = `800 6.5px ${FONT}`;
    label(g, str, Math.min(6.5, 6.5 * (NAME_W - 6) / g.measureText(str).width));
    namePlane.tex.needsUpdate = true;
  };
  const up = new THREE.Vector3();

  const update = (boat, tgt, waves, camera) => {
    group.visible = enabled;
    if (!enabled) return;
    // вода непрозрачная и пишет глубину: гребни выше картушки её режут — поднимаем на высоту волны
    group.position.set(boat.x, waves.sample(boat.x, boat.z).h + waves.sigHeight + 0.1, boat.z);
    // мировой курс h (по часовой от севера) → rotation.y = −h. Ветер дует на курс psi + awa + π
    wind.rotation.y = -(boat.psi + boat.aw.awa + Math.PI);
    target.visible = !!tgt;
    if (tgt) target.rotation.y = -tgt.bearing;

    // слои: от истинного ветра (откуда дует: psi + twa), как курс к ветру в HUD
    const twa = boat.aw.twa, windFrom = boat.psi + twa, side = twa >= 0 ? 1 : -1;
    const want = { ...on, sharp: on.sharp && !on.points }; // курсы подробнее остроты — вместе не рисуем
    for (const k in want) {
      if (want[k] && !meshes[k]) meshes[k] = build[k]();
      if (meshes[k]) meshes[k].visible = want[k];
    }
    const plain = want.sharp || want.points; // цифры курса под секторами мешают — прячем
    if (plain && !cardTexPlain) cardTexPlain = drawCard(false);
    card.material.map = plain ? cardTexPlain : cardTex;
    if (want.sharp) meshes.sharp.rotation.y = -windFrom;
    if (want.points) meshes.points.rotation.y = -windFrom;
    if (want.tack) meshes.tack.rotation.y = -windFrom;
    if (want.turn) {
      meshes.turn.rotation.y = -boat.psi;
      meshes.turn.material.map = meshes.turn.userData.tex[side];
    }
    if (want.drift) {
      // угол сноса удвоен: 3–8° у настоящей лодки на глаз почти не видны
      const { bow, track } = meshes.drift.userData;
      bow.rotation.y = track.rotation.y = -boat.psi;
      if (boat.speed > 0.3) track.rotation.y = -(boat.psi + 2 * boat.leeway);
    }
    if (want.name) {
      pos = pointOfSail(Math.abs(twa) / DEG, pos);
      const str = t(`point.${POINTS[pos][1]}`) + (pos ? ' ' + t(side > 0 ? 'compass.ofStarboard' : 'compass.ofPort') : '');
      if (str !== nameText) drawName(nameText = str);
      // верх подписи — верх экрана, спроецированный на воду: читается с любой камеры, включая «сверху»
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      const b = Math.atan2(up.x, -up.z);
      meshes.name.rotation.y = -b;
      meshes.name.position.set(-Math.sin(b) * NAME_R * K, 0, Math.cos(b) * NAME_R * K);
    }
  };
  return {
    group, update,
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; if (!enabled) group.visible = false; },
    get layers() { return { ...on }; },
    setLayer(k, v) { if (k in on) on[k] = !!v; },
  };
}
