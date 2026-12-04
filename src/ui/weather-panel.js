import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { beaufort, DEG, SEA } from '../config.js';
import { t } from '../i18n/index.js';
import { loadState, saveState } from './collapse.js';
import { ICONS } from './icons.js';
import { isTouchDevice } from './touch.js';

// пресеты ветра; id пишется в сохранение (weather.preset), подпись — 'weather.preset.<id>'
const PRESETS = {
  calm: { speed: 1.5, gusts: false, gustStrength: 0.2, shiftDeg: 5 },
  light: { speed: 4, gusts: true, gustStrength: 0.25, shiftDeg: 10 },
  moderate: { speed: 7, gusts: true, gustStrength: 0.3, shiftDeg: 12 },
  fresh: { speed: 10.5, gusts: true, gustStrength: 0.3, shiftDeg: 12 },
  strong: { speed: 14, gusts: true, gustStrength: 0.35, shiftDeg: 15 },
  storm: { speed: 19, gusts: true, gustStrength: 0.4, shiftDeg: 18 },
};

// облачность, которую выставляет пресет ветра (потом её можно сменить вручную)
const PRESET_CLOUDS = { calm: 'clear', light: 'cirrus', moderate: 'cumulus', fresh: 'front', strong: 'overcast', storm: 'thunder' };

// варианты выпадающего списка lil-gui: { подпись: id }
const options = (ids, prefix) => Object.fromEntries(ids.map((id) => [t(prefix + id), id]));

// Содержимое панели — src/ui/weather-menu.json (папки, настройки, подписи, пределы); здесь только рендер и
// логика. Игровые подписи — ключи словаря (t), отладочные — текст как есть (name), на русском.
// Поля пункта: obj + key — что крутит (имя из objs ниже); min/max/step — ползунок (строка — значение из dyn);
// color — цвет; options — { подпись: значение } или имя списка из lists; action — кнопка; on — обработчик
// из handlers; listen, disabled; note — подсказка при наведении; { folder: {…} } — вложенная папка.
// У папки id — ключ запоминания свёрнутости, open — раскрыта, пока свёрнутость не запомнена.
// debug (у папки или пункта) — видно, только когда включена галка «Отладка» (panel.debug, запоминается)
export function createWeatherPanel({ menu, wind, sea, waves, env, world, water, wake, bowWave, particles, wildlife, shelter = null, actions, start, resolution, perfOverlay }) {
  if (!menu?.folders) throw new Error('weather-menu.json не загружен');
  const gui = new GUI({ title: t('weather.title'), width: 270 });
  const state = { preset: start.weather.preset, clouds: start.weather.clouds };

  // ручные волны: две системы, меняются сразу, без нарастания и затухания
  // стартовые значения — как волнение от ветра (main.js, Waves.configure)
  const h0 = (sea.auto ? Math.min(1, 0.006 * wind.baseSpeed ** 2) : sea.state) * SEA.maxHeight;
  const lambda = Math.round(Math.min(40, Math.max(6, 3 + 2.2 * wind.baseSpeed)) * 2) / 2;
  const manual = {
    on: false,
    h1: Math.round(h0 * 20) / 20, dir1: wind.baseDirDeg, len1: lambda,
    on2: true, h2: 0.5, dir2: (wind.baseDirDeg + 60) % 360, len2: Math.min(40, Math.round(lambda * 1.6 * 2) / 2),
  };

  const rs = resolution.state;
  const panel = { debug: loadState('weather.debug') ?? false };
  const debugOnly = []; // папки и контролы с debug
  const showDebug = () => debugOnly.forEach((x) => x.show(panel.debug));
  const objs = {
    wind, sea, waves, state, manual, env, panel, derived: { beaufort: '' },
    water: water.settings, reflection: water.reflection, surf: water.surf, wake: wake.settings,
    bowWave: bowWave.settings, particles: particles.settings, clock: env.clock, moon: env.sky.moon, skyPath: env.sky.path, fog: env.fog,
    resolution: rs, perfOverlay: perfOverlay.state, terrain: world.terrain, settle: world.settle.group, veg: world.veg.group,
    wildlife: wildlife.settings, wildlifeStats: wildlife.stats,
    shelter, shelterParams: shelter?.params ?? null,
  };
  const lists = { presets: () => options(Object.keys(PRESETS), 'weather.preset.'), clouds: () => options(env.cloudTypes, 'clouds.') };
  const dyn = { ratioMax: Math.max(1, rs.max), densityMax: wildlife.densityMax ?? 1 };
  const buttons = { righten: actions.righten, resetBoat: actions.resetBoat, logs: () => window.diag.open(), // лог: src/diag/diag.js
    wildlifeScene: () => wildlife.show('scene'), wildlifeSchool: () => wildlife.show('school'),
    wildlifeCormorant: () => wildlife.show('cormorant'), wildlifeSeal: () => wildlife.show('seal'),
    wildlifeSwallow: () => wildlife.show('swallow'), wildlifeReset: () => wildlife.reset() };
  const refs = {}; // контролы по 'obj.key' — для обработчиков
  const refreshAll = () => gui.controllersRecursive().forEach((c) => c.updateDisplay());

  const updateBf = () => { const b = beaufort(wind.baseSpeed); refs['derived.beaufort']?.setValue(`${b} — ${t(`beaufort.${b}`)}`); };
  const applyManual = () => {
    if (!manual.on) return;
    const systems = [{ h: manual.h1, dir: manual.dir1 * DEG, lambda: manual.len1 }];
    if (manual.on2) systems.push({ h: manual.h2, dir: manual.dir2 * DEG, lambda: manual.len2 });
    waves.setManual(systems);
  };
  const setManual = () => {
    refs['sea.auto']?.enable(!manual.on); refs['sea.state']?.enable(!manual.on);
    if (manual.on) applyManual(); else waves.setManual(null);
  };
  const handlers = {
    beaufort: updateBf,
    preset: (name) => {
      Object.assign(wind, PRESETS[name]);
      wind.baseSpeed = PRESETS[name].speed;
      state.clouds = PRESET_CLOUDS[name];
      env.setCloudType(state.clouds);
      sea.auto = true;
      if (manual.on) { manual.on = false; setManual(); }
      refreshAll();
      updateBf();
    },
    manualToggle: setManual,
    manualApply: applyManual,
    clouds: (v) => env.setCloudType(v),
    // луна, дорожка и форма ночи пересчитываются вместе с небом
    sky: () => env.setTimeOfDay(env.timeOfDay),
    ratio: () => { rs.auto = false; refreshAll(); },
    debug: (v) => { saveState('weather.debug', v); showDebug(); },
    shelterReset: () => shelter?.reset(),
  };

  const label = (s) => (s.t ? t(s.t) : s.name ?? s.key ?? s.action);
  const num = (v) => (typeof v === 'string' ? dyn[v] : v);
  const need = (table, name, what) => {
    if (!(name in table)) throw new Error(`weather-menu.json: неизвестный ${what} «${name}»`);
    return table[name];
  };
  const build = (parent, spec) => {
    // needs — папка только при этом объекте (рельеф и ветер есть не на всех картах)
    if (spec.needs && !objs[spec.needs]) return;
    const f = Object.assign(parent.addFolder(label(spec)), { key: spec.id, defaultOpen: !!spec.open });
    if (spec.note) f.$title.title = spec.note;
    if (spec.debug) debugOnly.push(f);
    for (const it of spec.items) {
      if (it.folder) { build(f, it.folder); continue; }
      let c;
      if (it.action) c = f.add({ f: need(buttons, it.action, 'action') }, 'f');
      else {
        const o = need(objs, it.obj, 'obj');
        if (it.color) c = f.addColor(o, it.key);
        else if (it.options) c = f.add(o, it.key, typeof it.options === 'string' ? need(lists, it.options, 'options')() : it.options);
        else c = f.add(o, it.key, num(it.min), num(it.max), num(it.step));
        refs[`${it.obj}.${it.key}`] = c;
      }
      c.name(label(it));
      if (it.on) c.onChange(need(handlers, it.on, 'on'));
      if (it.listen) c.listen();
      if (it.disabled) c.disable();
      if (it.note) c.domElement.title = it.note;
      if (it.debug) debugOnly.push(c);
    }
  };
  for (const spec of menu.folders) build(gui, spec);
  updateBf();
  showDebug();

  // папки свёрнуты, если в меню не сказано иначе (open); их состояние запоминается между сессиями
  const path = (f) => (f.parent && f.parent !== gui ? `${path(f.parent)}/` : '') + (f.key ?? f._title);
  for (const f of gui.foldersRecursive()) {
    const key = `weather.${path(f)}`;
    f.open(!(loadState(key) ?? !f.defaultOpen));
    f.$title.addEventListener('click', () => saveState(key, f._closed));
  }

  // при старте панель всегда свёрнута в кнопку-облачко
  gui.close();
  gui.title(`<i class="ico">${ICONS.weather}</i><span class="gui-title-text">${t('weather.title')}</span>`);
  gui.$title.title = t('weather.title');

  // свёрнутая панель — кнопка-облачко справа вверху; развёрнутая на десктопе — панель справа,
  // на таче — диалог поверх всего с затемнённым фоном
  let backdrop = null;
  if (isTouchDevice()) {
    backdrop = document.createElement('div');
    backdrop.id = 'weather-backdrop';
    backdrop.addEventListener('click', () => { gui.close(); sync(); });
    document.body.appendChild(backdrop);
  }
  const sync = () => backdrop?.classList.toggle('hidden', gui._closed);
  // без анимации раскрытия: при переходе из кнопки в диалог openAnimated
  // застревает с нулевой высотой содержимого
  gui.domElement.addEventListener('click', (e) => {
    if (!gui.$title.contains(e.target)) return;
    e.stopPropagation();
    gui.open(gui._closed);
    sync();
  }, true);
  sync();

  env.setCloudType(state.clouds, true);
  gui.state = state; // облачность, пресет — для сохранения (src/save.js); время — env.timeOfDay
  return gui;
}
