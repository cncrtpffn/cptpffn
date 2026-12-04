// Виды живности (docs/changes/wildlife): размеры, опоры и позы — данные, без функций (JSON-совместимые).
// Модели — src/scene/wildlife/models.js, анимация — src/scene/wildlife/material.js, раскладка атрибутов — pose.js.
// Оси модели: вперёд −Z, вверх +Y, правое крыло +X; начало — центр тела; размеры реальные, м.
//
// Поза — значения анимации (не заданное = 0):
//   hz — частота взмахов (у тюленя и рыбки — гребков), Гц; amp — размах, рад (у тюленя и рыбки — доля);
//   raise — подъём крыльев, рад; crawl — волна ползка тюленя; fold — крылья сложены 0..1; legs — лапы выпущены 0..1;
//   bend — шея вверх, рад (тюлень — «банан», рыбка — изгиб дугой); look — голова вверх, рад; pitch — тангаж тела, рад
//   (нос вверх +); y — высота начала модели над опорой (насест, земля, вода), м; у сидящих (fold 1, legs 1) hz и amp — шаги и кивки.
// stand — высота начала модели над насестом в позе perch: по ней строятся лапы (у баклана — с учётом его pitch).

export const SPECIES = {
  gull: {
    kind: 'bird', name: 'чайка', stand: 0.17, scale: 1,
    // поведение: скорости м/с, повороты рад/с, времена с; startle — дистанция вспугивания min(max, base + perSpeed·u)
    beh: {
      speed: 9, soar: 7.5, turn: 1.4,
      startle: { base: 12, perSpeed: 2, max: 26 }, flee: [40, 120],
      stay: { perch: [30, 120], raft: [30, 120], soar: [15, 50] },
      share: { soar: 0.5, perch: 0.3, raft: 0.2 },
      follow: { max: 2, maxPort: 5, portDist: 300, back: [8, 16], up: [5, 10], time: [40, 150], chance: 0.25, minSpeed: 1.5 },
      // у кипения: круг 4–10 м на высоте 5–10 м, нырки к воде; замечает с 300 м
      feed: { see: 300, r: [4, 10], up: [5, 10], dive: [3, 9] },
      // взлёт с воды: разбег run с, шлепок лапами каждые step с
      run: 0.45, step: 0.14,
    },
    poses: {
      fly: { hz: 2.6, amp: 0.6, raise: 0.12 },
      glide: { raise: 0.1 },
      flare: { hz: 3.2, amp: 0.3, raise: 0.75, legs: 0.8, pitch: 0.45 },
      plunge: { raise: 0.9, fold: 0.5, pitch: -0.9 },
      perch: { fold: 1, legs: 1, y: 0.17 },
      swim: { fold: 1, bend: 0.25, y: 0.035 },
    },
  },
  cormorant: {
    kind: 'bird', name: 'баклан', stand: 0.24, scale: 1,
    // летает низко (1–3 м) и прямо, без планирования; на воде ныряет; после нырков сушит крылья
    beh: {
      speed: 13, turn: 1.0, low: [1, 3],
      startle: { perch: 18, swim: 15 }, flee: [60, 150],
      under: [15, 40], underBoil: [6, 14], surface: [10, 30], diveEvery: [6, 18],
      stay: { perch: [60, 180], swim: [40, 120] }, dry: [30, 120],
      quota: { reef: 6, lighthouse: 2, landing: 1 }, see: 200,
      // взлёт с воды — долгий разбег по воде: run с, шлепок каждые step с
      run: 1.3, step: 0.13,
    },
    poses: {
      fly: { hz: 4.6, amp: 0.5, raise: 0.05 },
      glide: { raise: 0.05 },
      flare: { hz: 4, amp: 0.3, raise: 0.6, legs: 0.8, pitch: 0.4 },
      perch: { fold: 1, legs: 1, pitch: 0.7, bend: 0.5, look: -0.55, y: 0.24 },
      dry: { fold: 0.35, raise: 0.35, legs: 1, pitch: 0.7, bend: 0.45, look: -0.5, y: 0.24 },
      swim: { fold: 1, bend: 0.9, look: -0.75, y: -0.02 },
      dive: { fold: 1, pitch: -0.5 },
    },
  },
  swallow: {
    kind: 'bird', name: 'ласточка', stand: 0.014, scale: 1,
    // охотится стайкой над водой у посёлков и порта: 0.5–5 м над водой, 30–120 м от берега, резкие повороты;
    // гость на лодке — в среднем раз в guest.every с, вдали от суши, на тихом ходу
    beh: {
      speed: [7, 11], turn: 4, low: [0.5, 5], retarget: [0.8, 2.2], area: 25, boatNear: 60, boatShare: 0.3,
      quota: { port: 6, village: 4 },
      guest: { every: 240, land: 120, maxSpeed: 5, maxHeel: 0.26, stay: [20, 90], heelOff: 0.49, wind: 10, hop: 0.08 },
    },
    poses: {
      fly: { hz: 9, amp: 0.7, raise: 0.05 },
      glide: { raise: 0.02 },
      flare: { hz: 10, amp: 0.4, raise: 0.6, legs: 0.8, pitch: 0.5 },
      perch: { fold: 1, legs: 1, pitch: 0.15, y: 0.014 },
    },
  },
  crow: {
    kind: 'bird', name: 'ворона', stand: 0.15, scale: 1,
    // ходит по берегу у воды и сидит на камнях; перелетает на 30–150 м; от лодки ближе 25 м — подальше; на лодку не садится
    beh: { speed: 8, turn: 1.6, quota: { port: 4, village: 3 }, startle: 25, hop: [30, 150], stay: [15, 60], walk: 0.5 },
    poses: {
      fly: { hz: 3.4, amp: 0.6, raise: 0.05 },
      glide: { raise: 0.08 },
      flare: { hz: 3.6, amp: 0.3, raise: 0.7, legs: 0.8, pitch: 0.45 },
      perch: { fold: 1, legs: 1, y: 0.15 },
      walk: { fold: 1, legs: 1, y: 0.15, hz: 2.2, amp: 0.5 },
    },
  },
  seal: {
    kind: 'seal', name: 'тюлень', scale: 1,
    // лежбище → вода, ныряет надолго, уплывает до 600 м; любопытен к медленной лодке; охотится у кипения
    beh: {
      swim: 1.1, fast: 2.6, quota: { reef: 5, sand: 3 }, roam: 600,
      alert: 40, startle: 22, startleFast: 30, fastBoat: 3,
      stay: { haul: [90, 300], swim: [60, 200], bottle: [8, 25] }, dive: [40, 150], diveEvery: [15, 50],
      curious: { dist: 80, maxSpeed: 2.5, chance: 0.3, max: 2, appear: [12, 20], near: [8, 12], look: [5, 12], loops: [2, 5], wary: 60, tooClose: 8 },
      hunt: { see: 150, under: [8, 20] },
    },
    poses: {
      haul: { bend: 0.45, look: 0.25, y: 0.2 },
      lie: { bend: 0.05, y: 0.2 },
      crawl: { hz: 1.1, crawl: 0.35, bend: 0.1, y: 0.2 },
      swim: { hz: 0.6, amp: 0.5, look: 0.9, pitch: 0.08, y: -0.07 },
      bottle: { pitch: 1.35, look: -0.35, y: -0.45 },
      dive: { hz: 0.9, amp: 0.7, pitch: -0.45, y: -0.6 },
    },
  },
  fish: {
    kind: 'fish', name: 'рыбка', scale: 1,
    poses: {
      swim: { hz: 4, amp: 0.8 },
      jump: { hz: 7, amp: 0.5, bend: 0.4 },
    },
  },
};

// Косяк мелкой рыбы: невидимо бродит, потом «кипит» у поверхности — кольца, прыжки рыбок — и рассыпается.
// slots — сколько хищников каждого вида кормится у одного кипения.
// ripple — пятно ряби над косяком: радиус r (м); за rise с до кипения разгорается до доли riseK (рыба поднимается,
// кольца — с долей riseRings от кипения), при кипении полное; тянется к цели с постоянной времени tau (с).
// Кольца и рябь гаснут при значимой высоте волны от seaFade[0] до seaFade[1] (м)
export const SCHOOL = {
  roam: [40, 120], boil: [30, 90], move: [60, 150], jumps: [2, 6], rings: [3, 8],
  slots: { gull: 10, cormorant: 3, seal: 2 }, scare: 12, crowd: 8, crowdTime: 20,
  ring: { life: [1.6, 2.8], r0: 0.2, grow: [0.7, 1.2], seaFade: [1.0, 1.8] },
  ripple: { r: 7, rise: 6, riseK: 0.55, riseRings: 0.3, tau: 1.5 },
};

// Лимиты особей на вид: десктоп / тач (на таче вдвое меньше)
export const CAPS = {
  desktop: { gull: 40, cormorant: 10, swallow: 18, crow: 12, seal: 10, fish: 24, ring: 40, school: 3 },
  touch: { gull: 20, cormorant: 5, swallow: 10, crow: 6, seal: 5, fish: 12, ring: 20, school: 2 },
};
