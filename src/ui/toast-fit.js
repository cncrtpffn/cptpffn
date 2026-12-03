// Десктоп: лента предупреждений и тостов (#warnings) встаёт в свободный промежуток между панелями
// в верхней полосе экрана и получает всю его ширину (с зазором --edge до панелей), чтобы длинный тост
// не уходил под карточку урока или приборы. Если промежуток слишком узкий — по центру экрана поверх панелей
// (#warnings выше панелей по z-index). На таче лента стоит под верхней плашкой — там не трогаем.

const OBSTACLES = '#hud-main, #quest-card, #side-btns, .lil-gui.root';
const BAND = 120;      // высота полосы тостов от верха ленты, px: панели ниже не мешают
const MIN_W = 260;     // уже — откат на центр экрана
const FALLBACK_W = 560;

export function fitToasts(box) {
  const observed = new WeakSet();
  // из колбэка наблюдателя новых элементов не берём: observe() внутри колбэка даёт
  // «ResizeObserver loop completed with undelivered notifications»
  const ro = new ResizeObserver(() => fit(false));
  let lastKey = '';

  function apply(left, maxW) {
    const key = left + '|' + maxW;
    if (key === lastKey) return;
    lastKey = key;
    box.style.left = left;
    box.style.maxWidth = maxW;
  }

  function fit(watch = true) {
    if (document.body.classList.contains('touch')) { apply('', ''); return; }
    const vw = document.documentElement.clientWidth;
    const edge = parseFloat(getComputedStyle(box).getPropertyValue('--edge')) || 16;
    const top = box.getBoundingClientRect().top;
    let L = edge, R = vw - edge;
    // панели ищем каждый раз: погода и карточка появляются позже HUD
    for (const el of document.querySelectorAll(OBSTACLES)) {
      if (watch && !observed.has(el)) { observed.add(el); ro.observe(el); }
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.top >= top + BAND || r.bottom <= top) continue;
      if (r.left + r.width / 2 < vw / 2) L = Math.max(L, r.right + edge);
      else R = Math.min(R, r.left - edge);
    }
    if (R - L >= MIN_W) apply(`${Math.round((L + R) / 2)}px`, `${Math.floor(R - L)}px`);
    else apply('', `${Math.min(FALLBACK_W, vw - 2 * edge)}px`);
  }

  addEventListener('resize', fit);
  fit();
  return fit;
}
