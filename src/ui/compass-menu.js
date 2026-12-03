import { COMPASS_LAYERS } from '../scene/boat-compass.js';
import { isTouchDevice } from './touch.js';
import { t } from '../i18n/index.js';

// Настройки компаса вокруг лодки: галки слоёв-подсказок. Открывается долгим нажатием (или правым кликом)
// на кнопке компаса; короткий клик кнопку по-прежнему просто переключает (onClick).
// На десктопе — карточка слева от кнопки, на таче — диалог по центру с затемнением, как панель погоды.
// layers() — текущие слои { ключ: bool }: галки перечитываются при открытии (слои включает и урок).
const LONG_PRESS = 500; // мс

export function createCompassMenu(btn, { layers, onChange, onClick }) {
  const menu = document.createElement('div');
  menu.id = 'compass-menu';
  menu.className = 'panel hidden';
  menu.innerHTML = `<b class="cm-title">${t('layer.title')}</b>` + Object.entries(COMPASS_LAYERS)
    .map(([k, name]) => `<label><input type="checkbox" data-layer="${k}"> ${name}</label>`).join('');
  const backdrop = document.createElement('div');
  backdrop.id = 'compass-backdrop';
  backdrop.className = 'hidden';
  document.body.append(backdrop, menu);
  menu.addEventListener('change', (e) => onChange(e.target.dataset.layer, e.target.checked));

  const touch = isTouchDevice();
  const isOpen = () => !menu.classList.contains('hidden');
  const open = () => {
    const on = layers();
    menu.querySelectorAll('input[data-layer]').forEach((el) => { el.checked = !!on[el.dataset.layer]; });
    if (!touch) {
      const r = btn.getBoundingClientRect();
      Object.assign(menu.style, { top: `${r.top}px`, right: `${window.innerWidth - r.left + 8}px` });
    }
    menu.classList.remove('hidden');
    backdrop.classList.toggle('hidden', !touch);
  };
  const close = () => { menu.classList.add('hidden'); backdrop.classList.add('hidden'); };

  // долгое нажатие: таймер с pointerdown; если сработал — следующий click кнопки гасим
  let timer = 0, long = false;
  const cancel = () => { clearTimeout(timer); timer = 0; };
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    long = false;
    cancel();
    timer = setTimeout(() => { timer = 0; long = true; open(); }, LONG_PRESS);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(ev, cancel);
  btn.addEventListener('click', () => {
    if (long) { long = false; return; }
    onClick();
  });
  btn.addEventListener('contextmenu', (e) => { e.preventDefault(); cancel(); long = false; open(); });

  backdrop.addEventListener('click', close);
  document.addEventListener('pointerdown', (e) => {
    if (isOpen() && !menu.contains(e.target) && !btn.contains(e.target)) close();
  }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) close(); });

  return { open, close };
}
