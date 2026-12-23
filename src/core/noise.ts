// Deterministic value noise and fbm.
//
// The hash is integer-only (Math.imul avalanching), so results are
// bit-identical across browsers and Node — a specimen baked today
// bakes the same next year. No Math.random anywhere.
//
// Tileable variants wrap the lattice modulo an integer period, so
// noise(0, y) === noise(period, y) exactly, not approximately. That
// is what lets baked maps repeat without a seam.

export interface FbmOptions {
  seed?: number;
  octaves?: number;
  /** Frequency multiplier per octave. Default 2. */
  lacunarity?: number;
  /** Amplitude multiplier per octave. Default 0.5. */
  gain?: number;
}

const seedWord = (seed: number): number => (Number.isFinite(seed) ? Math.floor(seed) | 0 : 0);

/**
 * Hash an integer lattice point to [0, 1). Coordinates are floored,
 * so hash(2.7, 3.1) is hash(2, 3) — pass lattice points, not
 * continuous positions, unless that is what you mean.
 */
export function hash(x: number, y: number, seed = 0): number {
  let h =
    Math.imul(Math.floor(x) | 0, 0x27d4eb2d) ^
    Math.imul(Math.floor(y) | 0, 0x165667b1) ^
    Math.imul(seedWord(seed), 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Seeded PRNG (mulberry32) returning values in [0, 1). */
export function createRng(seed = 1): () => number {
  let state = seedWord(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Quintic fade: zero first and second derivative at lattice points,
// so octaves stack without visible grid creases.
const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Smooth value noise at a continuous position, roughly [0, 1]. */
export function valueNoise(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = fade(x - xi);
  const v = fade(y - yi);
  return lerp(
    lerp(hash(xi, yi, seed), hash(xi + 1, yi, seed), u),
    lerp(hash(xi, yi + 1, seed), hash(xi + 1, yi + 1, seed), u),
    v,
  );
}

const wrap = (n: number, period: number): number => ((n % period) + period) % period;

/**
 * Value noise that repeats every `period` lattice cells in both
 * axes. Coordinates are in lattice units: sample x in [0, period)
 * across one tile and the edges meet exactly.
 */
export function valueNoiseTileable(x: number, y: number, period: number, seed = 0): number {
  const p = Math.max(1, Math.round(period));
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = fade(x - xi);
  const v = fade(y - yi);
  const x0 = wrap(xi, p);
  const x1 = wrap(xi + 1, p);
  const y0 = wrap(yi, p);
  const y1 = wrap(yi + 1, p);
  return lerp(
    lerp(hash(x0, y0, seed), hash(x1, y0, seed), u),
    lerp(hash(x0, y1, seed), hash(x1, y1, seed), u),
    v,
  );
}

// Parse the (seed, octaves) / options-object overloads into plain
// locals. This runs per pixel in the baker, so no object churn.
function readOptions(
  seedOrOptions: number | FbmOptions | undefined,
  octaves: number | undefined,
): [seed: number, octaves: number, lacunarity: number, gain: number] {
  if (typeof seedOrOptions === 'object') {
    return [
      seedOrOptions.seed ?? 0,
      Math.max(1, Math.min(12, Math.floor(seedOrOptions.octaves ?? 5))),
      seedOrOptions.lacunarity ?? 2,
      seedOrOptions.gain ?? 0.5,
    ];
  }
  return [seedOrOptions ?? 0, Math.max(1, Math.min(12, Math.floor(octaves ?? 5))), 2, 0.5];
}

/**
 * Fractal Brownian motion: octaves of value noise, amplitude
 * normalised so the result stays in [0, 1] with mean near 0.5.
 * Each octave gets a decorrelated seed offset so layers don't
 * reinforce the same lattice bumps.
 */
export function fbm(x: number, y: number, options?: FbmOptions): number;
export function fbm(x: number, y: number, seed?: number, octaves?: number): number;
export function fbm(
  x: number,
  y: number,
  seedOrOptions?: number | FbmOptions,
  octaves?: number,
): number {
  const [seed, count, lacunarity, gain] = readOptions(seedOrOptions, octaves);
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let octave = 0; octave < count; octave++) {
    sum += amplitude * valueNoise(fx, fy, seed + octave * 101);
    norm += amplitude;
    fx *= lacunarity;
    fy *= lacunarity;
    amplitude *= gain;
  }
  return sum / norm;
}

/**
 * Tileable fbm. Coordinates are in lattice units across one tile
 * (x in [0, period) spans the tile) and the result repeats exactly
 * at the period in both axes, for any lacunarity: each octave's
 * period is rounded to an integer and its sampling frequency
 * adjusted to match, so the effective lacunarity is quantised to
 * the nearest tileable value rather than breaking the seam.
 */
export function fbmTileable(x: number, y: number, period: number, options?: FbmOptions): number;
export function fbmTileable(
  x: number,
  y: number,
  period: number,
  seed?: number,
  octaves?: number,
): number;
export function fbmTileable(
  x: number,
  y: number,
  period: number,
  seedOrOptions?: number | FbmOptions,
  octaves?: number,
): number {
  const [seed, count, lacunarity, gain] = readOptions(seedOrOptions, octaves);
  const basePeriod = Math.max(1, Math.round(period));
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let frequency = 1;
  for (let octave = 0; octave < count; octave++) {
    const octavePeriod = Math.max(1, Math.round(basePeriod * frequency));
    // Sample so one tile spans exactly octavePeriod lattice cells.
    const scale = octavePeriod / basePeriod;
    sum += amplitude * valueNoiseTileable(x * scale, y * scale, octavePeriod, seed + octave * 101);
    norm += amplitude;
    frequency *= lacunarity;
    amplitude *= gain;
  }
  return sum / norm;
}

/**
 * Ridged fbm: each octave folded at its midpoint, giving sharp
 * crests where the noise crosses 0.5. Reads as cracks, veins and
 * pitted edges once thresholded. Result in [0, 1].
 */
export function ridgedFbm(x: number, y: number, seed = 0, octaves = 4): number {
  const count = Math.max(1, Math.min(12, Math.floor(octaves)));
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let octave = 0; octave < count; octave++) {
    const n = valueNoise(fx, fy, seed + octave * 101);
    sum += amplitude * (1 - Math.abs(2 * n - 1));
    norm += amplitude;
    fx *= 2;
    fy *= 2;
    amplitude *= 0.5;
  }
  return sum / norm;
}

/** Tileable ridged fbm; same period convention as fbmTileable. */
export function ridgedFbmTileable(
  x: number,
  y: number,
  period: number,
  seed = 0,
  octaves = 4,
): number {
  const count = Math.max(1, Math.min(12, Math.floor(octaves)));
  const basePeriod = Math.max(1, Math.round(period));
  let sum = 0;
  let amplitude = 1;
  let norm = 0;
  let frequency = 1;
  for (let octave = 0; octave < count; octave++) {
    const octavePeriod = Math.max(1, Math.round(basePeriod * frequency));
    const scale = octavePeriod / basePeriod;
    const n = valueNoiseTileable(x * scale, y * scale, octavePeriod, seed + octave * 101);
    sum += amplitude * (1 - Math.abs(2 * n - 1));
    norm += amplitude;
    frequency *= 2;
    amplitude *= 0.5;
  }
  return sum / norm;
}
