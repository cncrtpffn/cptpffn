// Обучающие квесты: линейный курс «Школа шкипера» (уроки) и свободные миссии на демо-карте.
// Формат — src/tutorial/runner.js. Тексты — в ru: { … } (как в src/ui/glossary.js), задел на перевод.
// Урок идёт на карте-песочнице (src/maps/school.js): игра перезагружается с ?map=<setup.world.map>&quest=<id>,
// мир урока стоит с первого кадра. Знаки урока — его поле marks (буйки { id, kind, x, z }, как marks карты).
// Знаки миссий — поле marks демо-карты (src/maps/demo.js) и навигационные знаки плана («вид@название»).
// setup урока: старт (x, z, hdg °), world — карта, время суток, облака, волнение ({ map, timeOfDay, clouds, sea },
// как в start.json), ветер (speed м/с, dirDeg — откуда дует, gusts, gustStrength, shiftDeg — заходы ±°, по умолчанию 0),
// рифы, шверт,
// assist — маска ассистента (src/physics/assist.js): true — канал ведёт ассистент, false — игрок.
// Необязательные поля setup: speed — ход вперёд на старте, м/с (< 0 — задний); telegraph — { start, min, max }:
// стартовый ход и пределы (min = max — зафиксирован); compass — слои компаса урока (ключи COMPASS_LAYERS).
// У шага: telegraph, compass (на шаг), stuck: { after, ru: { say } }, ru.sayTouch; у урока ru.outro — итог.
// Полный формат — docs/quest-conditions.md.
// Ветер уроков с востока (90°): акватория вытянута по x, лавировка идёт вдоль неё.
// bot — подсказки боту прогона (src/debug/run-quests.mjs), игре не нужны.
// dialogs — окна-брифинги на паузе: { on: 'start' | { step: N }, file } — вёрстка в src/tutorial/dialogs/<file>.
// Файл — чистые данные, без функций (JSON.stringify(QUESTS) — готовый JSON): check и penalty шагов — условия
// { имя: [аргументы] }, их собирает build() из src/tutorial/conditions.js; справочник — docs/quest-conditions.md.

const ALL_AUTO = { sheet: true, board: true, crew: true, reef: true };
// мир уроков курса: песочница, утро, кучевые облака, волнение от ветра
const LESSON_WORLD = { map: 'school', timeOfDay: 0.21, clouds: 'Кучевые', sea: { auto: true } };
// знаки курса в песочнице: открытая вода x −60…360, z −40…90
const SCHOOL_MARKS = [
  { id: 'sk-w', kind: 'race', x: -40, z: 25 },   // подветренный
  { id: 'sk-e', kind: 'race', x: 300, z: 25 },   // наветренный
  { id: 'sk-n', kind: 'race', x: 130, z: -25 },
  { id: 'sk-s', kind: 'race', x: 175, z: 75 },
  { id: 'sk-g1', kind: 'race', x: 40, z: 5 },    // ворота старта и финиша (северный знак)
  { id: 'sk-g2', kind: 'race', x: 40, z: 45 },
];
// буи урока 1 «Руль и ход» (старт (150, 80), курс 325°): h-look — справа сзади, чтобы развернуть камеру;
// h-1 — 67 м, в 25° правее носа; h-2 — 40 м к северу от h-1 (галфвинд)
const HELM_MARKS = [
  { id: 'h-look', kind: 'race', x: 200, z: 76 },
  { id: 'h-1', kind: 'race', x: 138, z: 14 },
  { id: 'h-2', kind: 'race', x: 138, z: -26 },
];
// буй урока 3 «Ход и остановка» (старт (150, 120), курс 0°): s-stop — к нему бейдевиндом после бакштага,
// последний доворот носом на ветер небольшой
const SPEED_MARKS = [
  { id: 's-stop', kind: 'race', x: 165, z: -20 },
];

export const LESSONS = [
  {
    id: 'helm', kind: 'lesson',
    marks: HELM_MARKS,
    ru: {
      title: 'Руль и ход',
      intro: 'Осмотритесь, дайте ход и доведите лодку рулём до двух буёв. Парусом займётся авто-матрос.',
      outro: 'Теперь вы умеете осматриваться, давать ход и вести лодку рулём к цели.',
    },
    // лодка стоит, ход не больше среднего; ветер сзади-сбоку, первый буй в 25° правее носа
    setup: { x: 150, z: 80, hdg: 325, world: LESSON_WORLD, wind: { speed: 6, dirDeg: 90, gusts: false }, reefs: 0, board: 1, assist: ALL_AUTO,
      telegraph: { start: 0, max: 1 } },
    dialogs: [{ on: 'start', file: 'helm-start.html' }],
    steps: [
      { ru: { task: 'Найдите буй справа',
          say: 'Зажмите мышь на воде и потяните — камера облетит лодку. Нужный буй отмечен жёлтым лучом.',
          sayTouch: 'Проведите пальцем по воде — камера облетит лодку. Нужный буй отмечен жёлтым лучом.' },
        manual: '#boat', bot: { look: true }, check: { hold: [{ looking: 'h-look' }, 1] },
        stuck: { after: 20, ru: { say: 'Ищите жёлтый луч над водой — он справа, чуть позади лодки.' } } },
      { ru: { task: 'Теперь буй впереди', say: 'Поверните камеру обратно — вперёд по курсу. К этому бую и поплывём.' },
        manual: '#boat', bot: { look: true }, check: { hold: [{ looking: 'h-1' }, 1] },
        stuck: { after: 20, ru: { say: 'Луч теперь впереди, чуть правее носа.' } } },
      { ru: { task: 'Дайте средний ход',
          say: '↑ — матрос натянет парус, и лодка поедет. Пока больше среднего не дадим: осваивайтесь.',
          sayTouch: 'Сдвиньте слайдер «ход» вверх — матрос натянет парус, и лодка поедет.' },
        manual: '#trim', highlight: 'telegraph', bot: { telegraph: 1 }, check: { hold: [{ telegraphIs: 1 }, 1] },
        stuck: { after: 20, ru: { say: 'Ход — стрелка ↑ (на таче — вертикальный слайдер «ход»).' } } },
      { ru: { task: 'Наведите нос на буй',
          say: 'Жёлтый треугольник на кольце вокруг лодки показывает, где буй. Поверните рулём →, чтобы треугольник оказался прямо по носу.',
          sayTouch: 'Жёлтый треугольник на кольце вокруг лодки показывает, где буй. Сдвиньте слайдер руля вправо, чтобы треугольник оказался прямо по носу.' },
        manual: '#boat', highlight: 'rudder', check: { hold: [{ facing: ['h-1', 12] }, 2] },
        stuck: { after: 25, ru: { say: 'Поверните руль на пару секунд и отпустите: лодка доворачивает не сразу.' } } },
      { ru: { task: 'Доплывите до буя', say: 'Зайдите в пунктирный круг вокруг буя. Подруливайте, чтобы треугольник оставался впереди.' },
        manual: '#boat', check: { reach: ['h-1', 10] },
        stuck: { after: 60, ru: { say: 'Сбились с курса? Найдите треугольник на кольце и поверните к нему носом.' } } },
      { ru: { task: 'И ко второму бую', say: 'Следующий буй прямо впереди. Держите курс — ветер дует ровно в борт, лодка идёт сама.' },
        manual: '#boat', check: { reach: ['h-2', 10] },
        stuck: { after: 60, ru: { say: 'Сбились с курса? Найдите треугольник на кольце и поверните к нему носом.' } } },
    ],
  },
  {
    id: 'courses', kind: 'lesson',
    marks: [],
    ru: {
      title: 'Ветер и курс',
      intro: 'Почувствуйте, как ветер толкает лодку с разных сторон, и узнайте, куда парусник плыть не может.',
      outro: 'Теперь вы знаете курсы: ветер сзади-сбоку — быстро, спереди-сбоку — медленнее, прямо в нос — стоп.',
    },
    // ход зафиксирован на полном; все курсы на одном галсе (ветер справа), носом на север — на остров
    setup: { x: 150, z: 80, hdg: 0, world: LESSON_WORLD, wind: { speed: 6, dirDeg: 90, gusts: false }, reefs: 0, board: 1, assist: ALL_AUTO,
      telegraph: { start: 2, min: 2, max: 2 }, compass: ['sharp'] },
    dialogs: [{ on: 'start', file: 'courses-start.html' }],
    steps: [
      { ru: { task: 'Галфвинд: ветер в борт',
          say: 'Синяя стрелка — ветер. Держите лодку так, чтобы стрелка смотрела точно в борт. Это галфвинд, самый спокойный курс. Остров впереди — хороший ориентир: держите на него нос.' },
        manual: '#courses', highlight: 'rudder', bot: { twa: 90 }, check: { hold: [{ pointOfSailIs: 'beam' }, 8] } },
      { ru: { task: 'Полный курс: ветер почти сзади',
          say: 'Отверните нос от ветра — налево, через весь сектор «бакштаг», почти до его конца: стрелка должна смотреть почти в корму, чуть сбоку. Парус уходит далеко за борт, лодка разгоняется. До самого конца сектора не доходите: ветер точно в корму перебросит парус.' },
        manual: '#courses', compass: ['points'], bot: { twa: 145 }, check: { hold: [{ all: [{ pointOfSailIs: 'broad' }, { twaAbove: 130 }] }, 8] },
        stuck: { after: 25, ru: { say: 'Ещё налево: мало войти в сектор «бакштаг», нужна его дальняя, кормовая половина.' } } },
      { ru: { task: 'Острый курс: ветер спереди-сбоку',
          say: 'Теперь поверните нос к ветру — направо, в сектор «бейдевинд»: лодка идёт медленнее, зато против ветра.' },
        manual: '#upwind', bot: { twa: 50 }, check: { hold: [{ pointOfSailIs: 'beat' }, 8] },
        stuck: { after: 25, ru: { say: 'Направо, пока нос лодки не войдёт в сектор с подписью «бейдевинд».' } } },
      { ru: { task: 'Нос прямо на ветер',
          say: 'Поверните ещё дальше — прямо на ветер, в красный сектор. Парус захлопает, лодка начнёт тормозить: так плыть нельзя.' },
        manual: '#upwind', bot: { irons: true }, check: { hold: [{ pointOfSailIs: 'irons' }, 2] },
        stuck: { after: 25, ru: { say: 'Ещё направо — пока нос не упрётся прямо в ветер.' } } },
      { ru: { task: 'Скорее отверните от ветра', say: 'Поверните налево, пока лодка ещё катится. Парус наполнится, и она снова поедет.' },
        manual: '#upwind', bot: { twa: 60 }, check: { hold: [{ all: [{ twaAbove: 40 }, { speedAbove: 2 }] }, 3] },
        stuck: { after: 20, ru: { say: 'Лодка встала? Положите руль до упора и держите — ветер сам развернёт нос. Как выбираться быстро, расскажем в уроке 4.' } } },
    ],
  },
  {
    id: 'speed', kind: 'lesson',
    marks: SPEED_MARKS,
    ru: {
      title: 'Ход и остановка',
      intro: 'Разгонитесь и остановитесь у буя. Тормоза у лодки нет: сбавить ход можно парусом или повернув нос к ветру.',
      outro: 'Теперь вы знаете: «стоп» гасит ход, когда ветер спереди или сбоку, а остановиться совсем можно, только повернув нос к ветру.',
    },
    // лодка стоит, галфвинд на север; «стоп» гасит ход до галфвинда, на бакштаге матрос сбавить не даёт
    setup: { x: 150, z: 120, hdg: 0, world: LESSON_WORLD, wind: { speed: 6, dirDeg: 90, gusts: false }, reefs: 0, board: 1, assist: ALL_AUTO,
      telegraph: { start: 0 }, compass: ['turn'] },
    dialogs: [{ on: 'start', file: 'speed-start.html' }],
    steps: [
      { ru: { task: 'Полный ход',
          say: '↑ два раза — до полного. Скорость видна в углу экрана, в узлах: дождитесь больше 4,5.',
          sayTouch: 'Слайдер «ход» до упора вверх. Скорость видна в углу экрана, в узлах: дождитесь больше 4,5.' },
        manual: '#trim', highlight: 'telegraph', bot: { twa: 90, telegraph: 2 }, check: { hold: [{ speedAbove: 4.5 }, 2] },
        stuck: { after: 20, ru: { say: 'Ход — стрелка ↑ (на таче — слайдер «ход»). На среднем лодка до 4,5 уз не разгонится.' } } },
      { ru: { task: 'Сбавьте ход до «стоп»',
          say: '↓ до «стоп». Матрос отпустит парус, он заполощет, и лодка пойдёт накатом. Тормозит она не сразу — ждите.',
          sayTouch: 'Слайдер «ход» вниз до «стоп». Матрос отпустит парус, он заполощет, и лодка пойдёт накатом. Тормозит она не сразу — ждите.' },
        manual: '#trim', highlight: 'telegraph', bot: { twa: 90, telegraph: 0 }, check: { hold: [{ all: [{ telegraphIs: 0 }, { speedBelow: 2.5 }] }, 1] },
        stuck: { after: 25, ru: { say: 'Ход «стоп» дан? Тогда просто ждите: секунд за 10 лодка сбросит скорость вдвое.' } } },
      { ru: { task: 'Снова полный ход',
          say: '↑ до полного: матрос выберет парус, лодка снова разгонится. Заметили? На галфвинде «стоп» почти остановил лодку, но не до конца.',
          sayTouch: 'Слайдер «ход» вверх до полного: матрос выберет парус, лодка снова разгонится. Заметили? На галфвинде «стоп» почти остановил лодку, но не до конца.' },
        manual: '#trim', highlight: 'telegraph', bot: { twa: 90, telegraph: 2 }, check: { hold: [{ speedAbove: 4.5 }, 2] },
        stuck: { after: 20, ru: { say: 'Ход — стрелка ↑ (на таче — слайдер «ход»). На среднем лодка до 4,5 уз не разгонится.' } } },
      { ru: { task: 'Увалитесь в бакштаг',
          say: 'Поверните налево — увалитесь, нос от ветра, — в дальнюю половину сектора «бакштаг». Подсказка у носа лодки: в одну сторону — привестись, в другую — увалиться.' },
        manual: '#turns', highlight: 'rudder', compass: ['points', 'turn'], bot: { twa: 140 },
        check: { hold: [{ all: [{ pointOfSailIs: 'broad' }, { twaAbove: 130 }] }, 4] },
        stuck: { after: 25, ru: { say: 'Ещё налево: нужна дальняя, кормовая половина сектора «бакштаг».' } } },
      { ru: { task: 'Попробуйте сбавить ход',
          say: 'Нажмите ↓. Ветер дует сзади, отпущенный парус всё равно тянет, — матрос не сбавит и подскажет: «Развернитесь к ветру». Скорость не падает.',
          sayTouch: 'Слайдер «ход» теперь с замком: ветер сзади, сбавить нельзя — даже отпущенный парус тянет. Скорость не падает.' },
        manual: '#turns', bot: { twa: 140 }, check: { hold: [{ twaAbove: 100 }, 5] },
        stuck: { after: 15, ru: { say: 'Держите курс с ветром сзади-сбоку — не приводитесь.' } } },
      { ru: { task: 'Остановитесь у буя',
          say: 'Приведитесь — поверните направо, к бую. Метров за 30 до него поставьте нос прямо на ветер, в красный сектор, и дайте «стоп». Парус заполощет, лодка встанет.' },
        manual: '#turns', highlight: 'telegraph', compass: ['sharp', 'turn'], bot: { stop: true }, check: { stopNear: ['s-stop', 25] },
        stuck: { after: 60, ru: { say: 'Нос в красный сектор и «стоп» — потом только ждите, лодка гасит ход секунд 15. Проскочили буй — отойдите и зайдите снова.' } } },
    ],
  },
  {
    id: 'tack', kind: 'lesson',
    marks: SCHOOL_MARKS,
    ru: {
      title: 'Поворот оверштаг',
      intro: 'Прямо против ветра парус не тянет. К цели на ветре идут галсами, поворачивая носом через ветер.',
    },
    setup: { x: 0, z: 25, hdg: 45, world: LESSON_WORLD, wind: { speed: 6, dirDeg: 90, gusts: false }, reefs: 0, board: 1, assist: ALL_AUTO },
    steps: [
      { ru: { task: 'Сделайте поворот оверштаг', say: 'Уверенно положите руль к ветру и держите: нос пройдёт через ветер, гик перейдёт на другой борт.' },
        manual: '#turns', highlight: 'rudder', bot: { tacks: true }, check: { tacks: 1 } },
      { ru: { task: 'И обратно — ещё один поворот', say: 'Поворачивайте на хорошем ходу: медленная лодка застревает в левентике.' },
        manual: '#turns', bot: { tacks: true }, check: { tacks: 1 } },
      { ru: { task: 'Лавировкой дойдите до наветренного знака', say: 'Идите бейдевиндом и поворачивайте, когда знак окажется сбоку под 90° — на «лэйлайне».' },
        manual: '#upwind', check: { reach: ['sk-e', 12] } },
    ],
  },
  {
    id: 'gybe', kind: 'lesson',
    marks: SCHOOL_MARKS,
    ru: {
      title: 'Поворот фордевинд',
      intro: 'По ветру поворачивают кормой через ветер. Гик перелетает резко — поворачивайте плавно.',
    },
    setup: { x: 280, z: 25, hdg: 250, world: LESSON_WORLD, wind: { speed: 6, dirDeg: 90, gusts: false }, reefs: 0, board: 1, assist: ALL_AUTO },
    steps: [
      { ru: { task: 'Сделайте поворот фордевинд', say: 'Уваливайтесь, пока ветер не окажется точно сзади, и чуть дальше: гик перейдёт на другой борт.' },
        manual: '#turns', highlight: 'rudder', bot: { zigzag: 160 }, check: { gybes: 1 } },
      { ru: { task: 'Ещё один фордевинд', say: 'После перехода гика сразу одерживайте рулём, иначе лодку развернёт к ветру.' },
        manual: '#turns', bot: { zigzag: 160 }, check: { gybes: 1 } },
      { ru: { task: 'Обогните западный знак, оставляя его слева', say: 'Подходите по ветру, у знака плавно приводитесь — выйдете на острый курс.' },
        manual: '#courses', check: { round: ['sk-w', 'port'] }, penalty: { touched: [] } },
    ],
  },
  {
    id: 'sheet', kind: 'lesson',
    marks: SCHOOL_MARKS,
    ru: {
      title: 'Шкот',
      intro: 'Теперь шкот ваш, остальное — на матросе. Правило: травите, пока парус не заполощет, и чуть выберите обратно.',
    },
    setup: { x: 20, z: 75, hdg: 0, world: LESSON_WORLD, wind: { speed: 6, dirDeg: 90, gusts: false }, reefs: 0, board: 1, assist: { ...ALL_AUTO, sheet: false } },
    steps: [
      { ru: { task: 'Настройте шкот на галфвинде', say: '↑ выбрать, ↓ травить. Зелёная риска на шкале — лучший угол гика.' },
        manual: '#trim', highlight: 'sheet', bot: { twa: 90 }, check: { hold: [{ all: [{ pointOfSailIs: 'beam' }, { trimmed: 'sheet' }] }, 5] } },
      { ru: { task: 'Уваливайтесь в бакштаг и потравите шкот', say: 'Чем полнее курс, тем дальше гик за бортом.' },
        manual: '#trim', highlight: 'sheet', bot: { twa: -130 }, check: { hold: [{ all: [{ pointOfSailIs: 'broad' }, { trimmed: 'sheet' }] }, 5] } },
      { ru: { task: 'Приведитесь в бейдевинд и выберите шкот', say: 'На остром курсе гик почти над кормой. Перебрали — лодка кренится и тормозит.' },
        manual: '#trim', highlight: 'sheet', bot: { twa: 52 }, check: { hold: [{ all: [{ pointOfSailIs: 'beat' }, { trimmed: 'sheet' }] }, 5] } },
    ],
  },
  {
    id: 'balance', kind: 'lesson',
    marks: SCHOOL_MARKS,
    ru: {
      title: 'Откренка и шверт',
      intro: 'Ветер посвежел. Рулевой и шверт — ваши: откренивайте на крене, поднимайте шверт на полных курсах.',
    },
    setup: { x: 0, z: 70, hdg: 30, world: LESSON_WORLD, wind: { speed: 9, dirDeg: 90, gusts: false }, reefs: 0, board: 1, assist: { ...ALL_AUTO, crew: false, board: false } },
    steps: [
      { ru: { task: 'Бейдевинд с откренкой — 10 секунд', say: 'Крен больше 18° — выходите на откренку (Z / X / C, на таче — ◀ ⇄ ▶). Зелёная риска у «Экипажа» — где сидеть.' },
        manual: '#heel', highlight: 'crew', bot: { twa: 52 }, check: { hold: [{ all: [{ pointOfSailIs: 'beat' }, { trimmed: 'crew' }, { heelBelow: 28 }] }, 10] } },
      { ru: { task: 'Уваливайтесь и поднимите шверт', say: 'На полном курсе сноса нет, а опущенный шверт тормозит. Шверт — Q / E.' },
        manual: '#foils', highlight: 'board', bot: { twa: -150 }, check: { hold: [{ all: [{ any: [{ pointOfSailIs: 'broad' }, { pointOfSailIs: 'run' }] }, { boardBelow: 0.5 }] }, 5] } },
      { ru: { task: 'Приведитесь и опустите шверт', say: 'На остром курсе без шверта лодку сносит боком.' },
        manual: '#foils', highlight: 'board', bot: { twa: 52 }, check: { hold: [{ all: [{ pointOfSailIs: 'beat' }, { boardAbove: 0.9 }] }, 5] } },
    ],
  },
  {
    id: 'reef', kind: 'lesson',
    marks: SCHOOL_MARKS,
    ru: {
      title: 'Рифы',
      intro: 'Свежий ветер с порывами, и всё управление ваше. Уменьшите парус, пока лодку не положило.',
    },
    setup: { x: 0, z: 60, hdg: 0, world: LESSON_WORLD, wind: { speed: 12, dirDeg: 90, gusts: true, gustStrength: 0.3 }, reefs: 0, board: 1, assist: false },
    steps: [
      { ru: { task: 'Возьмите риф', say: 'R (на таче — «+» у рифов). Пока риф берётся, потравите шкот, чтобы не лечь.' },
        manual: '#heel', highlight: 'reef', bot: { twa: 90 }, check: { reefed: 1 } },
      { ru: { task: 'Дойдите до северного знака', say: 'В порыв травите шкот, после — выбирайте. Крен держите откренкой.' },
        manual: '#heel', check: { reach: ['sk-n', 12] } },
    ],
  },
  {
    id: 'exam', kind: 'lesson',
    marks: SCHOOL_MARKS,
    ru: {
      title: 'Экзамен',
      intro: 'Всё сами, без матроса: старт в воротах, обход двух знаков, финиш в тех же воротах. Касание знака — 10 секунд штрафа.',
    },
    setup: { x: -10, z: 40, hdg: 60, world: LESSON_WORLD, wind: { speed: 7, dirDeg: 90, gusts: true, gustStrength: 0.25 }, reefs: 0, board: 1, assist: false },
    steps: [
      { ru: { task: 'Старт: пройдите ворота на восток', say: 'Ворота — два жёлтых знака. Время уже идёт.' },
        manual: '#upwind', check: { gate: ['sk-g1', 'sk-g2'] }, penalty: { touched: [] } },
      { ru: { task: 'Обогните наветренный знак, оставляя его слева', say: 'Лавировка к восточному знаку.' },
        manual: '#upwind', check: { round: ['sk-e', 'port'] }, penalty: { touched: [] } },
      { ru: { task: 'Обогните южный знак, оставляя его справа', say: 'Бакштаг: потравите шкот и поднимите шверт.' },
        manual: '#courses', check: { round: ['sk-s', 'starboard'] }, penalty: { touched: [] } },
      { ru: { task: 'Финиш: ворота на запад', say: 'Последний отрезок — полным курсом к воротам.' },
        manual: '#courses', check: { gate: ['sk-g2', 'sk-g1'] }, penalty: { touched: [] } },
    ],
  },
];

export const MISSIONS = [
  {
    id: 'lighthouse', kind: 'mission',
    ru: {
      title: 'Причал маяка',
      intro: 'Войдите в Маячную бухточку между красным и зелёным знаками и остановитесь у мостков причала.',
    },
    zone: { mark: 'ms-lh-zone', r: 25 },
    steps: [
      { ru: { task: 'Войдите в бухточку между знаками', say: 'Красный знак оставьте слева, зелёный — справа.' },
        manual: '#safety', check: { gate: ['lateral-red@Маячная бухточка', 'lateral-green@Маячная бухточка'] } },
      { ru: { task: 'Остановитесь у мостков', say: 'Подойдите против ветра и потравите шкот (с авто-матросом — «стоп»): лодка встанет.' },
        manual: '#turns', bot: { stop: true }, check: { stopNear: 'ms-lh-berth' }, penalty: { touched: [] } },
    ],
  },
  {
    id: 'sirena', kind: 'mission',
    ru: {
      title: 'Фарватер Порто-Сирены',
      intro: 'Пройдите в бухту Сирены между знаками фарватера и встаньте у деревянного пирса порта.',
    },
    zone: { mark: 'ms-sir-zone', r: 30 },
    steps: [
      { ru: { task: 'Войдите в бухту между знаками фарватера', say: 'Зелёный знак — слева, красный — справа.' },
        manual: '#safety', check: { gate: ['lateral-green@бухта Сирены', 'lateral-red@бухта Сирены'] } },
      { ru: { task: 'Остановитесь у деревянного пирса', say: 'Не врежьтесь: к пирсу подходят малым ходом, носом к ветру.' },
        manual: '#turns', bot: { stop: true }, check: { stopNear: 'ms-sir-berth' }, penalty: { touched: [] } },
    ],
  },
  {
    id: 'island', kind: 'mission',
    ru: {
      title: 'Вокруг Маячного',
      intro: 'Обойдите остров Маячный против часовой стрелки через три контрольные точки и вернитесь к старту.',
    },
    zone: { mark: 'ms-isl-zone', r: 30 },
    steps: [
      { ru: { task: 'Восточная точка', say: 'Держитесь подальше от берега: у острова мели.' }, manual: '#safety', check: { seq: [{ reach: ['ms-isl-se', 25] }, { reach: ['ms-isl-e', 25] }] } },
      { ru: { task: 'Северная точка', say: 'Ветер у острова меняется — следите за парусом.' }, manual: '#trim', check: { seq: [{ reach: ['ms-isl-ne', 25] }, { reach: ['ms-isl-n', 25] }] } },
      { ru: { task: 'Западная точка', say: 'Мимо входа в Маячную бухточку.' }, manual: '#courses', check: { seq: [{ reach: ['ms-isl-nw', 25] }, { reach: ['ms-isl-w', 25] }] } },
      { ru: { task: 'Финиш у буя старта', say: 'Последний отрезок.' }, manual: '#courses', check: { seq: [{ reach: ['ms-isl-sw', 25] }, { reach: ['ms-isl-zone', 20] }] } },
    ],
  },
  {
    id: 'tear', kind: 'mission',
    ru: {
      title: 'Слеза',
      intro: 'Гонка: от буя старта обогните маяк Слеза, оставляя его слева, и вернитесь. Засекаем время.',
    },
    zone: { mark: 'ms-tear-zone', r: 30 },
    steps: [
      { ru: { task: 'Обогните маяк Слеза, оставляя его слева', say: 'До маяка около 400 м. Не срезайте у острова — там камни.' },
        manual: '#upwind', check: { round: ['ms-tear', 'port', { r: 180, clear: 80 }] } },
      { ru: { task: 'Возвращайтесь к бую старта', say: 'Финиш — у оранжевого буя.' }, manual: '#courses', check: { reach: ['ms-tear-zone', 20] } },
    ],
  },
];

export const QUESTS = [...LESSONS, ...MISSIONS];
export const COURSE = LESSONS.map((q) => q.id);
