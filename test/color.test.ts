import { describe, expect, it } from 'vitest';

import {
  hexToRgb,
  kMeansPalette,
  luminance,
  medianCutPalette,
  rgbToHex,
  type RGB,
} from '../src/core/color';

// Synthetic ground truth for palette extraction: images whose colours
// are known exactly, so recovery can be checked rather than eyeballed.

function rgba(pixels: number[][]): Uint8ClampedArray {
  const flat = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach((px, i) => flat.set([px[0]!, px[1]!, px[2]!, px[3] ?? 255], i * 4));
  return flat;
}

const repeat = (pixel: number[], n: number) => Array.from({ length: n }, () => [...pixel]);

/** Deterministic jitter around a colour, like sensor noise on one surface. */
function jittered([r = 0, g = 0, b = 0]: number[], n: number, spread = 8): number[][] {
  let s = 1234567;
  const next = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  return Array.from({ length: n }, () => [
    Math.round(r + next() * spread),
    Math.round(g + next() * spread * 0.75),
    Math.round(b + next() * spread * 0.6),
  ]);
}

const dist = (a: RGB, [r = 0, g = 0, b = 0]: number[]) => Math.hypot(a.r - r, a.g - g, a.b - b);
const nearest = (palette: RGB[], rgb: number[]) =>
  palette.reduce((best, c) => (dist(c, rgb) < dist(best, rgb) ? c : best));

const RUST = [128, 64, 32];
const DARK = [56, 36, 24];
const TAN = [198, 152, 104];

describe('medianCutPalette', () => {
  it('recovers both colours from a half red / half blue image', () => {
    const palette = medianCutPalette(
      rgba([...repeat([255, 0, 0], 500), ...repeat([0, 0, 255], 500)]),
      2,
    );
    expect(palette).toHaveLength(2);
    expect(dist(nearest(palette, [255, 0, 0]), [255, 0, 0])).toBeLessThan(8);
    expect(dist(nearest(palette, [0, 0, 255]), [0, 0, 255])).toBeLessThan(8);
    for (const colour of palette) expect(colour.weight).toBeCloseTo(0.5, 2);
  });

  it('does not split the dominant colour in two', () => {
    // 70% one rust (with jitter), 15% dark pitting, 15% pale tan. A
    // quantiser that slices the biggest cluster returns two rusts and
    // loses a real colour; the palette should keep one rust, heaviest.
    const pixels = rgba([...jittered(RUST, 700), ...repeat(DARK, 150), ...repeat(TAN, 150)]);
    const palette = medianCutPalette(pixels, 3);
    expect(palette).toHaveLength(3);
    expect(palette.filter((c) => dist(c, RUST) < 40)).toHaveLength(1);
    expect(dist(palette[0]!, RUST)).toBeLessThan(16);
    expect(palette[0]!.weight).toBeCloseTo(0.7, 1);
    expect(dist(nearest(palette, DARK), DARK)).toBeLessThan(16);
    expect(dist(nearest(palette, TAN), TAN)).toBeLessThan(16);
  });

  it('returns one swatch, weight 1, for a uniform grey', () => {
    const palette = medianCutPalette(rgba(repeat([128, 128, 128], 256)), 5);
    expect(palette).toHaveLength(1);
    expect(dist(palette[0]!, [128, 128, 128])).toBeLessThan(2);
    expect(palette[0]!.weight).toBeCloseTo(1, 3);
  });

  it('orders swatches heaviest first and weights sum to 1', () => {
    const palette = medianCutPalette(
      rgba([...repeat(RUST, 600), ...repeat(DARK, 300), ...repeat(TAN, 100)]),
      3,
    );
    expect(dist(palette[0]!, RUST)).toBeLessThan(8);
    expect(dist(palette[2]!, TAN)).toBeLessThan(8);
    const weights = palette.map((c) => c.weight);
    expect(weights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
    expect(weights[0]!).toBeGreaterThan(weights[1]!);
    expect(weights[1]!).toBeGreaterThan(weights[2]!);
    expect(weights[0]!).toBeCloseTo(0.6, 1);
    expect(weights[2]!).toBeCloseTo(0.1, 1);
  });

  it('respects the requested count, and never invents colours', () => {
    const pixels = rgba([
      ...repeat([255, 0, 0], 100),
      ...repeat([0, 200, 0], 100),
      ...repeat([0, 0, 255], 100),
      ...repeat([255, 220, 0], 100),
    ]);
    expect(medianCutPalette(pixels, 2)).toHaveLength(2);
    expect(medianCutPalette(pixels, 4)).toHaveLength(4);
    // Four colours in, however many asked for: four out.
    expect(medianCutPalette(pixels, 8)).toHaveLength(4);
  });

  it('ignores transparent pixels', () => {
    const pixels = rgba([...repeat([255, 0, 0, 255], 100), ...repeat([0, 0, 255, 0], 100)]);
    const palette = medianCutPalette(pixels, 2);
    expect(palette).toHaveLength(1);
    expect(dist(palette[0]!, [255, 0, 0])).toBeLessThan(8);
  });

  it('reads RGB triples the same as RGBA', () => {
    const triples = [...repeat(RUST, 60), ...repeat(DARK, 40)];
    const fromRgb = medianCutPalette(triples.flat(), 2, { channels: 3 });
    const fromRgba = medianCutPalette(rgba(triples), 2);
    expect(fromRgb).toEqual(fromRgba);
  });

  it('is deterministic', () => {
    const pixels = rgba([
      ...jittered(RUST, 400),
      ...jittered([60, 70, 80], 300),
      ...jittered(TAN, 300),
    ]);
    expect(medianCutPalette(pixels, 3)).toEqual(medianCutPalette(pixels, 3));
  });

  it('handles empty input and a zero count without inventing colours', () => {
    expect(medianCutPalette(new Uint8ClampedArray(0), 5)).toEqual([]);
    expect(medianCutPalette(rgba(repeat(RUST, 10)), 0)).toEqual([]);
  });
});

describe('kMeansPalette', () => {
  const pixels = () => rgba([...jittered(RUST, 700), ...repeat(DARK, 150), ...repeat(TAN, 150)]);

  it('is deterministic for a given seed', () => {
    const first = kMeansPalette(pixels(), 3, 1);
    expect(kMeansPalette(pixels(), 3, 1)).toEqual(first);
    expect(kMeansPalette(pixels(), 3, 1)).toEqual(first);
  });

  it('recovers the dominant colour and its share', () => {
    const palette = kMeansPalette(pixels(), 3, 1);
    expect(palette).toHaveLength(3);
    expect(dist(palette[0]!, RUST)).toBeLessThan(16);
    expect(palette[0]!.weight).toBeCloseTo(0.7, 1);
    expect(dist(nearest(palette, DARK), DARK)).toBeLessThan(16);
    expect(dist(nearest(palette, TAN), TAN)).toBeLessThan(16);
  });

  it('finds both halves of a half red / half blue image', () => {
    const palette = kMeansPalette(
      rgba([...repeat([255, 0, 0], 500), ...repeat([0, 0, 255], 500)]),
      2,
      7,
    );
    expect(palette).toHaveLength(2);
    expect(dist(nearest(palette, [255, 0, 0]), [255, 0, 0])).toBeLessThan(8);
    expect(dist(nearest(palette, [0, 0, 255]), [0, 0, 255])).toBeLessThan(8);
  });

  it('collapses a uniform grey to one swatch', () => {
    const palette = kMeansPalette(rgba(repeat([128, 128, 128], 256)), 5, 1);
    expect(palette).toHaveLength(1);
    expect(palette[0]!.weight).toBeCloseTo(1, 3);
  });

  it('keeps every channel finite and inside 0-255', () => {
    const palette = kMeansPalette(
      rgba([...jittered([250, 128, 4], 300, 20), ...jittered([4, 30, 240], 300, 20)]),
      4,
      3,
    );
    for (const colour of palette) {
      for (const v of [colour.r, colour.g, colour.b]) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(255);
      }
    }
  });
});

describe('colour helpers', () => {
  it('hex round-trips', () => {
    for (const rgb of [
      { r: 0, g: 0, b: 0 },
      { r: 128, g: 64, b: 32 },
      { r: 255, g: 255, b: 255 },
    ]) {
      expect(rgbToHex(rgb)).toMatch(/^#[0-9a-f]{6}$/i);
      expect(hexToRgb(rgbToHex(rgb))).toEqual(rgb);
    }
  });

  it('luminance runs black 0 to white 1, red below green', () => {
    expect(luminance(0, 0, 0)).toBe(0);
    expect(luminance(255, 255, 255)).toBeCloseTo(1, 6);
    expect(luminance(255, 0, 0)).toBeCloseTo(0.2126, 4);
    expect(luminance(0, 255, 0)).toBeGreaterThan(luminance(255, 0, 0));
    expect(luminance(128, 128, 128)).toBeCloseTo(0.5, 2);
  });
});
