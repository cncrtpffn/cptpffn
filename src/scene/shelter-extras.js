import { Z } from './terrain/biomes.js';

// Высота полога и построек над рельефом для ветровой тени (src/physics/shelter.js): Float32 на сетке поля высот.
// Считается в главном потоке — зоны биомов и маска построек есть только у собранного мира.
// Не зависит от ?veg: поле детерминировано картой. Голые острова (bare) пропускаются.
export const SHELTER_EXTRA = { forest: 7, scrub: 2, meadow: 0.3, settle: 1, building: 6 };

export function shelterExtras({ map, hf, bio, settle }) {
  const N = hf.size * hf.size, extra = new Float32Array(N);
  const byZone = new Float32Array(Z.settle + 1);
  byZone[Z.forest] = SHELTER_EXTRA.forest;
  byZone[Z.scrub] = SHELTER_EXTRA.scrub;
  byZone[Z.meadow] = SHELTER_EXTRA.meadow;
  byZone[Z.settle] = SHELTER_EXTRA.settle;
  const bare = new Set(map.islands.flatMap((isl, i) => (isl.bare ? [i] : [])));
  const zone = bio?.zone, occ = settle?.occ?.data;
  for (let k = 0; k < N; k++) {
    if (hf.heights[k] <= 0 || bare.has(hf.owner[k])) continue;
    let e = zone ? byZone[zone[k]] ?? 0 : 0;
    if (occ && occ[k] === 2) e = Math.max(e, SHELTER_EXTRA.building);
    extra[k] = e;
  }
  return extra;
}
