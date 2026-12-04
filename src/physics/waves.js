import { G, DEG, SEA } from '../config.js';
import { wrapPi } from './wind.js';
import { breakCap } from './shelter.js';

const N = 8;                 // компонент в одной системе волн (номер системы компоненты — i >> 3, так же в шейдере)
const MAX_TRAINS = 4;        // всего систем (одна из них может догасать при переполнении)
const MAX_ACTIVE = 3;        // систем, которые затухают в обычном темпе
export const MAX_COMP = N * MAX_TRAINS;
// Спектр системы: длины лесенкой от λ до LAMBDA_MIN·λ, амплитуда ∝ длина^ampPower,
// Σ доль² = AMP_ENERGY — значимая высота та же, что у прежних 4 компонент. Направления разбросаны
// вокруг ветра: длинные почти по ветру, короткие шире. Длины, углы и фазы с джиттером — у нескольких
// ровных плоских волн под большими углами сумма периодична: шишки на гребнях рядами наискось.
const LAMBDA_MIN = 0.15;
const LAMBDA_JITTER = 0.08;
const AMP_ENERGY = 0.4349;
// значимая высота по амплитудам компонент: H = H_PER_AMP·√Σa² (a = h/2·доля, Σ доль² = AMP_ENERGY)
export const H_PER_AMP = 2 / Math.sqrt(AMP_ENERGY);
const SPREAD_LONG = 6;       // °, разброс направления у самой длинной компоненты
const SPREAD_SHORT = 35;     // °, у самой короткой

// детерминированный ГПСЧ (mulberry32): одно и то же море при каждом запуске
function rng(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const STEEPNESS = 0.62;
const RETARGET_H = 0.02;     // м: систему ниже этой высоты можно перенастроить незаметно
const FADE_TIME = 4;         // с: быстрое гашение лишней системы
const DROP_H = 0.01;         // м: система ниже этой высоты удаляется
const STABLE_DIR = 3 * DEG;  // колебания цели в этих пределах считаются устоявшимся ветром
const STABLE_LAMBDA = 0.05;

// Волны Герстнера. Одна функция для CPU (лодка, буи) и для шейдера (uniforms).
// Море — набор систем волн. У системы направление и длина волны неизменны, меняется только
// высота: поворот k или направления сдвинул бы фазу на k·r·Δθ и всё поле «поехало» бы.
// Новый ветер рождает новую систему с нулевой высотой, старые доживают зыбью.
export class Waves {
  constructor() {
    this.time = 0;
    this.sigHeight = 0;
    this.targetHeight = 0;
    this.damp = null; // гашение у берега, см. _disp
    // укрытие рельефом (src/physics/shelter.js, createShelterField): множитель компонент по системе волн —
    // mix(волна A, волна B, селектор системы). null — прежний путь, бит в бит
    this.field = null;
    this.trainSel = new Float32Array(MAX_TRAINS); // селекторы систем по порядку this.trains (униформа uTrainSel)
    this.selMean = 0;                             // селектор, взвешенный по энергии (пена, рябь)
    this.lambdaDom = 12;                          // длина волны самой высокой системы: глубина роста на мели
    // глубина по карте берега (м, до shoreMaxDepth): с полем вместо damp — мелководье и обрушение (breakCap)
    this.shoreDepth = null;
    this.shoreMaxDepth = 4;
    this._s4 = [0, 0, 0, 0];
    this.targetLambda = 12;
    this.windDir = 0;
    this.stableDir = 0;      // последнее устоявшееся направление ветра
    this.stableLambda = 12;  // и длина волны
    this.stableT = 0;        // сколько секунд цель не менялась
    this.trains = [];
    this._seed = 1;          // у каждой новой системы свой набор компонент
    this.sharpness = 1;      // множитель q: 0 — синусоида, 1 — гребни Герстнера в полную силу (панель «Море»)
    this._ampPower = 2.8;
    this.manual = false;     // ручной режим: системы задаются из панели, высоты не меняются
    this._init = false;
    this.count = 0;
    this.dirX = new Float32Array(MAX_COMP);
    this.dirZ = new Float32Array(MAX_COMP);
    this.amp = new Float32Array(MAX_COMP);
    this.k = new Float32Array(MAX_COMP);
    this.phase = new Float32Array(MAX_COMP);
    this.q = new Float32Array(MAX_COMP);
    this.omega = new Float32Array(MAX_COMP);
    this._o = { dx: 0, dz: 0, y: 0 }; // скретч для heightAt: тысячи вызовов за кадр без мусора для GC
  }

  // Задать целевое волнение: значимая высота (м), направление ветра «откуда» (рад), скорость ветра.
  configure(sigHeight, windDir, windSpeed) {
    this.targetHeight = sigHeight;
    this.targetLambda = Math.min(40, Math.max(6, 3 + 2.2 * windSpeed));
    this.windDir = windDir;
    // первая настройка — сразу установившееся море, без разгона из штиля
    if (!this._init) this.settle();
  }

  // Мгновенно установившееся волнение по текущей цели: одна система.
  settle() {
    this._init = true;
    this.stableDir = this.windDir;
    this.stableLambda = this.targetLambda;
    this.stableT = 0;
    this.trains = [this._makeTrain(this.windDir, this.targetLambda, this.targetHeight)];
    this._slots(0, true);
    this._rebuild();
  }

  // Ручное волнение: systems — [{ h, dir, lambda }] (dir «откуда», рад), применяется сразу.
  // null — назад к волнению от ветра: последняя система станет текущей, остальные доживут зыбью.
  setManual(systems) {
    this._init = true;
    if (!systems) { this.manual = false; return; }
    this.manual = true;
    // существующие системы перенастраиваем — фазы сохраняются
    this.trains = systems.map((s, i) => {
      const t = this.trains[i] ?? this._makeTrain(s.dir, s.lambda, 0);
      this._tune(t, s.dir, s.lambda);
      t.h = s.h; t.fading = false;
      return t;
    });
    this._slots(0, true);
    this._rebuild();
  }

  // Гладкость волн (панель «Море»): показатель в амплитуда ∝ длина^p. При 1 (одинаковая крутизна)
  // короткие волны наклоняют воду не меньше длинных и дробят свет на пятна цепочками; чем больше p,
  // тем быстрее падает крутизна с длиной: склоны длинных волн гладкие, короткие — только фактура.
  get ampPower() { return this._ampPower; }
  set ampPower(p) {
    this._ampPower = p;
    for (const t of this.trains) this._spectrum(t);
    this._rebuild();
  }

  // направление ветрового волнения «откуда» (рад): текущая (последняя) система, в ручном режиме — последняя ручная
  get windSeaDir() { return this.trains.length ? this.trains[this.trains.length - 1].dir : this.windDir; }

  // доли амплитуд по долям длин, Σ доль² = AMP_ENERGY
  _spectrum(t) {
    let e = 0;
    for (let i = 0; i < N; i++) {
      t.ampFrac[i] = t.lamFrac[i] ** this._ampPower;
      e += t.ampFrac[i] ** 2;
    }
    const norm = Math.sqrt(AMP_ENERGY / e);
    for (let i = 0; i < N; i++) t.ampFrac[i] *= norm;
  }

  _makeTrain(dir, lambda, h) {
    const t = { dir, lambda, h, fading: false, sel: 0,
      dirX: new Float32Array(N), dirZ: new Float32Array(N), k: new Float32Array(N),
      omega: new Float32Array(N), phase: new Float32Array(N),
      lamFrac: new Float32Array(N), ampFrac: new Float32Array(N), dirOff: new Float32Array(N) };
    const r = rng(this._seed++);
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      t.lamFrac[i] = LAMBDA_MIN ** u * (i ? 1 + LAMBDA_JITTER * (2 * r() - 1) : 1);
      // главная — точно по ветру, остальные по очереди в разные стороны
      const spread = SPREAD_LONG + (SPREAD_SHORT - SPREAD_LONG) * u;
      t.dirOff[i] = i ? (i % 2 ? 1 : -1) * spread * (0.3 + 0.7 * r()) * DEG : 0;
      t.phase[i] = 2 * Math.PI * r();
    }
    this._spectrum(t);
    this._tune(t, dir, lambda);
    return t;
  }

  _tune(t, dir, lambda) {
    t.dir = dir; t.lambda = lambda;
    for (let i = 0; i < N; i++) {
      const d = dir + t.dirOff[i];
      // волны бегут по ветру: вектор «куда»
      t.dirX[i] = -Math.sin(d);
      t.dirZ[i] = Math.cos(d);
      t.k[i] = 2 * Math.PI / (lambda * t.lamFrac[i]);
      t.omega[i] = Math.sqrt(G * t.k[i]);
    }
  }

  // Слоты укрытия: контроллеру — приоритетное направление (текущая система) и энергия на слотах;
  // селекторы систем идут к своему слоту за selTime (instant — сразу).
  _slots(dt, instant = false) {
    const f = this.field;
    if (!f || !this.trains.length) return;
    const e = [0, 0];
    for (const t of this.trains) { const h2 = t.h * t.h; e[0] += h2 * (1 - t.sel); e[1] += h2 * t.sel; }
    f.waveUpdate(this.trains[this.trains.length - 1].dir / DEG, e);
    const step = instant ? 1 : dt / f.params.selTime;
    for (const t of this.trains) {
      const target = f.waveSlot(t.dir / DEG);
      t.sel = target ? Math.min(1, t.sel + step) : Math.max(0, t.sel - step);
    }
  }

  // RMS множителя укрытия по системам в точке (0..1): для внешних потребителей (брызги, частицы)
  scaleAt(x, z) {
    const f = this.field;
    if (!f || !f.enabled) return 1;
    const s = f.waveAt(x, z, this._s4);
    let e = 0, em = 0;
    for (const t of this.trains) {
      const m = s[0] + (s[1] - s[0]) * t.sel, h2 = t.h * t.h;
      e += h2; em += h2 * m * m;
    }
    return e > 1e-9 ? Math.sqrt(em / e) : (s[0] + s[1]) / 2;
  }

  _rebuild() {
    let e = 0;
    for (const t of this.trains) e += t.h * t.h;
    this.sigHeight = Math.sqrt(e);
    let sm = 0;
    this.trainSel.fill(0);
    let hMax = -1;
    this.trains.forEach((t, n) => {
      this.trainSel[n] = t.sel; sm += t.h * t.h * t.sel;
      if (t.h > hMax) { hMax = t.h; this.lambdaDom = t.lambda; }
    });
    this.selMean = e > 1e-9 ? sm / e : (this.trains.length ? this.trains[this.trains.length - 1].sel : 0);
    let j = 0;
    for (const t of this.trains) {
      // бюджет крутизны делится по доле энергии: Σ q·k·a = STEEPNESS без скачков
      const share = e > 1e-9 ? t.h * t.h / e : 0;
      for (let i = 0; i < N; i++, j++) {
        this.dirX[j] = t.dirX[i]; this.dirZ[j] = t.dirZ[i];
        this.k[j] = t.k[i]; this.omega[j] = t.omega[i]; this.phase[j] = t.phase[i];
        this.amp[j] = 0.5 * t.h * t.ampFrac[i];
        const ka = this.k[j] * this.amp[j];
        this.q[j] = ka > 1e-6 ? Math.min(STEEPNESS * share / (ka * N), 1.0) * this.sharpness : 0;
      }
    }
    this.count = j;
    for (; j < MAX_COMP; j++) { this.amp[j] = 0; this.q[j] = 0; this.k[j] = 0; this.omega[j] = 0; }
  }

  update(dt) {
    this.time += dt;
    if (this.manual) {
      for (const t of this.trains) for (let i = 0; i < N; i++) t.phase[i] += t.omega[i] * dt;
      this._slots(dt);
      this._rebuild();
      return;
    }
    // ждём, пока ветер устоится: протаскивание ползунка не рождает цепочку систем
    if (Math.abs(wrapPi(this.windDir - this.stableDir)) > STABLE_DIR
      || Math.abs(this.targetLambda / this.stableLambda - 1) > STABLE_LAMBDA) {
      this.stableDir = this.windDir; this.stableLambda = this.targetLambda; this.stableT = 0;
    } else {
      this.stableT += dt;
    }

    let cur = this.trains[this.trains.length - 1];
    const off = !cur || Math.abs(wrapPi(this.stableDir - cur.dir)) > SEA.newTrainAngleDeg * DEG
      || Math.abs(this.stableLambda / cur.lambda - 1) > SEA.newTrainLambdaFrac;
    if (off && this.stableT >= SEA.settleTime && this.targetHeight > DROP_H) {
      if (cur && cur.h < RETARGET_H) {
        // почти плоскую систему перенастраиваем — на воде это не видно
        this._tune(cur, this.stableDir, this.stableLambda);
      } else {
        // лишняя система — самая слабая из зыби — быстро догасает
        const swell = this.trains.filter((t) => !t.fading && t !== cur);
        if (swell.length >= MAX_ACTIVE - 1) {
          swell.reduce((a, b) => (b.h < a.h ? b : a)).fading = true;
        }
        // все слоты заняты — ждём, пока она догаснет, без рывка
        if (this.trains.length < MAX_TRAINS) {
          cur = this._makeTrain(this.stableDir, this.stableLambda, 0);
          if (this.field) cur.sel = this.field.waveSlot(this.stableDir / DEG); // при нулевой высоте подмена слота не видна
          this.trains.push(cur);
        }
      }
    }

    for (const t of this.trains) {
      let target = 0, tau;
      if (t === cur) {
        target = this.targetHeight;
        tau = t.h < target ? SEA.growTime : SEA.decayTime;
      } else {
        // зыбь: длинные волны живут дольше
        tau = t.fading ? FADE_TIME : SEA.decayTime * Math.min(3, Math.max(0.5, t.lambda / 12));
      }
      t.h += (target - t.h) * (1 - Math.exp(-dt / tau));
      for (let i = 0; i < N; i++) t.phase[i] += t.omega[i] * dt;
    }
    this.trains = this.trains.filter((t) => t === cur || t.h > DROP_H);
    this._slots(dt);
    this._rebuild();
  }

  // Смещение Герстнера в точке параметризации p.
  // damp(x, z) → множитель 0..1 (необязательно): гашение волн у берега, задаётся снаружи.
  _disp(px, pz, out) {
    if (this.field && this.field.enabled) return this._dispField(px, pz, out);
    let dx = 0, dz = 0, y = 0;
    for (let i = 0; i < this.count; i++) {
      const th = this.k[i] * (this.dirX[i] * px + this.dirZ[i] * pz) - this.phase[i];
      const c = Math.cos(th), s = Math.sin(th);
      dx += this.q[i] * this.amp[i] * this.dirX[i] * c;
      dz += this.q[i] * this.amp[i] * this.dirZ[i] * c;
      y += this.amp[i] * s;
    }
    const m = this.damp ? this.damp(px, pz) : 1;
    out.dx = dx * m; out.dz = dz * m; out.y = y * m;
    return out;
  }

  // То же с укрытием: компонента системы n умножается на mix(волна A, волна B, селектор n) в точке,
  // всё смещение — на мелководье и обрушение по местной высоте (breakCap) вместо damp
  _dispField(px, pz, out) {
    const s = this.field.waveAt(px, pz, this._s4), sel = this.trainSel;
    let dx = 0, dz = 0, y = 0, a2 = 0;
    for (let i = 0; i < this.count; i++) {
      const m = s[0] + (s[1] - s[0]) * sel[i >> 3];
      a2 += this.amp[i] * this.amp[i] * m * m;
      const th = this.k[i] * (this.dirX[i] * px + this.dirZ[i] * pz) - this.phase[i];
      const c = Math.cos(th) * m, sn = Math.sin(th) * m;
      dx += this.q[i] * this.amp[i] * this.dirX[i] * c;
      dz += this.q[i] * this.amp[i] * this.dirZ[i] * c;
      y += this.amp[i] * sn;
    }
    const d = this._cap(px, pz, a2);
    out.dx = dx * d; out.dz = dz * d; out.y = y * d;
    return out;
  }

  // множитель мелководья и обрушения при Σ(a·m)² = a2; без карты берега — damp
  _cap(x, z, a2) {
    if (!this.shoreDepth) return this.damp ? this.damp(x, z) : 1;
    return breakCap(H_PER_AMP * Math.sqrt(a2), this.shoreDepth(x, z), this.lambdaDom, this.shoreMaxDepth, this.field.params);
  }

  // множитель смещения у берега в точке: с полем — breakCap, иначе damp (порог брызг прибоя)
  dampAt(x, z) {
    if (!this.field || !this.field.enabled) return this.damp ? this.damp(x, z) : 1;
    const s = this.field.waveAt(x, z, this._s4);
    let a2 = 0;
    for (let i = 0; i < this.count; i++) { const m = s[0] + (s[1] - s[0]) * this.trainSel[i >> 3]; a2 += this.amp[i] * this.amp[i] * m * m; }
    return this._cap(x, z, a2);
  }

  // Высота поверхности в мировой точке (x, z) с обратной итерацией смещения.
  heightAt(x, z) {
    const o = this._o;
    let px = x, pz = z;
    for (let it = 0; it < 2; it++) {
      this._disp(px, pz, o);
      px = x - o.dx; pz = z - o.dz;
    }
    this._disp(px, pz, o);
    return o.y;
  }

  // Высота и уклоны поверхности.
  sample(x, z) {
    const e = 0.6;
    const h = this.heightAt(x, z);
    const hx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const hz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return { h, sx: hx / (2 * e), sz: hz / (2 * e) };
  }

  // Крутизна гребня Σ a·k·sin θ — как vSteep в шейдере воды (по ней рисуются барашки).
  // Считается в точке параметризации, без обратной итерации: для брызг точности хватает.
  steepAt(x, z) {
    let s = 0;
    if (this.field && this.field.enabled) {
      const f = this.field.waveAt(x, z, this._s4);
      let a2 = 0;
      for (let i = 0; i < this.count; i++) {
        const m = f[0] + (f[1] - f[0]) * this.trainSel[i >> 3];
        a2 += this.amp[i] * this.amp[i] * m * m;
        s += m * this.k[i] * this.amp[i] * Math.sin(this.k[i] * (this.dirX[i] * x + this.dirZ[i] * z) - this.phase[i]);
      }
      return s * this._cap(x, z, a2);
    }
    for (let i = 0; i < this.count; i++) {
      s += this.k[i] * this.amp[i] * Math.sin(this.k[i] * (this.dirX[i] * x + this.dirZ[i] * z) - this.phase[i]);
    }
    return s * (this.damp ? this.damp(x, z) : 1);
  }

  maxAmplitude() {
    let a = 0;
    for (let i = 0; i < this.count; i++) a += this.amp[i];
    return a;
  }
}
