// Отпорный крюк: лодка застряла на мели или упёрлась в берег, буй, мостки — экипаж отталкивается от дна
// или препятствия. Режим включает игрок (переключатель «Отталкивать»), работает, пока парус не тянет:
// полощет или спущен. Руль в ДП, шкот замер, где был; ось руля поворачивает лодку на месте, ось шкота
// двигает вперёд-назад (физика — Boat.step, controls.push). Режим выключается сам, когда лодка
// свободна, парус заработал или лодка перевернулась.
// Откуда отталкиваться (station): мелко — с комингса своего борта от дна; уткнулись в буй или мостки на глубине —
// с места касания (нос, корма, борт) от препятствия. Рулевой сначала туда идёт (walk 0→1 за transit с),
// и только потом лодка слушается: до этого оси нулевые. Анимация — src/scene/boat-hook.js.
// Без three и DOM: тестируется в jsc (src/debug/run-push.mjs).
import { HULL_CIRCLES, obstacleGap } from './obstacles.js';

const FREE = 2;            // м: глубже и дальше от берега и препятствий от любой точки корпуса — лодка свободна
const TOUCH_GAP = 0.3;     // м: корпус ближе к препятствию — касается
const CONTACT_HOLD = 3;    // с: касание держится после последнего (на волнении касания мерцают)
const STILL = 0.3;         // м/с: медленнее у берега или препятствия — тоже застряла (без паруса лодке не уйти)
const SAIL_HOLD = 0.3;     // с: парус должен тянуть столько, чтобы режим выключился (статус мерцает на границе)
const REACH = 3 + FREE + 1.5; // м: дальше от ЦТ лодки препятствие не важно (корпус 3 м от ЦТ + радиус круга)
const BOW_S = 1.6, STERN_S = -2.2; // м от ЦТ: касание кругом корпуса не ближе к середине — нос / корма
export const TRANSIT = { side: 0.7, stern: 1.2, bow: 2.6 }; // с: путь рулевого до точки
// подсказки — ключи словаря (src/i18n/ru.js)
export const PUSH_EASE = 'warn.pushEase';
export const PUSH_STOP = 'warn.pushStop';

export function createPush() {
  const near = [];
  const out = { rudder: 0, rudderAngle: 0, sheet: 0, sheetAngle: 0, board: 0, crewPos: 0, push: { turn: 0, move: 0 } };
  let contactTimer = 0, sailTimer = 0;
  // последний шаг: мелко ли под корпусом и ближайшее препятствие (круг корпуса s, борт) — для выбора точки
  let shallow = false, nearObs = null, nearS = 0, nearSide = 1, nearGap = Infinity;
  const p = {
    on: false,
    available: false, // показать переключатель
    contact: false,   // касание дна или препятствия за последние CONTACT_HOLD с, лодка не свободна
    stuck: false,     // застряла: касание или почти стоит, и лодка не свободна
    free: true,       // далеко от мели, берега и препятствий
    sailIdle: false,  // парус полощет или спущен
    hint: '',         // подсказка: застряла, а парус тянет ('' — нет)
    ended: '',        // режим выключился сам: 'free' | 'sail' | 'capsize'; читатель сбрасывает
    sheetHold: 0,     // угол шкота на момент включения
    station: 'side',  // откуда отталкиваемся: 'side' (комингс) | 'bow' | 'stern'
    side: 1,          // борт точки 'side': +1 правый, −1 левый
    target: null,     // препятствие, от которого отталкиваемся (null — от дна)
    walk: 1,          // путь рулевого до точки, 0…1
    transit: 0,       // с, длина пути
    ready: false,     // рулевой на месте, крюк в руках — лодка слушается
    input: out.push,  // оси, которые реально идут в физику (для анимации)

    reset() {
      p.on = false; p.available = false; p.contact = false; p.stuck = false; p.free = true; p.hint = ''; p.ended = '';
      contactTimer = 0; sailTimer = 0;
      p.walk = 1; p.ready = false; p.target = null;
      out.push.turn = out.push.move = 0;
    },

    // на каждый шаг физики, после boat.step; shore — карта берега (info), obstacles — буи и мостки (оба необязательны).
    // assisted — шкот ведёт ассистент: подсказка про ход «стоп», а не про шкот
    update(dt, boat, shore, obstacles, assisted = false) {
      const fwdX = Math.sin(boat.psi), fwdZ = -Math.cos(boat.psi);
      const list = obstacles ? obstacles.near(boat.x, boat.z, REACH, near) : near;
      if (!obstacles) near.length = 0;
      let free = true, touch = false;
      shallow = boat.aground; nearObs = null; nearGap = Infinity;
      for (const [s, r] of HULL_CIRCLES) {
        const x = boat.x + fwdX * s, z = boat.z + fwdZ * s;
        if (shore) {
          const i = shore.info(x, z);
          if (i.depth <= FREE || i.dist - r <= FREE) free = false;
          if (i.depth <= FREE) shallow = true;
        }
        for (const o of list) {
          const g = obstacleGap(o, x, z) - r;
          if (g <= FREE) free = false;
          if (g < TOUCH_GAP) touch = true;
          if (g < nearGap) {
            nearGap = g; nearObs = o; nearS = s;
            // борт препятствия: проекция на правый борт (cos psi, sin psi)
            const ox = o.x - boat.x, oz = o.z - boat.z;
            nearSide = Math.sign(ox * Math.cos(boat.psi) + oz * Math.sin(boat.psi)) || 1;
          }
        }
      }
      p.free = free;
      contactTimer = boat.aground || touch ? CONTACT_HOLD : Math.max(0, contactTimer - dt);
      p.contact = contactTimer > 0 && !free;
      p.stuck = p.contact || (!free && boat.speed < STILL);
      const st = boat.sail.status;
      p.sailIdle = st === 'luff' || st === 'down';
      sailTimer = p.sailIdle ? 0 : sailTimer + dt;

      if (p.on && p.walk < 1) {
        p.walk = Math.min(1, p.walk + dt / p.transit);
        p.ready = p.walk >= 1;
      }
      if (p.on) {
        const why = boat.capsized ? 'capsize' : free ? 'free' : sailTimer >= SAIL_HOLD ? 'sail' : '';
        if (why) { p.on = false; p.ended = why; p.ready = false; }
      }
      if (!p.on) out.push.turn = out.push.move = 0;
      p.available = p.on || (p.stuck && !boat.capsized);
      // подсказка — только после касания: медленно у буя с рабочим парусом — не застряли
      p.hint = p.contact && !p.on && !p.sailIdle && !boat.capsized ? (assisted ? PUSH_STOP : PUSH_EASE) : '';
    },

    // переключатель; false — включить нельзя (не застряли или парус тянет)
    toggle(boat) {
      if (p.on) { p.on = false; p.ready = false; return true; }
      if (!p.available || !p.sailIdle || boat.capsized) return false;
      p.on = true;
      p.ended = '';
      p.sheetHold = boat.sail.sheet;
      // мелко — с комингса своего борта от дна; иначе — от ближайшего препятствия с места касания
      p.target = null; p.station = 'side'; p.side = boat.crewSeat?.side || 1;
      if (!shallow && nearObs && nearGap < FREE) {
        p.target = nearObs;
        p.station = nearS >= BOW_S ? 'bow' : nearS <= STERN_S ? 'stern' : 'side';
        if (p.station === 'side') p.side = nearSide;
      }
      p.transit = TRANSIT[p.station];
      p.walk = 0; p.ready = false;
      return true;
    },

    // органы управления на шаг: руль в ДП, шкот замер; base — оси игрока (руль → поворот, шкот → ход),
    // c — что пошло бы в лодку без крюка (ввод игрока или ассистент): из него шверт и рулевой
    controls(base, c) {
      out.rudder = 0; out.rudderAngle = 0;
      out.sheet = 0; out.sheetAngle = p.sheetHold;
      out.board = c.board || 0;
      out.crewPos = c.crewPos || 0;
      // пока рулевой идёт к точке, крюк ещё не в руках
      out.push.turn = p.ready ? base.rudder || 0 : 0;
      out.push.move = p.ready ? base.sheet || 0 : 0;
      return out;
    },
  };
  return p;
}
