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

## Шаг 2. Стабильные id вместо русских ключей
- Облачность (`src/scene/clouds.js`): `clear, cumulus, cirrus, overcast, front, thunder`; пресеты ветра
  (`src/ui/weather-panel.js`): `calm, light, moderate, fresh, strong, storm`. Порядок облаков сохранён — от индекса
  зависит сид. `start.json`, `LESSON_WORLD` в `quests.js`, README, tools.html, `params.js` — на id.
- `src/save.js`: `weatherId()` переводит старые русские имена в id при чтении сохранения и для `?clouds=`
  (старые ссылки работают). Кейс в `run-save.mjs`.
- `BEAUFORT_NAMES` убран из `config.js` → словарь `beaufort.<балл>`; `POINTS` в `trim.js` — id курсов
  (`dead, close, beam, broad, run`) → `point.<id>`; подсказки ассистента `HINT_TURN/CAP` — ключи словаря, текст
  подставляет HUD. Мёртвый `TELEGRAPH` из `assist.js` удалён.
- Этапы загрузки — id (ключи `buildWorldAsync` для мира), подпись `load.<id>`.
- Подписи фич для тоста об ошибке: `t('feat.<id>')` в вызовах `critical/optional/register` (`main.js`); где у одной
  фичи разные подписи при создании и при выключении — `feat.<id>Detail`.
- Панель «Погода и сцена»: игровая часть (ветер, волнение, время, облака, кнопки, производительность) через
  словарь; выпадающие списки — `{ подпись: id }`. Свёрнутость папок запоминается по id папки (старые
  запомненные состояния переводимых папок сбросятся — по умолчанию папки свёрнуты).
- Грабли: локальные переменные `t` перекрывали импорт `t` (`loading.js`, `main.js`, `boat-compass.js`) — переименованы.
