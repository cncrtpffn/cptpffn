// Раскладка атрибутов анимации инстанса (шейдер — src/scene/wildlife/material.js); общая для ядра и стенда.
//   птица:  aPose = (фаза, размах взмаха, подъём крыльев, сложенность), aLook = (поворот головы, наклон головы, шея вверх, лапы)
//   тюлень: aPose = (фаза, размах хвоста, волна ползка, 0),            aLook = (поворот головы, наклон головы, «банан», 0)
//   рыбка:  aPose = (фаза, размах, 0, 0),                               aLook = (0, 0, изгиб, 0)
// Поворот головы — вправо +, наклон — вверх + (рад).

// поза p (запись из species.js или её смесь) → атрибуты инстанса i
export function writePose(kind, p, phase, yaw, poseArr, lookArr, i) {
  const o = i * 4;
  poseArr[o] = phase;
  poseArr[o + 1] = p.amp ?? 0;
  poseArr[o + 2] = (kind === 'seal' ? p.crawl : p.raise) ?? 0;
  poseArr[o + 3] = p.fold ?? 0;
  lookArr[o] = yaw;
  lookArr[o + 1] = p.look ?? 0;
  lookArr[o + 2] = p.bend ?? 0;
  lookArr[o + 3] = p.legs ?? 0;
}
