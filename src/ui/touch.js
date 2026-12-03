// Экранное управление для тачскринов: аналоговые слайдеры руля и шкота + кнопки.
// Слайдер работает как джойстик: точка касания — центр, отклонение пальца задаёт
// скорость перекладки (как удержание клавиши, только плавно). Под ручкой — индикатор текущего
// положения руля и шкота (как бары органов управления на десктопе).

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
    knob.style.transform = vertical ? `translateY(${d}px)` : `translateX(${d}px)`;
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
  const sheetSlider = slider(ui.querySelector('#t-sheet'), true, (v) => { input.touch.sheet = v; });

  ui.querySelectorAll('[data-board]').forEach((b) => hold(b, () => { input.touch.board = +b.dataset.board; }, () => { input.touch.board = 0; }));
  ui.querySelectorAll('[data-reef]').forEach((b) => b.addEventListener('click', () => input.trigger('reef', +b.dataset.reef)));
  ui.querySelectorAll('[data-crew]').forEach((b) => b.addEventListener('click', () => input.trigger('crew', b.dataset.crew)));

  // индикаторы: руль — от середины в сторону перекладки, шкот — снизу вверх, сколько выбран
  const rudFill = ui.querySelector('#t-rudder .t-fill').style, sheetFill = ui.querySelector('#t-sheet .t-fill').style;
  const sheetLabel = ui.querySelector('#t-sheet .t-label');
  const sheetUp = ui.querySelector('#t-sheet .t-hint.a'), sheetDown = ui.querySelector('#t-sheet .t-hint.b');
  const boardSec = ui.querySelector('#t-sec-board'), rudderEl = ui.querySelector('#t-rudder');
  const sheetEl = ui.querySelector('#t-sheet'), reefSec = ui.querySelector('#t-sec-reef'), crewSec = ui.querySelector('#t-sec-crew');
  const optStyle = ui.querySelector('#t-sheet .t-opt').style;
  let lastRud = NaN, lastSheet = NaN, lastAssist = false, lastOpt = NaN;
  // assist — ассистент, когда включён: если шкот на нём, слайдер шкота задаёт ход (телеграф), индикатор — его ступень.
  // На полном курсе ход не сбавить — индикатор красный; слайдер заблокирован, только если и прибавить некуда
  // (или ход зафиксирован уроком): лишнее «вниз» ассистент отклонит сам, с подсказкой
  // advice — советчик src/physics/trim.js: риска оптимума шкота и мигание того, что пора тронуть (каналы игрока)
  // highlight — контрол, который подсвечивает шаг урока: 'sheet' | 'telegraph' | 'crew' | 'reef' | 'board' | 'rudder'
  const update = (boat, assist, advice, highlight = null) => {
    const tg = !!assist?.channels.sheet;
    if (tg !== lastAssist) {
      lastAssist = tg;
      sheetLabel.textContent = t(tg ? 'touch.telegraph' : 'touch.sheet');
      sheetUp.textContent = t(tg ? 'touch.faster' : 'touch.trim');
      sheetDown.textContent = t(tg ? 'touch.slower' : 'touch.ease');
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
