# Вода на мобилках: лимит фрагментных униформ

## Проблема
Лог с Android (Adreno 642L): `FRAGMENT shader uniforms count exceeds MAX_FRAGMENT_UNIFORM_VECTORS(256)` —
шейдер воды не собирался, мягкая деградация включала простую заливку (`water.degrade()`).

Каждый элемент массива униформ занимает целый vec4-слот. Во фрагментном шейдере ближней воды:
- волны — 5 массивов по MAX_COMP = 32 (`uWaveDir`, `uWaveA`, `uWaveK`, `uWavePhase`, `uWaveQ`) = 160 слотов;
- кильватер — `uWakeA`/`uWakeB` по 64 vec4, `uWakeCap` 8, `uWakeG` 8, `uWakeIn` 13 = 157 слотов;
- плюс встроенные униформы three.js и прочие эффекты. Итого ≈ 400 при лимите 256
  (на десктопе лимит 1024–4096, поэтому не всплывало).

## План
1. Волны упаковать: `uWave[i]` = (dir.x, dir.z, k, phase), `uWaveAQ[i]` = (amp, q) — 64 слота вместо 160.
2. Массивы кильватера — в float-текстуру `uWakeTex` (RGBA32F, 64×5, `texelFetch`), строка на массив.
