# i18n-prep — итог

Подготовка демо к переводу на английский и португальский. План — [plan.md](plan.md). Сами переводы не делались.

## Шаг 1. Ядро
- `src/i18n/index.js` — без DOM: `LANGS`, `READY` (сейчас только `ru`), `LANG`, `LOCALE`, `detectLang()`,
  `t(key, vars)`, `plural(n, key)`, `pick(obj)`, `num(x, digits)`, псевдоязык `?lang=pseudo`.
  Словарь не-ru языка грузится динамическим импортом `./<lang>.js` (top-level await), ru — статически.
  В jsc нет `URLSearchParams` и `console` — разбор `?lang` регуляркой, предупреждения через `globalThis.console?.`.
- `src/i18n/ru.js` — плоский словарь (заполняется в шагах 2–4).
- `src/ui/i18n-dom.js` — `applyDom(root)` по атрибутам `data-i18n*`, `setLang(lang)` — запись в
  `localStorage['catboat.lang']` и перезагрузка.
- `src/debug/run-i18n.mjs` — проверка ядра в jsc.
