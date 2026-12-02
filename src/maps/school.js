// «Учебная акватория» 1.6×1.6 км — песочница для уроков курса «Школа шкипера» (src/tutorial/quests.js).
// Открытое море, на горизонте к северу — лесистый остров с маяком: глазу есть за что зацепиться.
// Буйков у карты нет: каждый урок приносит свои (quest.marks), ветер, волнение, время и облака — setup урока.
// Урок открывается перезагрузкой страницы с ?map=school&quest=<id> (src/main.js). Формат — см. src/maps/archipelago.js.
//   save: false — сохранение мира не читается и не пишется (после урока игра возвращается во фриплей)

export const SCHOOL = {
  name: 'Учебная акватория',
  seed: 7,
  size: 1600,
  step: 2,
  seaDepth: 34,
  minDepth: 40,
  plan: 'v2',
  smoothTerrain: true,
  save: false,

  // зона уроков — x −60…360, z −40…90 (знаки уроков — поле marks в src/tutorial/quests.js); остров в ~550 м к северу от неё
  islands: [
    { name: 'Учебный', label: [150, -620], kind: 'mountain', biome: 'atlantic', moist: 0.2, h: 32, cliff: 0.6, cliffH: 10, lowland: 25, shelf: 26,
      lobes: [[150, -620, 100, 55, 10], [235, -650, 50, 30, -25]] },
  ],

  sites: [
    { type: 'lighthouse', name: 'Учебный маяк', x: 270, z: -655, r: 10 },
  ],

  marks: [],
  start: { x: 150, z: 25, headingDeg: 0 },
};
