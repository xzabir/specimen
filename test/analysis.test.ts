import { describe, expect, it } from 'vitest';

import { analyzeImage } from '../src/core/analysis';
import type { RGB } from '../src/core/color';

// Synthetic ground truth for the analysis pass: flat grey, a
// checkerboard, a gradient and a half-and-half frame all have known
// brightness, contrast and grain before any code runs.

function rgba(pixels: number[][]): Uint8ClampedArray {
  const flat = new Uint8ClampedArray(pixels.length * 4);
  pixels.forEach((px, i) => flat.set([px[0]!, px[1]!, px[2]!, px[3] ?? 255], i * 4));
  return flat;
}

function frame(width: number, height: number, at: (x: number, y: number) => number[]) {
  const pixels: number[][] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) pixels.push(at(x, y));
  }
  return rgba(pixels);
}

const solid = (w: number, h: number, rgb: number[]) => frame(w, h, () => [...rgb]);
const checkerboard = (w: number, h: number, cell = 1) =>
  frame(w, h, (x, y) =>
    (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0 ? [0, 0, 0] : [255, 255, 255],
  );
const gradient = (w: number, h: number) =>
  frame(w, h, (x) => {
    const v = Math.round((x / (w - 1)) * 255);
    return [v, v, v];
  });
const halfRedHalfBlue = (w: number, h: number) =>
  frame(w, h, (x) => (x < w / 2 ? [255, 0, 0] : [0, 0, 255]));

const dist = (a: RGB, [r = 0, g = 0, b = 0]: number[]) => Math.hypot(a.r - r, a.g - g, a.b - b);
const luminanceOf = ({ r, g, b }: RGB) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

describe('analyzeImage', () => {
  it('uniform grey: contrast and grain near zero, brightness mid', () => {
    const a = analyzeImage(solid(32, 32, [128, 128, 128]), 32, 32);
    expect(a.contrast).toBeLessThan(0.01);
    expect(a.grainEnergy).toBeLessThan(0.01);
    expect(a.edgeDensity).toBeLessThan(0.01);
    expect(a.meanLuminance).toBeCloseTo(0.5, 1);
    expect(a.dominantHue).toBe(0); // achromatic: no meaningful angle
    expect(a.palette).toHaveLength(1);
    expect(dist(a.palette[0]!, [128, 128, 128])).toBeLessThan(4);
  });

  it('black and white frames sit at the ends of brightness', () => {
    const black = analyzeImage(solid(8, 8, [0, 0, 0]), 8, 8);
    const white = analyzeImage(solid(8, 8, [255, 255, 255]), 8, 8);
    expect(black.meanLuminance).toBeLessThan(0.02);
    expect(white.meanLuminance).toBeGreaterThan(0.98);
    expect(black.contrast).toBeLessThan(0.01);
    expect(white.grainEnergy).toBeLessThan(0.01);
  });

  it('checkerboard: contrast and grain at the top, brightness mid', () => {
    const a = analyzeImage(checkerboard(64, 64), 64, 64);
    expect(a.contrast).toBeGreaterThan(0.9);
    expect(a.grainEnergy).toBeGreaterThan(0.9);
    expect(a.meanLuminance).toBeCloseTo(0.5, 2);
    // Palette finds the two poles, not a muddy average.
    expect(Math.min(...a.palette.map((c) => dist(c, [0, 0, 0])))).toBeLessThan(8);
    expect(Math.min(...a.palette.map((c) => dist(c, [255, 255, 255])))).toBeLessThan(8);
  });

  it('bigger checker cells mean less grain, more readable edges', () => {
    const fine = analyzeImage(checkerboard(64, 64, 1), 64, 64);
    const coarse = analyzeImage(checkerboard(64, 64, 8), 64, 64);
    expect(coarse.grainEnergy).toBeLessThan(fine.grainEnergy);
    expect(coarse.edgeDensity).toBeGreaterThan(0.2);
    // Same black/white balance, so brightness and contrast barely move.
    expect(Math.abs(coarse.meanLuminance - fine.meanLuminance)).toBeLessThan(0.05);
    expect(Math.abs(coarse.contrast - fine.contrast)).toBeLessThan(0.1);
  });

  it('smooth gradient: real contrast, very little grain', () => {
    const a = analyzeImage(gradient(64, 32), 64, 32);
    const checker = analyzeImage(checkerboard(64, 32), 64, 32);
    expect(a.meanLuminance).toBeCloseTo(0.5, 1);
    expect(a.contrast).toBeGreaterThan(0.3);
    expect(a.grainEnergy).toBeLessThan(0.05);
    expect(a.grainEnergy).toBeLessThan(checker.grainEnergy / 10);
    expect(a.edgeDensity).toBeLessThan(0.05);
  });

  it('gradient palette spans dark to light', () => {
    const a = analyzeImage(gradient(64, 16), 64, 16);
    const lums = a.palette.map(luminanceOf);
    expect(Math.min(...lums)).toBeLessThan(0.25);
    expect(Math.max(...lums)).toBeGreaterThan(0.75);
  });

  it('half red / half blue: palette recovers both, brightness is their mean', () => {
    const a = analyzeImage(halfRedHalfBlue(64, 32), 64, 32);
    expect(Math.min(...a.palette.map((c) => dist(c, [255, 0, 0])))).toBeLessThan(8);
    expect(Math.min(...a.palette.map((c) => dist(c, [0, 0, 255])))).toBeLessThan(8);
    // Mean of red luminance (0.2126) and blue (0.0722).
    expect(a.meanLuminance).toBeCloseTo(0.142, 2);
    expect(a.contrast).toBeGreaterThan(0.05);
    // One hard edge down the middle is not grain.
    expect(a.grainEnergy).toBeLessThan(0.1);
  });

  it('dominant hue follows a saturated surface', () => {
    const red = analyzeImage(solid(16, 16, [200, 30, 20]), 16, 16);
    const blue = analyzeImage(solid(16, 16, [20, 40, 200]), 16, 16);
    expect(Math.min(red.dominantHue, 360 - red.dominantHue)).toBeLessThan(25);
    expect(Math.abs(blue.dominantHue - 230)).toBeLessThan(25);
  });

  it('every reported ratio is finite and inside 0-1', () => {
    const readings = [
      analyzeImage(solid(16, 16, [90, 120, 140]), 16, 16),
      analyzeImage(checkerboard(16, 16), 16, 16),
      analyzeImage(gradient(16, 16), 16, 16),
      analyzeImage(halfRedHalfBlue(16, 16), 16, 16),
    ];
    for (const a of readings) {
      for (const v of [a.meanLuminance, a.contrast, a.grainEnergy, a.edgeDensity]) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(a.palette.length).toBeGreaterThanOrEqual(1);
      expect(a.palette.reduce((sum, c) => sum + c.weight, 0)).toBeCloseTo(1, 1);
    }
  });

  it('is deterministic: same frame, same reading', () => {
    const pixels = checkerboard(32, 32, 2);
    expect(analyzeImage(pixels, 32, 32)).toEqual(analyzeImage(pixels, 32, 32));
  });

  it('reads RGB triples the same as RGBA', () => {
    const rgb = new Uint8ClampedArray(16 * 16 * 3);
    for (let i = 0; i < 16 * 16; i++) rgb.set([128, 64, 32], i * 3);
    const fromRgb = analyzeImage(rgb, 16, 16);
    const fromRgba = analyzeImage(solid(16, 16, [128, 64, 32]), 16, 16);
    expect(fromRgb).toEqual(fromRgba);
  });

  it('an all-transparent frame reads as empty, not as a colour', () => {
    const a = analyzeImage(
      frame(8, 8, () => [255, 0, 0, 0]),
      8,
      8,
    );
    expect(a.palette).toEqual([]);
    expect(a.meanLuminance).toBe(0);
    expect(a.contrast).toBe(0);
    expect(a.grainEnergy).toBe(0);
  });

  it('rejects empty or mismatched input instead of reading garbage', () => {
    expect(() => analyzeImage(new Uint8ClampedArray(0), 0, 0)).toThrow();
    expect(() => analyzeImage(solid(4, 4, [0, 0, 0]), 64, 64)).toThrow();
  });
});
