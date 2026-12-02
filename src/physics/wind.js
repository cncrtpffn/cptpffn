import { DEG } from '../config.js';

export function wrapPi(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

// Истинный ветер с порывами и заходами. Направление — «откуда», компасное.
export class Wind {
  constructor(p) {
    this.baseSpeed = p.speed;
    this.baseDirDeg = p.dirDeg;
    this.gusts = p.gusts;
    this.gustStrength = p.gustStrength;
    this.shiftDeg = p.shiftDeg;
    this.time = 0;
    this.speed = p.speed;
    this.dir = p.dirDeg * DEG;
    this.gustFactor = 0;
    this._v = { x: 0, z: 0 };
    this.ramp = null; // плавная смена базовой скорости: { from, to, t, secs }
  }

  // сменить ветер на ходу (шаг урока): скорость — плавно за secs секунд (0 — сразу), порывы — сразу
  setTarget({ speed, gusts, gustStrength } = {}, secs = 0) {
    if (gusts !== undefined) this.gusts = gusts;
    if (gustStrength !== undefined) this.gustStrength = gustStrength;
    if (speed === undefined) return;
    if (secs > 0) this.ramp = { from: this.baseSpeed, to: speed, t: 0, secs };
    else { this.baseSpeed = speed; this.ramp = null; }
  }

  update(dt) {
    this.time += dt;
    if (this.ramp) {
      const r = this.ramp, k = Math.min(1, (r.t += dt) / r.secs);
      this.baseSpeed = r.from + (r.to - r.from) * k;
      if (k >= 1) this.ramp = null;
    }
    const t = this.time;
    let g = 0, s = 0;
    if (this.gusts) {
      g = 0.5 * Math.sin(0.11 * t) + 0.3 * Math.sin(0.37 * t + 1.3)
        + 0.2 * Math.sin(0.9 * t + 2.1) + 0.12 * Math.sin(2.3 * t + 0.4);
      s = 0.6 * Math.sin(0.07 * t + 0.9) + 0.3 * Math.sin(0.23 * t + 2.2)
        + 0.15 * Math.sin(0.6 * t + 1.1);
    }
    this.gustFactor = g * this.gustStrength;
    this.speed = Math.max(0, this.baseSpeed * (1 + this.gustFactor));
    this.dir = (this.baseDirDeg + this.shiftDeg * s) * DEG;
  }

  // Вектор скорости воздуха в мировых координатах (x — восток, z — юг).
  // Возвращает общий объект (вызывается много раз за кадр) — читать сразу, не хранить.
  vector() {
    const d = this.dir;
    this._v.x = -this.speed * Math.sin(d); this._v.z = this.speed * Math.cos(d);
    return this._v;
  }

  // Вымпельный ветер в связанной системе лодки.
  // Возвращает awa (рад, откуда относительно носа, >0 — с правого борта), aws, twa; out — куда записать.
  apparent(psi, u, v, out = {}) {
    const w = this.vector();
    const fwdX = Math.sin(psi), fwdZ = -Math.cos(psi);
    const stbX = Math.cos(psi), stbZ = Math.sin(psi);
    const bx = fwdX * u + stbX * v;
    const bz = fwdZ * u + stbZ * v;
    const rx = w.x - bx, rz = w.z - bz;
    const ax = rx * fwdX + rz * fwdZ;
    const ay = rx * stbX + rz * stbZ;
    const aws = Math.hypot(ax, ay);
    const awa = aws > 1e-4 ? Math.atan2(-ay, -ax) : 0;
    const twa = wrapPi(this.dir - psi);
    out.awa = awa; out.aws = aws; out.twa = twa; out.tws = this.speed;
    return out;
  }
}
