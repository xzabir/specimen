// Colour maths and palette extraction.
//
// Pixels arrive as a flat buffer: RGBA quads (ImageData.data) or RGB
// triples, channels 0-255. When the length divides by four we read it
// as RGBA and skip near-transparent pixels; pass { channels: 3 } to
// force triples. Everything here is a pure function of its input —
// same pixels, same palette, every run.

import type { RGB, WeightedRGB } from './types';

export type { RGB, WeightedRGB };

export interface HSL {
  /** Degrees, 0-360. */
  h: number;
  /** 0-1. */
  s: number;
  /** 0-1. */
  l: number;
}

export type PixelBuffer = Uint8ClampedArray | readonly number[];

export interface PaletteOptions {
  /** 4 for RGBA, 3 for RGB. Inferred from length when omitted. */
  channels?: 3 | 4;
  /** Cap on pixels actually clustered; larger images are sampled. */
  maxSamples?: number;
}

type Point = [number, number, number];

export const clamp01 = (v: number): number =>
  Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;

const clamp255 = (v: number): number => (Number.isFinite(v) ? Math.min(255, Math.max(0, v)) : 0);

/**
 * Rec. 709 luma on gamma-encoded values, 0-1. This is the brightness
 * a viewer roughly perceives in the stored image, and the one the
 * rest of Specimen uses for contrast and palette ordering. For
 * physical light ratios use relativeLuminance instead.
 */
export function luminance(rgb: RGB): number;
export function luminance(r: number, g: number, b: number): number;
export function luminance(r: RGB | number, g?: number, b?: number): number {
  const [cr, cg, cb] = typeof r === 'object' ? [r.r, r.g, r.b] : [r, g ?? 0, b ?? 0];
  return (0.2126 * cr + 0.7152 * cg + 0.0722 * cb) / 255;
}

/** WCAG relative luminance: linearised sRGB, 0-1. */
export function relativeLuminance(rgb: RGB): number;
export function relativeLuminance(r: number, g: number, b: number): number;
export function relativeLuminance(r: RGB | number, g?: number, b?: number): number {
  const lin = (v: number): number => {
    const c = clamp255(v) / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const [cr, cg, cb] = typeof r === 'object' ? [r.r, r.g, r.b] : [r, g ?? 0, b ?? 0];
  return 0.2126 * lin(cr) + 0.7152 * lin(cg) + 0.0722 * lin(cb);
}

export function rgbToHsl(rgb: RGB): HSL;
export function rgbToHsl(r: number, g: number, b: number): HSL;
export function rgbToHsl(r: RGB | number, g?: number, b?: number): HSL {
  const [cr, cg, cb] = (typeof r === 'object' ? [r.r, r.g, r.b] : [r, g ?? 0, b ?? 0]).map(
    (v) => clamp255(v) / 255,
  ) as Point;
  const max = Math.max(cr, cg, cb);
  const min = Math.min(cr, cg, cb);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === cr) h = ((cg - cb) / d) % 6;
  else if (max === cg) h = (cb - cr) / d + 2;
  else h = (cr - cg) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

export function hslToRgb(hsl: HSL): RGB;
export function hslToRgb(h: number, s: number, l: number): RGB;
export function hslToRgb(h: HSL | number, s?: number, l?: number): RGB {
  const hue = typeof h === 'object' ? h.h : h;
  const sat = clamp01(typeof h === 'object' ? h.s : (s ?? 0));
  const light = clamp01(typeof h === 'object' ? h.l : (l ?? 0));
  const hn = (((Number.isFinite(hue) ? hue : 0) % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = light - c / 2;
  let rgb: Point;
  if (hn < 60) rgb = [c, x, 0];
  else if (hn < 120) rgb = [x, c, 0];
  else if (hn < 180) rgb = [0, c, x];
  else if (hn < 240) rgb = [0, x, c];
  else if (hn < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return {
    r: Math.round((rgb[0] + m) * 255),
    g: Math.round((rgb[1] + m) * 255),
    b: Math.round((rgb[2] + m) * 255),
  };
}

export function rgbToHex(rgb: RGB): string {
  const part = (v: number): string => Math.round(clamp255(v)).toString(16).padStart(2, '0');
  return `#${part(rgb.r)}${part(rgb.g)}${part(rgb.b)}`;
}

export function hexToRgb(hex: string): RGB {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match || match[1] === undefined) {
    throw new TypeError(`not a hex colour: ${hex}`);
  }
  let digits = match[1];
  if (digits.length === 3) {
    digits = digits
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  const n = parseInt(digits, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** Straight-line interpolation in RGB; t is clamped to 0-1. */
export function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const k = clamp01(t);
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

/** Euclidean distance in RGB space, 0 to about 441. */
export function colorDistance(a: RGB, b: RGB): number {
  return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
}

/**
 * Walk a palette as a dark-to-light ramp: t=0 is the darkest entry,
 * t=1 the lightest, whatever order the palette arrived in. Segments
 * are smoothstepped so the ramp has no hard creases at the stops.
 * An empty palette gives mid grey; a single colour gives itself.
 */
export function paletteRamp(palette: readonly RGB[], t: number): RGB {
  if (palette.length === 0) return { r: 128, g: 128, b: 128 };
  const stops = [...palette].sort((a, b) => luminance(a) - luminance(b));
  const first = stops[0] as RGB;
  if (stops.length === 1) return { r: first.r, g: first.g, b: first.b };
  const scaled = clamp01(t) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - i;
  const smooth = frac * frac * (3 - 2 * frac);
  return mixRgb(stops[i] as RGB, stops[i + 1] as RGB, smooth);
}

// Deterministic PRNG (mulberry32) so seeded clustering is stable
// across runs and machines. Returns values in [0, 1).
function mulberry32(seed: number): () => number {
  let state = (Number.isFinite(seed) ? Math.floor(seed) : 0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Flatten a pixel buffer to RGB points, sampling down to maxSamples.
 * Sampling is jittered by the golden ratio rather than a fixed
 * stride, so a regular texture (checkerboard, halftone screen)
 * doesn't alias into a single colour.
 */
function toPoints(pixels: PixelBuffer, options: PaletteOptions): Point[] {
  const channels = options.channels ?? (pixels.length % 4 === 0 ? 4 : 3);
  const total = Math.floor(pixels.length / channels);
  if (total <= 0) return [];
  const maxSamples = Math.max(1, Math.floor(options.maxSamples ?? 65536));
  const wanted = Math.min(total, maxSamples);
  const stride = total / wanted;
  const points: Point[] = [];
  for (let i = 0; i < wanted; i++) {
    const jitter = (i * 0.6180339887498949) % 1;
    const index = Math.min(total - 1, Math.floor((i + jitter) * stride));
    const o = index * channels;
    if (channels === 4 && (pixels[o + 3] ?? 0) < 128) continue;
    points.push([pixels[o] ?? 0, pixels[o + 1] ?? 0, pixels[o + 2] ?? 0]);
  }
  return points;
}

interface Box {
  points: Point[];
  /** Channel with the widest spread, and that spread. */
  channel: number;
  range: number;
}

function makeBox(points: Point[]): Box {
  const lo: Point = [Infinity, Infinity, Infinity];
  const hi: Point = [-Infinity, -Infinity, -Infinity];
  for (const p of points) {
    for (let c = 0; c < 3; c++) {
      const v = p[c] as number;
      if (v < (lo[c] as number)) lo[c] = v;
      if (v > (hi[c] as number)) hi[c] = v;
    }
  }
  let channel = 0;
  let range = -1;
  for (let c = 0; c < 3; c++) {
    const spread = (hi[c] as number) - (lo[c] as number);
    if (spread > range) {
      range = spread;
      channel = c;
    }
  }
  return { points, channel, range };
}

function average(points: Point[], total: number): WeightedRGB {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const p of points) {
    r += p[0];
    g += p[1];
    b += p[2];
  }
  const n = Math.max(1, points.length);
  return {
    r: Math.round(r / n),
    g: Math.round(g / n),
    b: Math.round(b / n),
    weight: points.length / total,
  };
}

const byWeightThenLuminance = (a: WeightedRGB, b: WeightedRGB): number =>
  b.weight - a.weight || luminance(a) - luminance(b);

/**
 * Where to cut a box sorted along `channel`: the split minimising
 * combined within-box variance over all three channels, found in
 * one pass with prefix sums. Candidate cuts sit between distinct
 * channel values; a minimum side size keeps a single hot pixel
 * from claiming a palette slot on a large sample.
 */
function splitPoint(sorted: Point[], channel: number): number {
  const n = sorted.length;
  const minSide = Math.max(1, Math.floor(n * 0.001));
  const sum: Point = [0, 0, 0];
  const sumSq: Point = [0, 0, 0];
  for (const p of sorted) {
    for (let c = 0; c < 3; c++) {
      sum[c] = (sum[c] as number) + (p[c] as number);
      sumSq[c] = (sumSq[c] as number) + (p[c] as number) ** 2;
    }
  }
  const sse = (count: number, s: Point, sq: Point): number => {
    let total = 0;
    for (let c = 0; c < 3; c++) {
      total += (sq[c] as number) - (s[c] as number) ** 2 / count;
    }
    return total;
  };
  const leftSum: Point = [0, 0, 0];
  const leftSq: Point = [0, 0, 0];
  let best = Math.min(n - 1, Math.max(1, n >> 1));
  let bestScore = Infinity;
  for (let i = 0; i < n - 1; i++) {
    const p = sorted[i] as Point;
    for (let c = 0; c < 3; c++) {
      leftSum[c] = (leftSum[c] as number) + (p[c] as number);
      leftSq[c] = (leftSq[c] as number) + (p[c] as number) ** 2;
    }
    const leftCount = i + 1;
    if (leftCount < minSide || n - leftCount < minSide) continue;
    if ((sorted[i + 1] as Point)[channel] === p[channel]) continue;
    const rightSum: Point = [sum[0] - leftSum[0], sum[1] - leftSum[1], sum[2] - leftSum[2]];
    const rightSq: Point = [sumSq[0] - leftSq[0], sumSq[1] - leftSq[1], sumSq[2] - leftSq[2]];
    const score = sse(leftCount, leftSum, leftSq) + sse(n - leftCount, rightSum, rightSq);
    if (score < bestScore) {
      bestScore = score;
      best = leftCount;
    }
  }
  return best;
}

/**
 * Median-cut palette: repeatedly split the box with the largest
 * channel range along that channel, then average each box.
 * Splitting by range (not population) is what keeps a small but
 * vivid accent colour from being averaged away.
 *
 * One deliberate deviation from the textbook: the split point is
 * not the raw population median. On a photograph with one dominant
 * colour the median falls inside that colour and slices it in
 * half, inventing two equal colours where the frame has one lead
 * and two supports. Instead the split minimises total within-box
 * variance along the channel (Otsu's criterion), which lands in
 * the valley between colour clusters and coincides with the
 * median on smooth gradients. Returns at most `count` colours,
 * heaviest first; a flat image returns one colour however many
 * you ask for.
 */
export function medianCutPalette(
  pixels: PixelBuffer,
  count = 5,
  options: PaletteOptions = {},
): WeightedRGB[] {
  const wanted = Math.floor(count);
  if (!Number.isFinite(wanted) || wanted <= 0) return [];
  const points = toPoints(pixels, options);
  if (points.length === 0) return [];

  const boxes: Box[] = [makeBox(points)];
  while (boxes.length < wanted) {
    // Largest range wins; population breaks ties.
    let pick = -1;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i] as Box;
      if (box.range <= 0 || box.points.length < 2) continue;
      if (pick === -1) {
        pick = i;
        continue;
      }
      const best = boxes[pick] as Box;
      if (
        box.range > best.range ||
        (box.range === best.range && box.points.length > best.points.length)
      ) {
        pick = i;
      }
    }
    if (pick === -1) break; // every box is a single flat colour

    const box = boxes[pick] as Box;
    const sorted = [...box.points].sort(
      (a, b) =>
        (a[box.channel] as number) - (b[box.channel] as number) ||
        a[0] - b[0] ||
        a[1] - b[1] ||
        a[2] - b[2],
    );
    const mid = splitPoint(sorted, box.channel);
    boxes.splice(pick, 1, makeBox(sorted.slice(0, mid)), makeBox(sorted.slice(mid)));
  }

  return boxes.map((box) => average(box.points, points.length)).sort(byWeightThenLuminance);
}

/**
 * K-means palette with k-means++ seeding. The seed makes the whole
 * thing deterministic: same pixels and seed, same palette. Clusters
 * that lose every point are reseeded onto the worst-served point
 * rather than left to die, and iteration stops when centroids move
 * less than 0.01 of a channel step (100 rounds at most).
 *
 * K-means tends to beat median cut on smooth gradients and lose on
 * tiny accents; median cut is the default elsewhere in Specimen.
 */
export function kMeansPalette(
  pixels: PixelBuffer,
  k = 5,
  seed = 1,
  options: PaletteOptions = {},
): WeightedRGB[] {
  const wanted = Math.floor(k);
  if (!Number.isFinite(wanted) || wanted <= 0) return [];
  const points = toPoints(pixels, { maxSamples: 32768, ...options });
  if (points.length === 0) return [];
  const clusters = Math.min(wanted, points.length);
  const rng = mulberry32(seed);

  // k-means++: each new centre is picked with probability
  // proportional to its squared distance from the nearest centre.
  const centres: Point[] = [[...(points[Math.floor(rng() * points.length)] as Point)] as Point];
  const nearestSq = new Float64Array(points.length).fill(Infinity);
  while (centres.length < clusters) {
    const last = centres[centres.length - 1] as Point;
    let total = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i] as Point;
      const d = (p[0] - last[0]) ** 2 + (p[1] - last[1]) ** 2 + (p[2] - last[2]) ** 2;
      if (d < (nearestSq[i] as number)) nearestSq[i] = d;
      total += nearestSq[i] as number;
    }
    if (total <= 0) break; // fewer distinct colours than k
    let ticket = rng() * total;
    let chosen = points.length - 1;
    for (let i = 0; i < points.length; i++) {
      ticket -= nearestSq[i] as number;
      if (ticket <= 0) {
        chosen = i;
        break;
      }
    }
    centres.push([...(points[chosen] as Point)] as Point);
  }

  const assignment = new Int32Array(points.length);
  for (let round = 0; round < 100; round++) {
    const sums: Point[] = centres.map(() => [0, 0, 0]);
    const counts = new Int32Array(centres.length);
    let worstIndex = 0;
    let worstDist = -1;
    for (let i = 0; i < points.length; i++) {
      const p = points[i] as Point;
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < centres.length; c++) {
        const centre = centres[c] as Point;
        const d = (p[0] - centre[0]) ** 2 + (p[1] - centre[1]) ** 2 + (p[2] - centre[2]) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      assignment[i] = best;
      const sum = sums[best] as Point;
      sum[0] += p[0];
      sum[1] += p[1];
      sum[2] += p[2];
      counts[best] = (counts[best] as number) + 1;
      if (bestDist > worstDist) {
        worstDist = bestDist;
        worstIndex = i;
      }
    }

    let shift = 0;
    for (let c = 0; c < centres.length; c++) {
      const centre = centres[c] as Point;
      const count = counts[c] as number;
      const next: Point =
        count > 0
          ? [
              (sums[c] as Point)[0] / count,
              (sums[c] as Point)[1] / count,
              (sums[c] as Point)[2] / count,
            ]
          : ([...(points[worstIndex] as Point)] as Point);
      shift = Math.max(
        shift,
        Math.hypot(next[0] - centre[0], next[1] - centre[1], next[2] - centre[2]),
      );
      centres[c] = next;
    }
    if (shift < 0.01) break;
  }

  // Final assignment for honest weights.
  const counts = new Int32Array(centres.length);
  for (const p of points) {
    let best = 0;
    let bestDist = Infinity;
    for (let c = 0; c < centres.length; c++) {
      const centre = centres[c] as Point;
      const d = (p[0] - centre[0]) ** 2 + (p[1] - centre[1]) ** 2 + (p[2] - centre[2]) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    counts[best] = (counts[best] as number) + 1;
  }

  return centres
    .map((centre, i) => ({
      r: Math.round(clamp255(centre[0])),
      g: Math.round(clamp255(centre[1])),
      b: Math.round(clamp255(centre[2])),
      weight: (counts[i] as number) / points.length,
    }))
    .filter((colour) => colour.weight > 0)
    .sort(byWeightThenLuminance);
}
