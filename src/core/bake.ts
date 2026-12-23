// Baking a specimen to texture maps on the CPU.
//
// The same recipe as the exported shader — domain-warped fbm walked
// along the palette ramp, ridged noise pinched into cracks, fine
// speckle for grain — rasterised into albedo, roughness and normal
// maps for tools that want pixels instead of GLSL (Blender, Unity,
// a PNG tile). With tileable on (the default) every layer wraps:
// the warp field is periodic, so warping by it keeps the body
// periodic too, and the normal gradient wraps at the edges. The
// maps repeat without a seam at any size.

import { clamp01, luminance } from './color';
import { fbm, fbmTileable, hash } from './noise';
import type { MaterialParams, RGB } from './types';

/**
 * A MaterialParams, all optional, plus bake-only extras. Defaults
 * match DEFAULT_PARAMS in material.ts, so bakeMaps() with no
 * arguments and bakeMaps(clampParams()) agree on temperament.
 * An analyzeImage result also fits: grainEnergy stands in for
 * grain when grain itself is not given.
 */
export interface BakeParams extends Partial<Omit<MaterialParams, 'palette'>> {
  palette?: readonly RGB[];
  /** As measured by analyzeImage; used when grain is not given. */
  grainEnergy?: number;
  /** Crack/pit strength, 0-1. Default derived from grain/pattern. */
  crack?: number;
  /** Normal relief strength; 1 is a sensible material, 0 is flat.
   * Resolution-independent: the same value reads the same at
   * 256px and 1024px. Default 1. */
  normalStrength?: number;
  /** Alias for MaterialParams.tile. */
  tileable?: boolean;
}

export interface BakedMaps {
  /** RGBA, size*size*4, alpha 255. */
  albedo: Uint8ClampedArray;
  /** RGBA greyscale: white is fully rough. Alpha 255. */
  roughness: Uint8ClampedArray;
  /** RGBA tangent-space normal, OpenGL convention (green up). */
  normal: Uint8ClampedArray;
}

const DEFAULT_PALETTE: RGB[] = [
  { r: 46, g: 29, b: 22 },
  { r: 107, g: 58, b: 38 },
  { r: 176, g: 106, b: 53 },
  { r: 201, g: 123, b: 63 },
  { r: 216, g: 199, b: 178 },
];

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

type Layer = (x: number, y: number) => number;

interface OctaveGrid {
  values: Float32Array;
  period: number;
  /** Sample coordinate multiplier: period / tile scale. */
  factor: number;
  amplitude: number;
}

// Quintic fade, matching valueNoiseTileable in noise.ts.
const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/**
 * A tileable fbm layer with its lattice hashes precomputed into
 * grids. Identical maths to fbmTileable — same hash, fade, octave
 * seeds and normalisation — but a bake samples each lattice point
 * thousands of times, so hashing it once and looking it up is the
 * difference between seconds and a blink at 512px.
 */
function gridLayer(
  scale: number,
  frequency: number,
  layerSeed: number,
  octaves: number,
  offsetX: number,
  offsetY: number,
): Layer {
  const grids: OctaveGrid[] = [];
  let norm = 0;
  let amplitude = 1;
  let octaveFrequency = 1;
  for (let octave = 0; octave < octaves; octave++) {
    const period = Math.max(1, Math.round(scale * frequency * octaveFrequency));
    const values = new Float32Array(period * period);
    for (let j = 0; j < period; j++) {
      for (let i = 0; i < period; i++) {
        values[j * period + i] = hash(i, j, layerSeed + octave * 101);
      }
    }
    grids.push({ values, period, factor: period / scale, amplitude });
    norm += amplitude;
    octaveFrequency *= 2;
    amplitude *= 0.5;
  }
  return (x, y) => {
    let sum = 0;
    for (const grid of grids) {
      const sx = (x + offsetX) * grid.factor;
      const sy = (y + offsetY) * grid.factor;
      const xi = Math.floor(sx);
      const yi = Math.floor(sy);
      const u = fade(sx - xi);
      const v = fade(sy - yi);
      const p = grid.period;
      const x0 = ((xi % p) + p) % p;
      const x1 = x0 + 1 === p ? 0 : x0 + 1;
      const y0 = ((yi % p) + p) % p;
      const y1 = y0 + 1 === p ? 0 : y0 + 1;
      const top =
        (grid.values[y0 * p + x0] as number) * (1 - u) + (grid.values[y0 * p + x1] as number) * u;
      const bottom =
        (grid.values[y1 * p + x0] as number) * (1 - u) + (grid.values[y1 * p + x1] as number) * u;
      sum += grid.amplitude * (top * (1 - v) + bottom * v);
    }
    return sum / norm;
  };
}

/**
 * Bake albedo/roughness/normal maps. `size` is the edge length in
 * pixels (square maps), or { width, height } for a rectangle; a
 * rectangle still tiles, with features stretched to fit. Scale is
 * rounded to whole periods when tiling, since a fractional period
 * cannot meet itself at the seam. Accepts MaterialParams or an
 * analyzeImage result directly.
 */
export function bakeMaps(
  params: BakeParams = {},
  size: number | { width: number; height: number } = 256,
): BakedMaps {
  const width = typeof size === 'number' ? size : size.width;
  const height = typeof size === 'number' ? size : size.height;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 4096 ||
    height > 4096
  ) {
    throw new RangeError(`bad bake size: ${width}x${height}`);
  }

  const palette = params.palette && params.palette.length > 0 ? params.palette : DEFAULT_PALETTE;
  const tileable = params.tileable ?? params.tile ?? true;
  const rawScale = Math.max(0.1, params.scale ?? 4);
  const scale = tileable ? Math.max(1, Math.round(rawScale)) : rawScale;
  const grain = clamp01(params.grain ?? params.grainEnergy ?? 0.35);
  const contrast = clamp01(params.contrast ?? 0.5);
  const patternCrack =
    params.pattern === 'condensation'
      ? 0.1
      : params.pattern === 'ink' || params.pattern === 'concrete'
        ? 0.55
        : 0.35;
  const crackAmount = clamp01(params.crack ?? patternCrack + grain * 0.55);
  const roughnessBase = clamp01(params.roughness ?? 0.85);
  const normalStrength = Math.max(0, params.normalStrength ?? 1);
  const seed = Number.isFinite(params.seed) ? Math.floor(params.seed as number) : 1;

  // Coordinates are in lattice units: x spans [0, scale) across the
  // tile, so a layer sampled at frequency f uses period scale*f and
  // wraps exactly. Integer frequency steps keep that exact. When
  // tiling, layers use precomputed lattice grids — unless the bake
  // is so small (or the scale so large) that building grids would
  // cost more than hashing per pixel.
  const gridCells = scale * scale * (1 + 4 + 16) * 3 + scale * scale * 64 * (1 + 4);
  const useGrids = tileable && gridCells < width * height * 16;
  const layer = (
    frequency: number,
    layerSeed: number,
    octaves: number,
    offsetX = 0,
    offsetY = 0,
  ): Layer => {
    if (useGrids) {
      return gridLayer(scale, frequency, layerSeed, octaves, offsetX, offsetY);
    }
    return (x, y) =>
      tileable
        ? fbmTileable(
            (x + offsetX) * frequency,
            (y + offsetY) * frequency,
            scale * frequency,
            layerSeed,
            octaves,
          )
        : fbm((x + offsetX) * frequency, (y + offsetY) * frequency, layerSeed, octaves);
  };
  const warpXLayer = layer(1, seed + 11, 3, 5.2, 1.3);
  const warpYLayer = layer(1, seed + 23, 3, 1.7, 8.4);
  const bodyLayer = layer(1, seed, 4);
  const ridgeLayer = layer(2, seed + 37, 3);
  const fineLayer = layer(8, seed + 53, 2);

  // Palette as a dark-to-light ramp, sorted once — paletteRamp in
  // color.ts does the same walk for one-off colours.
  const stops = [...palette].sort((a, b) => luminance(a) - luminance(b));
  const stopR = stops.map((c) => c.r);
  const stopG = stops.map((c) => c.g);
  const stopB = stops.map((c) => c.b);

  const albedo = new Uint8ClampedArray(width * height * 4);
  const roughness = new Uint8ClampedArray(width * height * 4);
  const heightField = new Float32Array(width * height);

  for (let py = 0; py < height; py++) {
    const y = (py / height) * scale;
    for (let px = 0; px < width; px++) {
      const x = (px / width) * scale;
      const i = py * width + px;
      const o = i * 4;

      // Domain warp so blotches pool and bleed instead of sitting
      // on a grid. Centred on zero so the body stays in range.
      const warpX = warpXLayer(x, y) - 0.5;
      const warpY = warpYLayer(x, y) - 0.5;
      const body = bodyLayer(x + warpX * 2.2, y + warpY * 2.2);

      // Ridged noise pinched hard gives pits and hairline cracks.
      const ridgeSource = ridgeLayer(x + warpX, y + warpY);
      const ridge = 1 - Math.abs(2 * ridgeSource - 1);
      const crack = smoothstep(0.88, 0.99, ridge) * crackAmount;

      // Fine clumped grain plus per-pixel speckle.
      const fine = fineLayer(x, y);
      const speckle = hash(px, py, seed + 71);

      let t = body * 0.85 + (warpX + 0.5) * 0.3;
      t = clamp01((t - 0.52) * (0.7 + contrast * 1.3) + 0.5);
      t = clamp01(t * (1 - crack * 0.55) + (fine - 0.5) * grain * 0.18);

      const shade = 1 - crack * 0.45 + (speckle - 0.5) * grain * 0.35 + (fine - 0.5) * grain * 0.2;
      if (stops.length === 1) {
        albedo[o] = (stopR[0] as number) * shade;
        albedo[o + 1] = (stopG[0] as number) * shade;
        albedo[o + 2] = (stopB[0] as number) * shade;
      } else {
        const scaled = t * (stops.length - 1);
        const stop = Math.min(stops.length - 2, Math.floor(scaled));
        const frac = scaled - stop;
        const k = frac * frac * (3 - 2 * frac);
        albedo[o] =
          ((stopR[stop] as number) + ((stopR[stop + 1] as number) - (stopR[stop] as number)) * k) *
          shade;
        albedo[o + 1] =
          ((stopG[stop] as number) + ((stopG[stop + 1] as number) - (stopG[stop] as number)) * k) *
          shade;
        albedo[o + 2] =
          ((stopB[stop] as number) + ((stopB[stop + 1] as number) - (stopB[stop] as number)) * k) *
          shade;
      }
      albedo[o + 3] = 255;

      // Dark pits and cracks catch on a fingertip; pale high spots
      // are where handling has polished the surface.
      const rough = clamp01(
        roughnessBase + (0.5 - t) * 0.25 + crack * 0.2 + (fine - 0.5) * grain * 0.3,
      );
      const roughByte = rough * 255;
      roughness[o] = roughByte;
      roughness[o + 1] = roughByte;
      roughness[o + 2] = roughByte;
      roughness[o + 3] = 255;

      heightField[i] =
        t * 0.75 + fine * 0.25 * (0.3 + grain) - crack * 0.35 + (speckle - 0.5) * grain * 0.06;
    }
  }

  // Normal from the height gradient, central differences. The
  // strength is scaled by pixels-per-period so relief reads the
  // same at any bake size. Green-up (OpenGL): the tangent-space Y
  // axis points up the image, against the row direction, hence
  // +dh/dy where y is the row index.
  const normal = new Uint8ClampedArray(width * height * 4);
  const relief = normalStrength * (width / scale) * 0.35;
  for (let py = 0; py < height; py++) {
    const rowUp = (tileable ? (py + height - 1) % height : Math.max(0, py - 1)) * width;
    const row = py * width;
    const rowDown = (tileable ? (py + 1) % height : Math.min(height - 1, py + 1)) * width;
    for (let px = 0; px < width; px++) {
      const o = (row + px) * 4;
      const left = tileable ? (px + width - 1) % width : Math.max(0, px - 1);
      const right = tileable ? (px + 1) % width : Math.min(width - 1, px + 1);
      const dhdx = ((heightField[row + right] as number) - (heightField[row + left] as number)) / 2;
      const dhdy =
        ((heightField[rowDown + px] as number) - (heightField[rowUp + px] as number)) / 2;
      const nx = -dhdx * relief;
      const ny = dhdy * relief;
      const invLength = 1 / Math.hypot(nx, ny, 1);
      normal[o] = (nx * invLength * 0.5 + 0.5) * 255;
      normal[o + 1] = (ny * invLength * 0.5 + 0.5) * 255;
      normal[o + 2] = (invLength * 0.5 + 0.5) * 255;
      normal[o + 3] = 255;
    }
  }

  return { albedo, roughness, normal };
}
