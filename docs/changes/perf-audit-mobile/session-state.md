# Аудит №3 (мобилки) — состояние сессии (2026-12-03)

Ветка `main`, эталон замеров — `267a2f4`. **Всё не закоммичено, ждёт ОК пользователя на коммит.**
Итог и цифры — [summary.md](summary.md), план — [plan.md](plan.md), правила для объектов мира — [../../world-objects.md](../../world-objects.md).

## Сделано
1. Двойники в карту теней: новый `src/scene/shadow-casters.js`, плитки посёлков (`shadowTiles` в `settlements.js`),
   выборка растительности по квадрату карты (`vegetation.js`), `PropBatch.addFlat` для полос дорог.
2. `forceSinglePass` у компаса и метки задания; клон материала у `instanced()` такелажа.
   Облака не трогали: у `ShaderMaterial` в r170 и так один проход (правку в `clouds.js` откатил).
3. Неподвижный мир: `freezeStatic(world.group)` + `scene.matrixAutoUpdate = false`.
   После вопроса пользователя добавлено исключение `userData.dynamic` для анимированных деталей построек
   (их ожидается несколько десятков). Проверено в браузере на тестовой группе.
4. Тач без `backdrop-filter` у плашек HUD.
5. LOD посёлков вдали — прототип кластеризацией, разница видна, не делали.

Проверки: canvas против эталона в 12 ракурсах — 0 px; `run-polar` совпадает; `check-i18n` OK; ошибок в консоли нет.
Проверка `userData.dynamic` сделана после этого прогона, отдельным тестом.

## Изменённые файлы
`src/main.js`, `src/scene/shadow-casters.js` (новый), `src/scene/merge-static.js`, `src/scene/terrain/{settlements,vegetation,world}.js`,
`src/scene/flora.js`, `src/scene/structures/roads.js`, `src/scene/boat-compass.js`, `src/scene/quest-marker.js`,
`src/scene/boat-rigging.js`, `style.css`, `docs/world-objects.md` (новый), эта папка.

## Ждёт решения пользователя
- ОК на коммит.
- Замер на телефоне: обе сборки с `?perf=1&pos=-150,-280,250&camaz=60&camdist=30&campolar=1.25`.
- Предложения, меняющие картинку (не делаем без ОК): рябь на таче 4 → 3 октавы; LOD растительности по экземпляру;
  DPR 1.25 / без MSAA на слабых телефонах.

## Если продолжать замеры
Скрипты лежали во временной папке задачи (`$CLAUDE_JOB_DIR/tmp`: `cdp.py`, `nostore.py`, `cmpc.sh`, `harness4.js`,
`profcap2.sh`). Они пропадут вместе с ней. Методика описана в summary.md, раздел «Как мерили».
Эталонный worktree удалён; при необходимости: `git worktree add <tmp>/base 267a2f4`.
