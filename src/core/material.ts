import type {
  MaterialParams,
  MaterialUniforms,
  Pattern,
  PresetPattern,
  RGB,
  SpecimenAnalysis,
  Vec3,
} from './types';

/** Exporters declare a fixed-size palette array; this is its size. */
export const MAX_PALETTE_COLORS = 8;

const PATTERNS: readonly Pattern[] = ['rust', 'concrete', 'ink', 'condensation', 'custom'];

/** Pattern as a shader-friendly number. Custom is last, not first, so a
 * zero-initialised uniform still means a real pattern. */
export const PATTERN_INDEX: Record<Pattern, number> = {
  rust: 0,
  concrete: 1,
  ink: 2,
  condensation: 3,
  custom: 4,
};

/** What clampParams falls back to, field by field. A mid-grey wash:
 * visible, inoffensive, obviously not your photograph. */
export const DEFAULT_PARAMS: MaterialParams = {
  palette: [
    { r: 112, g: 108, b: 102 },
    { r: 156, g: 150, b: 140 },
    { r: 72, g: 68, b: 64 },
  ],
  contrast: 0.5,
  grain: 0.35,
  roughness: 0.85,
  scale: 4,
  tile: true,
  seed: 1,
  pattern: 'custom',
};

/**
 * Built-in temperaments, one per named pattern. Palettes are ground
 * first, like a measured one. Treat these as read-only — copy before
 * editing (`clampParams(PRESETS.rust)` hands back a fresh material).
 */
export const PRESETS: Record<PresetPattern, MaterialParams> = {
  rust: {
    // Pits, the orange-brown ground, fresh bloom, surviving paint, glint.
    palette: [
      { r: 127, g: 65, b: 34 },
      { r: 46, g: 28, b: 18 },
      { r: 196, g: 120, b: 64 },
      { r: 168, g: 150, b: 128 },
      { r: 216, g: 201, b: 184 },
    ],
    contrast: 0.62,
    grain: 0.58,
    roughness: 0.92,
    scale: 5,
    tile: true,
    seed: 4177,
    pattern: 'rust',
  },
  concrete: {
    palette: [
      { r: 154, g: 154, b: 146 },
      { r: 110, g: 110, b: 104 },
      { r: 58, g: 58, b: 56 },
      { r: 196, g: 194, b: 184 },
      { r: 227, g: 225, b: 216 },
    ],
    contrast: 0.45,
    grain: 0.38,
    roughness: 0.95,
    scale: 3.5,
    tile: true,
    seed: 9021,
    pattern: 'concrete',
  },
  ink: {
    // Cheap paper first — the ink is the accent, however loud it is.
    palette: [
      { r: 236, g: 229, b: 212 },
      { r: 216, g: 205, b: 178 },
      { r: 107, g: 98, b: 80 },
      { r: 35, g: 32, b: 28 },
      { r: 69, g: 64, b: 58 },
    ],
    contrast: 0.78,
    grain: 0.46,
    roughness: 0.65,
    scale: 6,
    tile: true,
    seed: 1337,
    pattern: 'ink',
  },
  condensation: {
    palette: [
      { r: 185, g: 205, b: 210 },
      { r: 143, g: 165, b: 173 },
      { r: 220, g: 235, b: 238 },
      { r: 244, g: 251, b: 252 },
      { r: 95, g: 118, b: 126 },
    ],
    contrast: 0.28,
    grain: 0.22,
    roughness: 0.18,
    scale: 7,
    tile: true,
    seed: 2718,
    pattern: 'condensation',
  },
};

const finiteOr = (value: number | undefined, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const clamp01 = (value: number): number => clamp(value, 0, 1);

function cleanPalette(palette: readonly RGB[] | undefined): RGB[] {
  if (!Array.isArray(palette)) return [];
  const cleaned: RGB[] = [];
  for (const colour of palette) {
    if (!colour || typeof colour !== 'object') continue;
    const { r, g, b } = colour;
    if (![r, g, b].every((channel) => Number.isFinite(channel))) continue;
    cleaned.push({
      r: Math.round(clamp(r, 0, 255)),
      g: Math.round(clamp(g, 0, 255)),
      b: Math.round(clamp(b, 0, 255)),
    });
    if (cleaned.length === MAX_PALETTE_COLORS) break;
  }
  return cleaned;
}

function cleanSeed(seed: number | undefined): number {
  const value = Math.floor(finiteOr(seed, DEFAULT_PARAMS.seed));
  // Wrap rather than clamp: seed -1 and seed 2147483646 are different
  // surfaces, and both should stay reachable. The modulus keeps the
  // value exactly representable in a GLSL float's integer range.
  const modulus = 2_147_483_647;
  return ((value % modulus) + modulus) % modulus;
}

/**
 * Pull a material back inside the ranges the shader understands.
 * Accepts a partial material — missing or invalid fields fall back to
 * DEFAULT_PARAMS — and always returns a fresh object, so the result is
 * safe to edit even when the input was a preset.
 */
export function clampParams(params: Partial<MaterialParams> = {}): MaterialParams {
  const palette = cleanPalette(params.palette);
  return {
    palette: palette.length > 0 ? palette : cleanPalette(DEFAULT_PARAMS.palette),
    contrast: clamp01(finiteOr(params.contrast, DEFAULT_PARAMS.contrast)),
    grain: clamp01(finiteOr(params.grain, DEFAULT_PARAMS.grain)),
    roughness: clamp01(finiteOr(params.roughness, DEFAULT_PARAMS.roughness)),
    scale: clamp(finiteOr(params.scale, DEFAULT_PARAMS.scale), 0.1, 64),
    tile: typeof params.tile === 'boolean' ? params.tile : DEFAULT_PARAMS.tile,
    seed: cleanSeed(params.seed),
    pattern:
      params.pattern !== undefined && PATTERNS.includes(params.pattern)
        ? params.pattern
        : DEFAULT_PARAMS.pattern,
  };
}

/** Same photo, same seed: hash the palette and the measured numbers. */
function seedFromAnalysis(analysis: SpecimenAnalysis, palette: RGB[]): number {
  let hash = 2166136261;
  const mix = (value: number): void => {
    hash ^= value & 0xff;
    hash = Math.imul(hash, 16777619);
  };
  for (const { r, g, b } of palette) {
    mix(r);
    mix(g);
    mix(b);
  }
  for (const measured of [
    analysis.meanLuminance,
    analysis.contrast,
    analysis.grainEnergy,
    analysis.edgeDensity,
  ]) {
    mix(Math.round(clamp01(finiteOr(measured, 0)) * 255));
  }
  return cleanSeed(hash >>> 0);
}

/**
 * Turn a measured surface into an editable material.
 *
 * Without a pattern the material is `custom`: the photo's own palette
 * and temperament, translated field by field. Naming a pattern keeps
 * the photo's colours but nudges the temperament toward that preset —
 * rust behaviour in your gate's exact oranges. If the analysis somehow
 * has no palette, the preset's colours stand in.
 */
export function createMaterial(
  analysis: SpecimenAnalysis,
  pattern: Pattern = 'custom',
): MaterialParams {
  const preset = pattern === 'custom' ? undefined : PRESETS[pattern];
  const measuredPalette = cleanPalette(analysis.palette);
  const palette = measuredPalette.length > 0 ? measuredPalette : (preset?.palette ?? []);

  const contrast = clamp01(finiteOr(analysis.contrast, DEFAULT_PARAMS.contrast));
  const grain = clamp01(finiteOr(analysis.grainEnergy, DEFAULT_PARAMS.grain));
  const edgeDensity = clamp01(finiteOr(analysis.edgeDensity, 0));
  // Busier surfaces are finer surfaces: grain and edges push the
  // feature size down (scale up) before anyone touches a slider.
  const scale = 2 + grain * 4 + edgeDensity * 8;
  const roughness = clamp01(0.35 + grain * 0.5 + edgeDensity * 0.25);

  // Measured numbers lead, the preset leans. A photo of pale, flat rust
  // should stay pale and flat, just arranged like rust.
  const lean = (measured: number, presetValue: number | undefined): number =>
    presetValue === undefined ? measured : measured * 0.55 + presetValue * 0.45;

  return clampParams({
    palette,
    contrast: lean(contrast, preset?.contrast),
    grain: lean(grain, preset?.grain),
    roughness: lean(roughness, preset?.roughness),
    scale: lean(scale, preset?.scale),
    tile: true,
    seed:
      measuredPalette.length > 0
        ? seedFromAnalysis(analysis, measuredPalette)
        : (preset?.seed ?? DEFAULT_PARAMS.seed),
    pattern,
  });
}

/**
 * Translate a material into shader uniforms. The palette is normalised
 * and padded to MAX_PALETTE_COLORS by repeating its last colour, so a
 * shader can declare `uniform vec3 uPalette[8]` and never read garbage.
 */
export function paramsToUniforms(params: Partial<MaterialParams>): MaterialUniforms {
  const material = clampParams(params);
  const last = material.palette[material.palette.length - 1] ?? DEFAULT_PARAMS.palette[0]!;
  const uPalette: Vec3[] = Array.from({ length: MAX_PALETTE_COLORS }, (_, i) => {
    const { r, g, b } = material.palette[i] ?? last;
    return [r / 255, g / 255, b / 255] as const;
  });
  return {
    uPalette,
    uPaletteCount: material.palette.length,
    uContrast: material.contrast,
    uGrain: material.grain,
    uRoughness: material.roughness,
    uScale: material.scale,
    uTile: material.tile ? 1 : 0,
    uSeed: material.seed,
    uPattern: PATTERN_INDEX[material.pattern],
  };
}
