// Языки интерфейса. Строки — плоские словари по файлу на язык (ru.js, потом en.js, pt.js), ключи по разделам
// ('hud.course'); тексты уроков и глоссария — поля ru/en/pt в самих данных (pick). Без DOM: модуль грузят и
// страницы, и jsc. Язык выбирается один раз при загрузке: ?lang= → сохранённый выбор → язык браузера;
// смена языка — перезагрузка страницы (src/ui/i18n-dom.js). Как добавить язык — docs/i18n.md.
// Псевдоязык ?lang=pseudo — русские строки в рамке [!! … !!] и длиннее на треть: видно строки мимо словаря
// и где вёрстка не выдерживает длинного перевода.
import RU from './ru.js';

export const LANGS = ['ru', 'en', 'pt'];
export const READY = ['ru']; // языки с готовым словарём ru.js / en.js / pt.js
// названия языков в переключателе — каждое на своём языке, не переводятся
export const LANG_NAMES = { ru: 'Русский', en: 'English', pt: 'Português' };
export const MANUAL_READY = ['ru']; // учебник: manual.html — ru, перевод — manual.<lang>.html
export const LANG_KEY = 'catboat.lang'; // localStorage: выбранный язык; нет записи — как в браузере
export const DEFAULT_LANG = 'ru'; // запасной словарь: всё, чего нет в переводе, берётся отсюда

// язык по ?lang, сохранённому выбору и списку языков браузера; чего нет в READY — откат на DEFAULT_LANG.
// Язык браузера не из LANGS (fr, de, …) — английский
export function detectLang({ search = '', stored = null, navLangs = [] } = {}) {
  const q = /[?&]lang=([\w-]+)/.exec(search)?.[1] ?? null; // без URLSearchParams: его нет в jsc
  if (q === 'pseudo') return 'pseudo';
  const want = [q, stored].find((l) => LANGS.includes(l)) ?? fromNavigator(navLangs);
  return READY.includes(want) ? want : DEFAULT_LANG;
}
function fromNavigator(langs) {
  for (const l of langs) {
    const base = String(l).toLowerCase().split('-')[0];
    if (LANGS.includes(base)) return base;
  }
  return 'en';
}

function storedLang() {
  try { return globalThis.localStorage?.getItem(LANG_KEY) ?? null; } catch { return null; } // хранилище недоступно
}
export const LANG = detectLang({ search: globalThis.location?.search ?? '', stored: storedLang(), navLangs: globalThis.navigator?.languages ?? [] });
// локаль для Intl (числа, plural, даты)
export const LOCALE = { ru: 'ru-RU', en: 'en-US', pt: 'pt-BR', pseudo: 'en-US' }[LANG];

const DICT = LANG === 'pseudo' || LANG === DEFAULT_LANG ? RU : (await import(`./${LANG}.js`)).default;
const warned = new Set();

// строка по ключу с подстановкой {name} из vars; нет в текущем языке — из ru; нет и там — сам ключ
export function t(key, vars) {
  let s = DICT[key] ?? RU[key];
  if (s === undefined) {
    if (!warned.has(key)) { warned.add(key); globalThis.console?.warn(`[i18n] нет строки «${key}»`); }
    s = key;
  } else if (typeof s !== 'string') s = s.other; // форма plural без числа
  return pseudo(fill(s, vars));
}

const PLURAL = new Intl.PluralRules(LOCALE);
// строка с числом: в словаре — { one, few, many, other } (формы Intl.PluralRules), {n} — само число
export function plural(n, key, vars) {
  const forms = DICT[key] ?? RU[key];
  if (!forms || typeof forms === 'string') return t(key, { n: num(n), ...vars });
  return pseudo(fill(forms[PLURAL.select(n)] ?? forms.other, { n: num(n), ...vars }));
}

// текст из данных с полями по языкам ({ ru: {…}, en: {…} } или { ru: 'строка', … })
export function pick(obj) {
  const v = obj?.[LANG === 'pseudo' ? DEFAULT_LANG : LANG] ?? obj?.[DEFAULT_LANG];
  return LANG === 'pseudo' && v && typeof v === 'object' ? pseudoAll(v) : LANG === 'pseudo' && typeof v === 'string' ? pseudo(v) : v;
}

const NF = new Map();
// число в формате языка: ru — «4,5», en — «4.5»
export function num(x, digits = 0) {
  if (!NF.has(digits)) NF.set(digits, new Intl.NumberFormat(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }));
  return NF.get(digits).format(x);
}

// учебник на языке игры (если переведён, иначе русский); anchor — '#g-gybe' и т. п.; путь от корня сайта
export const manualUrl = (anchor = '') => (LANG !== DEFAULT_LANG && MANUAL_READY.includes(LANG) ? `manual.${LANG}.html` : 'manual.html') + anchor;

// расстояние: до километра — метры с шагом 5, дальше — км с десятыми
export const dist = (m) => (m < 1000 ? t('units.m', { n: Math.round(m / 5) * 5 }) : t('units.km', { n: num(m / 1000, 1) }));

const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

// --- псевдоязык ---
const ACCENT = { a: 'á', e: 'é', i: 'î', o: 'ö', u: 'ü', а: 'á', е: 'ё', о: 'ö', и: 'ï', у: 'ÿ' };
function pseudo(s) {
  if (LANG !== 'pseudo' || !s) return s;
  // в HTML-строках не трогаем теги и сущности
  const body = s.replace(/(<[^>]*>|&\w+;)|([^<&]+)/g, (m, tag, text) => tag ?? text.replace(/[aeiouаеоиу]/g, (c) => ACCENT[c]));
  return `[!! ${body} ${'~'.repeat(Math.ceil(s.replace(/<[^>]*>/g, '').length * 0.3))} !!]`;
}
function pseudoAll(o) {
  if (typeof o === 'string') return pseudo(o);
  if (Array.isArray(o)) return o.map(pseudoAll);
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, pseudoAll(v)]));
  return o;
}
