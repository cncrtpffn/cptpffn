# Обучающие квесты — состояние сессии (2026-12-02)

Ветка `main`. Подробности — [summary.md](summary.md) (разделы «Уроки в песочнице», «Уроки 1–2 по разбору»),
планы — [plan.md](plan.md), [lessons-1-2-draft.md](lessons-1-2-draft.md), разбор — [review-lessons-1-4.md](review-lessons-1-4.md).

## Закоммичено
- 1bae9a6 (пользователь) — песочница `school` для уроков. Урок открывается перезагрузкой
  `?map=school&quest=<id>`, мир урока задан с первого кадра (`setup.world`, `wind.shiftDeg` = 0),
  буйки урока — `quest.marks`. Переходы — `goLesson` / `goBack` в `main.js`, адрес возврата
  в `sessionStorage['catboat.lessonReturn']`.

## Не закоммичено, ждёт ОК
- **Уроки 1–2:**
  - `helm` «Руль и ход»: буи `HELM_MARKS` (`h-look`, `h-1`, `h-2`), старт (150, 80), курс 325°;
  - `courses` «Ветер и курс»: `marks: []`, ход 2/2/2, компас `sharp` → `points`;
  - брифы `src/tutorial/dialogs/helm-start.html` и `courses-start.html`;
  - картинки `src/tutorial/dialogs/img/*.webp`.
- **`style.css`:** `.desktop-only`, а также `h3` и списки в брифе.
- **`run-quests.mjs`:** проверка, что id знаков из условий есть в `marks` урока.
- **`quest-ui.js`:** меню миссий в песочнице не падает — нет знака, нет строки «До старта».
- **Документы:** раздел в `summary.md`, обновлённый `lessons-1-2-draft.md`, раздел в `plan.md`,
  скриншот `img/touch-helm-brief.png`.
- Не наше, в git не трогать: `review-lessons-1-4.md` и «структура обучения.md» в корне (файлы пользователя, untracked).

## Проверки на момент сохранения
- `jsc -m src/debug/run-quests.mjs` — «всё ок» (helm 61 с, courses 42 с); `run-assist.mjs` — ок.
- Браузер (no-store сервер, порт 8297, скрипт `nostore.py` в scratchpad сессии):
  - брифы на десктопе и на таче;
  - шаги урока 1 до «Доплывите до буя»;
  - меню квестов в песочнице;
  - ошибок в консоли нет.
- Руками уроки 1–2 целиком не проходили.

## Дальше
1. ОК пользователя на коммит уроков 1–2.
2. Уроки 3–4 по разбору (`review-lessons-1-4.md`, «структура обучения.md»): тексты, брифы, свои буи урока.
   Техника под них уже есть: предел хода, `facing` / `looking`, `twaAbove`, `astern`, `stuck`, `irons` у бота.

## Приёмы, которые пригодились
- **Картинки для брифов.** Кадр WebGL-холста: `renderer.render` и сразу `drawImage` на холст 1200×676,
  затем `toDataURL('image/webp', 0.8)`. Результат `evaluate_script` с `filePath` — только внутри проекта
  (scratchpad MCP не пишет): декодировать в python и удалить временный файл.
- **Довести урок до шага без игры.** Пока бриф открыт (игра на паузе), звать `quests.runner.update(0.1, ctx)`
  с подставным `ctx.view`, направленным на знак.
- **Камера.** `followCam.azimuth = π` ставит камеру к югу от лодки; `polar` — угол от вертикали.
