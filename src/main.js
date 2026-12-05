import * as THREE from 'three';
import { BOAT, SEA, SCENE, DEG } from './config.js';
import { Wind } from './physics/wind.js';
import { createWeatherDrift } from './physics/weather-drift.js';
import { Waves } from './physics/waves.js';
import { Boat, crewMove } from './physics/boat.js';
import { createAssist } from './physics/assist.js';
import { createPush } from './physics/push.js';
import { createTrimAdvisor } from './physics/trim.js';
import { createWater } from './scene/water.js';
import { createPlanarReflection, markReflected } from './scene/planar-reflection.js';
import { attachShadowCasters } from './scene/shadow-casters.js';
import { freezeStatic } from './scene/merge-static.js';
import { createWake } from './scene/wake.js';
import { bakeShoreMap, shoreDamp } from './scene/shore-map.js';
import { SHELTER, buildShelterBase, createShelterField, bakedProvider } from './physics/shelter.js';
import { shelterExtras } from './scene/shelter-extras.js';
import { createShelterProvider } from './scene/shelter-providers.js';
import { loadBakedShelter, bakedStale } from './scene/shelter-baked.js';
import { createBoatMesh, hullGeometry } from './scene/boat-mesh.js';
import { createParticles } from './scene/particles.js';
import { createWildlife } from './scene/wildlife/index.js';
import { createBowSpray } from './scene/spray.js';
import { createBowWave } from './scene/bow-wave.js';
import { createTestBowls } from './debug/test-bowl.js';
import { createShoreSpray } from './scene/shore-spray.js';
import { createCrestSpray } from './scene/crest-spray.js';
import { createEnvironment } from './scene/environment.js';
import { buildWorldAsync } from './scene/terrain/world.js';
import { createObstacles } from './physics/obstacles.js';
import { LESSONS, MISSIONS, QUESTS, COURSE } from './tutorial/quests.js';
import { createQuestRunner } from './tutorial/runner.js';
import { createProgress } from './tutorial/progress.js';
import { readSave, mergeStart, snapshot, writeSave, exportBundle, importBundle, clearProgress, weatherId, ASSIST_KEY, COMPASS_KEY, COMPASS_LAYERS_KEY } from './save.js';
import { createQuestUi } from './ui/quest-ui.js';
import { createQuestMarker } from './scene/quest-marker.js';
import { createBoatCompass, markBoatStencil, COMPASS_LAYERS } from './scene/boat-compass.js';
import { createCompassMenu } from './ui/compass-menu.js';
import { MAPS } from './maps/index.js';
import { FollowCamera } from './scene/camera.js';
import { Input } from './input.js';
import { Hud } from './ui/hud.js';
import { createWeatherPanel } from './ui/weather-panel.js';
import { createTouchControls, isTouchDevice } from './ui/touch.js';
import { makeCollapsible } from './ui/collapse.js';
import { setupFullscreen } from './ui/fullscreen.js';
import { applyIcons } from './ui/icons.js';
import { createPerf, createAdaptiveResolution, createPerfOverlay } from './perf.js';
import { readParams } from './params.js';
import { createLoading } from './ui/loading.js';
import { t, pick, LOCALE } from './i18n/index.js';
import { applyDom, setupLangSelect } from './ui/i18n-dom.js';
import { register, optional, critical, criticalAsync, tick, guardFrame, installShaderGuard, processShaderErrors, compileAndCheck } from './diag/features.js';
import './debug/polar.js';

applyDom(); // тексты разметки из словаря (src/i18n/ru.js) — до экрана загрузки
setupLangSelect(document.getElementById('lang-row'), document.getElementById('lang-select'));
const STEP = 1 / 120;
// экран загрузки: этапы (id, подписи — словарь 'load.<id>'; этапы мира — ключи buildWorldAsync) и их веса для полосы (≈ мс на десктопе, демо). Между этапами — await loading.frame():
// старт — синхронный код, без паузы браузер не покажет новый текст
const loading = createLoading({
  settings: 10, renderer: 15, heights: 320, biomes: 60, plan: 220, terrain: 35,
  settlements: 175, vegetation: 30, sky: 5, shore: 470, water: 5,
  boat: 70, ui: 10, warmup: 0, shaders: 150, firstFrame: 70,
});
loading.step('settings');
// стартовый сетап: время суток, погода, положение лодки
const START_JSON = await fetch('start.json').then((r) => {
  if (!r.ok) throw new Error(`start.json: HTTP ${r.status}`);
  return r.json();
});
// содержимое панели «Погода и сцена»; не загрузилось — панель выключится (optional), игра идёт
const WEATHER_MENU = await fetch('src/ui/weather-menu.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
// пресеты ветра и их облачность — панель и смена погоды; не загрузились — без обоих
const WEATHER_PRESETS = await fetch('src/data/weather-presets.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
// URL-параметры — реестр src/params.js (он же таблица на tools.html).
// ?map=<id> — карта по полю высот (src/maps/index.js), без него — демо; ?pos=x,z[,курс°] — старт лодки
// (без него — старт карты map.start, иначе start.json); туда же возвращает «Вернуть лодку»
const P = readParams();
const MAP = MAPS[P.map] ?? MAPS.demo;
const MAP_ID = MAPS[P.map] ? P.map : 'demo';
// текущий URL с заменой параметров (null — убрать)
function withParams(ps, href = location.href) {
  const u = new URL(href);
  for (const [k, v] of Object.entries(ps)) if (v === null) u.searchParams.delete(k); else u.searchParams.set(k, v);
  return u.href;
}
// урок идёт на своей карте-песочнице (setup.world.map, src/maps/school.js): ?quest=<урок> на другой карте —
// сразу перезагрузка туда, до сборки мира; миссии — на демо. LESSON — урок этой загрузки: мир, старт лодки и буйки — его
const LESSON = LESSONS.find((q) => q.id === P.quest) ?? null;
const questMap = LESSON ? LESSON.setup.world.map : MISSIONS.some((q) => q.id === P.quest) ? 'demo' : null;
if (questMap && MAP_ID !== questMap) {
  location.replace(withParams({ map: questMap === 'demo' ? null : questMap }));
  await new Promise(() => {});
}
// сохранение мира (src/save.js): поверх start.json — погода, время, камера; лодка — на месте прошлой сессии.
// С ?pos, ?t и ?nosave и на картах с save: false (песочница уроков) сохранение не читается и не пишется
const useSave = !P.nosave && !P.pos && !('t' in P) && MAP.save !== false;
let store = null;
try { store = localStorage; } catch { /* хранилище недоступно */ }
const saved = useSave ? readSave(store, MAP_ID) : null;
// мир урока — в формате снимка сохранения: время, облака, волнение, ветер (shiftDeg по умолчанию 0 — не гуляет)
function lessonStart({ world: w, wind: wd }) {
  return {
    ...(w.timeOfDay !== undefined && { timeOfDay: w.timeOfDay }),
    weather: {
      ...(w.clouds && { clouds: w.clouds }), ...(w.sea && { sea: w.sea }),
      wind: { speed: wd.speed, dirDeg: wd.dirDeg, gusts: !!wd.gusts, gustStrength: wd.gustStrength ?? 0.3, shiftDeg: wd.shiftDeg ?? 0 },
    },
  };
}
const START = mergeStart(START_JSON, LESSON ? lessonStart(LESSON.setup) : saved);
// старт карты — для «Вернуть лодку»; сохранённая позиция — только при загрузке
const startBoat = { ...START.boat, ...MAP.start };
if (P.pos) {
  const [x, z, h] = P.pos;
  Object.assign(startBoat, { x, z }, Number.isFinite(h) && { headingDeg: h });
}
if (LESSON) {
  const s = LESSON.setup;
  Object.assign(startBoat, { x: s.x, z: s.z, headingDeg: s.hdg, reefs: s.reefs ?? 0, board: s.board ?? 1 });
}

loading.step('renderer');
await loading.frame();
const canvas = document.getElementById('c');
// стенсил — «дырка» в воде внутри открытых лодок (waterline.js, createWaterlineCap)
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
// на таче — карта теней 1024 и простой PCF (createEnvironment): мягкий PCF — 4× выборок на пиксель
renderer.shadowMap.type = isTouchDevice() ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.localClippingEnabled = true;
// шапка лога: версия three и GPU — первое, что нужно при разборе ошибок шейдеров
{
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  diag.info('three', `r${THREE.REVISION}, ${renderer.capabilities.isWebGL2 ? 'WebGL2' : 'WebGL1'}`);
  diag.info('GPU', dbg ? `${gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)} / ${gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)}` : gl.getParameter(gl.RENDERER));
  diag.info('MAX_TEXTURE_SIZE', gl.getParameter(gl.MAX_TEXTURE_SIZE));
}
// ошибки шейдеров — не в консоль three, а в лог с отключением фичи-владельца (processShaderErrors)
installShaderGuard(renderer);
canvas.addEventListener('webglcontextlost', () => diag.fail('WebGL', 'потерян контекст WebGL (нехватка памяти GPU или сброс драйвера)'));
canvas.addEventListener('webglcontextrestored', () => console.warn('[WebGL] контекст восстановлен'));

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.3, 5000);

// --- модель ---
const wind = new Wind(START.weather.wind);
const waves = new Waves();
const boat = new Boat(BOAT);
// отпорный крюк (src/physics/push.js): застряли у берега или препятствия — отталкиваемся, руль и шкот двигают лодку
const push = createPush();
function placeBoat(b = startBoat) {
  push.reset();
  boat.reset(b.x, b.z, b.headingDeg * DEG);
  boat.sail.setReef(b.reefs);
  boat.board = b.board;
}
placeBoat(saved ? { ...startBoat, ...saved.boat } : startBoat);
const sea = { ...SEA, ...START.weather.sea };

// --- сцена ---
// мир — до окружения: буи берутся из него (ручные из описания карты и навигационные знаки плана);
// тень — окном вокруг камеры (на таче меньше и грубее)
// без мира, окружения (небо, свет), карты берега, кильватера и воды игры нет: при ошибке — экран с логами.
// Остальное необязательно: при ошибке создаётся заглушка с тем же API (src/diag/features.js)
const world = await criticalAsync('world', t('feat.world'), () => buildWorldAsync(MAP, { density: P.veg ?? 1 }, (k) => {
  loading.step(k);
  return loading.frame();
}));
loading.step('sky');
await loading.frame();
// препятствия на воде (src/physics/obstacles.js): регатные знаки лёгкие — лодка их отталкивает,
// навигационные буи и мостки неподвижны. Буй в сцене следует за своим препятствием (d.obs)
// Знаки квестов (world.marks и буйки урока этой загрузки): race — лёгкие, start — неподвижные, point — невидимые
// (без препятствия). id: знаки квестов — свой, навигационные — «вид@название», регатные карты — buoy-N
const marks = [...world.marks, ...(LESSON?.marks ?? [])];
const obstacles = createObstacles();
const BUOY_R = { 'lateral-red': 0.7, 'lateral-green': 0.7, race: 0.9, start: 0.6 };
const LIGHT = { undefined: 40, race: 40 }; // кг; остальные неподвижны
const buoyDefs = [...world.buoys, ...marks.filter((m) => m.kind !== 'point')].map((d, i) => ({ ...d, obs: obstacles.addCircle({
  id: d.id ?? (d.name ? `${d.kind}@${d.name}` : `buoy-${i}`), kind: !d.kind || d.kind === 'race' ? 'mark' : 'buoy', x: d.x, z: d.z,
  r: d.kind ? BUOY_R[d.kind] ?? 0.75 : 0.55, mass: LIGHT[d.kind] ?? Infinity }) }));
// знаки для квестов по id (якорная точка; лёгкий знак может отъехать на пару метров)
const questMarks = new Map([...marks.map((m) => [m.id, m]), ...buoyDefs.map((d) => [d.obs.id, { x: d.x, z: d.z }])]);
world.piers.forEach((p, i) => obstacles.addBox({ id: `pier-${i}`, ...p, kind: 'pier' }));
const env = critical('env', t('feat.env'), () => createEnvironment(scene, { ...SCENE, timeOfDay: START.timeOfDay, shadowSize: isTouchDevice() ? 1024 : 4096,
  buoys: buoyDefs, shadowRange: isTouchDevice() ? 70 : 120 }));
scene.add(world.group);
// в карту теней — двойники посёлков и растительности, а не целые меши (src/scene/shadow-casters.js)
attachShadowCasters(renderer, world.shadow);
// мир после постройки не двигается: матрицы считаются один раз, а не в каждом кадре. Сцена тоже неподвижна;
// с matrixAutoUpdate она каждый кадр заставляла бы пересчитать матрицы всех потомков, и мира тоже
freezeStatic(world.group);
scene.matrixAutoUpdate = false;
// ?sea=1 — стенд «только море» для замера цены суши; физика, мели и буи остаются
if (P.sea) world.group.visible = false;
console.log(world.summary());
loading.step('shore');
await loading.frame();
const bakeT0 = performance.now();
// карта берега — на весь мир: тексель ≈0.4 м у демо 1.5 км, ≈0.75 м у карты 3 км (на таче вдвое крупнее)
const shoreMap = critical('shore', t('feat.shore'), () => bakeShoreMap([world.shore], { maxSize: isTouchDevice() ? 2048 : 4096 }));
const bakeMs = performance.now() - bakeT0;
// физика гасит волны у берега так же, как вершинный шейдер воды
waves.damp = (x, z) => shoreDamp(shoreMap.depthAt(x, z));
// рельеф и ветер (src/physics/shelter.js): ветровая тень и укрытие от волн — на картах с флагом shelter;
// ?shelter=0 — выключить. Основа с пологом и постройками; поле под ветер считается после ?wind/?winddir (prime)
const shelterOn = 'shelter' in P ? P.shelter !== '0' : !!MAP.shelter;
// пресеты (вариант 3, ?shelter=baked — ближайший, blend — смесь двух): src/maps/baked/<карта>-shelter.*
const shelterBaked = shelterOn && (P.shelter === 'baked' || P.shelter === 'blend')
  ? await loadBakedShelter(`src/maps/baked/${MAP_ID}-shelter.json`).catch((e) => { console.warn(`[shelter] пресетов нет: ${e.message} — расчёт в воркере`); return null; })
  : null;
const shelter = shelterOn
  ? optional('shelter', t('feat.shelter'), () => {
    // поставщик поля: worker (вариант 1, по умолчанию), slice, sync, baked/blend; ?shelter=<имя> — для A/B
    const base = buildShelterBase(world.hf, { extra: shelterExtras(world) }), params = { ...SHELTER };
    const stale = shelterBaked && bakedStale(shelterBaked.meta, base, params);
    if (stale) console.warn(`[shelter] пресеты устарели: ${stale} — расчёт в воркере; перепечь: src/debug/shelter-bake.html?map=${MAP_ID}`);
    const provider = shelterBaked && !stale
      ? bakedProvider(shelterBaked.presets, shelterBaked.meta.step, P.shelter === 'blend')
      : createShelterProvider(['worker', 'slice', 'sync'].includes(P.shelter) ? P.shelter : 'worker', base, params, { log: (m) => console.warn(m) });
    return createShelterField(base, { params, provider });
  }, () => null)
  : null;
waves.field = shelter;
wind.field = shelter;
// с полем у берега вместо гашения shoreDamp — мелководье и обрушение по местной высоте (breakCap)
if (shelter) { waves.shoreDepth = shoreMap.depthAt; waves.shoreMaxDepth = shoreMap.maxDepth; }
loading.step('water');
await loading.frame();
const wake = critical('wake', t('feat.wake'), () => createWake());
// без отражения объектов вода живёт: пустая текстура и render-пустышка, галка «Объекты» снята
const planar = optional('planar', t('feat.planar'), () => createPlanarReflection(renderer),
  () => ({ texture: null, matrix: new THREE.Matrix4(), render() {}, state: { scale: 0.5 }, failed: true }));
const water = critical('water', t('feat.water'), () => createWater(waves, {
  size: SCENE.waterSize, segments: SCENE.waterSegments, shoreMap, wake, sky: env.sky, planar,
  shadowCamera: env.sun.shadow.camera, shelter,
}));
// второй рендер дорог: на телефонах и планшетах отражение объектов по умолчанию выключено
water.reflection.objects = !isTouchDevice() && !planar.failed;
// тень на воде (два прохода по карте теней на каждый пиксель воды) на них тоже выключена; галка в панели «Вода» остаётся
water.settings.shadow = !isTouchDevice();
scene.add(water.mesh, water.far);
loading.step('boat');
await loading.frame();
const boatMesh = critical('boat', t('feat.boat'), () => createBoatMesh());
scene.add(boatMesh.group);
markBoatStencil(boatMesh.group); // лодка поверх компаса у лодки
// бурун у носа, вдоль борта и у кормы
const bowWave = optional('bowwave', t('feat.bowwave'), () => createBowWave(wake, hullGeometry()), () => ({
  mesh: null, lines: null, waterline: { contour: null }, settings: { enabled: false, bow: 1, lumps: 1, waterline: false },
  update() {}, reset() {},
}));
if (bowWave.mesh) scene.add(bowWave.mesh, bowWave.lines);
// ?bowl=N — N открытых «мисок» на воде рядом со стартом: проверка контура ватерлинии, дырки в воде и цены
const bowl = P.bowl ? createTestBowls(Math.max(1, Math.round(P.bowl)), startBoat.x + 6, startBoat.z - 6) : null;
if (bowl) scene.add(...bowl.objects);
// брызги: общая система частиц и эмиттеры; на таче частиц вдвое меньше
const particles = optional('particles', t('feat.particles'), () => createParticles({ scale: isTouchDevice() ? 0.5 : 1 }), () => ({
  meshes: [], settings: { enabled: false, strength: 1, bow: true, shore: true, crest: true, fauna: true },
  update() {}, clear() {}, stats: { drops: 0, mist: 0, lod: 0, ms: 0 }, failed: true,
}));
if (particles.meshes.length) scene.add(...particles.meshes);
// пена прибоя, мелководье и брызги о скалы вдоль невидимых берегов на стенде ни к чему
if (P.sea) { Object.assign(water.surf, { enabled: false, shallows: false }); particles.settings.shore = false; }
// эмиттеры без системы частиц не создаются: она уже в тосте
const noEmitter = () => ({ update() {}, stats: {} });
const emitter = (id, label, create) => (particles.failed ? noEmitter() : optional(id, label, create, noEmitter));
const bowSpray = emitter('bowspray', t('feat.bowspray'), () => createBowSpray(particles));
const shoreSpray = emitter('shorespray', t('feat.shorespray'), () => createShoreSpray(particles, shoreMap));
const crestSpray = emitter('crestspray', t('feat.crestspray'), () => createCrestSpray(particles));
const followCam = critical('camera', t('feat.camera'), () => new FollowCamera(camera, canvas));
// живность (docs/changes/wildlife): на картах с флагом wildlife, кроме стенда «только море»; ?wildlife=0|1|show
const wildlifeOn = 'wildlife' in P ? P.wildlife !== '0' : !!MAP.wildlife && !P.sea;
const noWildlife = () => ({ meshes: [], settings: { enabled: false, density: 1, perches: false }, stats: { ms: 0, counts: '' }, densityMax: 1,
  update() {}, show() {}, reset() {} });
const wildlife = wildlifeOn
  ? optional('wildlife', t('feat.wildlife'), () => createWildlife({ map: MAP, world, waves, water, particles, boatMesh, buoyDefs, buoyGroups: env.buoys,
    touch: isTouchDevice(), seed: MAP.seed ?? 1 }), noWildlife)
  : noWildlife();
if (wildlife.meshes.length) scene.add(...wildlife.meshes);
if (P.wildlife === 'show') wildlife.show('scene');
// в отражение — крупное: суша, постройки, деревья, буи, облака, лодка без мелочи; свет — весь.
// Трава, кусты и камни (прототип мельче 1.5 м) — почти миллион треугольников, в отражении на половинном разрешении не видны
scene.traverse((o) => { if (o.isLight) markReflected(o); });
markReflected(world.terrain);
markReflected(world.settle.group);
markReflected(world.veg.group, { minRadius: 1.5 });
for (const g of env.buoys) markReflected(g);
markReflected(env.clouds.group);
markReflected(boatMesh.group, { minRadius: 0.25 });
markReflected(boatMesh.sailor.group, { minRadius: 0.1 }); // моряк мельче, но заметен: тело, голова, шапка
const cloudsHidden = [env.clouds.group], noHide = [];

loading.step('ui');
await loading.frame();
// фичи для мягкой деградации: корни объектов (по ним сломанный шейдер находит владельца) и как выключить.
// Без своего disable прячутся только объекты со сломанным шейдером
register('water', t('feat.waterDetail'), [water.mesh, water.far], () => water.degrade());
register('sky', t('feat.sky'), [env.sky.mesh], () => { env.sky.mesh.visible = false; scene.background = env.fog.color; });
register('clouds', t('feat.clouds'), [env.clouds.group], () => { env.clouds.group.visible = false; });
const hideAll = (list) => { for (const o of list) o.visible = false; };
register('particles', t('feat.particles'), particles.meshes, () => { particles.settings.enabled = false; particles.clear(); hideAll(particles.meshes); });
for (const id of ['bowspray', 'shorespray', 'crestspray']) register(id, t(`feat.${id}`));
register('bowwave', t('feat.bowwave'), [bowWave.mesh, bowWave.lines], () => {
  Object.assign(bowWave.settings, { enabled: false, waterline: false });
  if (bowWave.mesh) hideAll([bowWave.mesh, bowWave.lines]);
});
register('wildlife', t('feat.wildlife'), wildlife.meshes, () => { wildlife.settings.enabled = false; hideAll(wildlife.meshes); });
register('wake', t('feat.wake'), [], () => { wake.settings.enabled = false; wake.reset(); });
register('planar', t('feat.planar'), [], () => { water.reflection.objects = false; });
register('world', t('feat.worldDetail'), [world.group]);
register('buoys', t('feat.buoys'), env.buoys);
register('boat', t('feat.boatDetail'), [boatMesh.group]);

// --- замеры и разрешение ---
// вода — самое дорогое на GPU, и цена растёт с числом пикселей: на таче потолок DPR 1.5,
// дальше разрешение подстраивается под бюджет GPU (?dpr=1.5 — зафиксировать вручную)
const perf = createPerf(renderer);
const resolution = createAdaptiveResolution(renderer, perf, { max: Math.min(window.devicePixelRatio, isTouchDevice() ? 1.5 : 2) });
if ('dpr' in P) { resolution.state.auto = false; resolution.state.ratio = P.dpr; }
const perfOverlay = optional('perfoverlay', t('feat.perfoverlay'), () => createPerfOverlay(perf, resolution, renderer, { visible: !!P.perf }),
  () => ({ state: { visible: false }, update() {} }));
register('perfoverlay', t('feat.perfoverlay'), [], () => { perfOverlay.state.visible = false; });

// --- UI ---
const input = critical('input', t('feat.input'), () => new Input());
// без HUD — только справка по паузе
const hud = optional('hud', t('feat.hud'), () => new Hud(), () => ({
  update() {},
  toast() {},
  showHelp(v, min = false) { document.getElementById('help').classList.toggle('hidden', !v || min); },
}));
register('hud', t('feat.hud'));
let paused = false;
const actions = {
  // в уроке «поставить лодку» = начать урок заново (переворот срывает урок)
  righten: () => { if (quests?.lessonActive) quests.restart(); else if (boat.capsized) boat.righten(wind.at(boat.x, boat.z).dir); },
  resetBoat: () => { placeBoat(); wake.reset(); bowWave.reset(); advisor.reset(); },
  // отталкиваться крюком (переключатель у правого края, P): включить можно, только пока парус не тянет — иначе подсказка
  push: () => { if (!push.toggle(boat)) hud.toast(t(push.hint || 'warn.pushEase'), 'soft'); },
};
// смена погоды (src/physics/weather-drift.js): 1–2 раза за сутки новый ветер; не в уроке (ветер задаёт урок), ?drift=0 — выключить
const drift = WEATHER_PRESETS && !LESSON ? createWeatherDrift({
  presets: WEATHER_PRESETS, wind, preset: START.weather.preset, seed: (Math.random() * 2 ** 32) >>> 0, daySeconds: env.clock.daySeconds,
  onPreset: (id, clouds) => {
    env.setCloudType(clouds);
    if (panel) { panel.state.preset = id; panel.state.clouds = clouds; panel.refreshWeather(); }
    if (debugLog) console.log(`[weather] пресет ${id}, облака ${clouds}`);
  },
}) : null;
if (drift && P.drift === 0) drift.enabled = false;
const panel = optional('panel', t('feat.panel'), () => createWeatherPanel({ menu: WEATHER_MENU, presets: WEATHER_PRESETS, drift, wind, sea, waves, env, world, water, wake, bowWave, particles, wildlife, shelter, actions, start: START, resolution, perfOverlay }));
input.bindKeyHints(document.getElementById('hud'));
// ассистент («авто-матрос», src/physics/assist.js): ведёт всё, кроме руля; шкот заменяет телеграф.
// По умолчанию выключен, выбор помнится; ?assist=0|1 — задать на этот запуск
const assist = createAssist();
// советчик настройки (тот же источник целей, что у ассистента): отметки оптимума и подсказки в HUD
const advisor = createTrimAdvisor();
let advice = null;
register('advice', t('feat.advice'), [], () => { advice = null; document.querySelectorAll('.ctl.hint, #touch-ui .hint').forEach((el) => el.classList.remove('hint')); });
let assistOn = false;
try { assistOn = localStorage.getItem(ASSIST_KEY) === '1'; } catch { /* хранилище недоступно */ }
if ('assist' in P) assistOn = !!P.assist;
const btnAssist = document.getElementById('btn-assist');
// канал ведёт ассистент: включён и канал не отдан игроку (маска assist.channels — уроки обучения)
const auto = (ch) => assistOn && assist.channels[ch];
// body.assist — ассистент включён; body.auto-<канал> — канал на ассистенте (CSS прячет клавиши и тач-кнопки)
const syncAssistUi = () => {
  document.body.classList.toggle('assist', assistOn);
  for (const ch of Object.keys(assist.channels)) document.body.classList.toggle(`auto-${ch}`, auto(ch));
};
const setAssistChannels = (mask) => { assist.setChannels(mask); syncAssistUi(); };
const setAssist = (v, save = true) => {
  assistOn = v;
  if (v) assist.reset();
  syncAssistUi();
  btnAssist.classList.toggle('on', v);
  btnAssist.setAttribute('aria-pressed', String(v));
  if (!save) return; // начальное состояние — без тоста
  try { localStorage.setItem(ASSIST_KEY, v ? '1' : '0'); } catch { /* хранилище недоступно */ }
  hud.toast(t(v ? 'toast.assistOn' : 'toast.assistOff'));
};
setAssist(assistOn, false);
input.on('assist', () => {
  // в уроке помощь задаёт урок
  if (quests?.lessonActive) { hud.toast(t('toast.assistLesson'), 'soft'); return; }
  setAssist(!assistOn);
});
btnAssist.addEventListener('click', () => input.trigger('assist'));
// каналы на ассистенте — его, ручные команды не действуют
input.on('reef', (d) => { if (!auto('reef')) boat.sail.reef(d); });
input.on('crew', (a) => { if (!auto('crew') && boat.crewPos) boat.crewPos = crewMove(boat.crewPos, a); });
input.on('camera', () => followCam.nextMode());
// пауза показывает справку; закрыть справку — продолжить, свернуть — остаться на паузе
let helpMin = false;
const setPaused = (v, min = false) => {
  paused = v; helpMin = v && min; hud.showHelp(paused, helpMin);
  if (paused) { saveNow(); syncSaveStatus(); }
};
input.on('pause', () => { if (quests?.ui.briefOpen) quests.ui.closeBrief(); else setPaused(!paused); });
input.on('help', () => (helpMin ? setPaused(true) : setPaused(!paused)));
input.on('escape', () => { if (quests?.ui.briefOpen) quests.ui.closeBrief(); else if (quests?.ui.menuOpen) quests.ui.closeMenu(); else setPaused(false); });
input.on('righten', () => { if (quests?.ui.briefOpen) quests.ui.closeBrief(); else actions.righten(); });
document.getElementById('btn-righten').addEventListener('click', actions.righten);
input.on('push', actions.push);
document.getElementById('btn-push').addEventListener('click', actions.push);
document.getElementById('btn-pause').addEventListener('click', () => input.trigger('pause'));
document.getElementById('btn-camera').addEventListener('click', () => input.trigger('camera'));
document.getElementById('btn-resume').addEventListener('click', () => setPaused(false));
document.getElementById('btn-logs').addEventListener('click', () => diag.open());
document.getElementById('btn-help-close').addEventListener('click', () => setPaused(false));
document.getElementById('btn-help-min').addEventListener('click', () => setPaused(true, true));
document.getElementById('btn-help-expand').addEventListener('click', () => setPaused(true));
document.getElementById('btn-resume-chip').addEventListener('click', () => setPaused(false));
document.getElementById('help').addEventListener('click', (e) => { if (e.target.id === 'help') setPaused(false); });

// тач-управление и сворачиваемые панели
optional('icons', t('feat.icons'), () => applyIcons());
const touchUi = optional('touch', t('feat.touch'), () => createTouchControls(input));
register('touchind', t('feat.touchind'));
const touch = isTouchDevice();
optional('fullscreen', t('feat.fullscreen'), () => setupFullscreen([...document.querySelectorAll('.btn-fullscreen')], { lockPortrait: touch }));
// на телефонах только портрет: в ландшафте поверх игры заглушка (CSS #rotate), симуляция стоит
const phoneLandscape = matchMedia('(orientation: landscape) and (max-height: 500px)');
optional('collapse', t('feat.collapse'), () => {
  const hudMain = document.getElementById('hud-main'), hudControls = document.getElementById('hud-controls');
  if (touch) {
    // на таче приборы и органы управления — одна плашка у верхнего края: органы управления
    // встают внутрь приборов после легенды, в свёрнутом виде от них остаётся только статус (CSS)
    hudControls.classList.replace('panel', 'merged');
    hudMain.querySelector('.rose-legend').after(hudControls);
    const bar = document.createElement('div');
    bar.id = 'top-bar';
    bar.append(hudMain);
    document.getElementById('hud').prepend(bar);
  } else {
    makeCollapsible(hudControls, { key: 'controls', title: t('hud.controlsTitle') });
  }
  makeCollapsible(hudMain, { key: 'main', title: t('hud.mainTitle') });
});

// --- обучающие квесты: курс «Школа шкипера» и миссии (src/tutorial/*, карточка и меню — src/ui/quest-ui.js) ---
// Урок — отдельная загрузка игры на карте-песочнице с миром урока (LESSON выше): вход в урок и выход из него —
// перезагрузка страницы под экраном загрузки. Адрес фриплея на время урока — в sessionStorage (RETURN_KEY),
// фриплей сохраняется сам по pagehide и поднимается с сохранения. Повтор урока и шага — на месте.
// Миссия: плыть к зоне старта (стрелка на компасе), там «Начать»; ветер и помощь — как у игрока
const RETURN_KEY = 'catboat.lessonReturn', MENU_KEY = 'catboat.questMenu';
let leaving = false;
async function leave(url, text) {
  if (leaving) return;
  leaving = true;
  await loading.cover(text);
  location.replace(url);
}
// в урок: с фриплея запомнить, куда вернуться (без ?quest — иначе снова проложится миссия)
function goLesson(id) {
  const quest = LESSONS.find((q) => q.id === id);
  if (!LESSON) try { sessionStorage.setItem(RETURN_KEY, withParams({ quest: null })); } catch { /* хранилище недоступно */ }
  leave(withParams({ map: quest.setup.world.map, quest: id, pos: null }), pick(quest).title);
}
// из урока во фриплей; menu — открыть там меню курса, quest — проложить курс к миссии
function goBack({ menu = false, quest = null } = {}) {
  let url = null;
  try {
    url = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    if (menu) sessionStorage.setItem(MENU_KEY, '1');
  } catch { /* хранилище недоступно */ }
  leave(withParams({ quest }, url ?? withParams({ map: null })), t('load.returning'));
}
const obsById = new Map(buoyDefs.map((d) => [d.obs.id, d.obs]));
const questMark = (id) => questMarks.get(id);
const questMarkNow = (id) => obsById.get(id) ?? questMarks.get(id); // лёгкий знак мог отъехать
let compassCtl = null; // компас у лодки для уроков: { apply({ enabled, layers }) } — задаётся с компасом ниже
const questView = { x: 0, z: 0, yaw: 0 }, camDir = new THREE.Vector3(); // взгляд камеры для условия looking
const quests = optional('quests', t('feat.quests'), () => {
  const runner = createQuestRunner(QUESTS);
  // у квестов с режимами (variants) время пишется ещё и под '<id>:<режим>'
  const knownIds = QUESTS.flatMap((q) => [q.id, ...(q.variants ?? []).map((v) => `${q.id}:${v.id}`)]);
  const progress = createProgress({ knownIds, unlockAll: P.quests === 'all' });
  const marker = createQuestMarker(scene);
  let introToast = null; // тост intro, отложенный до закрытия брифинга
  let menuPause = false;
  let variant = null; // режим урока из quest.variants (выбирается в брифинге)
  let countdown = 0, early = false; // старт по отсчёту (startGate): для тостов «Старт!» и «Фальстарт»
  const lesson = () => runner.quest?.kind === 'lesson' && runner.state !== 'idle';
  // ассистент по маске урока: всё false — выключен
  const applyMask = (mask) => {
    const on = !!mask && Object.values(mask).some(Boolean);
    assist.setChannels(mask || {});
    setAssist(on, false);
  };
  // ход урока: { start?, min?, max? } — стартовое значение телеграфа и пределы (min = max — ход зафиксирован)
  const applyTelegraph = (tg = {}) => {
    if (tg.start !== undefined) assist.telegraph = tg.start;
    assist.setRange(tg.min ?? 0, tg.max ?? 2);
  };
  // слои-подсказки компаса урока (ключи COMPASS_LAYERS); компас на время урока включён
  const applyCompass = (layers) => { if (layers) compassCtl?.apply({ enabled: true, layers }); };
  // перенос лодки: позиция и курс, рифы и шверт, ход вперёд speed (м/с, < 0 — задний), место рулевого crew
  // (boat.crewPos: ±1 банка, ±2 откренка, + — правый борт); сброс следов и камера сразу к лодке
  const teleport = (x, z, psi, reefs, board, speed = 0, crew = 0) => {
    boat.reset(x, z, psi);
    boat.u = speed;
    boat.crewPos = crew; // 0 — лодка сама сядет на наветренный борт
    boat.sail.setReef(reefs);
    boat.board = board;
    wake.reset(); bowWave.reset(); advisor.reset(); assist.reset(); push.reset();
    followCam.update(100, boat, boatMesh);
  };
  const ui = createQuestUi({
    lessons: LESSONS, missions: MISSIONS, progress,
    h: {
      start: (id) => q.start(id),
      route: (id) => {
        if (LESSON) { goBack({ quest: id }); return; }
        q.abort(); runner.select(id); hud.toast(t('toast.routed', { title: pick(runner.quest).title }));
      },
      begin: () => { ui.preloadBriefs(runner.quest); runner.start(runner.quest.id, boat); progress.started(runner.quest.id); },
      abort: () => q.abort(),
      retry: () => q.retry(),
      restart: () => q.restart(),
      variant: (id) => {
        const v = runner.quest?.variants?.find((x) => x.id === id);
        if (!v) return;
        variant = v;
        applyMask(v.assist);
      },
      menu: () => { if (LESSON) goBack({ menu: true }); else { q.abort(); q.openMenu(); } },
      closed: () => { menuPause = false; },
    },
  });
  const q = {
    runner, progress, ui, marker,
    get halted() { return menuPause || ui.dialogOpen || ui.briefOpen; },
    get lessonActive() { return lesson(); },
    // урок этой загрузки — на месте (мир уже его), другой урок — перезагрузка в него; миссия — во фриплее
    start(id) {
      const quest = runner.get(id);
      if (!quest) return;
      if (quest.kind === 'mission') { if (LESSON) goBack({ quest: id }); else { q.abort(); runner.select(id); } return; }
      if (id !== LESSON?.id) { goLesson(id); return; }
      ui.hideDialog();
      document.body.classList.remove('quest-failed');
      const s = quest.setup;
      teleport(s.x, s.z, s.hdg * DEG, s.reefs ?? 0, s.board ?? 1, s.speed ?? 0, s.crew ?? 0);
      variant = quest.variants?.[0] ?? null;
      countdown = 0; early = false;
      applyMask(variant?.assist ?? s.assist);
      applyTelegraph({ start: 2, ...s.telegraph });
      applyCompass(s.compass);
      ui.preloadBriefs(quest);
      runner.start(id, boat);
      progress.started(id);
      // с брифингом на старте — тост после него: под паузой он бы истёк
      introToast = quest.dialogs?.some((d) => d.on === 'start') ? pick(quest).intro : null;
      if (!introToast) hud.toast(pick(quest).intro, 'info', 6000);
    },
    // выход из урока — во фриплей; миссия просто сбрасывается
    abort() {
      if (LESSON) { goBack(); return; }
      ui.hideDialog();
      ui.clearBriefs();
      introToast = null;
      document.body.classList.remove('quest-failed');
      runner.abort();
    },
    // повтор шага после переворота: на старт шага с теми же рифами и швертом
    retry() {
      document.body.classList.remove('quest-failed');
      if (boat.capsized) boat.righten(wind.at(boat.x, boat.z).dir);
      const cp = runner.checkpoint;
      if (cp) teleport(cp.x, cp.z, cp.psi, boat.sail.reefTarget, boat.board);
      runner.retry(boat);
    },
    // урок заново (переворот, кнопка «Поставить лодку»): та же перезагрузка, что при входе в урок
    restart() { if (runner.quest) goLesson(runner.quest.id); },
    openMenu() { menuPause = true; ui.openMenu(boat, questMark); },
    toggleMenu() { if (ui.menuOpen) ui.closeMenu(); else q.openMenu(); },
    // события кадра
    update(dt) {
      camera.getWorldDirection(camDir);
      Object.assign(questView, { x: camera.position.x, z: camera.position.z, yaw: Math.atan2(camDir.x, -camDir.z) });
      for (const e of runner.update(dt, { boat, wind, mark: questMark, advice, assist: assistOn ? assist : null, view: questView })) {
        const quest = runner.quest;
        if (!quest || e.quest !== quest.id) continue; // событие прерванного квеста
        if (e.type === 'dialog') {
          ui.showBrief(quest, e.dialog, () => {
            if (introToast && !ui.briefOpen) { hud.toast(introToast, 'info', 6000); introToast = null; }
          });
        } else if (e.type === 'step' && quest.kind === 'lesson') {
          const st = quest.steps[e.step];
          if (st.assist) applyMask({ ...quest.setup.assist, ...st.assist });
          if (st.telegraph) applyTelegraph(st.telegraph);
          if (st.wind) wind.setTarget(st.wind, e.retry ? 0 : st.wind.ramp ?? 0);
          applyCompass(st.compass);
          if (e.step > 0 && !e.retry) hud.toast(t('toast.stepDone', { task: pick(st).task }), 'info', 3000);
        } else if (e.type === 'stuck') hud.toast(pick(quest.steps[e.step].stuck).say, 'info', 6000);
        else if (e.type === 'ready') hud.toast(t('toast.ready'), 'info', 3500);
        else if (e.type === 'penalty') hud.toast(t('toast.penalty', { n: 10 }), 'soft');
        else if (e.type === 'fail') { document.body.classList.add('quest-failed'); ui.showFail(quest); }
        else if (e.type === 'done') {
          let record = progress.record(quest.id, e.total);
          if (variant) record = progress.record(`${quest.id}:${variant.id}`, e.total);
          const i = COURSE.indexOf(quest.id);
          ui.showResult(quest, runner.result, record, quest.kind === 'lesson' && i >= 0 && i < COURSE.length - 1 ? COURSE[i + 1] : null);
        }
      }
      // старт по отсчёту: тосты на сигнал и фальстарт
      const tg = runner.state === 'active' ? runner.target(boat, questMark) : null;
      if (tg && tg.countdown !== undefined) {
        if (countdown > 0 && tg.countdown === 0) hud.toast(t('toast.start'), 'info', 2500);
        if (tg.early && !early) hud.toast(t('toast.falseStart'), 'soft', 4000);
        countdown = tg.countdown; early = tg.early;
      }
    },
    target() { return runner.state === 'idle' || runner.state === 'done' ? null : runner.target(boat, questMark); },
    highlight() { return runner.state === 'active' ? runner.step?.highlight ?? null : null; },
  };
  document.getElementById('btn-quests').addEventListener('click', () => input.trigger('quests'));
  document.getElementById('help-quests').addEventListener('click', (e) => { e.preventDefault(); setPaused(false); q.openMenu(); });
  input.on('quests', () => q.toggleMenu());
  return q;
}, () => null);
register('quests', t('feat.quests'), quests ? [quests.marker.group] : []);
// компас вокруг лодки: ветер всегда, цель — в задании; переключатель — кнопка и K, по умолчанию включён
const boatCompass = optional('compass', t('feat.compass'), () => createBoatCompass(scene), () => null);
if (boatCompass) {
  const btn = document.getElementById('btn-compass');
  const setCompass = (v, save = true) => {
    boatCompass.enabled = v;
    btn.classList.toggle('on', v);
    btn.setAttribute('aria-pressed', String(v));
    if (!save) return;
    try { localStorage.setItem(COMPASS_KEY, v ? '1' : '0'); } catch { /* хранилище недоступно */ }
    hud.toast(t(v ? 'toast.compassOn' : 'toast.compassOff'));
  };
  let on = true;
  try { on = localStorage.getItem(COMPASS_KEY) !== '0'; } catch { /* хранилище недоступно */ }
  if ('compass' in P) on = !!P.compass;
  setCompass(on, false);
  input.on('compass', () => setCompass(!boatCompass.enabled));
  // слои-подсказки: меню по долгому нажатию на кнопку; ?compassLayers=sharp,tack,… (all / none) — для проверки, не сохраняется
  let layers = [];
  try { layers = JSON.parse(localStorage.getItem(COMPASS_LAYERS_KEY)) || []; } catch { /* нет или испорчено */ }
  if ('compassLayers' in P) layers = P.compassLayers === 'all' ? Object.keys(COMPASS_LAYERS) : P.compassLayers.split(',');
  layers.forEach((k) => boatCompass.setLayer(k, true));
  // уроки: включить компас и свои слои (localStorage не трогаем — после урока фриплей поднимется с выбором игрока)
  compassCtl = {
    apply({ enabled, layers: ls }) {
      setCompass(enabled, false);
      for (const k of Object.keys(COMPASS_LAYERS)) boatCompass.setLayer(k, ls.includes(k));
    },
  };
  createCompassMenu(btn, {
    layers: () => boatCompass.layers,
    onClick: () => input.trigger('compass'),
    onChange: (k, v) => {
      boatCompass.setLayer(k, v);
      if (v && !boatCompass.enabled) setCompass(true); // подсказка без компаса не видна
      const all = boatCompass.layers;
      try { localStorage.setItem(COMPASS_LAYERS_KEY, JSON.stringify(Object.keys(all).filter((l) => all[l]))); } catch { /* хранилище недоступно */ }
    },
  });
} else document.getElementById('btn-compass').style.display = 'none';
register('compass', t('feat.compass'), boatCompass ? [boatCompass.group] : []);
if (quests && P.quest) {
  const qq = quests.runner.get(P.quest);
  if (qq) quests.start(P.quest);
}
// вернулись из урока по «Меню» — открыть меню курса
try {
  if (quests && sessionStorage.getItem(MENU_KEY)) quests.openMenu();
  sessionStorage.removeItem(MENU_KEY);
} catch { /* хранилище недоступно */ }

// --- сохранение мира (src/save.js): раз в 5 с плавания, при сворачивании и закрытии вкладки.
// Во время урока не пишем — лодку перенёс урок; после перезагрузки она там, где была до урока
let saveOn = useSave && !!store, saveTimer = 0, savedAt = saved?.at ?? 0;
// время — с часов окружения (идёт само), облака и пресет — из панели погоды
// посреди смены погоды пишется её цель (drift.settled), иначе после загрузки застрял бы штиль или шторм
const sceneState = (goal) => ({ ...(panel?.state ?? { clouds: START.weather.clouds, preset: START.weather.preset }),
  ...(goal && { preset: goal.preset, clouds: goal.clouds }), timeOfDay: env.timeOfDay });
function saveNow() {
  if (!saveOn || quests?.lessonActive) return;
  const goal = drift?.settled();
  const w = snapshot({ mapId: MAP_ID, boat, wind: goal ?? wind, sea, scene: sceneState(goal), cam: followCam });
  if (writeSave(store, w)) savedAt = w.at;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
window.addEventListener('pagehide', saveNow);
// блок «Сохранение» на экране паузы: скачать файл, загрузить из файла (с перезагрузкой), удалить прогресс
const saveStatus = document.getElementById('save-status');
const syncSaveStatus = () => {
  if (!saveStatus) return;
  saveStatus.textContent = !store ? t('save.noStorage')
    : !useSave ? t('save.debugStart')
      : savedAt ? t('save.autoAt', { time: new Date(savedAt).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) }) : t('save.autoOn');
};
const saveFile = document.getElementById('save-file');
document.getElementById('btn-save-download')?.addEventListener('click', () => {
  saveNow();
  const blob = new Blob([JSON.stringify(exportBundle(store, MAP_ID), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `catboat-save-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  hud.toast(t('save.downloaded'));
});
document.getElementById('btn-save-load')?.addEventListener('click', () => saveFile.click());
saveFile?.addEventListener('change', async () => {
  const file = saveFile.files[0];
  saveFile.value = '';
  if (!file) return;
  if (!store) { hud.toast(t('save.noStorageShort'), ''); return; }
  const res = importBundle(store, await file.text());
  if (!res.ok) { hud.toast(t(res.error === 'storage' ? 'save.writeFailed' : 'save.badFile'), ''); return; }
  saveOn = false; // pagehide не должен затереть загруженное
  if (res.map && res.map !== MAP_ID) {
    // мир другой карты: открыть её (без отладочных параметров)
    location.href = `${location.pathname}${res.map === 'demo' ? '' : `?map=${encodeURIComponent(res.map)}`}`;
  } else location.reload();
});
document.getElementById('btn-save-clear')?.addEventListener('click', () => {
  if (!confirm(t('save.clearConfirm'))) return;
  saveOn = false;
  clearProgress(store);
  location.reload();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- отладка через URL: ?t=30&twa=60&wind=8&cam=chase&auto=1 ---
let simTime = 0;
const debugAuto = !!P.auto || 't' in P;
if ('wind' in P) wind.baseSpeed = P.wind;
if ('winddir' in P) wind.baseDirDeg = P.winddir;
// первое поле укрытия — под ветер этой загрузки (сохранение, урок, ?wind/?winddir), до прогрева ?t
shelter?.prime(wind.baseDirDeg);
followCam.configure(START.camera, boat.psi);
if ('cam' in P) followCam.mode = P.cam;
if ('camaz' in P) followCam.azimuth = P.camaz * DEG;
if ('campolar' in P) followCam.polar = P.campolar;
if ('camdist' in P) followCam.distance = P.camdist;
const camPitch = (P.campitch || 0) * DEG;
if ('reefs' in P) boat.sail.setReef(Math.trunc(P.reefs));
if ('board' in P) boat.board = P.board;
if ('tod' in P) env.setTimeOfDay(P.tod);
// часы суток стоят в уроке (свет урока задан его миром) и с ?tod — воспроизводимые скриншоты
if (LESSON || 'tod' in P) env.clock.running = false;
if ('clouds' in P) env.setCloudType(weatherId(P.clouds), true);
// автопилот отладки: руль держит угол к ветру, остальное — ассистент
const autoTwa = (P.twa || 60) * DEG;
const autoRudder = { rudder: 0, rudderAngle: 0 };
function autopilotControls() {
  const targetPsi = wind.at(boat.x, boat.z).dir - autoTwa; // местный ветер у лодки
  let err = targetPsi - boat.psi;
  err = Math.atan2(Math.sin(err), Math.cos(err));
  autoRudder.rudderAngle = Math.max(-35 * DEG, Math.min(35 * DEG, 1.2 * err - 1.6 * boat.r));
  return autoRudder;
}
if ('t' in P) {
  loading.step('warmup');
  await loading.frame();
  const secs = P.t;
  for (let i = 0; i < secs / STEP; i++) {
    wind.update(STEP);
    waves.configure(Math.min(1, 0.006 * wind.baseSpeed * wind.baseSpeed) * SEA.maxHeight, wind.baseDirDeg * DEG, wind.baseSpeed);
    shelter?.update(STEP, wind.baseDirDeg);
    waves.update(STEP);
    boat.step(STEP, assist.controls(STEP, boat, wind, autopilotControls()), wind, waves, shoreMap, obstacles);
    simTime += STEP;
  }
  waves.settle();
  boatMesh.update(boat, 0);
  followCam.update(100, boat, boatMesh);
}
const debugLog = !!P.log;
if (debugLog) console.log(`[shore] ${shoreMap.width}×${shoreMap.height}, точек берега ${shoreMap.sites.count} за ${bakeMs.toFixed(0)} мс`);
if (debugLog && shelter) {
  console.log(`[shelter] поставщик ${shelter.provider.name}, поле ${shelter.W}²`);
  shelter.onField = (dir, ms, name) => console.log(`[shelter] поле ${dir}° за ${ms.toFixed(1)} мс (${name}${shelter.provider.lastMs ? `, в воркере ${shelter.provider.lastMs.toFixed(1)} мс` : ''})`);
}

// --- цикл ---
let last = performance.now();
let acc = 0;
let contactSeen = 0;
let telegraphAxis = 0; // телеграф переключается по фронту: удержание ↑ — один шаг
const meshCtx = { push, depthAt: shoreMap.depthAt };
let driftUi = 0; // во время смены погоды панель обновляет баллы Бофорта два раза в секунду
function frame(now) {
  requestAnimationFrame(frame);
  // ошибка в кадре не останавливает цикл: необязательные фичи выключаются в tick, остальное — в лог (guardFrame)
  guardFrame(() => step(now));
  processShaderErrors(renderer, scene);
}
function step(now) {
  perf.begin(now);
  // метка rAF бывает раньше last (долгая загрузка, компиляция шейдеров) — отрицательный dt разгоняет сглаживание камеры
  let dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;
  const halted = paused || (touch && phoneLandscape.matches) || !!quests?.halted;
  if (!halted) {
    acc += dt;
    // погода меняется, пока идут часы суток (стоят в уроке и с ?tod)
    if (drift && env.clock.running) {
      drift.update(dt, env.clock.daySeconds);
      if (drift.event && panel && (driftUi += dt) > 0.5) { driftUi = 0; panel.refreshWeather(); }
    }
    const seaState = sea.auto ? Math.min(1, 0.006 * wind.baseSpeed * wind.baseSpeed) : sea.state;
    if (sea.auto) sea.state = seaState;
    waves.configure(seaState * SEA.maxHeight, wind.baseDirDeg * DEG, wind.baseSpeed);
    shelter?.update(dt, wind.baseDirDeg);
    const controls = debugAuto ? autopilotControls() : input.controls;
    const assisted = assistOn || debugAuto;
    if (auto('sheet')) {
      const ax = Math.abs(controls.sheet) > 0.3 ? Math.sign(controls.sheet) : 0;
      // с крюком ↑↓ двигают лодку, телеграф не трогают (фронт всё равно запоминаем — удержание после выхода не сработает)
      if (ax && ax !== telegraphAxis && !push.on) assist.request(ax, boat);
      telegraphAxis = ax;
    }
    let n = 0;
    while (acc >= STEP && n < 12) {
      wind.update(STEP);
      waves.update(STEP);
      let c = assisted ? assist.controls(STEP, boat, wind, controls, push) : controls;
      if (push.on) c = push.controls(controls, c);
      boat.step(STEP, c, wind, waves, shoreMap, obstacles);
      push.update(STEP, boat, shoreMap, obstacles, auto('sheet'));
      acc -= STEP; n++;
      simTime += STEP;
    }
    if (n === 12) acc = 0;
    saveTimer += dt;
    if (saveTimer > 5) { saveTimer = 0; saveNow(); }
    // крюк выключился сам: сошли на глубину или заработал парус
    if (push.ended) {
      if (push.ended !== 'capsize') hud.toast(t(push.ended === 'free' ? 'toast.pushFree' : 'toast.pushSail'));
      push.ended = '';
    }
    // касание буя или мостка — тост (слабые касания на малом ходу — без него)
    const k = boat.contact;
    if (k.count !== contactSeen) {
      contactSeen = k.count;
      if (k.speed > 0.3) hud.toast(t(k.kind === 'pier' ? 'toast.hitPier' : k.kind === 'mark' ? 'toast.hitMark' : 'toast.hitBuoy'), k.kind === 'mark' ? 'soft' : '');
    }
  }
  boatMesh.update(boat, simTime, meshCtx); // с крюком — рулевой идёт к точке и отталкивается (src/scene/boat-hook.js)
  if (!halted) {
    tick('bowspray', () => bowSpray.update(dt, boat, waves, boatMesh));
    tick('bowwave', () => bowWave.update(dt, simTime, boat, waves, boatMesh, env));
    bowl?.update(waves, boat.x, boat.z, water.edgeAt);
    tick('shorespray', () => shoreSpray.update(dt, waves, wind, camera));
    tick('crestspray', () => crestSpray.update(dt, waves, wind, camera));
  }
  tick('particles', () => particles.update(halted ? 0 : dt, { waves, wind, env, camera }));
  // волна у борта — лента кильватера вдоль корпуса по контуру ватерлинии буруна
  if (!halted) tick('wake', () => wake.update(simTime, boat, bowWave.waterline.contour));
  water.update(waves, boat.x, boat.z, wind.vector());
  env.update(halted ? 0 : dt, waves, wind, boat, camera);
  followCam.update(dt || 0.016, boat, boatMesh);
  world.update(camera.position);
  tick('wildlife', () => wildlife.update(halted ? 0 : dt, { boat, wind, env, camera }));
  if (camPitch) camera.rotateX(camPitch);
  if (!halted) tick('advice', () => { advice = advisor.update(dt, boat, wind); });
  let qTarget = null, qHighlight = null;
  if (quests) tick('quests', () => {
    if (!halted) quests.update(dt);
    qTarget = quests.target(); qHighlight = quests.highlight();
    quests.marker.update(halted ? 0 : dt, qTarget, questMarkNow, waves);
    quests.ui.update(quests.runner, qTarget);
  });
  if (boatCompass) tick('compass', () => boatCompass.update(boat, qTarget, waves, camera));
  tick('hud', () => hud.update({ boat, wind, cameraMode: followCam.mode, assist: assistOn ? assist : null, advice, target: qTarget, highlight: qHighlight, push }));
  if (touchUi) tick('touchind', () => touchUi.update(boat, assistOn ? assist : null, advice, qHighlight, push));
  const R = water.reflection;
  if (R.objects) tick('planar', () => {
    planar.state.scale = R.resolution;
    planar.render(scene, camera, R.clouds ? noHide : cloudsHidden, R.fogScale);
  });
  renderer.render(scene, camera);
  perf.end();
  resolution.update(dt);
  tick('perfoverlay', () => perfOverlay.update(dt));
  if (debugLog && Math.floor(simTime) !== Math.floor(simTime - dt)) {
    console.log(`[sim] t=${simTime.toFixed(1)} boat=(${boat.x.toFixed(1)},${boat.y.toFixed(2)},${boat.z.toFixed(1)}) u=${boat.u.toFixed(2)} heel=${(boat.phi / DEG).toFixed(1)} cam=(${camera.position.x.toFixed(1)},${camera.position.y.toFixed(1)},${camera.position.z.toFixed(1)}) tws=${wind.speed.toFixed(1)} H=${waves.sigHeight.toFixed(2)} spray=${particles.stats.drops}/${particles.stats.mist} lod=${particles.stats.lod} ${particles.stats.ms.toFixed(2)}мс`);
  }
}
// шейдеры — до первого кадра, пока виден экран загрузки: сломанные фичи выключаются заранее
loading.step('shaders');
await loading.frame();
await compileAndCheck(renderer, scene, camera);
// прогревочный кадр под заставкой: загрузка геометрии и текстур в GPU, карта теней, отражение.
// dt ≈ 0 — симуляция не сдвигается. Без него фризом был первый кадр после заставки
loading.step('firstFrame');
await loading.frame();
last = performance.now();
guardFrame(() => step(last));
processShaderErrors(renderer, scene);
loading.done();
diag.started();
requestAnimationFrame(frame);

// отладка из консоли
window.__sim = { push, shelter, drift, panel, wildlife, world, planar, perf, resolution, renderer, boatMesh, boat, wind, waves, sea, env, followCam, scene, wake, bowWave, bowl, particles, assist, setAssistChannels, obstacles, quests, bowSpray, shoreSpray, crestSpray, input, water, shoreMap };
