import * as THREE from 'three';

// Компас на воде вокруг лодки — мировой двойник развёрнутой розы приборов (#rose): картушка с рисками через 10°,
// буквами и цифрами (север — на −z, в мире не крутится), стрелка вымпельного ветра (куда дует) и жёлтая стрелка на цель.
// update(boat, target, waves), target — runner.target или null (стрелка цели только в задании); enabled — переключатель UI.
// Размеры — в единицах разметки #rose (кольцо r=56), K метров на единицу: кольцо 7 м, лодка 6 м внутри
const R_RING = 7;
const K = R_RING / 56;
const HALF = 60 * K; // полуразмер плоскости картушки: viewBox розы −60…60
const APP = 0x2f7fd1;   // --wind-app из style.css: вымпельный ветер — синий
const TARGET = 0xffc93c; // цвет маркера цели (quest-marker.js)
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
// рисуется один раз, верх холста — север. Линии светлые — на воде, а не на белой подложке панели
function drawCard() {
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
    } else text(a, 42, String(a / 10), '700 6px Nunito, system-ui, sans-serif', 'rgba(255,250,240,0.9)', 1.2);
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

export function createBoatCompass(scene) {
  const group = new THREE.Group();
  group.name = 'boat-compass';
  group.visible = false;
  scene.add(group);
  const mat = (opts) => new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // где видна лодка — не рисовать (markBoatStencil)
    stencilWrite: true, stencilRef: BOAT_BIT, stencilFuncMask: BOAT_BIT, stencilWriteMask: 0, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
    ...opts,
  });
  const card = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2), mat({ map: drawCard() }));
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

  const update = (boat, tgt, waves) => {
    group.visible = enabled;
    if (!enabled) return;
    // вода непрозрачная и пишет глубину: гребни выше картушки её режут — поднимаем на высоту волны
    group.position.set(boat.x, waves.sample(boat.x, boat.z).h + waves.sigHeight + 0.1, boat.z);
    // мировой курс h (по часовой от севера) → rotation.y = −h. Ветер дует на курс psi + awa + π
    wind.rotation.y = -(boat.psi + boat.aw.awa + Math.PI);
    target.visible = !!tgt;
    if (tgt) target.rotation.y = -tgt.bearing;
  };
  return {
    group, update,
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; if (!enabled) group.visible = false; },
  };
}
