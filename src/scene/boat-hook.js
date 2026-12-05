import * as THREE from 'three';
import { mergeStatic } from './merge-static.js';
import { obstaclePoint } from '../physics/obstacles.js';
import { createGait } from './sailor-gait.js';

// Отпорный крюк и рулевой в режиме «Отталкивать» (src/physics/push.js).
// Рулевой идёт от сиденья к точке (push.station: комингс своего борта, нос, корма) по пути из boat-mesh.js,
// там в руках появляется крюк. Пока держат ось, цикл: поставить наконечник на опору (дно или препятствие),
// толкнуть (наконечник неподвижен в мире, руки скользят по шесту), вынуть. Оси отпущены — шест наготове.
// После выключения режима рулевой тем же путём возвращается на сиденье.
// СК — модели лодки (group в boat-mesh.js): +X правый борт, +Y вверх, −Z нос.

const POLE_L = 2.4;          // м, длина шеста
const POLE_R = 0.0175;       // м, радиус
const CYCLE = [0.3, 0.8, 0.4]; // с: поставить, толкнуть, вынуть
const STROKE = 0.5;          // м, ход рук за толчок
const REACH_OUT = 1.2;       // м: наконечник на дне — так далеко от точки (по горизонтали)
const DEPTH_MAX = 2.0;       // м: глубже наконечник не опускаем
const OBST_Y = 0.75;         // м над водой: упор в препятствие — верх буя, край мостков (ниже шест прошёл бы сквозь нос)
const GRIP_HALF = 0.25;      // м: руки на шесте — по обе стороны от середины хвата
const TIP_K = 12;            // 1/с: наконечник догоняет цель вне толчка

// шест: дерево вдоль +Y от наконечника (начало координат) и латунные пика с крюком внизу
function buildPole(mat) {
  const g = new THREE.Group();
  const add = (geo, m) => { const o = new THREE.Mesh(geo, m); o.castShadow = true; g.add(o); return o; };
  add(new THREE.CylinderGeometry(POLE_R, POLE_R, POLE_L - 0.12, 6).translate(0, 0.12 + (POLE_L - 0.12) / 2, 0), mat.wood);
  add(new THREE.CylinderGeometry(POLE_R * 1.15, POLE_R * 1.15, 0.12, 6).translate(0, 0.06, 0), mat.metal); // втулка
  add(new THREE.ConeGeometry(POLE_R, 0.1, 6).rotateX(Math.PI).translate(0, -0.05, 0), mat.metal);       // пика
  add(new THREE.TorusGeometry(0.045, 0.009, 4, 8, Math.PI * 1.25).rotateZ(-Math.PI * 0.15).translate(0.045, 0.06, 0), mat.metal); // крюк
  mergeStatic(g);
  g.visible = false;
  return g;
}

const smootherstep = (u) => THREE.MathUtils.smootherstep(u, 0, 1);
// угол to + 2πk, ближайший к from
const nearAngle = (from, to) => to + 2 * Math.PI * Math.round((from - to) / (2 * Math.PI));

// station(name, side) → { pos, rotY, lean, out: Vector3 (наружу от точки, СК модели), path: Vector3[] — точки пути после сиденья,
//   travel: true — по пути смотреть вперёд по ходу (на нос и корму); false — короткая пересадка (комингс) }
export function createBoatHook({ mat, station }) {
  const pole = buildPole(mat);
  const gait = createGait(); // шаги, раскачка и наклоны в пути (sailor-gait.js)
  let walking = false;

  // u — видимый путь 0…1 (0 — сиденье, 1 — точка); key — для какой точки построен путь
  let u = 0, key = '', way = null, lens = null, total = 0;
  let phase = -1, cycleT = 0;            // фаза цикла толчка (−1 — шест наготове) и время в ней
  let held = false;
  const tipW = new THREE.Vector3(), plantW = new THREE.Vector3(), tipTarget = new THREE.Vector3();
  let tipInit = false;
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), grip = new THREE.Vector3(), poleDir = new THREE.Vector3();
  const F = new THREE.Vector3(), strokeDir = new THREE.Vector3(), outW = new THREE.Vector3(), pW = new THREE.Vector3();
  const hands = [new THREE.Vector3(), new THREE.Vector3()], handTargets = [null, null];
  const Y = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), qGroup = new THREE.Quaternion();
  const obsPt = { x: 0, z: 0 };
  const res = { active: false, working: false, hands: handTargets, look: tipW, duck: 0, swing: 0 };

  function buildWay(st, seatPos) {
    way = [seatPos.clone(), ...st.path, st.pos];
    lens = [0];
    for (let i = 1; i < way.length; i++) lens.push(lens[i - 1] + way[i].distanceTo(way[i - 1]));
    total = lens[lens.length - 1] || 1e-6;
  }
  // точка пути по доле длины d и направление сегмента
  function along(d, out, dir) {
    const s = d * total;
    let i = 1;
    while (i < way.length - 1 && lens[i] < s) i++;
    const a = way[i - 1], b = way[i], t = (s - lens[i - 1]) / Math.max(1e-6, lens[i] - lens[i - 1]);
    out.lerpVectors(a, b, Math.min(1, Math.max(0, t)));
    dir.subVectors(b, a);
    return out;
  }

  // dt — шаг кадра; push — src/physics/push.js (null — режима нет); crew — группа рулевого (поза сиденья уже выставлена);
  // seat — { rotY, lean } позы сиденья; group — лодка; boat — физика; depthAt(x, z) — глубина, м (необязательно)
  function update(dt, push, crew, seat, group, boat, depthAt) {
    const on = !!push?.on;
    if (on) {
      const k = `${push.station}:${push.side}`;
      key = k;
      // путь к точке — синхронно с физикой (push.walk); если режим включили на обратном пути — от текущего места
      u = Math.max(u, push.walk);
    } else if (u > 0) {
      u = Math.max(0, u - dt / (push?.transit || 1));
    }
    res.active = u > 0;
    res.working = false;
    res.duck = 0;
    res.swing = 0;
    pole.visible = false;
    if (!res.active) { phase = -1; tipInit = false; walking = false; return res; }

    const [name, sideStr] = key.split(':');
    const st = station(name, +sideStr);
    buildWay(st, crew.position);
    const e = smootherstep(u);
    if (u < 1) {
      // в пути: позиция по длине дуги, пригнувшись, походка — sailor-gait.js; поворот — по ходу или плавно в позу точки
      along(e, tmp, tmp2);
      crew.position.copy(tmp);
      const endYaw = nearAngle(seat.rotY, st.rotY);
      let yaw = seat.rotY + (endYaw - seat.rotY) * e;
      if (st.travel && tmp2.lengthSq() > 1e-8) {
        const go = nearAngle(seat.rotY, Math.atan2(tmp2.x, tmp2.z) + (on ? 0 : Math.PI)); // назад — тоже лицом по ходу
        const wA = THREE.MathUtils.smoothstep(e * total, 0, 0.4), wB = THREE.MathUtils.smoothstep(e * total, total - 0.4, total);
        yaw = THREE.MathUtils.lerp(THREE.MathUtils.lerp(seat.rotY, go, wA), nearAngle(go, st.rotY), wB);
      }
      // ходьба — по сдвигу точки за кадр; первый кадр пути — без скачка
      if (!walking) { gait.reset(tmp.x, tmp.z, yaw); walking = true; }
      const g = gait.update(dt, tmp.x, tmp.z, yaw);
      crew.position.y += g.y;
      res.swing = g.swing;
      crew.rotation.set(seat.lean + (st.lean - seat.lean) * e + g.pitch, yaw + g.yaw, g.roll, 'YXZ');
      res.duck = st.travel ? 0.6 * Math.sin(Math.PI * e) : 0.3 * Math.sin(Math.PI * e);
      phase = -1; tipInit = false;
      return res;
    }

    // на точке
    walking = false;
    crew.position.copy(st.pos);
    crew.rotation.set(st.lean, st.rotY, 0, 'YXZ');
    if (!on || !push.ready) return res;
    res.working = true;
    pole.visible = true;
    group.updateMatrixWorld(true);
    group.getWorldQuaternion(qGroup);

    // сила на лодку в точке (СК модели): ход вдоль ДП, поворот — поперёк (на носу CW — вправо, у кормы — влево)
    const inp = push.input, xPhys = -st.pos.z;
    F.set(Math.sign(xPhys || -1) * inp.turn, 0, -inp.move);
    const pushing = F.lengthSq() > 0.01;
    if (pushing) F.normalize();
    // руки ходят по −F относительно лодки (толкаем — к опоре, тянем — от неё)
    strokeDir.copy(F).negate();
    outW.copy(st.out).applyQuaternion(qGroup);
    pW.copy(st.pos); pW.y += 0.5; group.localToWorld(pW); // точка хвата в мире (у плеч)

    // цель наконечника: препятствие — точка его края; дно — снаружи по направлению опоры
    const lifted = (out) => {
      if (push.target) {
        obstaclePoint(push.target, pW.x, pW.z, obsPt);
        return out.set(obsPt.x, OBST_Y, obsPt.z);
      }
      // опора по −F, если она снаружи, иначе по +F (тянем); всегда с выносом наружу
      tmp.copy(F).applyQuaternion(qGroup).multiplyScalar(-1);
      if (pushing && tmp.dot(outW) < 0) tmp.negate();
      if (!pushing) tmp.set(0, 0, 0);
      tmp.addScaledVector(outW, 0.9).setY(0).normalize();
      out.copy(pW).addScaledVector(tmp, REACH_OUT);
      out.y = 0.25;
      return out;
    };
    const planted = (out) => {
      lifted(out);
      if (!push.target) out.y = -Math.min(DEPTH_MAX, Math.max(0.3, depthAt ? depthAt(out.x, out.z) : 1.2));
      return out;
    };

    // цикл
    if (pushing && phase < 0) { phase = 0; cycleT = 0; }
    if (phase >= 0) {
      cycleT += dt;
      while (phase >= 0 && cycleT >= CYCLE[phase]) {
        cycleT -= CYCLE[phase];
        phase = phase === 2 ? (pushing ? 0 : -1) : phase + 1;
        if (phase === 1) planted(plantW); // наконечник встал — дальше неподвижен в мире
      }
    }
    held = phase === 1;
    let strokeU = 0;
    if (phase === 0) { planted(tipTarget); strokeU = 0; }
    else if (phase === 1) { tipTarget.copy(plantW); strokeU = cycleT / CYCLE[1]; }
    else if (phase === 2) { lifted(tipTarget); strokeU = 1 - cycleT / CYCLE[2]; }
    else { lifted(tipTarget); tipTarget.y = 0.6; strokeU = 0.3; }
    if (!tipInit) { tipW.copy(tipTarget); tipInit = true; }
    else if (held) tipW.copy(plantW);
    else tipW.lerp(tipTarget, Math.min(1, dt * TIP_K));

    // хват: у плеч и чуть наружу, сдвинут вдоль хода рук; руки — по шесту по обе стороны
    // у препятствия (оно вплотную к корпусу) хват ниже и ближе к себе, иначе шест стоит торчком
    if (push.target) { grip.copy(st.pos).addScaledVector(st.out, -0.15); grip.y += 0.4; }
    else { grip.copy(st.pos).addScaledVector(st.out, 0.3); grip.y += 0.5; }
    grip.addScaledVector(strokeDir, (smootherstep(strokeU) - 0.5) * STROKE);
    group.localToWorld(grip);
    poleDir.subVectors(grip, tipW).normalize();
    hands[0].copy(grip).addScaledVector(poleDir, -GRIP_HALF);
    hands[1].copy(grip).addScaledVector(poleDir, GRIP_HALF);
    handTargets[0] = hands[0]; handTargets[1] = hands[1];
    return res;
  }

  // шест — по фактическим рукам (после sailor.update): от наконечника через середину хвата
  function placePole(group, sailorHands) {
    if (!pole.visible) return;
    sailorHands[0].getWorldPosition(tmp); sailorHands[1].getWorldPosition(tmp2);
    tmp.add(tmp2).multiplyScalar(0.5);
    group.worldToLocal(tmp);
    tmp2.copy(tipW);
    group.worldToLocal(tmp2);
    poleDir.subVectors(tmp, tmp2).normalize();
    pole.position.copy(tmp2);
    pole.quaternion.copy(q.setFromUnitVectors(Y, poleDir));
  }

  // reset — рулевой снова на сиденье без перехода (стенд моряка перематывает анимацию назад)
  function reset() { u = 0; phase = -1; tipInit = false; walking = false; pole.visible = false; }

  return { pole, update, placePole, reset, state: () => ({ u, phase, key, tip: tipW.clone() }) };
}
