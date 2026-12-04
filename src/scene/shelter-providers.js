import { shelterJob, shelterScratch, syncProvider } from '../physics/shelter.js';

// Поставщики поля рельефа для createShelterField (src/physics/shelter.js): request(dir, done), cancel(),
// tick() — раз в кадр (если есть), setParams(P) — после смены параметров на панели.
//   sync   — в главном потоке сразу (эталон, загрузка);
//   worker — вариант 1: в фоне, в модульном воркере; не создался или упал — slice;
//   slice  — тот же генератор в кадре, с бюджетом budgetMs.
export function createShelterProvider(kind, base, params, { budgetMs = 2, log = null } = {}) {
  if (kind === 'sync') return syncProvider(base, params);
  if (kind === 'slice') return sliceProvider(base, params, budgetMs);
  try {
    return workerProvider(base, params, budgetMs, log);
  } catch (e) {
    log?.(`[shelter] воркер не создался (${e.message}) — расчёт по кадрам`);
    return sliceProvider(base, params, budgetMs);
  }
}

// по кадрам: очередь направлений, генератор крутится, пока не выйдет бюджет
function sliceProvider(base, params, budgetMs) {
  const scratch = shelterScratch(base.W);
  const queue = [];
  let job = null;
  return {
    name: 'slice',
    request(dir, done) { queue.push({ dir, done }); },
    cancel() { queue.length = 0; job = null; },
    setParams(p) { params = p; },
    tick() {
      const t0 = performance.now();
      while (performance.now() - t0 < budgetMs) {
        if (!job) {
          const q = queue.shift();
          if (!q) return;
          job = { ...q, it: shelterJob(base, q.dir, params, scratch) };
        }
        const r = job.it.next();
        if (r.done) { const j = job; job = null; j.done(r.value); }
      }
    },
  };
}

function workerProvider(base, params, budgetMs, log) {
  const worker = new Worker(new URL('./shelter-worker.js', import.meta.url), { type: 'module' });
  const pending = new Map();
  let id = 0, fallback = null;
  const p = {
    name: 'worker',
    request(dir, done) {
      if (fallback) { fallback.request(dir, done); return; }
      pending.set(++id, { dir, done });
      worker.postMessage({ type: 'job', id, dir });
    },
    cancel() {},
    setParams(q) { params = q; if (fallback) fallback.setParams(q); else worker.postMessage({ type: 'params', params: q }); },
    tick() { fallback?.tick(); },
    lastMs: 0,
  };
  worker.onmessage = (e) => {
    const m = e.data, q = pending.get(m.id);
    if (!q) return;
    pending.delete(m.id);
    p.lastMs = m.ms;
    q.done({ dir: m.dir, wind: m.wind, wave: m.wave, defl: m.defl });
  };
  // воркер упал (модульные воркеры не везде, ошибка в коде) — дальше по кадрам, недоделанное — туда же
  worker.onerror = (e) => {
    e.preventDefault?.();
    if (fallback) return;
    log?.(`[shelter] воркер упал (${e.message ?? 'ошибка'}) — расчёт по кадрам`);
    fallback = sliceProvider(base, params, budgetMs);
    p.name = 'slice';
    for (const q of pending.values()) fallback.request(q.dir, q.done);
    pending.clear();
    worker.terminate();
  };
  const { W, C, x0, z0, elev, land, depth } = base;
  worker.postMessage({ type: 'init', base: { W, C, x0, z0, elev, land, depth }, params });
  return p;
}
