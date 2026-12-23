// GLSL export: MaterialParams in, a complete WebGL2 shader out.
//
// The fragment shader is GLSL ES 3.00 (`#version 300 es`, `in`/`out`,
// no gl_FragColor) and stands on its own: the material is baked in as
// constants, so it renders correctly with no uniforms set at all.
// Pass `{ uniforms: true }` and the same shader instead declares the
// MaterialUniforms set from core/types — that is the variant the
// Three.js exporter drives, so preview and export cannot drift apart.
//
// Palette note: params arrive dominant-first, but a ramp wants an
// order. The shader sorts its palette dark to light itself, so baked
// constants and uniforms fed from core's paramsToUniforms (which
// preserves the given order) render the same surface.

import { clampParams, paramsToUniforms, PATTERN_INDEX } from '../core/material';
import type { MaterialParams, MaterialUniforms, Pattern, RGB } from '../core/types';

export type { MaterialParams, MaterialUniforms, Pattern, RGB };
export { PATTERN_INDEX };

export const PATTERN_NAMES: Pattern[] = ['rust', 'concrete', 'ink', 'condensation', 'custom'];

/** Fixed palette array size in the shader; shorter palettes pad. */
export const MAX_PALETTE = 8;

const clamp = (v: number, lo: number, hi: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

const luminance = (c: RGB) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;

export function rgbToHex(c: RGB): string {
  const part = (v: number) =>
    Math.round(clamp(v, 0, 255))
      .toString(16)
      .padStart(2, '0');
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`;
}

/**
 * Params with every range pulled back to what the shader can use.
 * `palette` is sorted dark to light (ramp order), 1–8 entries.
 * `tilePeriod` is the lattice period the noise wraps at when tiling:
 * the scale snapped to an even integer, so every pattern — including
 * condensation's half-frequency streaks — wraps on the tile edge.
 */
export interface NormalizedParams extends MaterialParams {
  tilePeriod: number;
  patternIndex: number;
}

export function normalizeParams(params: Partial<MaterialParams> = {}): NormalizedParams {
  const clamped = clampParams(params);
  return {
    ...clamped,
    palette: [...clamped.palette].sort((a, b) => luminance(a) - luminance(b)),
    tilePeriod: Math.max(2, Math.round(clamped.scale / 2) * 2),
    patternIndex: PATTERN_INDEX[clamped.pattern],
  };
}

/** MaterialParams as the exact uniform set the shader declares. */
export function toMaterialUniforms(params: Partial<MaterialParams> = {}): MaterialUniforms {
  return paramsToUniforms(normalizeParams(params));
}

// GLSL float literal: always carry a decimal point.
const f = (v: number) => {
  const s = (Number.isFinite(v) ? v : 0).toFixed(4);
  return s.includes('.') ? s : `${s}.0`;
};

export interface GenerateGLSLOptions {
  /**
   * Declare the material as uniforms (MaterialUniforms) instead of
   * baking it in as constants. The Three.js exporter uses this;
   * standalone WebGL wants the baked default.
   */
  uniforms?: boolean;
}

/**
 * Complete fragment shader, GLSL ES 3.00.
 *
 * Expects `in vec2 vUv` from the vertex shader (see
 * generateVertexGLSL). Baked mode needs no uniforms; uniform mode
 * declares exactly the MaterialUniforms set. Roughness is declared
 * for parity with lit renderers but does not tint the flat export.
 */
export function generateGLSL(
  params: Partial<MaterialParams> = {},
  options: GenerateGLSLOptions = {},
): string {
  const p = normalizeParams(params);
  const u = toMaterialUniforms(p);
  const hexes = p.palette.map(rgbToHex).join('  ');

  const declarations = options.uniforms
    ? `uniform vec3 uPalette[${MAX_PALETTE}];
uniform int uPaletteCount;
uniform float uContrast;
uniform float uGrain;
uniform float uRoughness;
uniform float uScale;
uniform float uTile;
uniform float uSeed;
uniform int uPattern;`
    : `const vec3 uPalette[${MAX_PALETTE}] = vec3[${MAX_PALETTE}](
${u.uPalette.map((c, i) => `  vec3(${f(c[0])}, ${f(c[1])}, ${f(c[2])})${i < MAX_PALETTE - 1 ? ',' : ''}`).join('\n')}
);
const int uPaletteCount = ${u.uPaletteCount};
const float uContrast = ${f(u.uContrast)};
const float uGrain = ${f(u.uGrain)};
const float uRoughness = ${f(u.uRoughness)}; // for lit renderers; flat export ignores it
const float uScale = ${f(u.uScale)};
const float uTile = ${f(u.uTile)};
const float uSeed = ${f(u.uSeed)};
const int uPattern = ${u.uPattern};`;

  return `// Specimen — procedural material, ${p.pattern}.
// Palette (dark to light): ${hexes}
// contrast ${f(p.contrast)}  grain ${f(p.grain)}  roughness ${f(p.roughness)}
// scale ${f(p.scale)}  tile ${p.tile ? 'yes' : 'no'}  seed ${p.seed}
//
// WebGL2 / GLSL ES 3.00. Pair with a vertex shader passing vUv.
// ${
    options.uniforms
      ? 'Material arrives as uniforms; see MaterialUniforms in core/types.'
      : 'Material is baked in as constants; no uniforms to set.'
  }

#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

${declarations}

// Integer hash: same cell, same value, on every GPU. The seed is
// folded in here so one number re-rolls the whole surface.
float hash21(vec2 p) {
  ivec2 ip = ivec2(floor(p));
  uint n = uint(ip.x) * 374761393u + uint(ip.y) * 668265263u
         + uint(int(uSeed)) * 1442695041u;
  n = (n ^ (n >> 13u)) * 1274126177u;
  return float(n ^ (n >> 16u)) * (1.0 / 4294967295.0);
}

// Lattice coords wrap at the period when tiling, so the noise meets
// itself on the tile edge. A zero period means "do not wrap".
vec2 wrapCell(vec2 cell, vec2 period) {
  return period.x > 0.5 ? mod(cell, period) : cell;
}

float noise(vec2 p, vec2 period) {
  vec2 i = floor(p);
  vec2 fr = fract(p);
  vec2 s = fr * fr * (3.0 - 2.0 * fr);
  float a = hash21(wrapCell(i, period));
  float b = hash21(wrapCell(i + vec2(1.0, 0.0), period));
  float c = hash21(wrapCell(i + vec2(0.0, 1.0), period));
  float d = hash21(wrapCell(i + vec2(1.0, 1.0), period));
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}

float fbm(vec2 p, vec2 period) {
  float value = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    value += amp * noise(p, period);
    // Tiling forbids the usual rotation and 2.03 growth: frequencies
    // must stay integer multiples of the period or the wrap breaks.
    // An integer offset per octave is safe — the lattice wraps it.
    if (period.x > 0.5) {
      p = p * 2.0 + vec2(19.0, 7.0);
      period *= 2.0;
    } else {
      p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + 11.7;
    }
    amp *= 0.52;
  }
  return value;
}

// F1/F2 distances for bead-like patterns. Neighbour cells are hashed
// through the wrap but measured unwrapped, so beads crossing the
// tile edge stay whole.
vec2 voronoi(vec2 p, vec2 period) {
  vec2 ip = floor(p);
  vec2 fp = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 cell = wrapCell(ip + g, period);
      vec2 point = vec2(hash21(cell), hash21(cell + vec2(19.0, 7.0)));
      vec2 r = g + point - fp;
      float d = dot(r, r);
      if (d < f1) { f2 = f1; f1 = d; }
      else if (d < f2) { f2 = d; }
    }
  }
  return vec2(sqrt(f1), sqrt(f2));
}

vec3 paletteRamp(float t) {
  if (uPaletteCount <= 1) return uPalette[0];
  // Params arrive dominant-first; a ramp wants dark to light. Sort
  // the real entries here so every feeding path agrees. Padding
  // beyond uPaletteCount is left out of the sort on purpose.
  vec3 sorted[${MAX_PALETTE}];
  for (int i = 0; i < ${MAX_PALETTE}; i++) sorted[i] = uPalette[i];
  for (int i = 0; i < ${MAX_PALETTE - 1}; i++) {
    for (int j = 0; j < ${MAX_PALETTE - 1}; j++) {
      if (j + 1 >= uPaletteCount) break;
      float a = dot(sorted[j], vec3(0.2126, 0.7152, 0.0722));
      float b = dot(sorted[j + 1], vec3(0.2126, 0.7152, 0.0722));
      if (a > b) {
        vec3 tmp = sorted[j];
        sorted[j] = sorted[j + 1];
        sorted[j + 1] = tmp;
      }
    }
  }
  float x = clamp(t, 0.0, 1.0) * float(uPaletteCount - 1);
  for (int i = 0; i < ${MAX_PALETTE - 1}; i++) {
    if (i >= uPaletteCount - 1) break;
    if (x <= float(i + 1)) {
      return mix(sorted[i], sorted[i + 1], smoothstep(0.0, 1.0, x - float(i)));
    }
  }
  return sorted[uPaletteCount - 1];
}

// Where on the ramp this point of the surface sits, 0 dark to 1 pale.
float patternField(vec2 p, vec2 period) {
  // Warp the domain so blotches pool and bleed instead of sitting on
  // a grid. The warp field is itself periodic, so tiling survives it.
  vec2 warp = vec2(fbm(p, period), fbm(p + vec2(5.0, 1.0), period));
  float body = fbm(p + 1.9 * warp, period);

  // Ridged noise pinched hard: pits and hairline cracks.
  float ridge = 1.0 - abs(2.0 * fbm(p * 2.0 + warp, period * 2.0) - 1.0);
  float crack = smoothstep(0.90, 0.995, ridge);

  if (uPattern == 0) {
    // Rust: blooms spreading from dark, pitted centres.
    return body * 0.85 + warp.x * 0.30 - crack * 0.45;
  }
  if (uPattern == 1) {
    // Concrete: broad cloudy variation, cracks do the talking.
    float cloud = fbm(p * 0.5 + warp, period * 0.5);
    return cloud * 0.75 + body * 0.35 - crack * 0.55;
  }
  if (uPattern == 2) {
    // Ink: dark pigment feathering into a pale ground. The fine
    // detail term is what makes the edge bleed instead of clip.
    float detail = noise(p * 6.0, period * 6.0);
    float pigment = smoothstep(0.38, 0.72, body + (detail - 0.5) * 0.35 + warp.y * 0.2);
    return 1.0 - pigment;
  }
  if (uPattern == 3) {
    // Condensation: beads catch the light, streaks run between them.
    vec2 beads = voronoi(p * 2.0, period * 2.0);
    float bead = 1.0 - smoothstep(0.05, 0.55, beads.x);
    vec2 streakPeriod = period.x > 0.5 ? vec2(period.x * 3.0, period.y * 0.5) : vec2(0.0);
    float streak = noise(vec2(p.x * 3.0, p.y * 0.5), streakPeriod);
    return 0.45 + bead * 0.45 + (streak - 0.5) * 0.25 + (body - 0.5) * 0.2;
  }
  // Custom: the measured numbers, no named temperament.
  return body * 0.85 + warp.x * 0.30 - crack * 0.20;
}

void main() {
  // Tiling snaps the feature frequency to an even integer period:
  // every pattern, including half-frequency streaks, then wraps on
  // the tile edge whatever scale the slider landed on.
  float effScale = uTile > 0.5
    ? max(2.0, floor(uScale * 0.5 + 0.5) * 2.0)
    : uScale;
  vec2 period = uTile > 0.5 ? vec2(effScale) : vec2(0.0);
  // Seed offset kept small: a huge one would eat float precision
  // in fract() long before it made the surface more random. The
  // hash still sees the full seed.
  vec2 p = vUv * effScale + vec2(mod(uSeed, 97.0) * 0.37, mod(uSeed, 89.0) * 0.73);

  float t = patternField(p, period);
  t = clamp((t - 0.5) * (0.6 + uContrast * 1.6) + 0.5, 0.0, 1.0);

  vec3 colour = paletteRamp(t);

  // Speckle at a fixed fine scale, like grain in the photograph.
  // The cell count is an integer when tiling so speckle wraps too.
  float grainCells = uTile > 0.5 ? floor(effScale * 36.0 + 0.5) : effScale * 36.0;
  vec2 grainCell = floor(vUv * grainCells);
  if (uTile > 0.5) grainCell = mod(grainCell, grainCells);
  colour += (hash21(grainCell) - 0.5) * uGrain * 0.32;

  fragColor = vec4(clamp(colour, 0.0, 1.0), 1.0);
}
`;
}

/**
 * Matching vertex shader, GLSL ES 3.00. Full-screen quad or any mesh
 * with position + uv attributes; modelView/projection do the rest.
 */
export function generateVertexGLSL(): string {
  return `// Specimen — vertex shader. Passes uv through as vUv.
#version 300 es
precision highp float;

layout(location = 0) in vec3 position;
layout(location = 1) in vec2 uv;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;

out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
}
