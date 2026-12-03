// Перевод разметки и смена языка (ядро — src/i18n/index.js). Элементы с текстом из словаря помечены атрибутами:
// data-i18n — textContent, data-i18n-html — innerHTML (строки с <kbd>, <b>), data-i18n-title / -aria-label / -alt /
// -placeholder — одноимённые атрибуты. Значение — ключ словаря. Ссылки на manual.html ведут на учебник языка игры.
import { t, LANG, LANG_KEY, DEFAULT_LANG, READY, LANG_NAMES, manualUrl } from '../i18n/index.js';

const ATTRS = ['title', 'aria-label', 'alt', 'placeholder'];

export function applyDom(root = document) {
  if (root === document) {
    document.documentElement.lang = LANG === 'pseudo' ? DEFAULT_LANG : LANG;
    document.title = t('app.title');
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', t('app.short'));
  }
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-html]')) el.innerHTML = t(el.dataset.i18nHtml);
  // ссылки на учебник — на его перевод, если он есть
  for (const el of root.querySelectorAll('a[href^="manual.html"]')) el.setAttribute('href', manualUrl(el.getAttribute('href').slice('manual.html'.length)));
  for (const a of ATTRS) for (const el of root.querySelectorAll(`[data-i18n-${a}]`)) el.setAttribute(a, t(el.getAttribute(`data-i18n-${a}`)));
}

// выбрать язык (null — как в браузере) и перезагрузить страницу. ?lang из адреса убираем, чтобы не перебивал выбор;
// без хранилища выбор живёт только в ?lang
export function setLang(lang) {
  const url = new URL(location.href);
  try {
    if (lang) localStorage.setItem(LANG_KEY, lang);
    else localStorage.removeItem(LANG_KEY);
    url.searchParams.delete('lang');
  } catch {
    if (lang) url.searchParams.set('lang', lang);
    else url.searchParams.delete('lang');
  }
  location.replace(url);
}

// выбор языка в паузе: «Как в системе» и готовые языки; пока готов один язык, строка скрыта
export function setupLangSelect(row, select) {
  if (!row || !select || READY.length < 2) return;
  let stored = null;
  try { stored = localStorage.getItem(LANG_KEY); } catch { /* хранилище недоступно */ }
  select.replaceChildren(
    new Option(t('lang.auto'), ''),
    ...READY.map((l) => new Option(LANG_NAMES[l], l)),
  );
  select.value = READY.includes(stored) ? stored : '';
  select.addEventListener('change', () => setLang(select.value || null));
  row.classList.remove('hidden');
}
