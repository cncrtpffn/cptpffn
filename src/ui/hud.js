import { DEG, beaufort } from '../config.js';
import { t, plural, dist } from '../i18n/index.js';
import { POINTS, pointOfSail } from '../physics/trim.js';
import { fitToasts } from './toast-fit.js';

const $ = (id) => document.getElementById(id);
// статус паруса: [ключ словаря 'sail.<статус>', класс плашки]
const STATUS = { luff: 'luff', ok: 'ok', stall: 'stall', run: 'ok', gybe: 'gybe', down: 'down' };
// HUD обновляется каждый кадр, а меняется редко: пишем в DOM только новое значение —
// каждая запись в textContent/style/атрибут заставляет браузер пересчитать стили и вёрстку
const last = new WeakMap();
function changed(el, key, v) {
  let m = last.get(el);
  if (!m) last.set(el, m = {});
  if (m[key] === v) return false;
  m[key] = v;
  return true;
}
const set = (el, prop, v) => { if (changed(el, prop, v)) el[prop] = v; };
const css = (el, prop, v) => { if (changed(el, 'style.' + prop, v)) el.style[prop] = v; };
const attr = (el, name, v) => { if (changed(el, '@' + name, v)) el.setAttribute(name, v); };

const tick = (a, r1, r2) => {
  const sx = Math.sin(a * DEG), cy = -Math.cos(a * DEG);
  return `<line x1="${(sx * r1).toFixed(1)}" y1="${(cy * r1).toFixed(1)}" x2="${(sx * r2).toFixed(1)}" y2="${(cy * r2).toFixed(1)}"/>`;
};
const cardinal = (a, r) => `<text transform="rotate(${a}) translate(0,${-r})" class="rose-label ${'nesw'[a / 90]}" dy="0.35em">${'NESW'[a / 90]}</text>`;
// большая картушка: риски через 10°, буквы на 90°, цифры через 30° (в десятках градусов, как на шлюпочном компасе).
// Та же разметка — в статичном компасе экрана загрузки (src/debug/gen-loading-anim.mjs)
export function roseTicks() {
  let s = '';
  for (let a = 0; a < 360; a += 10) {
    const major = a % 30 === 0;
    s += tick(a, a % 90 === 0 ? 47 : major ? 50 : 53, 56);
    if (major) s += a % 90 === 0 ? cardinal(a, 39) : `<text transform="rotate(${a}) translate(0,-42)" class="rose-num" dy="0.35em">${a / 10}</text>`;
  }
  return s;
}
const ROSE_K = 6.5;
const deg = (rad) => (Math.round(rad / DEG * 2) / 2).toFixed(1); // до 0.5°, чтобы атрибут не менялся каждый кадр // ед. viewBox розы на метр, как в разметке #rose

// статус паруса при ассистенте: полощет он нарочно — так сброшен ход
const ASSIST_STATUS = [['assist.stop', 'down'], ['assist.half', 'ok']];
// крюк: пока рулевой идёт к точке (push.station)
const PUSH_WALK = { bow: 'push.walk.bow', stern: 'push.walk.stern', side: 'push.walk.side' };
const CAMERA_MODES = ['orbit', 'chase', 'top', 'deck']; // подписи — 'camera.<режим>'

export class Hud {
  constructor() {
    this.el = {
      speed: $('hud-speed'), heading: $('hud-heading'), tws: $('hud-tws'), twa: $('hud-twa'),
      aws: $('hud-aws'), awa: $('hud-awa'), heel: $('hud-heel'), leeway: $('hud-leeway'),
      beaufort: $('hud-beaufort'), roseCard: $('rose-card'), roseTrue: $('rose-true'), roseApp: $('rose-app'),
      roseBoom: $('rose-boom'), roseSheet: $('rose-sheet'), roseCe: $('rose-ce'), roseClr: $('rose-clr'), roseTend: $('rose-tend'),
      roseRudder: $('rose-rudder'), roseTarget: $('rose-target'), miniTarget: $('rose-mini-target'),
      targetRow: $('hud-target-row'), target: $('hud-target'), main: $('hud-main'), miniCard: $('rose-mini-card'), miniLetters: $('rose-mini-letters'), miniApp: $('rose-mini-app'),
      rudder: $('bar-rudder'), sheet: $('bar-sheet'), board: $('bar-board'), crew: $('crew-marker'),
      lblSheet: $('lbl-sheet'), lblBoard: $('lbl-board'), reefs: [$('reef-0'), $('reef-1'), $('reef-2'), $('reef-3')],
      telegraph: [$('tg-0'), $('tg-1'), $('tg-2')], pos: $('hud-pos'), posTack: $('hud-pos-tack'), posDeg: $('hud-pos-deg'),
      status: $('sail-status'), statusBox: $('sail-status').parentElement, warnings: $('warn-list'), push: $('btn-push'),
      optSheet: $('opt-sheet'), optBoard: $('opt-board'), optCrew: $('opt-crew'),
      ctlSheet: $('ctl-sheet'), ctlCrew: $('ctl-crew'), ctlReef: $('ctl-reef'),
      ctlRudder: $('ctl-rudder'), ctlBoard: $('ctl-board'), ctlTelegraph: $('ctl-telegraph'),
      camera: $('hud-camera'), help: $('help'), pausedChip: $('paused-chip'), root: $('hud'), capsize: $('capsize'), capsizeText: $('capsize-text'),
    };
    $('rose-ticks').innerHTML = roseTicks();
    // мини: только риски через 45° и буквы
    // буквы — отдельной группой поверх стрелки ветра, крутятся вместе с картушкой
    let s = '';
    for (let a = 0; a < 360; a += 45) s += tick(a, a % 90 === 0 ? 44 : 46, 54);
    $('rose-mini-ticks').innerHTML = s;
    $('rose-mini-letters').innerHTML = [0, 90, 180, 270].map((a) => cardinal(a, 33)).join('');
    // сообщение о мели держится 3 с после последнего касания: на волнении касания
    // короткие и частые, без задержки надпись мерцает
    this._agroundUntil = 0;
    this._agroundMsg = '';
    this._toast = null; // [текст, класс, до какого времени] — разовое сообщение в ленте предупреждений
    this._fitToasts = fitToasts($('warnings'));
  }

  // короткое сообщение в ленте предупреждений на ms миллисекунд
  toast(text, cls = 'info', ms = 2500) {
    this._toast = [text, cls, performance.now() + ms];
  }

  // Роза в системе лодки (нос вверх, +x — правый борт). Углы округлены до 0.5°, координаты до 0.1 —
  // иначе атрибуты меняются каждый кадр
  _updateRose(boat) {
    const e = this.el, aw = boat.aw, sail = boat.sail, b = boat.balance;
    if (e.main.classList.contains('collapsed')) {
      const card = `rotate(${deg(-boat.psi)})`;
      attr(e.miniCard, 'transform', card);
      attr(e.miniLetters, 'transform', card);
      attr(e.miniApp, 'transform', `rotate(${deg(aw.awa)})`);
      return;
    }
    const K = ROSE_K, mast = `translate(0,${(-boat.cfg.mastX * K).toFixed(1)})`;
    attr(e.roseCard, 'transform', `rotate(${deg(-boat.psi)})`);
    // стрелки смотрят туда, куда дует ветер: хвост с наветренного борта
    attr(e.roseTrue, 'transform', `rotate(${deg(aw.twa)})`);
    attr(e.roseApp, 'transform', `rotate(${deg(aw.awa)})`);
    // гик от мачты назад; boom < 0 — левый борт (−x). Пунктир — предел шкота с того же борта
    attr(e.roseBoom, 'transform', `${mast} rotate(${deg(-sail.boom)})`);
    const side = sail.boom !== 0 ? Math.sign(sail.boom) : -sail.tackSide;
    attr(e.roseSheet, 'transform', `${mast} rotate(${deg(-side * sail.sheet)})`);
    // руль на транце, перо отклоняется так же, как гик: rudder < 0 — к левому борту
    attr(e.roseRudder, 'transform', `translate(0,19.5) rotate(${deg(-boat.rudder)})`);
    attr(e.roseCe, 'transform', `translate(${(b.ceY * K).toFixed(1)},${(-b.ce * K).toFixed(1)})`);
    attr(e.roseClr, 'transform', `translate(0,${(-b.clr * K).toFixed(1)})`);
    // тенденция: стрелка у носа к ветру (приводится) или от ветра (уваливается)
    const show = b.clrOk && Math.abs(b.tend) > 0.15;
    attr(e.roseClr, 'visibility', b.clrOk ? 'visible' : 'hidden');
    attr(e.roseTend, 'visibility', show ? 'visible' : 'hidden');
    if (show) {
      const toStb = Math.sign(b.tend) * Math.sign(aw.twa || 1) > 0;
      attr(e.roseTend, 'transform', toStb ? '' : 'scale(-1,1)');
      attr(e.roseTend, 'class', 'rose-tend ' + (b.tend > 0 ? 'luff' : 'bear'));
      attr(e.roseTend, 'opacity', (0.4 + 0.6 * Math.min(1, Math.abs(b.tend))).toFixed(1));
    }
  }

  // отметки оптимума (зелёные риски) и подсказки «пора тронуть» (мигание ряда); подсказки — только для каналов
  // в руках игрока (assist — ассистент или null, его channels — что он ведёт)
  // hl — контрол, который подсвечивает шаг урока ('sheet' | 'crew' | 'reef' | …)
  _updateAdvice(boat, advice, assist, hl) {
    const e = this.el, c = boat.cfg;
    // проценты до 0.5 и с отступом от краёв, чтобы риска не пряталась за скруглением полосы
    const pct = (f) => `${(Math.round(Math.max(0.02, Math.min(0.98, f)) * 200) / 2)}%`;
    css(e.optSheet, 'left', pct(1 - (advice.sheet - c.sheetMin) / (c.sheetMax - c.sheetMin)));
    css(e.optBoard, 'left', pct(advice.board));
    const y = Math.sign(advice.crewPos) * (Math.abs(advice.crewPos) === 2 ? c.crewMaxY : c.crewBenchY);
    css(e.optCrew, 'left', pct(0.5 + (y / c.crewMaxY) * 0.45));
    e.reefs.forEach((chip, i) => chip.classList.toggle('opt', i === advice.reef));
    const n = advice.need, mine = (ch) => !assist?.channels[ch];
    e.ctlSheet.classList.toggle('hint', hl === 'sheet' || (mine('sheet') && n.sheet));
    e.ctlCrew.classList.toggle('hint', hl === 'crew' || (mine('crew') && n.crew));
    e.ctlReef.classList.toggle('hint', hl === 'reef' || (mine('reef') && n.reef));
  }

  // min — справка свёрнута в плашку, пауза остаётся
  showHelp(v, min = false) {
    this.el.help.classList.toggle('hidden', !v || min);
    this.el.pausedChip.classList.toggle('hidden', !(v && min));
    this.el.root.classList.toggle('paused-min', v && min);
  }

  // цель обучающего квеста на розе (жёлтый треугольник на краю картушки) и расстояние; target — runner.target или null
  _updateTarget(boat, target) {
    const e = this.el, vis = target ? 'visible' : 'hidden';
    attr(e.roseTarget, 'visibility', vis);
    attr(e.miniTarget, 'visibility', vis);
    if (changed(e.targetRow, 'hidden', !target)) e.targetRow.classList.toggle('hidden', !target);
    if (!target) return;
    const rot = `rotate(${deg(target.bearing - boat.psi)})`;
    attr(e.roseTarget, 'transform', rot);
    attr(e.miniTarget, 'transform', rot);
    set(e.target, 'textContent', dist(target.dist));
  }

  // assist — ассистент, когда включён (иначе null); advice — советчик src/physics/trim.js (отметки и подсказки);
  // target — цель обучающего квеста (src/tutorial/runner.js) или null; push — отпорный крюк (src/physics/push.js) или null
  update({ boat, wind, cameraMode, assist, advice, target = null, highlight = null, push = null }) {
    const e = this.el;
    const aw = boat.aw;
    const headingDeg = boat.psi / DEG;
    this._updateRose(boat);
    this._updateTarget(boat, target);

    set(e.speed, 'textContent', (boat.u * 1.944).toFixed(1));
    set(e.heading, 'textContent', String(Math.round(headingDeg) % 360).padStart(3, '0') + '°');
    set(e.tws, 'textContent', aw.tws.toFixed(1));
    set(e.twa, 'textContent', Math.round(Math.abs(aw.twa) / DEG) + '°' + ' ' + t(aw.twa > 0 ? 'hud.stbd' : 'hud.port'));
    set(e.aws, 'textContent', aw.aws.toFixed(1));
    set(e.awa, 'textContent', Math.round(Math.abs(aw.awa) / DEG) + '°' + ' ' + t(aw.awa > 0 ? 'hud.stbd' : 'hud.port'));
    const heel = boat.phi / DEG;
    set(e.heel, 'textContent', Math.abs(heel).toFixed(0) + '° ' + (heel > 0.5 ? t('hud.stbd') : heel < -0.5 ? t('hud.port') : ''));
    set(e.leeway, 'textContent', (boat.u > 0.3 ? Math.abs(boat.leeway / DEG).toFixed(1) : '—') + '°');
    const bf = beaufort(wind.baseSpeed);
    set(e.beaufort, 'textContent', `${plural(bf, 'hud.beaufort')} — ${t(`beaufort.${bf}`)}` + (wind.gusts ? ` · ${t('hud.gust', { pct: Math.round(wind.gustFactor * 100) })}` : ''));

    // органы управления
    const rud = boat.rudder / boat.cfg.rudderMax;
    css(e.rudder, 'left', rud >= 0 ? '50%' : `${50 + rud * 50}%`);
    css(e.rudder, 'width', `${Math.abs(rud) * 50}%`);
    const sail = boat.sail;
    const sheetFrac = (sail.sheet - boat.cfg.sheetMin) / (boat.cfg.sheetMax - boat.cfg.sheetMin);
    css(e.sheet, 'width', `${(1 - sheetFrac) * 100}%`);
    set(e.lblSheet, 'textContent', t('hud.boom', { deg: Math.round(sail.sheet / DEG) }));
    css(e.board, 'width', `${boat.board * 100}%`);
    set(e.lblBoard, 'textContent', boat.board > 0.95 ? t('hud.boardDown') : boat.board < 0.05 ? t('hud.boardUp') : `${Math.round(boat.board * 100)}%`);
    css(e.crew, 'left', `${50 + (boat.crewY / boat.cfg.crewMaxY) * 45}%`);
    const rl = sail.reefTarget;
    e.reefs.forEach((c, i) => c.classList.toggle('on', i === rl));
    if (advice) this._updateAdvice(boat, advice, assist, highlight);
    for (const [ch, el] of [['rudder', e.ctlRudder], ['board', e.ctlBoard], ['telegraph', e.ctlTelegraph]]) {
      if (changed(el, 'hl', highlight === ch)) el.classList.toggle('hint', highlight === ch);
    }
    // курс к ветру: название, галс (кроме мёртвого угла) и угол
    const twaDeg = Math.abs(aw.twa) / DEG;
    this._pos = pointOfSail(twaDeg, this._pos ?? -1);
    set(e.pos, 'textContent', t(`point.${POINTS[this._pos][1]}`));
    set(e.posTack, 'textContent', this._pos ? ' · ' + t(aw.twa > 0 ? 'hud.tackStbd' : 'hud.tackPort') : '');
    set(e.posDeg, 'textContent', Math.round(twaDeg) + '°');
    let st = [`sail.${sail.status in STATUS ? sail.status : 'ok'}`, STATUS[sail.status] || STATUS.ok];
    if (assist?.channels.sheet) {
      const tg = assist.telegraph;
      e.telegraph.forEach((c, i) => { c.classList.toggle('on', i === tg); c.classList.toggle('off', i < assist.tgMin || i > assist.tgMax); });
      if (assist.hint) st = [assist.hint, 'luff'];
      else if (tg < 2 && (sail.status === 'luff' || sail.status === 'ok')) st = ASSIST_STATUS[tg];
    }
    // с крюком статус — куда идёт рулевой, потом как управлять (на таче без клавиш)
    if (push?.on) st = [!push.ready ? PUSH_WALK[push.station] : document.body.classList.contains('touch') ? 'push.statusTouch' : 'push.status', 'ok'];
    set(e.status, 'textContent', t(st[0]));
    set(e.statusBox, 'className', 'ctl status ' + st[1]);

    // предупреждения
    const w = [];
    const now = performance.now();
    if (boat.aground) {
      this._agroundUntil = now + 3000;
      this._agroundMsg = boat.boardAground ? 'warn.boardAground' : 'warn.aground';
    }
    // с крюком «Мель!» не нужна — уже отталкиваемся; про шверт — нужна
    if (now < this._agroundUntil && !(push?.on && this._agroundMsg === 'warn.aground')) w.push([t(this._agroundMsg), '']);
    // застряли, а парус тянет — как оттолкнуться; переключатель крюка виден, пока застряли
    if (push?.hint) w.push([t(push.hint), 'soft']);
    if (push && changed(e.push, 'state', `${push.available}${push.on}${push.sailIdle}`)) {
      e.push.classList.toggle('hidden', !push.available);
      e.push.classList.toggle('idle', !push.on && !push.sailIdle);
      e.push.setAttribute('aria-pressed', String(push.on));
    }
    if (this._toast && now < this._toast[2]) w.push(this._toast);
    if (boat.gybeFlash > 0) w.push([t('warn.gybe'), '']);
    if (!boat.capsized && Math.abs(heel) > 45) w.push([t('warn.heelCritical'), '']);
    else if (!boat.capsized && Math.abs(heel) > 32) w.push([t('warn.heel'), 'soft']);
    if (boat.water > 0.08 && !boat.capsized) w.push([t('warn.water', { pct: Math.round(boat.water * 100) }), 'info']);
    const furlGoal = sail.reefTarget > 2 ? 1 : 0;
    if (sail.furl !== furlGoal) w.push([t(furlGoal ? 'warn.furl' : 'warn.unfurl'), 'info']);
    else if (sail.reefLevel !== Math.min(2, sail.reefTarget)) w.push([t(sail.reefTarget > sail.reefLevel ? 'warn.reef' : 'warn.unreef'), 'info']);
    const warnHtml = w.map(([text, c]) => `<div class="w ${c}">${text}</div>`).join('');
    // новое сообщение — уточнить место ленты: панели погоды при создании HUD ещё нет
    if (changed(e.warnings, 'innerHTML', warnHtml)) { e.warnings.innerHTML = warnHtml; if (warnHtml) this._fitToasts(); }
    e.capsize.classList.toggle('hidden', !boat.capsized);
    if (boat.capsized) {
      e.capsizeText.textContent = t(sail.reefLevel < 2 ? 'capsize.tooMuchSail' : 'capsize.reefed');
    }
    set(e.camera, 'textContent', CAMERA_MODES.includes(cameraMode) ? t(`camera.${cameraMode}`) : cameraMode);
  }
}
