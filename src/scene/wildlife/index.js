import * as THREE from 'three';
import { createWildlifeSim, densityLimit } from '../../wildlife/sim.js';
import { buildHabitats } from '../../wildlife/habitats.js';
import { CAPS, SPECIES } from '../../wildlife/species.js';
import { buildModel, ringGeometry } from './models.js';
import { createCreatureMesh, createMarksMesh } from './material.js';
import { markBoatStencil } from '../boat-compass.js';
import { BUOY_PERCH } from '../environment.js';
import { BOAT_PERCHES } from '../boat-mesh.js';

// Живность в сцене (docs/changes/wildlife): меши видов (по InstancedMesh на вид), связь с ядром src/wildlife,
// контекст кадра (лодка, ветер, солнце, камера, якоря, вода). Без теней и без отражения; компас у лодки не рисуется
// поверх птицы (стенсил лодки).
//   createWildlife({ map, world, waves, water, particles, boatMesh, buoyDefs, buoyGroups, touch, seed })
//   → { meshes, settings, stats, densityMax, update(dt, { boat, wind, env, camera }), show(kind), reset() }
//   densityMax — предел ползунка «Плотность»: выше него все виды упираются в пулы (densityLimit)

const SPECIES_ON = ['gull', 'cormorant', 'swallow', 'crow', 'seal', 'fish']; // виды по шагам задачи

export function createWildlife({ map, world, waves, water, particles, boatMesh, buoyDefs, buoyGroups, touch = false, seed = 1 }) {
  const ground = world.terrain.userData.heightAt ?? world.hf.sample;
  const buoys = buoyDefs.map((d) => ({ x: d.x, z: d.z, perch: BUOY_PERCH[d.kind ?? 'regatta'] ?? null }));
  // места — по видимому рельефу: меш идёт по узлам 4 м, мелких камней рифа поля высот на нём нет
  const habitats = buildHabitats({ map, hf: world.hf, buoys, boatPerches: BOAT_PERCHES, seed, ground });
  const capsAll = touch ? CAPS.touch : CAPS.desktop;
  const caps = { ...Object.fromEntries(SPECIES_ON.map((sp) => [sp, capsAll[sp]])), ring: capsAll.ring, school: capsAll.school };
  const radius = touch ? 250 : 350;
  const core = createWildlifeSim({ habitats, caps, radius, seed });

  const meshes = [], bySp = {};
  for (const sp of SPECIES_ON) {
    const mesh = createCreatureMesh(buildModel(sp), caps[sp]);
    mesh.name = `wildlife-${sp}`;
    mesh.count = 0; // до compileAndCheck — пустые: программа компилируется под заставкой, ничего не видно
    markBoatStencil(mesh);
    const g = mesh.geometry.attributes;
    core.bind(sp, { matrix: mesh.instanceMatrix.array, pose: g.aPose.array, look: g.aLook.array, color: mesh.instanceColor.array });
    meshes.push(mesh); bySp[sp] = mesh;
  }

  // метки на воде: кольца и пятна ряби косяков
  const rings = createMarksMesh(ringGeometry(), caps.ring + caps.school, water.surface);
  rings.name = 'wildlife-rings';
  rings.count = 0;
  core.bind('ring', { matrix: rings.instanceMatrix.array, mark: rings.geometry.attributes.aMark.array });
  meshes.push(rings);

  // отладка: места посадки (красные), вода у колоний (синие), центры колоний (жёлтые)
  const marks = [];
  for (const c of habitats.colonies) {
    marks.push([c.x, c.h, c.z, 1, 0.85, 0.2]);
    for (const p of c.perches) if (p.anchor < 0) marks.push([p.x, p.y + 0.3, p.z, 0.9, 0.2, 0.2]);
    for (const r of c.rafts) marks.push([r.x, 0.3, r.z, 0.2, 0.4, 1]);
  }
  const perchGeo = new THREE.BufferGeometry();
  perchGeo.setAttribute('position', new THREE.Float32BufferAttribute(marks.flatMap((m) => m.slice(0, 3)), 3));
  perchGeo.setAttribute('color', new THREE.Float32BufferAttribute(marks.flatMap((m) => m.slice(3)), 3));
  const perchPoints = new THREE.Points(perchGeo, new THREE.PointsMaterial({ size: 6, sizeAttenuation: false, vertexColors: true, depthTest: false }));
  perchPoints.visible = false;
  perchPoints.renderOrder = 10;
  meshes.push(perchPoints);

  const settings = { enabled: true, density: 1, perches: false };
  const stats = { ms: 0, counts: '' };
  const anchors = new Float32Array((1 + buoyGroups.length) * 16);
  const fwd = new THREE.Vector3();
  const surface = (x, z) => { const e = water.edgeAt(x, z); return waves.heightAt(x, z) * e - 0.08 * (1 - e); };
  const ctx = {
    boat: { x: 0, y: 0, z: 0, psi: 0, u: 0, heel: 0, capsized: false }, wind: { dir: 0, speed: 0 }, sunElev: 0,
    cam: { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1 }, anchors, surface, ground: habitats.ground, seaH: 0,
  };
  // всплески — капли общей системы частиц (источник fauna): [капель, разлёт м/с, вверх м/с] по событию и виду.
  // splash — прыжок рыбы, нырок чайки за рыбой, тюлень с камня; dive — нырок; land — птица села на воду;
  // lift — взлёт с воды; patter — шаг разбега по воде
  const SPLASH = {
    splash: { fish: [5, 0.6, 1.6], gull: [12, 1.2, 2.6], seal: [16, 1.4, 2.8] },
    dive: { cormorant: [5, 1, 2.2], seal: [10, 1.4, 2.8] },
    land: { gull: [8, 1.1, 1.5], cormorant: [10, 1.3, 1.7] },
    lift: { gull: [10, 1, 2], cormorant: [8, 1, 1.8] },
    patter: { gull: [3, 0.5, 1.2], cormorant: [3, 0.6, 1.3] },
  };
  function splashes() {
    const k = particles?.amount?.('fauna') ?? 0;
    if (!k) return;
    for (let i = 0; i < core.events.n; i++) {
      const e = core.events.list[i], s = SPLASH[e.type]?.[e.sp];
      if (!s) continue;
      const [n, spread, up] = s;
      for (let j = Math.round(n * k); j > 0; j--) {
        const a = Math.random() * 6.28, r = Math.random() * spread;
        particles.drop.emit(e.x, e.y + 0.05, e.z, Math.cos(a) * r, up * (0.6 + Math.random() * 0.6), Math.sin(a) * r,
          0.6 + Math.random() * 0.5, 0.03 + Math.random() * 0.05);
      }
    }
  }
  let lastX = NaN, lastZ = NaN, pendingShow = null, statT = 0;

  function update(dt, { boat, wind, env, camera }) {
    perchPoints.visible = settings.perches;
    if (!settings.enabled) { for (const m of meshes) if (m !== perchPoints) m.visible = false; stats.ms = 0; return; }
    // лодку перенесли (урок, «Вернуть лодку», спасение) — всё заново на новом месте
    if (Math.hypot(boat.x - lastX, boat.z - lastZ) > 60) core.reset();
    lastX = boat.x; lastZ = boat.z;
    const b = ctx.boat;
    b.x = boat.x; b.y = boat.y; b.z = boat.z; b.psi = boat.psi; b.u = boat.u; b.heel = boat.phi; b.capsized = !!boat.capsized;
    const lw = wind.at(boat.x, boat.z); // местный ветер у лодки (рельеф)
    ctx.wind.dir = lw.dir; ctx.wind.speed = lw.speed; ctx.seaH = waves.sigHeight;
    ctx.sunElev = Math.asin(THREE.MathUtils.clamp(env.sunDir.y, -1, 1));
    camera.getWorldDirection(fwd);
    Object.assign(ctx.cam, { x: camera.position.x, y: camera.position.y, z: camera.position.z, fx: fwd.x, fy: fwd.y, fz: fwd.z });
    anchors.set(boatMesh.group.matrixWorld.elements, 0);
    buoyGroups.forEach((g, n) => { g.updateMatrix(); anchors.set(g.matrix.elements, (n + 1) * 16); });
    core.density = settings.density;
    if (pendingShow && dt > 0) { core.update(1 / 60, ctx); core.show(pendingShow); pendingShow = null; }
    core.update(dt, ctx);
    if (dt > 0) {
      splashes();
      rings.count = core.count.ring; rings.visible = rings.count > 0;
      if (rings.count) { rings.instanceMatrix.needsUpdate = true; rings.geometry.attributes.aMark.needsUpdate = true; }
      for (const sp of SPECIES_ON) {
        const m = bySp[sp], n = core.count[sp];
        m.count = n; m.visible = n > 0;
        if (!n) continue;
        m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true;
        m.geometry.attributes.aPose.needsUpdate = true; m.geometry.attributes.aLook.needsUpdate = true;
      }
    }
    stats.ms += (core.stats.ms - stats.ms) * 0.05;
    statT -= dt;
    if (statT <= 0) {
      statT = 0.5;
      const boil = core.sim.schools.filter((q) => q.on && q.st === 'boil').length;
      stats.counts = `${SPECIES_ON.map((sp) => `${SPECIES[sp].name} ${core.count[sp]}`).join(', ')}, кипит ${boil} · ${stats.ms.toFixed(2)} мс`;
    }
  }

  return {
    meshes, settings, stats, update, habitats, core, densityMax: densityLimit(habitats, caps),
    // отладочная сцена у лодки — на следующем кадре (нужен контекст)
    show(kind = 'scene') { pendingShow = kind; },
    reset() { core.reset(); },
  };
}
