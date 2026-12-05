// Реестр URL-параметров игры: по нему их разбирает main.js и строится таблица на tools.html.
// Новый параметр — сюда (имя, тип, группа, описание, пример), иначе readParams его не увидит.
// Без three и DOM: модуль грузится и со страницы tools.html, и в jsc.
//   kind: num — число, flag — есть/нет, str — строка, list — числа через запятую

export const PARAM_GROUPS = ['Карта и старт', 'Ветер и лодка', 'Камера', 'Сцена', 'Отладка'];

export const GAME_PARAMS = [
  { name: 'map', kind: 'str', group: 'Карта и старт', values: 'demo | archipelago | school', example: 'archipelago',
    desc: 'карта из src/maps/index.js; без параметра — демо' },
  { name: 'pos', kind: 'list', group: 'Карта и старт', values: 'x,z[,курс°]', example: '160,-90,180',
    desc: 'поставить лодку в точку (м) с курсом; туда же возвращает «Вернуть лодку»' },
  { name: 'nosave', kind: 'flag', group: 'Карта и старт', example: '1',
    desc: 'не читать и не писать сохранение мира (с ?pos и ?t оно тоже выключено)' },
  { name: 'veg', kind: 'num', group: 'Карта и старт', default: 1, example: '0.3',
    desc: 'множитель плотности растительности' },

  { name: 'wind', kind: 'num', group: 'Ветер и лодка', values: 'м/с', example: '9', desc: 'сила ветра' },
  { name: 'winddir', kind: 'num', group: 'Ветер и лодка', values: '°', example: '90', desc: 'откуда дует ветер' },
  { name: 'drift', kind: 'num', group: 'Ветер и лодка', values: '0', example: '0',
    desc: 'выключить смену погоды (1–2 раза за сутки новый ветер); в панели — галка «Погода меняется»' },
  { name: 'reefs', kind: 'num', group: 'Ветер и лодка', values: '0..2', example: '1', desc: 'взять рифы' },
  { name: 'assist', kind: 'num', group: 'Ветер и лодка', values: '0 | 1', example: '1',
    desc: 'ассистент («авто-матрос»): ведёт всё, кроме руля; без параметра — как выбрал игрок (по умолчанию выкл.)' },
  { name: 'compass', kind: 'num', group: 'Ветер и лодка', values: '0 | 1', example: '0',
    desc: 'компас вокруг лодки (ветер, в задании — цель); без параметра — как выбрал игрок (по умолчанию вкл.)' },
  { name: 'compassLayers', kind: 'str', group: 'Ветер и лодка', values: 'sharp,points,tack,turn,name | all', example: 'sharp,tack',
    desc: 'подсказки компаса у лодки: острота, курсы, галс, привестись/увалиться, название курса; не сохраняется' },
  { name: 'quest', kind: 'str', group: 'Карта и старт', values: 'id урока или миссии', example: 'helm',
    desc: 'сразу начать урок (перенос к его старту) или проложить курс к миссии; id — src/tutorial/quests.js' },
  { name: 'quests', kind: 'str', group: 'Карта и старт', values: 'all', example: 'all',
    desc: 'открыть все уроки курса (прогресс при этом не записывается)' },
  { name: 'board', kind: 'num', group: 'Ветер и лодка', values: '0..1', example: '0', desc: 'шверт: 0 — поднят, 1 — опущен' },

  { name: 'cam', kind: 'str', group: 'Камера', values: 'orbit | chase | top | deck', example: 'chase', desc: 'режим камеры' },
  { name: 'camaz', kind: 'num', group: 'Камера', values: '°', example: '120', desc: 'азимут орбитальной камеры' },
  { name: 'campolar', kind: 'num', group: 'Камера', values: 'рад', example: '1.3', desc: 'угол от зенита' },
  { name: 'camdist', kind: 'num', group: 'Камера', values: 'м', example: '25', desc: 'расстояние до лодки' },
  { name: 'campitch', kind: 'num', group: 'Камера', values: '°', default: 0, example: '10', desc: 'наклон взгляда' },

  { name: 'tod', kind: 'num', group: 'Сцена', values: '0..1', example: '0.9', desc: 'время суток: 0.5 — полдень, края — сумерки' },
  { name: 'clouds', kind: 'str', group: 'Сцена', values: 'clear | cumulus | cirrus | overcast | front | thunder', example: 'cumulus',
    desc: 'тип облачности (id — CLOUD_TYPES в src/scene/clouds.js; старые русские имена тоже понимаются)' },
  { name: 'dpr', kind: 'num', group: 'Сцена', example: '1.5', desc: 'зафиксировать плотность пикселей, без авто-разрешения' },
  { name: 'touch', kind: 'flag', group: 'Сцена', example: '1', desc: 'тач-управление на десктопе' },

  { name: 't', kind: 'num', group: 'Отладка', values: 'с', example: '30', desc: 'промотать столько секунд под автопилотом' },
  { name: 'twa', kind: 'num', group: 'Отладка', values: '°', default: 60, example: '120', desc: 'курс к ветру для автопилота' },
  { name: 'auto', kind: 'flag', group: 'Отладка', example: '1', desc: 'оставить автопилот включённым (с t — всегда)' },
  { name: 'perf', kind: 'flag', group: 'Отладка', example: '1', desc: 'счётчик кадра: GPU/CPU, draw call’ы, треугольники' },
  { name: 'log', kind: 'flag', group: 'Отладка', example: '1', desc: 'отладочный лог в консоль' },
  { name: 'fail', kind: 'str', group: 'Отладка', values: 'id[:init|:tick],…', example: 'water,bowwave:init',
    desc: 'проверка мягкой деградации: сломать шейдер (id), создание (:init) или обновление в кадре (:tick) фичи; id — register(…) в main.js' },
  { name: 'sea', kind: 'flag', group: 'Отладка', example: '1',
    desc: 'стенд «только море»: суша, постройки и растительность не рисуются, прибой, мелководье и брызги о скалы выключены' },
  { name: 'wildlife', kind: 'str', group: 'Сцена', values: '0 | 1 | show', example: 'show',
    desc: 'живность: 0 — выключить, 1 — включить и на карте без неё, show — отладочная сцена у лодки (чайки за кормой и на воде)' },
  { name: 'shelter', kind: 'str', group: 'Сцена', values: '0 | 1 | sync | worker | slice | baked | blend', example: '0',
    desc: 'рельеф влияет на ветер и волны (ветровая тень, тихие бухты): 0 — выключить, 1 — включить на карте без флага; поставщик поля — для A/B' },
  { name: 'bowl', kind: 'num', group: 'Отладка', example: '30', desc: 'N открытых «мисок» на воде у старта: контур ватерлинии, дырка в воде, цена' },
];

const PARSE = {
  num: parseFloat,
  flag: () => true,
  str: (v) => v,
  list: (v) => v.split(',').map(Number),
};

// заданные в адресе параметры реестра, уже приведённые к типу: { wind: 9, perf: true, pos: [0, 0, 90] }
export function readParams(search = location.search) {
  const q = new URLSearchParams(search);
  const out = {};
  for (const p of GAME_PARAMS) if (q.has(p.name)) out[p.name] = PARSE[p.kind](q.get(p.name));
  return out;
}
