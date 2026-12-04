import * as THREE from 'three';

// Двойники для карты теней. three отсекает меш по его сфере целиком. Посёлок (один меш радиусом до 150 м)
// и ячейка растительности 300 м уходят в карту теней все, едва задев её квадрат (на таче ±70 м). У острова это
// ~0.5 млн треугольников за кадр — больше, чем в самом кадре. Поэтому такие меши тень не отбрасывают,
// а в карту теней идут двойники: куски посёлка по плиткам (settlements.js) и экземпляры растительности
// у квадрата карты (vegetation.js).
// Двойники лежат в группе, скрытой в основном проходе. WebGLRenderer.render (three r170) сначала собирает
// список основного прохода, потом рисует карту теней — на это время группа и включается.
// Набор двойников: { group, enable(), update?(light) }. enable() снимает тень с исходных мешей,
// update(light) зовётся перед картой теней (light — направленный свет с тенью).

const attached = new WeakMap(); // рендерер → подключённые наборы

// группа двойников: скрыта, пока её не покажет теневой проход
export function casterGroup(name) {
  const g = new THREE.Group();
  g.name = name;
  g.visible = false;
  return g;
}

// подключить наборы двойников к рендереру (пустые пропускаются). Без этого тень отбрасывают сами исходные меши
export function attachShadowCasters(renderer, sets) {
  let on = attached.get(renderer);
  if (!on) {
    on = [];
    attached.set(renderer, on);
    const sm = renderer.shadowMap, render = sm.render.bind(sm);
    sm.render = (lights, scene, camera) => {
      if (!sm.enabled || (!sm.autoUpdate && !sm.needsUpdate) || !lights.length) return render(lights, scene, camera);
      const light = lights.find((l) => l.isDirectionalLight);
      for (const s of on) { if (light) s.update?.(light); s.group.visible = true; }
      try { render(lights, scene, camera); } finally { for (const s of on) s.group.visible = false; }
    };
  }
  for (const s of sets) if (s && !on.includes(s)) { s.enable(); on.push(s); }
}
