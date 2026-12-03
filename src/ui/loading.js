// Экран загрузки: текущий этап, полоса по весам этапов и список готовых этапов с мс. Этап — id, подпись — 'load.<id>'.
// Разметка и компас — статичные, в index.html (видны ещё до загрузки модулей). Текст меняется
// только между синхронными шагами старта: после step() нужен await frame(), иначе браузер
// не успеет его отрисовать.
import { t } from '../i18n/index.js';

const $ = (id) => document.getElementById(id);

export function createLoading(weights) {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  const box = $('loading'), fill = $('loading-fill'), label = $('loading-step'), log = $('loading-log');
  const done = [];
  let cur = null, t0 = performance.now(), passed = 0;

  // закрыть текущий этап: строка «этап … мс» в список
  function close() {
    if (!cur) return;
    const now = performance.now(), ms = now - t0;
    t0 = now;
    done.push({ этап: cur, мс: Math.round(ms) });
    passed += weights[cur] ?? 0;
    const li = document.createElement('li');
    li.append(t(`load.${cur}`), Object.assign(document.createElement('span'), { textContent: t('units.ms', { n: Math.round(ms) }) }));
    log.append(li);
    fill.style.width = `${Math.min(100, (passed / total) * 100).toFixed(1)}%`;
    cur = null;
  }

  return {
    step(name) {
      close();
      cur = name;
      label.textContent = t(`load.${name}`) + '…';
    },
    // отдать кадр: rAF — браузер дошёл до отрисовки, setTimeout — кадр действительно ушёл на экран
    frame: () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
    // сводка таймингов — в консоль и в лог игры; экран гаснет и удаляется
    done() {
      close();
      const sum = done.reduce((a, d) => a + d.мс, 0);
      console.table(done);
      diag.info('загрузка', `${sum} мс: ${done.map((d) => `${d.этап} ${d.мс}`).join(', ')}`);
      box.classList.add('out');
      setTimeout(() => box.remove(), 400);
    },
    // снова закрыть игру экраном загрузки перед уходом со страницы (переход в урок и обратно):
    // экран проявляется за 0.4 с, промис — когда он закрыл всё
    cover(text) {
      label.textContent = text;
      log.replaceChildren();
      fill.style.width = '0';
      box.classList.add('out');
      document.body.append(box);
      void box.offsetWidth; // применить opacity 0 до снятия класса, иначе перехода не будет
      box.classList.remove('out');
      return new Promise((resolve) => setTimeout(resolve, 400));
    },
  };
}
