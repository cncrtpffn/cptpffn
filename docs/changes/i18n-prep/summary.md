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

## Шаг 3. index.html
- Все видимые тексты и `title`/`aria-label` разметки — атрибуты `data-i18n`, `data-i18n-html` (строки таблиц
  клавиш и советы «Как ходить под парусом» — с `<kbd>`/`<b>`), `data-i18n-title`, `data-i18n-aria-label`.
  Текст в смешанных элементах (подпись + `<kbd>`) обёрнут в `<span data-i18n>`. 110 строк переехали в `ru.js`
  (разделы `app, hud, pause, side, quest, help, save, quests, capsize, rotate, load`).
- В HTML остался только запасной текст экрана загрузки («Кэтбот», «Загрузка модулей…») и `<title>` — видны до
  загрузки модулей; `applyDom()` их перезаписывает. `<title>` и `apple-mobile-web-app-title` — из `app.title`/`app.short`.
- Элементы, которые всё равно заполняет JS (`lbl-sheet`, `sail-status`, `hud-camera`, `capsize-text`), в разметке пустые.
- `applyDom()` — первая строка тела `main.js`.
- Ограничение: `manifest.webmanifest` один, на русском (имя приложения при установке на экран).

## Шаг 4. Строки в JS
- `hud.js`: статусы паруса (`sail.<статус>`), режимы камеры (`camera.<режим>`), борта, предупреждения
  (`warn.*`), текст переворота (`capsize.*`). В массиве предупреждений и в `STATUS` хранятся ключи, `t()` — при выводе.
- `quest-ui.js`: меню, карточка, отсчёт, итог и срыв урока; заголовок «Урок N / Миссия» — один хелпер
  `kindLabel`; румбы `dir.<n|ne|…>`; чтения `q.ru.*`, `step.ru.*`, `v.ru.label` → `pick()` (часть шага 5).
  Ссылка «Подробнее в учебнике» — `manualUrl(anchor)`.
- `src/i18n/index.js`: `dist(m)` (вместо двух копий `fmtDist` в hud/quest-ui; км теперь с запятой в ru —
  «1,2 км»), `manualUrl()` и `MANUAL_READY`.
- `touch.js`, `compass-menu.js`, `fullscreen.js`, подписи на канвасе компаса (`boat-compass.js`), `COMPASS_LAYERS`
  (подписи слоёв через `t()` при загрузке модуля), заголовки сворачиваемых панелей.
- `main.js`: тосты (`toast.*`), строка автосохранения (время — `toLocaleTimeString(LOCALE)`), подтверждения,
  текст экрана перехода (`load.returning`, название урока через `pick`).
- `src/diag/diag.js` — классический скрипт, работает и без модулей: свой маленький словарь `STRINGS = { ru: {…} }`
  и тот же порядок выбора языка (`?lang` → `catboat.lang` → браузер); метки ошибок не из фич стали id
  (`load, error, startup, frame, shader, brief`), подписи — `tags`. Текст лога (для разработчика) не переводится.
- Не переводятся (dev): счётчик кадра `perf.js`, логи в консоль, ошибки сборки условий `conditions.js`,
  названия карт/островов (игроку не показываются), отладочные папки панели погоды.
- `style.css`: `.chips` с переносом — на `?lang=pseudo` чипы рифов вылезали за панель.
- Проверка `?lang=pseudo` (десктоп, меню обучения, HUD, справка): строк без рамки `[!! !!]` не осталось, кроме
  отладочных папок панели. Тесты jsc (`run-i18n`, `run-save`, `run-quests`) проходят; урок 1 стартует без ошибок.
