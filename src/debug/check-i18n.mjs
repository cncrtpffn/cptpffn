// Запуск: jsc -m src/debug/check-i18n.mjs  (из корня проекта)
// Тексты интерфейса и переводы (docs/i18n.md):
// - ключи data-i18n* из index.html и литералы t('…') / plural(n, '…') из игровых файлов есть в src/i18n/ru.js;
// - ключи словаря, которыми никто не пользуется;
// - покрытие каждого языка: словарь (и совпадение плейсхолдеров {x} с ru), уроки, глоссарий, брифинги, учебник;
// - строковые литералы с кириллицей в игровых файлах мимо словаря (новые тексты должны идти через t()).
// В jsc нет обхода папок: игровые файлы перечислены в FILES — новый модуль с текстами добавить сюда.
import RU from '../i18n/ru.js';
import { LANGS, READY, MANUAL_READY } from '../i18n/index.js';
import { QUESTS } from '../tutorial/quests.js';
import { GLOSSARY } from '../ui/glossary.js';

const out = (s) => (typeof print === 'function' ? print(s) : console.log(s));
const read = (f) => { try { return readFile(f); } catch { return null; } };
let bad = 0;
const fail = (s) => { out(`ОШИБКА ${s}`); bad++; };

// игровые файлы (то, что видит игрок); dev-страницы и стенды сюда не входят
const FILES = [
  'src/main.js', 'src/save.js', 'src/input.js',
  'src/ui/hud.js', 'src/ui/quest-ui.js', 'src/ui/touch.js', 'src/ui/compass-menu.js', 'src/ui/collapse.js',
  'src/ui/fullscreen.js', 'src/ui/loading.js', 'src/ui/weather-panel.js', 'src/ui/icons.js', 'src/ui/i18n-dom.js',
  'src/scene/boat-compass.js', 'src/scene/quest-marker.js', 'src/scene/clouds.js',
  'src/physics/assist.js', 'src/physics/push.js', 'src/physics/trim.js', 'src/tutorial/runner.js', 'src/tutorial/progress.js',
  'src/diag/features.js', 'src/i18n/index.js',
];
// где кириллица в литералах законна: отладочные папки панели погоды, старые имена в сохранениях
const CYR_ALLOW = {
  'src/ui/weather-panel.js': 'отладочные папки панели остаются на русском',
  'src/save.js': 'LEGACY_WEATHER — старые русские имена облаков и пресетов',
  'src/i18n/index.js': 'названия языков, псевдоязык, предупреждения в консоль',
};

// --- 1. ключи из разметки и кода ---
const html = read('index.html');
const used = new Set(), prefixes = new Set();
for (const m of html.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)) used.add(m[1]);
used.add('app.title'); used.add('app.short'); // <title> и apple-mobile-web-app-title (applyDom)
const sources = Object.fromEntries(FILES.map((f) => [f, read(f)]));
for (const [f, src] of Object.entries(sources)) {
  if (src === null) { fail(`нет файла ${f}`); continue; }
  for (const m of src.matchAll(/\b(?:t|plural)\((?:[^,()]+,\s*)?'([\w.]+)'/g)) used.add(m[1]);
  // ключи в тернарниках и массивах: t(cond ? 'a.b' : 'a.c'), ['assist.stop', …], HINT_* = 'assist.…'
  for (const m of src.matchAll(/'([a-z][a-zA-Z]*\.[a-zA-Z0-9.]+)'/g)) if (m[1] in RU) used.add(m[1]);
  // динамические ключи: t(`point.${…}`) — нужен хоть один ключ с таким началом
  for (const m of src.matchAll(/\bt\(`([a-z][a-zA-Z]*\.(?:[a-zA-Z]+\.)*)\$\{/g)) prefixes.add(m[1]);
}
// меню панели погоды — данные: ключи словаря в полях "t" (src/ui/weather-menu.json)
const menuSrc = read('src/ui/weather-menu.json');
if (menuSrc === null) fail('нет файла src/ui/weather-menu.json');
else {
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 't') used.add(x); else walk(x); }
  };
  walk(JSON.parse(menuSrc));
}
// ключи, которые собираются из id в данных: 'feat.' + id фичи, 'load.' + этап, 'layer.' + слой, 'sail.' + статус паруса, списки панели погоды
for (const p of ['feat.', 'load.', 'layer.', 'clouds.', 'weather.preset.', 'sail.']) prefixes.add(p);
for (const k of used) if (!(k in RU)) fail(`нет в ru.js: ${k}`);
for (const p of prefixes) if (!Object.keys(RU).some((k) => k.startsWith(p))) fail(`нет ни одного ключа «${p}…»`);
const unused = Object.keys(RU).filter((k) => !used.has(k) && ![...prefixes].some((p) => k.startsWith(p)));
out(`ru.js: ${Object.keys(RU).length} строк, из разметки и кода — ${used.size} ключей + ${prefixes.size} динамических префиксов`);
if (unused.length) out(`не используются: ${unused.join(', ')}`);

// --- 2. кириллица в литералах мимо словаря ---
const cyr = [];
for (const [f, src] of Object.entries(sources)) {
  if (!src || CYR_ALLOW[f]) continue;
  src.split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
    if (/^\s*\*/.test(line) || /console\.|diag\.(error|info|fail)|new Error/.test(code)) return; // логи — для разработчика
    if (/(['"`])[^'"`]*[А-Яа-яЁё][^'"`]*\1/.test(code)) cyr.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
}
for (const c of cyr) fail(`кириллица мимо словаря — ${c}`);

// --- 3. покрытие переводов ---
const placeholders = (v) => [...JSON.stringify(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
// тексты квестов: квест, шаги, подсказки «застрял», варианты — у всех есть ru
const texts = QUESTS.flatMap((q) => [q, ...q.steps, ...q.steps.map((s) => s.stuck).filter(Boolean), ...(q.variants ?? [])]);
for (const x of texts) if (!x.ru) fail(`нет ru у текста квеста ${JSON.stringify(x).slice(0, 80)}`);
const dialogFiles = [...new Set(QUESTS.flatMap((q) => (q.dialogs ?? []).map((d) => d.file)))];
for (const f of dialogFiles) if (read(`src/tutorial/dialogs/ru/${f}`) === null) fail(`нет брифинга dialogs/ru/${f}`);

for (const l of LANGS.filter((x) => x !== 'ru')) {
  let dict = null;
  try { dict = (await import(`../i18n/${l}.js`)).default; } catch { /* словаря ещё нет */ }
  const keys = dict ? Object.keys(dict) : [];
  const done = keys.filter((k) => k in RU).length;
  const extra = keys.filter((k) => !(k in RU));
  const ph = keys.filter((k) => k in RU && placeholders(dict[k]) !== placeholders(RU[k]));
  // файлы перевода ищем, только когда за язык взялись (есть словарь): readFile в jsc шумит в stderr о каждом отсутствующем
  const started = !!dict || READY.includes(l);
  const dialogs = started ? `${dialogFiles.filter((f) => read(`src/tutorial/dialogs/${l}/${f}`) !== null).length}/${dialogFiles.length}` : '—';
  const manual = started && read(`manual.${l}.html`) !== null;
  out(`${l}${READY.includes(l) ? '' : ' (не в READY)'}: словарь ${dict ? `${done}/${Object.keys(RU).length}` : 'нет файла'}, `
    + `уроки ${texts.filter((x) => x[l]).length}/${texts.length}, глоссарий ${GLOSSARY.filter((g) => g[l]).length}/${GLOSSARY.length}, `
    + `брифинги ${dialogs}, учебник ${manual ? 'есть' : 'нет'}${MANUAL_READY.includes(l) ? '' : ' (не в MANUAL_READY)'}`);
  for (const k of extra) fail(`${l}.js: лишний ключ ${k}`);
  for (const k of ph) fail(`${l}.js: плейсхолдеры не как в ru — ${k}`);
  if (READY.includes(l) && !dict) fail(`${l} в READY, но нет src/i18n/${l}.js`);
  if (MANUAL_READY.includes(l) && !manual) fail(`${l} в MANUAL_READY, но нет manual.${l}.html`);
}
out(bad ? `ОШИБОК: ${bad}` : 'OK');
