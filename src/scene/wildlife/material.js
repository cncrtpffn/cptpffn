import * as THREE from 'three';
import { NOISE_GLSL } from '../water-fx.js';

// Материал живности: плоские грани и цвета вершин (как у лодки) + анимация в вершинном шейдере.
// Деформация — после #include <begin_vertex>, в координатах модели до instanceMatrix; нормали с flatShading берутся
// из производных, править их не нужно (образец вставки — bow-wave.js). Код вставки одинаковый у всех видов
// (customProgramCacheKey 'wildlife') → программа на всех одна; опорные точки вида — uniform'ы материала (rig из models.js).
// Атрибуты вершин — models.js, атрибуты инстансов (aPose, aLook) — src/wildlife/pose.js.

const KIND = { bird: 0, seal: 1, fish: 2 };

const COMMON = /* glsl */ `
attribute vec4 aJoint;
attribute vec3 aFold;
attribute vec4 aPose;
attribute vec4 aLook;
uniform float uKind;
uniform vec3 uWing, uHip, uNeck, uHead, uBody;
vec3 wlRotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
vec3 wlRotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec2 wlRot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
// изгиб тела дугой в вертикальной плоскости: k — кривизна, 1/м; k > 0 поднимает оба конца
vec3 wlArc(vec3 p, float k) {
  if (abs(k) < 1e-3) return p;
  float r = 1.0 / k, rr = r - p.y, th = p.z * k;
  return vec3(p.x, r - rr * cos(th), rr * sin(th));
}
`;

const DEFORM = /* glsl */ `
{
  vec3 p = transformed;
  float side = aJoint.x, aside = abs(side), sgn = sign(side);
  float ph = aPose.x, amp = aPose.y;
  // голова: наклон и поворот вокруг шарнира головы
  float hw = clamp(aJoint.z - 1.0, 0.0, 1.0);
  if (hw > 0.0) p = uHead + wlRotY(wlRotX(p - uHead, aLook.y * hw), -aLook.x * hw);
  if (uKind < 0.5) {
    // птица. Сидит и ходит: крылья сложены и лапы выпущены — тогда amp и фаза дают шаги и кивки
    float walk = aPose.w * aLook.w;
    if (aside > 1.5) {
      vec3 hip = vec3(sgn * uHip.x, uHip.yz);
      p = mix(p, hip + wlRotX(aFold - hip, sgn * walk * amp * 0.7 * sin(ph)), aLook.w);
    } else if (aside > 0.5) {
      // взмах: кисть запаздывает и гнётся в запястье, всё крыло — в плече; потом складывание к боку
      vec2 q = vec2(side * p.x - uWing.x, p.y - uWing.y);
      vec2 w = vec2(uWing.z, 0.0);
      q = w + wlRot(q - w, amp * 0.6 * sin(ph - 1.0) * aJoint.y);
      q = wlRot(q, aPose.z + amp * sin(ph));
      p = mix(vec3(side * (q.x + uWing.x), q.y + uWing.y, p.z), aFold, aPose.w);
    }
    float nw = clamp(aJoint.z, 0.0, 1.0);
    if (nw > 0.0) p = uNeck + wlRotX(p - uNeck, (aLook.z + walk * amp * 0.3 * sin(2.0 * ph)) * nw);
  } else {
    float s = aJoint.w;
    if (uKind < 1.5) {
      // тюлень: хвост и задние ласты метут в стороны, волна ползка по спине, передние ласты гребут
      float t = smoothstep(0.1, 1.0, s);
      p.x += amp * uBody.y * t * t * sin(ph - 2.0 * s);
      p.y += aPose.z * uBody.z * sin(ph - 3.0 * s);
      if (aside > 0.5) {
        vec3 r = vec3(sgn * uHip.x, uHip.yz);
        p = r + wlRotX(p - r, aPose.z * 1.5 * sin(ph + sgn * 1.57));
      }
    } else {
      // рыбка: волна вдоль тела, к хвосту сильнее
      float t = 0.5 + 0.5 * s;
      p.x += amp * uBody.y * (0.15 + t * t) * sin(ph - 2.5 * s);
    }
    p = wlArc(p, aLook.z / uBody.x);
  }
  transformed = p;
}
`;

export function creatureMaterial(rig) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0 });
  const v3 = (a) => ({ value: new THREE.Vector3(...a) });
  const uniforms = {
    uKind: { value: KIND[rig.kind] }, uWing: v3(rig.wing), uHip: v3(rig.hip), uNeck: v3(rig.neck), uHead: v3(rig.head), uBody: v3(rig.body),
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${DEFORM}`);
  };
  mat.customProgramCacheKey = () => 'wildlife';
  return mat;
}

// InstancedMesh вида на max особей: матрица, aPose, aLook и оттенок (instanceColor) у каждой — пишет ядро (src/wildlife).
// Не отсекается по пирамиде (особи разбросаны вокруг лодки), тени не отбрасывает.
export function createCreatureMesh(model, max) {
  const geo = model.geometry;
  const inst = (n) => new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPose', inst(4));
  geo.setAttribute('aLook', inst(4));
  const mesh = new THREE.InstancedMesh(geo, creatureMaterial(model.rig), max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor = inst(3);
  mesh.instanceColor.array.fill(1);
  mesh.frustumCulled = false;
  return mesh;
}

// Метки на воде: кольца (от рыбы, нырков, посадок) и пятна ряби над косяками — один InstancedMesh, одна программа.
// Lambert (нормаль вверх — в сумерках темнеют вместе с водой), прозрачные, без записи глубины. Вершины лежат на волне:
// смещение — water.surface (те же волны, что у вершин воды), высота из матрицы инстанса не берётся.
// Атрибут инстанса aMark: x — прозрачность, y — вид (0 — кольцо, 1 — рябь). Геометрия — единичный диск (ringGeometry).
//   кольцо — передний гребень у края и два слабее внутри; ширина в метрах, но не тоньше ~1.5 пикселя (вдали — бледнее);
//   рябь — тёмное пятно с неровным краем; вблизи на нём мелкие расходящиеся колечки по сетке в мировых координатах
//   и «дрожь» воды, вдали (мелочь меньше пикселя) — мерцающие искры по сетке не мельче 2 пикселей (с низкой камеры —
//   короткие штрихи, как блики на мелкой волне), чтобы пятно читалось с лодки.
const MARKS_VERTEX = /* glsl */ `
vec4 wlW = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
vMarkW = wlW.xz; vMarkL = transformed.xz; vMarkS = length(instanceMatrix[0].xyz);
vec3 wlD = waterDisp(wlW.xz);
wlW.xz += wlD.xz; wlW.y = wlD.y + 0.04;
vec4 mvPosition = viewMatrix * wlW;
gl_Position = projectionMatrix * mvPosition;
`;

const MARKS_FRAGMENT = /* glsl */ `
float wlCrest(float r, float c, float w) { return 1.0 - smoothstep(0.0, w, abs(r - c)); }
// колечки ряби: в ячейке размера cs одно колечко со своим местом, размером и темпом, расходится и гаснет;
// в половине ячеек — нет
float wlRinglets(vec2 p, float cs, float t, float px) {
  vec2 g = p / cs, id = floor(g);
  float h = hash12(id), h2 = hash12(id + 7.1);
  vec2 c = id + 0.3 + 0.4 * vec2(h2, hash12(id + 3.7));
  float ph = fract(t * (0.8 + 0.8 * h) + h * 9.0);
  float d = abs(length(g - c) - 0.06 - (0.18 + 0.22 * h2) * ph);
  return (1.0 - smoothstep(0.0, 0.03 + 1.5 * px / cs, d)) * (1.0 - ph) * smoothstep(0.0, 0.15, ph) * step(0.5, h);
}
`;

const MARKS_COLOR = /* glsl */ `
float wlA = vMark.x;
float wlR = length(vMarkL);
if (vMark.y < 0.5) {
  float px = fwidth(wlR);
  float w0 = (0.03 + 0.03 * vMarkS) / vMarkS, w = max(w0, 1.5 * px);
  float g = wlCrest(wlR, 1.0 - w, w) + 0.55 * wlCrest(wlR, 0.78, w) + 0.3 * wlCrest(wlR, 0.58, w);
  wlA *= min(1.0, g) * mix(0.6, 1.0, w0 / w);
} else {
  vec2 p = vMarkW;
  float px = length(fwidth(p));
  float mask = 1.0 - smoothstep(0.4, 1.0, wlR + 0.45 * (vnoise(p * 0.35) - 0.5));
  float near = 1.0 - smoothstep(0.05, 0.2, px);
  float rl = max(wlRinglets(p, 0.9, uTime, px), wlRinglets(p * 1.37 + 5.3, 0.9, uTime * 1.2 + 0.5, px * 1.37));
  float ch = sin(dot(p, vec2(5.1, 2.3)) + uTime * 6.0) * sin(dot(p, vec2(-2.7, 4.6)) - uTime * 5.0);
  ch *= smoothstep(0.3, 0.7, vnoise(p * 0.8 + uTime * 0.6));
  float gs = max(0.5, 2.0 * px);
  vec2 gc = floor(p / gs), gf = fract(p / gs) - 0.5;
  float glint = step(0.8, hash12(gc + 13.7 * floor(uTime * 5.0 + 5.0 * hash12(gc)))) * (1.0 - smoothstep(0.0, mix(0.55, 0.3, near), length(gf)));
  float crest = mix(glint, clamp(rl + 0.7 * smoothstep(0.45, 0.9, ch) + 0.3 * glint, 0.0, 1.0), near);
  diffuseColor.rgb = mix(vec3(0.02, 0.15, 0.2), diffuseColor.rgb, crest);
  wlA *= mask * (0.28 + 0.62 * crest);
}
diffuseColor.a *= wlA;
if (diffuseColor.a < 0.004) discard;
`;

// surface — water.surface (униформы и GLSL смещения точки поверхности)
export function createMarksMesh(geometry, max, surface) {
  const mark = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aMark', mark);
  const mat = new THREE.MeshLambertMaterial({ color: 0xe8f0f2, transparent: true, depthWrite: false });
  // смещение вершин и воды совпадает не до сантиметра (разные сетки): метка чуть выше и ближе к камере по глубине
  mat.polygonOffset = true; mat.polygonOffsetFactor = -2; mat.polygonOffsetUnits = -4;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, surface.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec2 aMark;\nvarying vec2 vMark, vMarkW, vMarkL;\nvarying float vMarkS;\n${surface.glsl}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMark = aMark;')
      .replace('#include <project_vertex>', MARKS_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying vec2 vMark, vMarkW, vMarkL;\nvarying float vMarkS;\n${NOISE_GLSL}\n${MARKS_FRAGMENT}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${MARKS_COLOR}`);
  };
  mat.customProgramCacheKey = () => 'wildlife-marks';
  const mesh = new THREE.InstancedMesh(geometry, mat, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}
