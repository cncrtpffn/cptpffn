# Обучающие квесты — состояние сессии (2026-12-02, вечер)

Ветка `main`. Подробности — [summary.md](summary.md) (разделы «Уроки в песочнице», «Уроки 1–2 по разбору»,
«Урок 3 по разбору»). Планы: [plan.md](plan.md), [lessons-1-2-draft.md](lessons-1-2-draft.md),
[lesson-3-draft.md](lesson-3-draft.md). Разбор — [review-lessons-1-4.md](review-lessons-1-4.md).

## Закоммичено
- 1bae9a6 (пользователь) — песочница `school` для уроков. Урок открывается перезагрузкой
  `?map=school&quest=<id>`, мир урока задан с первого кадра (`setup.world`, `wind.shiftDeg` = 0),
  буйки урока — `quest.marks`. Переходы — `goLesson` / `goBack` в `main.js`, адрес возврата
  в `sessionStorage['catboat.lessonReturn']`.
- 4947819 (пользователь) — уроки 1–2 (`helm`, `courses`), брифы, картинки, `.desktop-only`, проверка id знаков,
  фикс меню миссий в песочнице.
- 9fe07ca (пользователь, WIP) — урок 2, шаг 2: порог > 130°, текст «ветер почти сзади».

## Не закоммичено, ждёт ОК
- **Урок 3 `speed` «Ход и остановка»** (`quests.js`):
  - буй `SPEED_MARKS` → `s-stop` (165, −20), старт (150, 120);
  - 6 шагов: полный → «стоп» → полный → бакштаг → «сбавить нельзя» → стоп у буя носом к ветру;
  - бриф `src/tutorial/dialogs/speed-start.html`, картинка `img/speed-stop.webp`.
- **Документы:** `lesson-3-draft.md`, раздел «Урок 3» в `summary.md`, скриншот `img/touch-speed-brief.png`, этот файл.
- Не наше, в git не трогать: `review-lessons-1-4.md` и «структура обучения.md» в корне (файлы пользователя, untracked).

## Проверки на момент сохранения
- `jsc -m src/debug/run-quests.mjs` — «всё ок» (helm 61 с, courses 47 с, speed 83 с).
  jsc: `/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc` (в PATH его нет).
- Браузер (no-store сервер, порт 8297, уже запущен; скрипт `nostore.py` в scratchpad сессии):
  - бриф урока 3 на десктопе и на таче;
  - шаг 5: ↓ отклоняется с подсказкой, на таче слайдер с замком;
  - ошибок в консоли нет.
- Руками уроки 1–3 целиком не проходили.

## Дальше
1. ОК пользователя на коммит урока 3.
2. Урок 4 «Носом к ветру и лавировка» (`tack`): сначала план `lesson-4-draft.md` (как у урока 3),
   потом реализация. Стартует с остановки носом к ветру — тем, чем кончается урок 3.
   Опора: `review-lessons-1-4.md` (п. 1.1, 1.4 — выход задним ходом, `run-irons.mjs`), «структура обучения.md».

## Приёмы, которые пригодились
- **Картинки для брифов.** Кадр WebGL-холста: `renderer.render` и сразу `drawImage` на холст 1200×676,
  затем `toDataURL('image/webp', 0.8)`. Результат `evaluate_script` с `filePath` — только внутри проекта
  (scratchpad MCP не пишет): декодировать в python и удалить временный файл.
  Координаты обрезки — в CSS-пикселях окна (`innerWidth` 1440), а не в пикселях скриншота (2000 по ширине).
- **Поставить сцену.** Закрыть бриф, снять паузу (Space), затем `__sim.boat.reset(x, z, psi)`,
  `boat.u`, `__sim.assist.telegraph`; камера — `followCam.azimuth / polar / distance`.
- **Замеры скоростей вне урока.** Синтетический квест из шагов `{ bot, check: { hold: [{ speedAbove: -100 }, secs] } }`
  через экспортированный `simulate` из `run-quests.mjs` (временный файл в `src/debug/`, потом удалить).
  Голый `Boat` с `setChannels({})` даёт NaN — нужна маска `ALL_AUTO`.
- **Довести урок до шага без игры.** Пока бриф открыт (игра на паузе), звать `quests.runner.update(0.1, ctx)`
  с подставным `ctx.view`, направленным на знак.
