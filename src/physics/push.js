// Отпорный крюк: лодка застряла на мели или упёрлась в берег, буй, мостки — экипаж отталкивается от дна
// или препятствия. Режим включает игрок (переключатель «Отталкивать»), работает, пока парус не тянет:
// полощет или спущен. Руль в ДП, шкот замер, где был; ось руля поворачивает лодку на месте, ось шкота
// двигает вперёд-назад (физика — Boat.step, controls.push). Режим выключается сам, когда лодка
// свободна, парус заработал или лодка перевернулась.
// Без three и DOM: тестируется в jsc (src/debug/run-push.mjs).
import { HULL_CIRCLES, obstacleGap } from './obstacles.js';

const FREE = 2;            // м: глубже и дальше от берега и препятствий от любой точки корпуса — лодка свободна
const TOUCH_GAP = 0.3;     // м: корпус ближе к препятствию — касается
const CONTACT_HOLD = 3;    // с: касание держится после последнего (на волнении касания мерцают)
const STILL = 0.3;         // м/с: медленнее у берега или препятствия — тоже застряла (без паруса лодке не уйти)
const SAIL_HOLD = 0.3;     // с: парус должен тянуть столько, чтобы режим выключился (статус мерцает на границе)
const REACH = 3 + FREE + 1.5; // м: дальше от ЦТ лодки препятствие не важно (корпус 3 м от ЦТ + радиус круга)
// подсказки — ключи словаря (src/i18n/ru.js)
export const PUSH_EASE = 'warn.pushEase';
export const PUSH_STOP = 'warn.pushStop';

export function createPush() {
  const near = [];
  const out = { rudder: 0, rudderAngle: 0, sheet: 0, sheetAngle: 0, board: 0, crewPos: 0, push: { turn: 0, move: 0 } };
  let contactTimer = 0, sailTimer = 0;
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

    reset() {
      p.on = false; p.available = false; p.contact = false; p.stuck = false; p.free = true; p.hint = ''; p.ended = '';
      contactTimer = 0; sailTimer = 0;
    },

    // на каждый шаг физики, после boat.step; shore — карта берега (info), obstacles — буи и мостки (оба необязательны).
    // assisted — шкот ведёт ассистент: подсказка про ход «стоп», а не про шкот
    update(dt, boat, shore, obstacles, assisted = false) {
      const fwdX = Math.sin(boat.psi), fwdZ = -Math.cos(boat.psi);
      const list = obstacles ? obstacles.near(boat.x, boat.z, REACH, near) : near;
      if (!obstacles) near.length = 0;
      let free = true, touch = false;
      for (const [s, r] of HULL_CIRCLES) {
        const x = boat.x + fwdX * s, z = boat.z + fwdZ * s;
        if (shore) {
          const i = shore.info(x, z);
          if (i.depth <= FREE || i.dist - r <= FREE) free = false;
        }
        for (const o of list) {
          const g = obstacleGap(o, x, z) - r;
          if (g <= FREE) free = false;
          if (g < TOUCH_GAP) touch = true;
        }
      }
      p.free = free;
      contactTimer = boat.aground || touch ? CONTACT_HOLD : Math.max(0, contactTimer - dt);
      p.contact = contactTimer > 0 && !free;
      p.stuck = p.contact || (!free && boat.speed < STILL);
      const st = boat.sail.status;
      p.sailIdle = st === 'luff' || st === 'down';
      sailTimer = p.sailIdle ? 0 : sailTimer + dt;

      if (p.on) {
        const why = boat.capsized ? 'capsize' : free ? 'free' : sailTimer >= SAIL_HOLD ? 'sail' : '';
        if (why) { p.on = false; p.ended = why; }
      }
      p.available = p.on || (p.stuck && !boat.capsized);
      // подсказка — только после касания: медленно у буя с рабочим парусом — не застряли
      p.hint = p.contact && !p.on && !p.sailIdle && !boat.capsized ? (assisted ? PUSH_STOP : PUSH_EASE) : '';
    },

    // переключатель; false — включить нельзя (не застряли или парус тянет)
    toggle(boat) {
      if (p.on) { p.on = false; return true; }
      if (!p.available || !p.sailIdle || boat.capsized) return false;
      p.on = true;
      p.ended = '';
      p.sheetHold = boat.sail.sheet;
      return true;
    },

    // органы управления на шаг: руль в ДП, шкот замер; base — оси игрока (руль → поворот, шкот → ход),
    // c — что пошло бы в лодку без крюка (ввод игрока или ассистент): из него шверт и рулевой
    controls(base, c) {
      out.rudder = 0; out.rudderAngle = 0;
      out.sheet = 0; out.sheetAngle = p.sheetHold;
      out.board = c.board || 0;
      out.crewPos = c.crewPos || 0;
      out.push.turn = base.rudder || 0;
      out.push.move = base.sheet || 0;
      return out;
    },
  };
  return p;
}
