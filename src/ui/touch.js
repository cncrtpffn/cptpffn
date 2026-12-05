// Экранное управление для тачскринов: аналоговые слайдеры руля и шкота + кнопки.
// Руль — джойстик: точка касания — центр, отклонение пальца задаёт скорость перекладки
// (как удержание клавиши, только плавно). Шкот (с ассистентом — ход) — ползунок положения, как громкость:
// ручка стоит там, где снасть, тап или протяжка задаёт цель, шкот едет к ней со своей скоростью.
// Под ручкой — индикатор текущего положения (как бары органов управления на десктопе).
// С отпорным крюком (src/physics/push.js) вместо шкота — джойстик «крюк» (вперёд-назад), руль поворачивает лодку на месте.

import { ICONS } from './icons.js';
import { t } from '../i18n/index.js';
import { readParams } from '../params.js';

const DEADZONE = 0.08;

const capture = (el, id) => { try { el.setPointerCapture(id); } catch { /* указатель уже отпущен */ } };

export function isTouchDevice() {
  if (readParams().touch) return true;
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}

const shape = (v) => {
  const a = Math.abs(v);
  if (a < DEADZONE) return 0;
  return Math.sign(v) * Math.pow((Math.min(a, 1) - DEADZONE) / (1 - DEADZONE), 1.5);
};

// слайдер с классом locked не реагирует на касания; lock() отпускает ручку, если её держат
function slider(root, vertical, onAxis) {
  const track = root.querySelector('.t-track');
  const knob = root.querySelector('.t-knob');
  let id = null, x0 = 0, y0 = 0;
  const range = () => (vertical ? track.clientHeight : track.clientWidth) / 2 - 18;
  const release = () => {
    id = null;
    knob.style.transform = '';
    root.classList.remove('active');
    onAxis(0);
  };
  track.addEventListener('pointerdown', (e) => {
    if (id !== null || root.classList.contains('locked')) return;
    id = e.pointerId; x0 = e.clientX; y0 = e.clientY;
    capture(track, id);
    root.classList.add('active');
    e.preventDefault();
  });
  track.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const r = range();
    const d = Math.max(-r, Math.min(r, vertical ? e.clientY - y0 : e.clientX - x0));
    // вертикальная ручка стоит по центру через translate(-50%, -50%) (style.css)
    knob.style.transform = vertical ? `translate(-50%, calc(-50% + ${d}px))` : `translateX(${d}px)`;
    // вверх по экрану = выбрать шкот (+1)
    onAxis(shape(vertical ? -d / r : d / r));
  });
  track.addEventListener('pointerup', (e) => { if (e.pointerId === id) release(); });
  track.addEventListener('pointercancel', (e) => { if (e.pointerId === id) release(); });
  return {
    lock(v) {
      if (root.classList.contains('locked') === v) return;
      root.classList.toggle('locked', v);
      if (v && id !== null) release();
    },
  };
}

// ползунок положения (вертикальный): касание и протяжка отдают долю высоты трека 0…1 (низ — 0),
// отступы 22 px — как у индикатора. locked — как у slider()
function level(root, onPick) {
  const track = root.querySelector('.t-track');
  let id = null;
  const pick = (e) => {
    const r = track.getBoundingClientRect();
    onPick(Math.max(0, Math.min(1, (r.bottom - 22 - e.clientY) / (r.height - 44))));
  };
  const release = () => { id = null; root.classList.remove('active'); };
  track.addEventListener('pointerdown', (e) => {
    if (id !== null || root.classList.contains('locked')) return;
    id = e.pointerId;
    capture(track, id);
    root.classList.add('active');
    pick(e);
    e.preventDefault();
  });
  track.addEventListener('pointermove', (e) => { if (e.pointerId === id) pick(e); });
  track.addEventListener('pointerup', (e) => { if (e.pointerId === id) release(); });
  track.addEventListener('pointercancel', (e) => { if (e.pointerId === id) release(); });
  return {
    get held() { return id !== null; },
    lock(v) {
      if (root.classList.contains('locked') === v) return;
      root.classList.toggle('locked', v);
      if (v && id !== null) release();
    },
  };
}

// кнопка, действующая пока её держат
function hold(btn, onDown, onUp) {
  btn.addEventListener('pointerdown', (e) => { capture(btn, e.pointerId); btn.classList.add('down'); onDown(); e.preventDefault(); });
  const up = () => { btn.classList.remove('down'); onUp(); };
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
}

export function createTouchControls(input) {
  if (!isTouchDevice()) return null;
  document.body.classList.add('touch');

  const ui = document.createElement('div');
  ui.id = 'touch-ui';
  ui.innerHTML = `
    <div class="t-left">
      <div class="t-panel t-btns">
        <div class="t-sec" id="t-sec-board" style="--n:2"><span class="t-ico" role="img" aria-label="${t('hud.board')}" title="${t('hud.board')}">${ICONS.board}</span><div class="t-row"><button data-board="-1">▲</button><button data-board="1">▼</button></div></div>
        <div class="t-sec" id="t-sec-reef" style="--n:2"><span class="t-ico" role="img" aria-label="${t('hud.reefs')}" title="${t('hud.reefs')}">${ICONS.reef}</span><div class="t-row"><button data-reef="1">+</button><button data-reef="-1">−</button></div></div>
        <div class="t-sec" id="t-sec-crew" style="--n:3"><span class="t-ico" role="img" aria-label="${t('hud.crew')}" title="${t('hud.crew')}">${ICONS.crew}</span><div class="t-row"><button data-crew="left" aria-label="${t('touch.crewLeft')}">◀</button><button data-crew="swap" aria-label="${t('touch.crewSwap')}">⇄</button><button data-crew="right" aria-label="${t('touch.crewRight')}">▶</button></div></div>
      </div>
      <div class="t-slider h" id="t-rudder"><div class="t-track"><div class="t-ind centered"><div class="t-fill"></div><div class="t-mid"></div></div><div class="t-knob"></div></div><span class="t-label">${t('touch.rudder')}</span><span class="t-hint a">${t('touch.left')}</span><span class="t-hint b">${t('touch.right')}</span></div>
    </div>
    <div class="t-right">
      <div class="t-slider v" id="t-sheet"><div class="t-track"><div class="t-ind"><div class="t-fill"></div></div><div class="t-optrail"><div class="t-opt"></div></div><div class="t-knob"></div></div><span class="t-label">${t('touch.sheet')}</span><span class="t-hint a">${t('touch.trim')}</span><span class="t-hint b">${t('touch.ease')}</span></div>
      <div class="t-slider v" id="t-push"><div class="t-track"><div class="t-knob"></div></div><span class="t-label">${t('touch.push')}</span><span class="t-hint a">${t('touch.pushFwd')}</span><span class="t-hint b">${t('touch.pushBack')}</span></div>
    </div>`;
  document.body.appendChild(ui);
  ui.querySelectorAll('.t-btns button').forEach((b) => b.classList.add('ui-btn'));

  // где кончаются нижние контролы — для карточки урока (style.css, body.touch #quest-card): от низа экрана до верха
  // блока руль + кнопки и от правого края до шкота. Блок меняет высоту, когда каналы уходят на авто-матроса
  const tLeft = ui.querySelector('.t-left'), tRight = ui.querySelector('.t-right');
  const place = () => {
    const root = document.documentElement.style;
    root.setProperty('--tc-bottom', `${Math.round(innerHeight - tLeft.getBoundingClientRect().top)}px`);
    root.setProperty('--tc-right', `${Math.round(innerWidth - tRight.getBoundingClientRect().left)}px`);
  };
  const ro = new ResizeObserver(place);
  ro.observe(tLeft); ro.observe(tRight);
  addEventListener('resize', place);

  slider(ui.querySelector('#t-rudder'), false, (v) => { input.touch.rudder = v; });
  // цель ползунка шкота, доля 0…1 (null — нет): шкот едет к ней в update, ход — к ближайшей ступени
  let target = null;
  const sheetSlider = level(ui.querySelector('#t-sheet'), (v) => { target = v; });
  // крюк: пока режим выключен, слайдер заблокирован (и скрыт) — отпущенная ручка обнуляет ось
  const pushSlider = slider(ui.querySelector('#t-push'), true, (v) => { input.touch.sheet = v; });
  pushSlider.lock(true);

  ui.querySelectorAll('[data-board]').forEach((b) => hold(b, () => { input.touch.board = +b.dataset.board; }, () => { input.touch.board = 0; }));
  ui.querySelectorAll('[data-reef]').forEach((b) => b.addEventListener('click', () => input.trigger('reef', +b.dataset.reef)));
  ui.querySelectorAll('[data-crew]').forEach((b) => b.addEventListener('click', () => input.trigger('crew', b.dataset.crew)));

  // индикаторы: руль — от середины в сторону перекладки, шкот — снизу вверх, сколько выбран
  const rudFill = ui.querySelector('#t-rudder .t-fill').style, sheetFill = ui.querySelector('#t-sheet .t-fill').style;
  const sheetLabel = ui.querySelector('#t-sheet .t-label');
  const sheetUp = ui.querySelector('#t-sheet .t-hint.a'), sheetDown = ui.querySelector('#t-sheet .t-hint.b');
  const boardSec = ui.querySelector('#t-sec-board'), rudderEl = ui.querySelector('#t-rudder');
  const sheetEl = ui.querySelector('#t-sheet'), reefSec = ui.querySelector('#t-sec-reef'), crewSec = ui.querySelector('#t-sec-crew');
  const optStyle = ui.querySelector('#t-sheet .t-opt').style, sheetKnob = ui.querySelector('#t-sheet .t-knob').style;
  let lastRud = NaN, lastSheet = NaN, lastAssist = false, lastOpt = NaN, lastKnob = NaN, lastPush = false;
  const rudLabel = ui.querySelector('#t-rudder .t-label'), rudA = ui.querySelector('#t-rudder .t-hint.a'), rudB = ui.querySelector('#t-rudder .t-hint.b');
  // assist — ассистент, когда включён: если шкот на нём, слайдер шкота задаёт ход (телеграф), индикатор — его ступень.
  // На полном курсе ход не сбавить — индикатор красный; слайдер заблокирован, только если и прибавить некуда
  // (или ход зафиксирован уроком): лишнее «вниз» ассистент отклонит сам, с подсказкой
  // advice — советчик src/physics/trim.js: риска оптимума шкота и мигание того, что пора тронуть (каналы игрока)
  // highlight — контрол, который подсвечивает шаг урока: 'sheet' | 'telegraph' | 'crew' | 'reef' | 'board' | 'rudder'
  // push — отпорный крюк (src/physics/push.js) или null: пока включён, шкот заменяет джойстик «крюк»
  const update = (boat, assist, advice, highlight = null, push = null) => {
    const pushing = !!push?.on;
    if (pushing !== lastPush) {
      lastPush = pushing;
      ui.classList.toggle('pushing', pushing);
      pushSlider.lock(!pushing);
      rudLabel.textContent = t(pushing ? 'touch.turn' : 'touch.rudder');
      rudA.textContent = t(pushing ? 'touch.ccw' : 'touch.left');
      rudB.textContent = t(pushing ? 'touch.cw' : 'touch.right');
      target = null; // шкот замер там, где был
    }
    const tg = !!assist?.channels.sheet;
    if (tg !== lastAssist) {
      lastAssist = tg;
      sheetLabel.textContent = t(tg ? 'touch.telegraph' : 'touch.sheet');
      sheetUp.textContent = t(tg ? 'touch.faster' : 'touch.trim');
      sheetDown.textContent = t(tg ? 'touch.slower' : 'touch.ease');
      target = null;
    }
    const frozen = tg && (assist.tgMin === assist.tgMax || (assist.locked && assist.telegraph >= assist.tgMax));
    sheetSlider.lock(frozen);
    sheetEl.classList.toggle('limited', tg && assist.locked && !frozen);
    const rud = Math.round(boat.rudder / boat.cfg.rudderMax * 200) / 2;
    if (rud !== lastRud) {
      lastRud = rud;
      rudFill.left = `${50 + Math.min(rud, 0)}%`;
      rudFill.width = `${Math.abs(rud)}%`;
    }
    const sheet = tg ? assist.telegraph * 50
      : Math.round((boat.cfg.sheetMax - boat.sail.sheet) / (boat.cfg.sheetMax - boat.cfg.sheetMin) * 200) / 2;
    if (sheet !== lastSheet) { lastSheet = sheet; sheetFill.height = `${sheet}%`; }
    // ползунок: шкот — к цели, замедляясь у неё (без перелёта); ход — по ступени за кадр, отказ ассистента снимает цель
    let axis = 0, knob = sheet;
    if (target !== null) {
      if (tg) {
        const step = Math.round(target * 2);
        if (step !== assist.telegraph) {
          const was = assist.telegraph;
          assist.request(Math.sign(step - was), boat);
          if (assist.telegraph === was) target = null;
        }
        if (target !== null) knob = step * 50;
      } else {
        const e = target - (boat.cfg.sheetMax - boat.sail.sheet) / (boat.cfg.sheetMax - boat.cfg.sheetMin);
        if (Math.abs(e) < 0.005 && !sheetSlider.held) target = null;
        else {
          axis = Math.abs(e) < 0.005 ? 0 : Math.max(-1, Math.min(1, e / 0.06));
          knob = Math.round(target * 200) / 2;
        }
      }
    }
    if (!pushing) input.touch.sheet = axis; // с крюком ось пишет джойстик
    if (knob !== lastKnob) { lastKnob = knob; sheetKnob.top = `calc(22px + ${100 - knob} * (100% - 44px) / 100)`; }
    if (advice) {
      const c = boat.cfg;
      const opt = Math.round((c.sheetMax - advice.sheet) / (c.sheetMax - c.sheetMin) * 200) / 2;
      if (opt !== lastOpt) { lastOpt = opt; optStyle.bottom = `${opt}%`; }
      const n = advice.need, mine = (ch) => !assist?.channels[ch];
      sheetEl.classList.toggle('hint', highlight === 'sheet' || highlight === 'telegraph' || (mine('sheet') && n.sheet));
      crewSec.classList.toggle('hint', highlight === 'crew' || (mine('crew') && n.crew));
      reefSec.classList.toggle('hint', highlight === 'reef' || (mine('reef') && n.reef));
    }
    boardSec.classList.toggle('hint', highlight === 'board');
    rudderEl.classList.toggle('hint', highlight === 'rudder');
  };
  return { el: ui, update };
}
