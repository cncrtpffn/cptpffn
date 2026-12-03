// Ход обучающего квеста: шаги, условия, время, штрафы. Без three и DOM: тестируется в jsc.
// Квест (src/tutorial/quests.js): { id, kind: 'lesson'|'mission', ru: { title, intro } (и en/pt — перевод, src/i18n/index.js pick), setup?, zone?, steps, dialogs? }.
// Квест: ru.outro — итог урока («Теперь вы умеете…») в карточке результата.
// Шаг: { ru: { task, say, sayTouch? }, manual?, highlight?, assist?, telegraph?, compass?, wind?, stuck?, check: условие, penalty?: условие }.
// sayTouch — подсказка для тача вместо say; telegraph / compass — ход и слои компаса шага (как в setup, применяет main.js);
// wind — смена ветра на шаге: { speed?, gusts?, gustStrength?, ramp — за сколько секунд } (Wind.setTarget, применяет main.js).
// Квест: variants — режимы на выбор в брифинге: [{ id, ru: { label }, assist }], первый — по умолчанию;
// время пишется в прогресс как '<id>:<вариант>' (src/tutorial/progress.js).
// stuck: { after: с, ru: { say } } — шаг не выполнен за after секунд: один раз событие { type: 'stuck' }.
// check и penalty — данные ({ reach: ['sk-s', 10] }, docs/quest-conditions.md): на каждом старте шага
// условия заново собирает build() из src/tutorial/conditions.js.
// Диалог: { on, file } — on: 'start' (старт квеста) | { step: N } (начался шаг N — пройден чекпоинт N−1);
// file — HTML-фрагмент в src/tutorial/dialogs/<язык>/. Раннер выпускает событие { type: 'dialog', dialog }, окно — UI.
//
// Состояния: idle — нет квеста; approach — миссия выбрана, плывём к зоне старта; ready — в зоне, ждём «Начать»;
// active — идёт; failed — урок сорван (переворот), можно повторить шаг; done — пройден.
// Перенос лодки, ветер урока и маску ассистента делает вызывающий (main.js) по событиям и view.
import { build } from './conditions.js';

export const PENALTY_SEC = 10; // штраф за касание знака в зачётном времени

// подходит ли триггер диалога событию: ev — { type: 'start' } | { type: 'step', step }
export const dialogMatches = (on, ev) =>
  on === ev.type || (typeof on === 'object' && on !== null && ev.type === 'step' && on.step === ev.step);

export function createQuestRunner(quests) {
  const byId = new Map(quests.map((q) => [q.id, q]));
  let quest = null, state = 'idle', i = 0, cond = null, pen = null, time = 0, penalties = 0;
  let checkpoint = null, last = null, failReason = '', result = null, zoneDist = Infinity;
  let stepTime = 0, stuck = false; // время на шаге и выпущено ли событие stuck
  // события копятся до ближайшего update: start/retry вызываются между кадрами
  const events = [];
  const emit = (type, extra = {}) => events.push({ type, quest: quest?.id, step: i, ...extra });
  const shown = new Set(); // диалоги, уже показанные в этом прохождении (повтор шага их не повторяет)
  const dialogs = (ev) => {
    for (const d of quest.dialogs ?? []) {
      if (shown.has(d) || !dialogMatches(d.on, ev)) continue;
      shown.add(d);
      emit('dialog', { dialog: d });
    }
  };

  const beginStep = (boat, retry = false) => {
    const s = quest.steps[i];
    cond = build(s.check, `${quest.id}.steps[${i}].check`);
    pen = s.penalty ? build(s.penalty, `${quest.id}.steps[${i}].penalty`) : null;
    checkpoint = { x: boat.x, z: boat.z, psi: boat.psi };
    last = null; stepTime = 0; stuck = false;
    emit('step', retry ? { retry } : {});
    dialogs({ type: 'step', step: i });
  };

  // шаг квеста за кадр; события — в events
  const advance = (dt, ctx) => {
    const b = ctx.boat;
    if (state === 'approach' || state === 'ready') {
      const m = ctx.mark(quest.zone.mark);
      zoneDist = Math.hypot(b.x - m.x, b.z - m.z);
      if (state === 'approach' && zoneDist < quest.zone.r) { state = 'ready'; emit('ready'); }
      else if (state === 'ready' && zoneDist > quest.zone.r * 1.5) { state = 'approach'; emit('left'); }
      return;
    }
    if (state !== 'active') return;
    time += dt;
    if (quest.kind === 'lesson' && b.capsized) {
      state = 'failed'; failReason = 'capsize';
      emit('fail', { reason: failReason });
      return;
    }
    if (pen && pen.update(dt, ctx).done) { penalties++; emit('penalty'); }
    stepTime += dt;
    const st = quest.steps[i].stuck;
    if (st && !stuck && stepTime >= st.after) { stuck = true; emit('stuck'); }
    last = cond.update(dt, ctx);
    if (last.target?.countdown > 0) time = 0; // старт по отсчёту (startGate): время гонки — от сигнала
    if (last.done) {
      if (++i < quest.steps.length) beginStep(b);
      else {
        state = 'done';
        result = { time, penalties, total: time + penalties * PENALTY_SEC };
        emit('done', result);
      }
    }
  };

  const r = {
    get quest() { return quest; },
    get state() { return state; },
    get stepIndex() { return i; },
    get step() { return quest?.steps[i] ?? null; },
    get time() { return time; },
    get penalties() { return penalties; },
    get checkpoint() { return checkpoint; },
    get result() { return result; },
    get failReason() { return failReason; },
    get zoneDist() { return zoneDist; },
    get(id) { return byId.get(id); },

    // миссия: плыть к зоне старта; урок сразу start (перенос делает вызывающий)
    select(id) {
      quest = byId.get(id); i = 0; result = null;
      state = quest.zone ? 'approach' : 'idle';
      zoneDist = Infinity;
    },
    start(id, boat) {
      quest = byId.get(id); i = 0; time = 0; penalties = 0; result = null; failReason = '';
      state = 'active';
      shown.clear();
      emit('start');
      dialogs({ type: 'start' });
      beginStep(boat);
    },
    abort() {
      if (quest) emit('abort');
      quest = null; state = 'idle'; cond = pen = null; zoneDist = Infinity;
    },
    // повторить текущий шаг после срыва; лодку к checkpoint ставит вызывающий
    retry(boat) {
      if (!quest) return;
      state = 'active'; failReason = '';
      const cp = checkpoint;
      beginStep(boat, true);
      checkpoint = cp;
    },

    // ctx — как у условий (src/tutorial/conditions.js); возвращает события с прошлого вызова (и от start/retry)
    update(dt, ctx) {
      advance(dt, ctx);
      return events.splice(0);
    },

    // для UI: цель (знаки, точка, расстояние, пеленг 0 = север), прогресс шага
    target(boat, mark) {
      let t = null;
      if (state === 'approach' || state === 'ready') {
        const m = mark(quest.zone.mark);
        t = { marks: [quest.zone.mark], x: m.x, z: m.z, zone: quest.zone.r };
      } else if (state === 'active' && last?.target) t = last.target;
      if (!t) return null;
      const dx = t.x - boat.x, dz = t.z - boat.z;
      return { ...t, dist: Math.hypot(dx, dz), bearing: Math.atan2(dx, -dz) };
    },
    get progress() { return last?.progress ?? 0; },
  };
  return r;
}
