import * as THREE from 'three';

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

// Кольца на воде от рыбы и нырков: плоские, Lambert (нормаль вверх — в сумерках темнеют вместе с водой), прозрачные
// без записи глубины; прозрачность — атрибут инстанса aAlpha.
export function createRingMesh(geometry, max) {
  const alpha = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aAlpha', alpha);
  const mat = new THREE.MeshLambertMaterial({ color: 0xe8f0f2, transparent: true, depthWrite: false });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlpha = aAlpha;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vAlpha;');
  };
  mat.customProgramCacheKey = () => 'wildlife-ring';
  const mesh = new THREE.InstancedMesh(geometry, mat, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}
