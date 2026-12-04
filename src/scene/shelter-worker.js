// Воркер поля рельефа (вариант 1, src/scene/shelter-providers.js): основа приходит один раз, дальше —
// запросы { id, dir } → { id, dir, wind, wave, defl, ms } (буферы передаются, не копируются).
// shelter.js чистый — импорт-карта не нужна.
import { shelterBase, computeShelter, shelterScratch } from '../physics/shelter.js';

let base = null, params = null, scratch = null;
self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'init') {
    const b = m.base;
    base = shelterBase(b.W, b.C, b.x0, b.z0, b.elev, b.land, b.depth);
    params = m.params;
    scratch = shelterScratch(base.W);
  } else if (m.type === 'params') {
    params = m.params;
  } else if (m.type === 'job') {
    const t0 = performance.now();
    const r = computeShelter(base, m.dir, params, scratch);
    self.postMessage({ id: m.id, dir: m.dir, wind: r.wind, wave: r.wave, defl: r.defl, ms: performance.now() - t0 },
      [r.wind.buffer, r.wave.buffer, r.defl.buffer]);
  }
};
