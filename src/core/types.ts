/**
 * The contract every part of Specimen speaks.
 *
 * A photograph is read once into a {@link SpecimenAnalysis} — what the
 * surface was like, in numbers. That reading is turned into
 * {@link MaterialParams} — the editable material. Exporters (GLSL,
 * Three.js, Blender) only ever consume MaterialParams, never pixels, so
 * a material can be saved, hand-edited, and re-exported without the
 * photo it came from.
 */

/** One colour. Channels are integers, 0–255. */
export interface RGB {
  r: number;
  g: number;
  b: number;
}

/** A palette colour with its share of the sampled pixels, 0–1. */
export interface WeightedRGB extends RGB {
  weight: number;
}

/**
 * How the shader arranges the palette.
 *
 * - `rust` — blooming patches that pit and spread from dark centres.
 * - `concrete` — broad cloudy variation with hairline cracks.
 * - `ink` — dark pigment feathering into a pale ground.
 * - `condensation` — soft beads and streaks over a washed-out ground.
 * - `custom` — no named behaviour; the measured numbers speak for
 *   themselves. This is what a photo becomes by default.
 */
export type Pattern = 'rust' | 'concrete' | 'ink' | 'condensation' | 'custom';

/** Patterns with a built-in temperament (see PRESETS in material.ts). */
export type PresetPattern = Exclude<Pattern, 'custom'>;

/**
 * An editable procedural material. Small enough to print on an index
 * card, which is the point — every field is meant to be tweaked by hand.
 *
 * `clampParams` in material.ts is the authority on ranges: anything
 * outside them, non-finite, or missing is pulled back to something the
 * shader can use.
 */
export interface MaterialParams {
  /**
   * The colours that are actually there, dominant (ground) first,
   * accents after. 1–8 entries; exporters pad shorter palettes.
   */
  palette: RGB[];
  /** How hard the colours separate. 0 = one flat wash, 1 = graphic. */
  contrast: number;
  /** Fine surface noise. 0 = cast smooth, 1 = sandpaper. */
  grain: number;
  /**
   * How matte the surface is, for renderers that light it (Three.js,
   * Blender). 0 = wet glass, 1 = chalk. The flat GLSL export ignores it.
   */
  roughness: number;
  /**
   * Feature size, as repetitions across the tile. Low values: big slow
   * blooms, like a hull. High values: fine pitting, like a nail head.
   * Range 0.1–64.
   */
  scale: number;
  /** Wrap the noise so the material tiles seamlessly. */
  tile: boolean;
  /**
   * Which arrangement of the noise this specimen gets. Same seed, same
   * surface, forever. Non-negative integer.
   */
  seed: number;
  pattern: Pattern;
}

/**
 * What a photograph measured. Produced by the analysis pass, consumed by
 * `createMaterial`. All ratios are 0–1 unless noted.
 */
export interface SpecimenAnalysis {
  /**
   * Dominant colours, ground first — same convention as
   * MaterialParams — each with its share of the frame as `weight`.
   */
  palette: WeightedRGB[];
  /** Average luminance of the frame. 0 = black, 1 = white. */
  meanLuminance: number;
  /**
   * Spread of luminance around the mean. Cracked concrete in hard sun
   * scores high; condensation in flat morning light scores low.
   */
  contrast: number;
  /**
   * How much neighbouring pixels jump around. Photocopier speckle and
   * sandpaper score high; fresh paint barely registers.
   */
  grainEnergy: number;
  /** Share of the frame that is an edge — cracks, drips, letterforms. */
  edgeDensity: number;
  /**
   * Hue of the dominant colour, in degrees, 0–360. Achromatic surfaces
   * (greys, near-black, near-white) report 0 rather than a meaningless
   * angle.
   */
  dominantHue: number;
}

/** A normalised colour or direction: three numbers, nominally 0–1. */
export type Vec3 = readonly [number, number, number];

/**
 * MaterialParams translated for a shader. This is the exact set of
 * uniforms the GLSL export declares and the Three.js material sets, so
 * the preview and the export cannot drift apart.
 */
export interface MaterialUniforms {
  /**
   * Palette normalised to 0–1, always padded to 8 entries by repeating
   * the last colour, so shaders can declare a fixed-size array.
   */
  uPalette: Vec3[];
  /** How many of the 8 palette entries are real (1–8). */
  uPaletteCount: number;
  uContrast: number;
  uGrain: number;
  uRoughness: number;
  uScale: number;
  /** 1 when the material tiles seamlessly, 0 when it does not. */
  uTile: 0 | 1;
  uSeed: number;
  /** Pattern as a number for shader branching; see PATTERN_INDEX. */
  uPattern: number;
}
