import { SHELTER, unpackShelterAtlas } from '../physics/shelter.js';

// Запечённые пресеты поля рельефа (вариант 3): src/maps/baked/<карта>-shelter.json + .png (атлас RGBA,
// packShelterAtlas). Пишет их src/debug/shelter-bake.html. url — путь к .json; картинка — рядом.
// Возвращает { meta, presets } или бросает (нет файла, не та версия).
export async function loadBakedShelter(url) {
  const meta = await fetch(url, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); });
  if (meta.version !== SHELTER.version) throw new Error(`версия пресетов ${meta.version}, нужна ${SHELTER.version}`);
  const png = new URL(meta.png, new URL(url, location.href));
  const blob = await fetch(png, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(`${png}: ${r.status}`); return r.blob(); });
  // без перевода цвета и премультипликации — байты как записаны
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(bmp.width, bmp.height) : Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
  const ctx = cv.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  ctx.drawImage(bmp, 0, 0);
  const width = bmp.width, rgba = ctx.getImageData(0, 0, width, bmp.height).data;
  bmp.close?.(); // после close у картинки width = 0
  return { meta, presets: unpackShelterAtlas(rgba, width, meta.W, meta.count, meta.cols, meta.step) };
}

// Пресеты годятся: тот же рельеф (хэш основы) и те же параметры расчёта. Пустая строка — да, иначе — почему нет.
export function bakedStale(meta, base, params = SHELTER) {
  if (meta.hash !== base.hash || meta.W !== base.W) return `рельеф изменился (хэш ${meta.hash} ≠ ${base.hash})`;
  const diff = Object.keys(meta.params).filter((k) => JSON.stringify(meta.params[k]) !== JSON.stringify(params[k]) && k !== 'windK' && k !== 'waveK');
  return diff.length ? `параметры SHELTER изменились: ${diff.join(', ')}` : '';
}
