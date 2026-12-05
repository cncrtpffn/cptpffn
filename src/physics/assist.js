// Ассистент («авто-матрос»): ведёт всё, кроме руля — шкот, шверт, рифы, пересадку рулевого.
// Каналы можно отдать игроку по одному (channels: уроки обучения): выключенный канал берёт ввод игрока.
// Скорость задаёт «телеграф»: 0 — стоп, 1 — средний, 2 — полный. Сбросить ход шкотом можно только
// на острых курсах: на полных парус тянет при любом шкоте.
// Без three и DOM: тестируется в jsc (src/debug/run-assist.mjs).
import { BOAT, DEG } from '../config.js';
import { ALPHA, heelLead, crewSide, sheetTarget, boardTarget } from './trim.js';

// цели шкота, шверта и борта — src/physics/trim.js; ALPHA[0] = null — стоп, шкот потравлен до упора
const HEEL_PANIC = 38 * DEG; // отдать шкот: угроза заливания
const REEF_DELAY = 4;        // с: условие должно держаться
const HINT_TIME = 3;
// подсказки — ключи словаря (src/i18n/ru.js), текст подставляет HUD
export const HINT_TURN = 'assist.hintTurn';
export const HINT_CAP = 'assist.hintCap';

export function createAssist(cfg = BOAT) {
  const REEF_AT = cfg.reefTws.fast; // рифы по сглаженному ветру
  const out = { rudder: 0, rudderAngle: undefined, sheet: 0, sheetAngle: undefined, board: 0, crewPos: 0 };
  let tws = -1, reefTimer = 0, groundTimer = 0, hintTimer = 0, hintText = HINT_TURN;
  const a = {
    telegraph: 2,
    tgMin: 0, tgMax: 2, // пределы телеграфа (уроки: setRange); reset() их не трогает
    hint: '',      // подсказка вместо статуса паруса (ключ словаря); '' — нет
    limited: false, // ход не сбросить: курс слишком полный для выбранного телеграфа
    locked: false,  // полный курс: выбранный ход не держится или ниже не сбавить — телеграф не действует
    channels: { sheet: true, board: true, crew: true, reef: true }, // что ведёт ассистент; остальное — игрок
    reset() { tws = -1; reefTimer = 0; groundTimer = 0; hintTimer = 0; a.hint = ''; a.limited = false; a.locked = false; },

    // маска каналов: { sheet, board, crew, reef } — недостающие считаются true
    setChannels(m = {}) {
      for (const k of Object.keys(a.channels)) a.channels[k] = m[k] ?? true;
    },

    // пределы телеграфа: урок ограничивает ход (min = max — ход зафиксирован); текущее значение — в пределы
    setRange(min = 0, max = 2) {
      a.tgMin = min; a.tgMax = max;
      a.telegraph = Math.max(min, Math.min(max, a.telegraph));
    },

    // ±1 — ход больше / меньше. За пределы урока и сбавить на полном курсе нельзя — подсказка
    request(d, boat) {
      if (!a.channels.sheet) return;
      const t = Math.max(0, Math.min(2, a.telegraph + d));
      if (t === a.telegraph) return;
      if (t < a.tgMin || t > a.tgMax) { hintTimer = HINT_TIME; hintText = HINT_CAP; return; }
      if (d < 0 && !reachable(t, Math.abs(boat.aw.awa))) { hintTimer = HINT_TIME; hintText = HINT_TURN; return; }
      a.telegraph = t;
    },

    // оси органов управления на шаг физики; base — ввод игрока (руль и каналы, отданные игроку);
    // push — отпорный крюк (src/physics/push.js), необязательно
    controls(dt, boat, wind, base, push = null) {
      out.rudder = base.rudder || 0;
      out.rudderAngle = base.rudderAngle;
      const ch = a.channels;
      const sail = boat.sail, aw = boat.aw;
      const absAwa = Math.abs(aw.awa), absTwa = Math.abs(aw.twa);
      const heel = heelLead(boat);

      // шкот: угол атаки по телеграфу, травим при крене, в панике — до упора
      if (ch.sheet) {
        const alpha = ALPHA[a.telegraph];
        let target = alpha === null ? cfg.sheetMax : sheetTarget(absAwa, heel, alpha);
        if (heel > HEEL_PANIC || boat.water > 0.15) target = cfg.sheetMax;
        target = Math.max(cfg.sheetMin, Math.min(cfg.sheetMax, target));
        out.sheet = Math.max(-1, Math.min(1, (sail.sheet - target) / (2 * DEG)));
        out.sheetAngle = undefined;
        a.limited = a.telegraph < 2 && !reachable(a.telegraph, absAwa);
        a.locked = a.limited || a.tgMin === a.tgMax || (a.telegraph > a.tgMin && !reachable(a.telegraph - 1, absAwa));
      } else {
        out.sheet = base.sheet || 0;
        out.sheetAngle = base.sheetAngle;
        a.limited = a.locked = false;
        hintTimer = 0;
      }

      // рулевой: наветренная банка; у фордевинда — против гика
      out.crewPos = ch.crew ? crewSide(boat) : base.crewPos || 0;

      // шверт: опущен на острых, приподнят на полных; задели дно — поднять и подождать
      if (ch.board) {
        groundTimer = boat.boardAground ? 5 : Math.max(0, groundTimer - dt);
        const boardGoal = groundTimer > 0 ? 0 : boardTarget(absTwa);
        out.board = Math.max(-1, Math.min(1, (boardGoal - boat.board) / 0.05));
      } else out.board = base.board || 0;

      // рифы: по ветру, сглаженному за ~8 с, с гистерезисом и задержкой. Парус не спускаем —
      // кроме одного случая: лодка застряла, дан «стоп», а парус всё равно тянет (ветер сзади) — спустить,
      // чтобы можно было оттолкнуться крюком. Пока «стоп» и лодка у берега, спущенный не поднимаем
      // местный ветер у лодки (рельеф), не boat.aw.tws: тот стартует с нуля
      const ws = wind.at ? wind.at(boat.x, boat.z).speed : wind.speed;
      tws = tws < 0 ? ws : tws + (ws - tws) * Math.min(1, dt / 8);
      const atShore = push && (push.contact || push.on);
      if (ch.reef && atShore && a.telegraph === 0 && (sail.reefTarget > 2 || sail.status !== 'luff')) {
        if (sail.reefTarget < 3) sail.reef(3 - sail.reefTarget);
        reefTimer = 0;
      } else if (ch.reef) {
        const cur = Math.min(2, sail.reefTarget);
        let want = cur;
        if (cur < 2 && tws > REEF_AT[cur][0]) want = cur + 1;
        else if (cur > 0 && tws < REEF_AT[cur - 1][1]) want = cur - 1;
        if (sail.reefTarget > 2) want = 2;
        reefTimer = want !== sail.reefTarget ? reefTimer + dt : 0;
        if (reefTimer > (sail.reefTarget > 2 ? 0 : REEF_DELAY)) { sail.reef(want - sail.reefTarget); reefTimer = 0; }
      } else reefTimer = 0;

      hintTimer = Math.max(0, hintTimer - dt);
      // на полном курсе подсказка висит всё время, пока ход не сбавить
      a.hint = hintTimer > 0 ? hintText : a.locked && a.tgMin < a.tgMax ? HINT_TURN : '';
      return out;
    },
  };
  // ход сбрасывается, только если нужный гику угол меньше предельного
  const reachable = (t, absAwa) => absAwa - (ALPHA[t] ?? 0) < cfg.sheetMax;
  return a;
}
