import * as THREE from 'three';
import { DEG, SEA } from '../config.js';
import { SHELTER, buildShelterBase, computeShelter, shelterScratch, sampleGrid, breakCap, smoothstep, presetField } from '../physics/shelter.js';
import { loadBakedShelter, bakedStale } from '../scene/shelter-baked.js';
import { shelterExtras } from '../scene/shelter-extras.js';
import { breakCapGlsl } from '../scene/water-fx.js';

// Стенд карты: «Ветер и волны» — поле рельефа (src/physics/shelter.js) тем же кодом, что в игре, на любой карте.
// Слои: wind (местный ветер), windflow (стрелки, поток), waves (высота волны), crests (гребни), surfzone (мелководье,
// обрушение, рифы). Панель — направление и сила ветра, параметры SHELTER; Shift+клик — разрез по ветру.
// Источник поля: точное (computeShelter) или запечённые пресеты src/maps/baked (ближайший, смесь двух); слой
// shelterdiff — пресет минус точное. URL: winddir (°, откуда), wind (м/с), profile=x,z (разрез), src=exact|nearest|blend.
export function installWindTools({ scene, world, shoreMap, q, render, panelParent }) {
  const P = { ...SHELTER };
  const state = {
    dir: q.has('winddir') ? +q.get('winddir') : 0, speed: q.has('wind') ? +q.get('wind') : 7,
    extras: true, spin: false, flow: false, run: false, time: 0,
    src: ['nearest', 'blend'].includes(q.get('src')) ? q.get('src') : 'exact',
  };
  const on = { wind: false, windflow: false, waves: false, crests: false, surfzone: false, shelterdiff: false };
  // пресеты карты — по требованию (источник не «точное» или слой разницы); null — нет или устарели (bakedNote)
  const mapId = q.get('map') ?? 'demo';
  let baked = null, bakedNote = '', bakedLoading = false;
  function needBaked() {
    if (baked || bakedLoading || bakedNote) return;
    bakedLoading = true;
    loadBakedShelter(`../maps/baked/${mapId}-shelter.json`).then((b) => {
      const stale = bakedStale(b.meta, baseFor(true), P);
      if (stale) bakedNote = `пресеты устарели: ${stale}`; else baked = b;
    }).catch((e) => { bakedNote = `пресетов нет (${e.message})`; })
      .finally(() => { bakedLoading = false; dirty = true; sync(); });
  }
  const diffStat = { w: 0, wm: 0, v: 0, vm: 0 };
  const any = () => Object.values(on).some(Boolean);

  // основа: с пологом и постройками и без — по требованию
  const bases = {};
  const baseFor = (ex) => bases[ex] ??= buildShelterBase(world.hf, { extra: ex ? shelterExtras(world) : null });
  let base = null, field = null, scratch = null, ms = 0, dirty = true;
  const tex = { t: null, data: null };
  function compute() {
    if (!dirty && field) return;
    dirty = false;
    base = baseFor(state.extras);
    scratch ??= shelterScratch(base.W);
    const t0 = performance.now();
    const exact = computeShelter(base, state.dir, P, scratch);
    ms = performance.now() - t0;
    field = exact;
    // пресеты запечены с пологом и постройками и с параметрами SHELTER — со сдвинутыми ползунками не сравнимы
    const usePreset = state.src !== 'exact' || on.shelterdiff;
    if (usePreset) needBaked();
    const preset = usePreset && baked && state.extras ? presetField(baked.presets, baked.meta.step, state.dir, state.src !== 'nearest') : null;
    if (preset && state.src !== 'exact') field = preset;
    // текстура: R — ветер (f/capeMax), G — волна, B — поворот (+128), A — глубина основы ·25 (0..10 м)
    const N = base.W * base.W;
    if (!tex.data) {
      tex.data = new Uint8Array(N * 4);
      tex.t = new THREE.DataTexture(tex.data, base.W, base.W, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.t.magFilter = tex.t.minFilter = THREE.LinearFilter;
      tex.t.wrapS = tex.t.wrapT = THREE.ClampToEdgeWrapping;
      mat.uniforms.uSh.value = tex.t;
      mat.uniforms.uShB.value.fromArray(base.bounds);
      tex.dData = new Uint8Array(N * 4);
      tex.d = new THREE.DataTexture(tex.dData, base.W, base.W, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.d.magFilter = tex.d.minFilter = THREE.LinearFilter;
      mat.uniforms.uDiff.value = tex.d;
    }
    // разница пресет − точное: R — ветер, G — волна, 128 ± 127 на ±0.5; B — 255 на воде
    Object.assign(diffStat, { w: 0, wm: 0, v: 0, vm: 0, ok: !!preset });
    if (preset) {
      let cells = 0;
      for (let k = 0; k < N; k++) {
        const dw = (preset.wind[k] - exact.wind[k]) / 255 * P.capeMax, dv = (preset.wave[k] - exact.wave[k]) / 255;
        tex.dData[k * 4] = Math.max(0, Math.min(255, Math.round(128 + dw * 254)));
        tex.dData[k * 4 + 1] = Math.max(0, Math.min(255, Math.round(128 + dv * 254)));
        tex.dData[k * 4 + 2] = base.land[k] ? 0 : 255;
        if (base.land[k]) continue;
        cells++;
        diffStat.w += Math.abs(dw); diffStat.v += Math.abs(dv);
        diffStat.wm = Math.max(diffStat.wm, Math.abs(dw)); diffStat.vm = Math.max(diffStat.vm, Math.abs(dv));
      }
      diffStat.w /= cells; diffStat.v /= cells;
      tex.d.needsUpdate = true;
    }
    for (let k = 0; k < N; k++) {
      tex.data[k * 4] = field.wind[k];
      tex.data[k * 4 + 1] = field.wave[k];
      tex.data[k * 4 + 2] = field.defl[k] + 128;
      tex.data[k * 4 + 3] = base.land[k] ? 0 : Math.min(255, Math.round(base.depth[k] * 25));
    }
    tex.t.needsUpdate = true;
    updatePanel();
  }

  // абсолютные величины при силе ветра v: высота волны открытого моря, длина главной волны
  const H0 = () => Math.min(1, 0.006 * state.speed ** 2) * SEA.maxHeight;
  const lambda = () => Math.min(40, Math.max(6, 3 + 2.2 * state.speed));
  const dS = () => Math.min(P.shoalMax, Math.max(P.shoalMin, P.shoalLambda * lambda()));

  // в точке: всё как в игре (ветер × поле, волна × поле × мелководье/обрушение)
  function probe(x, z) {
    compute();
    const B = base.bounds, W = base.W;
    const f = sampleGrid(field.wind, W, B, x, z, 255 / P.capeMax) / 255 * P.capeMax;
    const m = sampleGrid(field.wave, W, B, x, z, 255) / 255;
    const defl = sampleGrid(field.defl, W, B, x, z, 0) / 127 * P.deflMax;
    const info = shoreMap.info(x, z);
    const d = info.depth >= shoreMap.maxDepth - 0.05 ? 1e4 : info.depth;
    const hOpen = H0() * m, cap = breakCap(hOpen, d, lambda(), 1e9, P);
    const ks = 1 + P.shoalGain * (1 - smoothstep(0, dS(), d));
    const depth = Math.max(0, -world.hf.sample(x, z));
    return { f, m, defl, cap, ks, depth, h: hOpen * cap, v: state.speed * f, dir: (state.dir + defl + 360) % 360 };
  }

  // плоскость-оверлей над водой: тепловые карты, гребни, зоны
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      uSh: { value: null }, uShB: { value: new THREE.Vector4() },
      uShore: { value: shoreMap.texture }, uShoreB: { value: shoreMap.bounds }, uShoreDepth: { value: shoreMap.maxDepth },
      uMode: { value: new THREE.Vector4() }, uCrests: { value: 0 }, uDiff: { value: null }, uDiffOn: { value: 0 },
      uH0: { value: 1 }, uLambda: { value: 12 }, uDS: { value: 1.2 }, uTime: { value: 0 }, uTo: { value: new THREE.Vector2(0, 1) },
      uCapeMax: { value: P.capeMax }, uDeflMax: { value: P.deflMax }, uReef: { value: P.reefDepth },
      uGamma: { value: P.gamma }, uWash: { value: P.wash }, uWashDepth: { value: P.washDepth }, uShoalGain: { value: P.shoalGain },
    },
    vertexShader: `
      varying vec2 vXZ;
      void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vXZ = wp.xz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `
      uniform sampler2D uSh, uShore; uniform vec4 uShB, uShoreB; uniform float uShoreDepth;
      uniform vec4 uMode; uniform float uCrests; uniform sampler2D uDiff; uniform float uDiffOn;
      uniform float uH0, uLambda, uDS, uTime, uCapeMax, uDeflMax, uReef; uniform vec2 uTo;
      uniform float uGamma, uWash, uWashDepth, uShoalGain;
      varying vec2 vXZ;
      ${breakCapGlsl({ gamma: 'uGamma', wash: 'uWash', washDepth: 'uWashDepth', shoalGain: 'uShoalGain' })}
      // ровное поле точно на изолинии (открытое море f = 1) — не линия
      float iso(float v) { float w = fwidth(v); return w < 1e-4 ? 0.0 : 1.0 - smoothstep(0.0, w * 1.2, abs(fract(v + 0.5) - 0.5)); }
      vec3 windCol(float f) { // штиль — серо-синий, открытое море — зелёный, разгон — оранжево-красный
        vec3 c = mix(vec3(0.36, 0.42, 0.62), vec3(0.25, 0.75, 0.3), smoothstep(0.1, 1.0, f));
        return mix(c, vec3(0.95, 0.3, 0.1), smoothstep(1.0, 1.25, f));
      }
      vec3 heat(float t) { // 0 — тёмно-синий, 0.33 — бирюза, 0.66 — жёлтый, 1 — красный
        t = clamp(t, 0.0, 1.0);
        vec3 a = mix(vec3(0.05, 0.1, 0.35), vec3(0.1, 0.75, 0.8), smoothstep(0.0, 0.33, t));
        a = mix(a, vec3(0.95, 0.9, 0.2), smoothstep(0.33, 0.66, t));
        return mix(a, vec3(0.9, 0.15, 0.1), smoothstep(0.66, 1.0, t));
      }
      void main() {
        vec2 uv = (vXZ - uShB.xy) / uShB.zw;
        if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) discard;
        vec4 s = texture2D(uSh, uv);
        float f = s.r * uCapeMax, m = s.g, depthB = s.a * 255.0 / 25.0;
        vec2 su = (vXZ - uShoreB.xy) / uShoreB.zw;
        float d = (any(lessThan(su, vec2(0.0))) || any(greaterThan(su, vec2(1.0)))) ? 1e4 : texture2D(uShore, su).g * uShoreDepth;
        if (d >= uShoreDepth - 0.05) d = 1e4;
        float hOpen = uH0 * m, cap = breakCap(hOpen, d, uDS), h = hOpen * cap;
        vec3 col = vec3(0.0); float a = 0.0;
        if (uMode.x > 0.5) { col = windCol(f); a = 0.8; col = mix(col, vec3(1.0), iso(f / 0.1) * 0.5); }
        if (uMode.y > 0.5) { col = heat(h / max(0.05, uH0 * 1.3)); a = 0.85; col = mix(col, vec3(1.0), iso(h / 0.1) * 0.4); }
        if (uCrests > 0.5) {
          float ph = dot(vXZ, uTo) / uLambda - uTime;
          float c = pow(0.5 + 0.5 * sin(6.2832 * ph), 6.0) * clamp(h / max(0.05, uH0), 0.0, 1.3);
          col = mix(a > 0.0 ? col : vec3(0.05, 0.15, 0.3), vec3(1.0), c);
          a = max(a, 0.35 + 0.6 * c);
        }
        if (uMode.z > 0.5) {
          float ks = 1.0 + uShoalGain * (1.0 - smoothstep(0.0, uDS, d));
          float taper = uWash + (1.0 - uWash) * smoothstep(0.0, uWashDepth, d);
          bool brk = uGamma * d / max(hOpen, 0.01) < ks * taper && d < 1e3;
          if (ks > 1.05) { col = mix(col, vec3(0.1, 0.9, 0.8), 0.8); a = max(a, 0.7); }
          if (brk) { col = vec3(1.0); a = 0.9; }
          // риф глушит: мельче reefDepth, где без потолка волна была бы заметно выше (не у самой кромки)
          if (depthB < uReef && s.a > 0.0 && d > 0.6 * uReef) {
            float hatch = step(0.75, fract((vXZ.x + vXZ.y) / 6.0));
            col = mix(col, vec3(0.8, 0.3, 0.6), hatch); a = max(a, 0.7 * hatch);
          }
        }
        if (uDiffOn > 0.5) { // пресет − точное: синий — у пресета тише, красный — сильнее; ветер или волна — что больше
          vec4 df = texture2D(uDiff, uv);
          float dw = (df.r - 0.502) * 2.0, dv = (df.g - 0.502) * 2.0, e = abs(dw) > abs(dv) ? dw : dv;
          col = e < 0.0 ? mix(vec3(0.92), vec3(0.15, 0.3, 0.95), smoothstep(0.0, 0.3, -e)) : mix(vec3(0.92), vec3(0.95, 0.2, 0.1), smoothstep(0.0, 0.3, e));
          a = df.b > 0.5 ? 0.85 : 0.0;
        }
        if (a <= 0.0) discard;
        gl_FragColor = vec4(col, a); // цвета шкалы — уже sRGB, без перевода
      }`,
  });
  const overlay = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat);
  overlay.renderOrder = 1;
  overlay.visible = false;
  scene.add(overlay);

  // стрелки ветра: шаг сетки по высоте камеры, направление с поворотом defl, длина и цвет — сила
  const MAXA = 4096;
  const arrowGeo = new THREE.BufferGeometry();
  arrowGeo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.06, 0, 0.5, 0.06, 0, 0.5, 0.06, 0, -0.1, -0.06, 0, 0.5, 0.06, 0, -0.1, -0.06, 0, -0.1, // древко (к −z — «куда»)
    -0.22, 0, -0.1, 0.22, 0, -0.1, 0, 0, -0.5], 3));
  const arrows = new THREE.InstancedMesh(arrowGeo, new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.9 }), MAXA);
  arrows.renderOrder = 5;
  arrows.visible = false;
  arrows.frustumCulled = false;
  arrows.setColorAt(0, new THREE.Color()); // цвет экземпляров — до первой компиляции шейдера
  scene.add(arrows);
  const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), scl = new THREE.Vector3(), col = new THREE.Color();
  const speedCol = (f) => col.setHSL(0.66 * (1 - Math.min(1, f / P.capeMax)), 0.9, 0.55, THREE.SRGBColorSpace);
  function layoutArrows(view) {
    compute();
    const step = [8, 16, 32, 64, 128].find((s) => s >= view.h / 28) ?? 128;
    const R = Math.min(32, Math.ceil(view.h * 1.3 / step));
    const cx = Math.round(view.x / step) * step, cz = Math.round(view.z / step) * step;
    let n = 0;
    for (let j = -R; j <= R && n < MAXA; j++) for (let i = -R; i <= R && n < MAXA; i++) {
      const x = cx + i * step, z = cz + j * step;
      if (world.hf.sample(x, z) > 0.3 || x < base.bounds[0] || z < base.bounds[1] || x > base.bounds[0] + base.bounds[2] || z > base.bounds[1] + base.bounds[3]) continue;
      const p = probe(x, z);
      // стрелка смотрит «куда»: поворот вокруг y; ось модели −z, «откуда» dir → «куда» dir + 180°
      qn.setFromAxisAngle(up, -p.dir * DEG + Math.PI);
      const L = step * 0.9 * Math.min(1, 0.35 + 0.65 * p.f);
      m4.compose(pos.set(x, 1, z), qn, scl.set(L, 1, L));
      arrows.setMatrixAt(n, m4);
      arrows.setColorAt(n, speedCol(p.f));
      n++;
    }
    arrows.count = n;
    arrows.instanceMatrix.needsUpdate = true;
    if (arrows.instanceColor) arrows.instanceColor.needsUpdate = true;
  }

  // поток: частицы со шлейфом по местному ветру (обтекание мысов, разгон в проливах)
  const NP = 2500;
  const flowPos = new Float32Array(NP * 6), parts = new Float32Array(NP * 3); // x, z, возраст
  const flowGeo = new THREE.BufferGeometry();
  flowGeo.setAttribute('position', new THREE.BufferAttribute(flowPos, 3));
  const flow = new THREE.LineSegments(flowGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthTest: false }));
  flow.renderOrder = 6;
  flow.visible = false;
  flow.frustumCulled = false;
  scene.add(flow);
  let flowView = null;
  function seed(n, v) {
    parts[n * 3] = v.x + (Math.random() * 2 - 1) * v.h * 1.2;
    parts[n * 3 + 1] = v.z + (Math.random() * 2 - 1) * v.h * 1.2;
    parts[n * 3 + 2] = -Math.random() * 4;
  }
  function stepFlow(dt, view) {
    if (!flowView || Math.abs(flowView.h - view.h) > view.h * 0.3) { flowView = { ...view }; for (let n = 0; n < NP; n++) seed(n, view); }
    flowView = { ...view };
    const k = 2 + view.h / 60; // м/с → м экрана в секунду: на высоте поток виден
    for (let n = 0; n < NP; n++) {
      let x = parts[n * 3], z = parts[n * 3 + 1];
      const p = probe(x, z), th = p.dir * DEG, vx = -Math.sin(th) * p.v * k, vz = Math.cos(th) * p.v * k;
      x += vx * dt; z += vz * dt;
      parts[n * 3 + 2] += dt;
      const age = parts[n * 3 + 2];
      if (age > 4 || Math.abs(x - view.x) > view.h * 1.3 || Math.abs(z - view.z) > view.h * 1.3 || world.hf.sample(x, z) > 0.5) { seed(n, view); x = parts[n * 3]; z = parts[n * 3 + 1]; }
      parts[n * 3] = x; parts[n * 3 + 1] = z;
      const tail = age > 0 ? 0.5 : 0;
      flowPos.set([x, 1.2, z, x - vx * tail, 1.2, z - vz * tail], n * 6);
    }
    flowGeo.attributes.position.needsUpdate = true;
  }

  // панель
  const el = document.createElement('div');
  el.id = 'windTool';
  el.hidden = true;
  el.style.cssText = 'position:absolute;right:8px;bottom:44px;width:340px;max-height:calc(100% - 170px);overflow:auto;color:#fff;background:#000c;padding:6px 10px;border-radius:4px;line-height:20px';
  panelParent.appendChild(el);
  const row = (html) => { const d = document.createElement('div'); d.innerHTML = html; el.appendChild(d); return d; };
  row('<b>Ветер и волны</b> <span id="wtMs" style="color:#fffa"></span>');
  const dirRow = row(`ветер откуда <input id="wtDir" type="range" min="0" max="359" step="1" style="width:110px;vertical-align:middle">
    <input id="wtDirN" type="number" min="0" max="359" style="width:46px"> <button data-d="-15">−15</button><button data-d="15">+15</button>`);
  row(`сила <input id="wtSpd" type="range" min="1" max="18" step="0.5" style="width:120px;vertical-align:middle"> <span id="wtSpdV"></span>`);
  row('<span id="wtAbs" style="color:#fffa"></span>');
  row(`<label><input type="checkbox" id="wtSpin"> крутить 5°/с</label> <label><input type="checkbox" id="wtFlow"> поток</label>
    <label><input type="checkbox" id="wtRun"> бег</label> <label><input type="checkbox" id="wtEx" checked> полог и постройки</label>`);
  row(`источник <select id="wtSrc"><option value="exact">точное (computeShelter)</option><option value="nearest">пресет: ближайший</option>
    <option value="blend">пресет: смесь двух</option></select> <span id="wtSrcNote" style="color:#fffa"></span>`);
  const SLIDERS = [
    ['leeSlope', 0.03, 0.2, 0.005], ['windMin', 0, 0.5, 0.01], ['hLow', 0, 5, 0.1], ['hFull', 5, 40, 0.5], ['kWind', 0, 4, 0.1],
    ['kWave', 0, 4, 0.1], ['lGrow', 100, 1500, 10], ['lDecay', 300, 4000, 50], ['reefDepth', 0, 4, 0.1], ['capeGain', 0, 1.5, 0.05],
    ['deflGain', 0, 120, 1], ['shoalGain', 0, 1, 0.01], ['gamma', 0.4, 1.2, 0.01], ['washDepth', 0, 2, 0.05],
  ];
  const params = document.createElement('details');
  params.innerHTML = '<summary style="cursor:pointer">параметры SHELTER</summary>';
  el.appendChild(params);
  for (const [k, lo, hi, st] of SLIDERS) {
    const d = document.createElement('div');
    d.innerHTML = `<span style="display:inline-block;width:72px">${k}</span><input type="range" min="${lo}" max="${hi}" step="${st}" value="${P[k]}" style="width:150px;vertical-align:middle"> <span>${P[k]}</span>`;
    const [inp, val] = [d.querySelector('input'), d.querySelector('span:last-child')];
    inp.oninput = () => { P[k] = +inp.value; val.textContent = inp.value; dirty = true; sync(); };
    params.appendChild(d);
  }
  const copyBtn = document.createElement('button');
  copyBtn.textContent = 'скопировать SHELTER';
  const ta = document.createElement('textarea');
  ta.style.cssText = 'width:100%;height:80px;box-sizing:border-box;font:10px ui-monospace,monospace;background:#111;color:#cfe;border:0';
  ta.hidden = true;
  copyBtn.onclick = () => { ta.hidden = false; ta.value = `export const SHELTER = ${JSON.stringify(P)};`; ta.select(); navigator.clipboard?.writeText(ta.value); };
  params.append(copyBtn, ta);
  const prof = document.createElement('canvas');
  prof.width = 290; prof.height = 130;
  prof.style.cssText = 'display:block;margin-top:4px;background:#0006';
  prof.hidden = true;
  const profNote = row('<span style="color:#fffa">Shift+клик — разрез против ветра на 1.5 км</span>');
  el.appendChild(prof);
  const legend = document.createElement('div');
  legend.style.cssText = 'margin-top:4px';
  el.appendChild(legend);

  const $ = (id) => el.querySelector('#' + id);
  const dirIn = $('wtDir'), dirN = $('wtDirN'), spd = $('wtSpd');
  const setDir = (d) => { state.dir = ((Math.round(d) % 360) + 360) % 360; dirty = true; sync(); };
  dirIn.oninput = () => setDir(+dirIn.value);
  dirN.onchange = () => setDir(+dirN.value);
  dirRow.querySelectorAll('button').forEach((b) => { b.onclick = () => setDir(state.dir + +b.dataset.d); });
  spd.oninput = () => { state.speed = +spd.value; sync(); };
  $('wtSpin').onchange = (e) => { state.spin = e.target.checked; loop(); };
  $('wtFlow').onchange = (e) => { state.flow = e.target.checked; loop(); sync(); };
  $('wtRun').onchange = (e) => { state.run = e.target.checked; loop(); };
  $('wtEx').onchange = (e) => { state.extras = e.target.checked; dirty = true; sync(); };
  $('wtSrc').value = state.src;
  $('wtSrc').onchange = (e) => { state.src = e.target.value; dirty = true; sync(); };

  function updatePanel() {
    dirIn.value = state.dir; dirN.value = state.dir; spd.value = state.speed;
    $('wtSpdV').textContent = `${state.speed} м/с`;
    $('wtAbs').textContent = `открытое море: H ${H0().toFixed(2)} м, λ ${lambda().toFixed(1)} м`;
    $('wtMs').textContent = field ? `расчёт ${ms.toFixed(1)} мс` : '';
    const wantP = state.src !== 'exact' || on.shelterdiff;
    $('wtSrcNote').textContent = !wantP ? '' : bakedNote || (bakedLoading ? 'загрузка…' : !state.extras ? 'пресеты — с пологом' : baked ? `шаг ${baked.meta.step}°, от ${baked.meta.baked}` : '');
    const grad = (stops) => `linear-gradient(90deg, ${stops.join(',')})`;
    const bar = (title, stops, lo, hi) => `<div>${title}</div><div style="height:10px;background:${grad(stops)}"></div><div style="display:flex;justify-content:space-between;color:#fffa"><span>${lo}</span><span>${hi}</span></div>`;
    legend.innerHTML = [
      on.wind ? bar('ветер, доля открытого моря (изолинии 10%)', ['#5c6b9e 0%', '#40bf4d 80%', '#f24d1a 100%'], `${P.windMin} (штиль)`, `1 · ${P.capeMax} разгон`) : '',
      on.waves ? bar('высота волны, м (изолинии 0.1 м)', ['#0d1a59', '#1abfcc', '#f2e633', '#e6261a'], '0', (H0() * 1.3).toFixed(2)) : '',
      on.surfzone ? '<div><i style="display:inline-block;width:10px;height:10px;background:#1ae6cc"></i> рост на отмели (ks > 1.05) · <i style="display:inline-block;width:10px;height:10px;background:#fff"></i> обрушение · <i style="display:inline-block;width:10px;height:10px;background:#cc4d99"></i> риф глушит</div>' : '',
      on.windflow ? '<div>стрелки: синие — штиль, красные — разгон</div>' : '',
      on.shelterdiff ? bar(`пресет (${state.src === 'nearest' ? 'ближайший' : 'смесь'}) − точное`, ['#2650f2', '#ebebeb', '#f2331a'], '−0.3 тише', 'громче +0.3')
        + (diffStat.ok ? `<div style="color:#fffa">ветер: среднее ${diffStat.w.toFixed(3)}, макс ${diffStat.wm.toFixed(2)} · волна: среднее ${diffStat.v.toFixed(3)}, макс ${diffStat.vm.toFixed(2)}</div>` : '') : '',
    ].join('');
  }

  function sync() {
    const u = mat.uniforms;
    u.uMode.value.set(+on.wind, +on.waves, +on.surfzone, 0);
    u.uCrests.value = +on.crests;
    u.uDiffOn.value = +on.shelterdiff;
    Object.assign(u.uH0, { value: H0() }); u.uLambda.value = lambda(); u.uDS.value = dS();
    const th = state.dir * DEG; u.uTo.value.set(-Math.sin(th), Math.cos(th));
    u.uReef.value = P.reefDepth; u.uGamma.value = P.gamma; u.uWash.value = P.wash; u.uWashDepth.value = P.washDepth; u.uShoalGain.value = P.shoalGain;
    overlay.visible = on.wind || on.waves || on.crests || on.surfzone || on.shelterdiff;
    arrows.visible = on.windflow;
    flow.visible = on.windflow && state.flow;
    el.hidden = !any();
    if (any()) compute();
    if (overlay.visible && base) {
      overlay.scale.set(base.bounds[2], 1, base.bounds[3]);
      overlay.position.set(base.bounds[0] + base.bounds[2] / 2, 0.35, base.bounds[1] + base.bounds[3] / 2);
    }
    updatePanel();
    if (profAt) drawProfile(profAt.x, profAt.z);
    render();
  }

  // разрез против ветра: elev и огибающая, f, E центрального направления, глубина, суша
  let profAt = null;
  function drawProfile(x, z) {
    compute();
    profAt = { x, z };
    prof.hidden = false;
    const c = prof.getContext('2d'), Wc = prof.width, Hc = prof.height, L = 1500, n = 300;
    const th = state.dir * DEG, ux = Math.sin(th), uz = -Math.cos(th); // против ветра
    const B = base.bounds, W = base.W;
    const s = [];
    for (let i = 0; i <= n; i++) {
      const d = i / n * L, px = x + ux * d, pz = z + uz * d;
      s.push({ d, elev: sampleGrid(base.elev, W, B, px, pz, 0), env: sampleGrid(scratch.env, W, B, px, pz, 0), f: sampleGrid(scratch.f, W, B, px, pz, 1),
        E: sampleGrid(scratch.E0, W, B, px, pz, 1), depth: sampleGrid(base.depth, W, B, px, pz, 0), land: sampleGrid(base.land, W, B, px, pz, 0) > 0.5 });
    }
    c.clearRect(0, 0, Wc, Hc);
    const hMax = Math.max(10, ...s.map((p) => p.env)), X = (d) => Wc - 4 - d / L * (Wc - 8);
    const yH = (h) => Hc * 0.55 - h / hMax * Hc * 0.5, yD = (d) => Hc * 0.55 + Math.min(1, d / 20) * Hc * 0.4, yF = (f) => Hc - 4 - f / P.capeMax * (Hc - 8);
    const line = (key, Y, color) => { c.strokeStyle = color; c.beginPath(); s.forEach((p, i) => (i ? c.lineTo : c.moveTo).call(c, X(p.d), Y(p[key]))); c.stroke(); };
    c.fillStyle = '#7a6a4a88';
    s.forEach((p) => { if (p.land) c.fillRect(X(p.d) - 2.5, yH(p.elev), 5, Hc * 0.55 - yH(p.elev)); });
    c.lineWidth = 1;
    line('depth', yD, '#3a7fd0');
    line('elev', yH, '#c8b080');
    line('env', yH, '#ffffff88');
    c.lineWidth = 1.5;
    line('f', yF, '#40d050');
    line('E', yF, '#30c8ff');
    c.fillStyle = '#fff';
    c.font = '10px sans-serif';
    c.fillText(`← против ветра 1.5 км · рельеф до ${hMax.toFixed(0)} м`, 4, 10);
    c.fillStyle = '#40d050'; c.fillText('f', 4, 22); c.fillStyle = '#30c8ff'; c.fillText('E', 14, 22);
    c.fillStyle = '#ffffff88'; c.fillText('огибающая', 24, 22); c.fillStyle = '#3a7fd0'; c.fillText('глубина', 80, 22);
    profNote.innerHTML = `<span style="color:#fffa">разрез от (${x.toFixed(0)}, ${z.toFixed(0)}) · Shift+клик — другой</span>`;
  }

  // анимация: крутить, поток, бег — цикл кадров; иначе стенд рисует по требованию
  let looping = false, last = 0, view = null, spinAcc = 0;
  function loop() {
    if (looping || !(state.spin || (state.flow && on.windflow) || (state.run && on.crests))) return;
    looping = true; last = performance.now();
    requestAnimationFrame(function tick(now) {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!(state.spin || (state.flow && on.windflow) || (state.run && on.crests))) { looping = false; return; }
      if (state.spin) { spinAcc += 5 * dt; if (spinAcc >= 1) { const d = Math.floor(spinAcc); spinAcc -= d; state.dir = (state.dir + d) % 360; dirty = true; sync(); } }
      if (state.run) { state.time += dt * Math.sqrt(9.81 * lambda() / (2 * Math.PI)) / lambda(); mat.uniforms.uTime.value = state.time; }
      if (state.flow && on.windflow && view) stepFlow(dt, view);
      render();
      requestAnimationFrame(tick);
    });
  }

  // разрез из URL (для скриншотов): profile=x,z
  if (q.has('profile')) { const [px, pz] = q.get('profile').split(',').map(Number); profAt = { x: px, z: pz }; }

  const layers = Object.fromEntries(Object.keys(on).map((k) => [k, (v) => { on[k] = v; sync(); loop(); }]));
  return {
    layers,
    names: { wind: 'ветер: местный (рельеф)', windflow: 'ветер: стрелки и поток', waves: 'волна: высота', crests: 'волна: гребни', surfzone: 'мелководье и обрушение', shelterdiff: 'пресет − точное' },
    // перед кадром: стрелки под текущий вид
    beforeRender(v) { view = v; if (on.windflow) layoutArrows(v); },
    status(x, z) {
      if (!any()) return '';
      const p = probe(x, z), dd = ((p.defl + 540) % 360) - 180;
      return `\nветер ${p.v.toFixed(1)} м/с (${p.f.toFixed(2)}) ${p.dir.toFixed(0)}° (${dd >= 0 ? '+' : ''}${dd.toFixed(0)}°) · волна ${p.h.toFixed(2)} м (${p.m.toFixed(2)}) · ks ${p.ks.toFixed(2)} · cap ${p.cap.toFixed(2)} · глубина ${p.depth.toFixed(1)} м`;
    },
    profile(x, z) { if (any()) drawProfile(x, z); },
    get state() { return state; }, params: P, probe,
  };
}
