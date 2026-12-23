// Reading a surface out of raw pixels.
//
// One pass for brightness/contrast/hue, a median-cut palette, Sobel
// for edges, and a small 2D FFT for grain. The FFT is the honest
// way to measure grain: neighbour differences can't tell fine
// speckle from one hard crack, but the power spectrum can — speckle
// puts its energy at high spatial frequencies, a crack spreads it
// across all of them.

import { clamp01, luminance, medianCutPalette, rgbToHsl, type PixelBuffer } from './color';
import type { SpecimenAnalysis } from './types';

export type { SpecimenAnalysis };

interface LuminancePlane {
  lum: Float32Array;
  channels: 3 | 4;
  /** Pixels that counted (alpha >= 128 for RGBA input). */
  opaque: number;
}

function channelsFor(pixels: PixelBuffer, width: number, height: number): 3 | 4 {
  if (pixels.length >= width * height * 4) return 4;
  if (pixels.length >= width * height * 3) return 3;
  throw new TypeError(
    `analyzeImage needs ${width * height * 3} (RGB) or ` +
      `${width * height * 4} (RGBA) values, got ${pixels.length}`,
  );
}

/**
 * Luma per pixel, row-major. Transparent pixels are filled with the
 * mean luma of the opaque ones so the spatial passes (Sobel, FFT)
 * don't read the alpha hole as a hard edge.
 */
export function luminancePlane(pixels: PixelBuffer, width: number, height: number): Float32Array {
  return readPlane(pixels, width, height).lum;
}

function readPlane(pixels: PixelBuffer, width: number, height: number): LuminancePlane {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new TypeError(`bad dimensions: ${width}x${height}`);
  }
  const channels = channelsFor(pixels, width, height);
  const count = width * height;
  const lum = new Float32Array(count);
  const transparent: number[] = [];
  let sum = 0;
  let opaque = 0;
  for (let i = 0; i < count; i++) {
    const o = i * channels;
    if (channels === 4 && (pixels[o + 3] ?? 0) < 128) {
      transparent.push(i);
      continue;
    }
    const l = luminance(pixels[o] ?? 0, pixels[o + 1] ?? 0, pixels[o + 2] ?? 0);
    lum[i] = l;
    sum += l;
    opaque++;
  }
  const fill = opaque > 0 ? sum / opaque : 0;
  for (const i of transparent) lum[i] = fill;
  return { lum, channels, opaque };
}

/**
 * Sobel edge density: fraction of interior pixels whose gradient
 * magnitude (kernels normalised by their weight sum, luma 0-1)
 * exceeds `threshold`. Note the known blind spot: a perfect
 * one-pixel checkerboard cancels in both Sobel kernels and scores
 * 0 — that texture is grain, and grainEnergy is the number that
 * catches it.
 */
export function sobelEdgeDensity(
  lum: Float32Array | readonly number[],
  width: number,
  height: number,
  threshold = 0.15,
): number {
  if (width < 3 || height < 3) return 0;
  const at = (x: number, y: number): number => lum[y * width + x] ?? 0;
  let edges = 0;
  let interior = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const gx =
        at(x + 1, y - 1) +
        2 * at(x + 1, y) +
        at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const gy =
        at(x - 1, y + 1) +
        2 * at(x, y + 1) +
        at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      if (Math.hypot(gx, gy) / 4 > threshold) edges++;
      interior++;
    }
  }
  return interior > 0 ? edges / interior : 0;
}

// Iterative radix-2 Cooley-Tukey FFT, in place. Length of re/im
// must be a power of two.
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i] as number;
      re[i] = re[j] as number;
      re[j] = tr;
      const ti = im[i] as number;
      im[i] = im[j] as number;
      im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = (-2 * Math.PI) / size;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    const half = size >> 1;
    for (let base = 0; base < n; base += size) {
      let cwr = 1;
      let cwi = 0;
      for (let k = 0; k < half; k++) {
        const a = base + k;
        const b = a + half;
        const br = (re[b] as number) * cwr - (im[b] as number) * cwi;
        const bi = (re[b] as number) * cwi + (im[b] as number) * cwr;
        re[b] = (re[a] as number) - br;
        im[b] = (im[a] as number) - bi;
        re[a] = (re[a] as number) + br;
        im[a] = (im[a] as number) + bi;
        const nextWr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nextWr;
      }
    }
  }
}

interface Spectrum {
  /** Power per radial bin as a fraction of total non-DC power. */
  bins: number[];
  /** Fraction of non-DC power above a quarter of Nyquist. */
  highFrequencyFraction: number;
}

const HIGH_FREQUENCY_CUTOFF = 0.25; // in units of Nyquist

/**
 * Radial power spectrum of the luma plane, averaged over up to nine
 * square tiles taken at native resolution (corners, edges, centre).
 * Native resolution matters: downsampling the whole photo first
 * would average away exactly the fine grain being measured. Tiles
 * are mean-removed and, at 32px and up, Hann-windowed so the tile
 * boundary doesn't leak power into the high frequencies.
 */
function radialSpectrum(
  lum: Float32Array,
  width: number,
  height: number,
  binCount: number,
): Spectrum {
  const bins = new Array<number>(binCount).fill(0);
  let size = 1;
  while (size * 2 <= Math.min(width, height) && size < 128) size *= 2;
  if (size < 2) return { bins, highFrequencyFraction: 0 };

  const origins = (extent: number): number[] => {
    const last = extent - size;
    return [...new Set([0, Math.floor(last / 2), last])];
  };

  const windowed = size >= 32;
  const win = new Float64Array(size).fill(1);
  if (windowed) {
    for (let i = 0; i < size; i++) {
      win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
    }
  }

  let totalPower = 0;
  let highPower = 0;
  const re = new Float64Array(size * size);
  const im = new Float64Array(size * size);
  const rowRe = new Float64Array(size);
  const rowIm = new Float64Array(size);

  for (const oy of origins(height)) {
    for (const ox of origins(width)) {
      let mean = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          mean += lum[(oy + y) * width + ox + x] ?? 0;
        }
      }
      mean /= size * size;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const v = (lum[(oy + y) * width + ox + x] ?? 0) - mean;
          re[y * size + x] = v * (win[x] as number) * (win[y] as number);
          im[y * size + x] = 0;
        }
      }
      // Rows, then columns: the separable 2D transform.
      for (let y = 0; y < size; y++) {
        rowRe.set(re.subarray(y * size, y * size + size));
        rowIm.set(im.subarray(y * size, y * size + size));
        fft(rowRe, rowIm);
        re.set(rowRe, y * size);
        im.set(rowIm, y * size);
      }
      for (let x = 0; x < size; x++) {
        for (let y = 0; y < size; y++) {
          rowRe[y] = re[y * size + x] as number;
          rowIm[y] = im[y * size + x] as number;
        }
        fft(rowRe, rowIm);
        for (let y = 0; y < size; y++) {
          re[y * size + x] = rowRe[y] as number;
          im[y * size + x] = rowIm[y] as number;
        }
      }
      const nyquist = size / 2;
      for (let v = 0; v < size; v++) {
        const fv = v <= nyquist ? v : v - size;
        for (let u = 0; u < size; u++) {
          if (u === 0 && v === 0) continue; // DC: brightness, not grain
          const fu = u <= nyquist ? u : u - size;
          const rho = Math.hypot(fu, fv) / nyquist;
          const power = (re[v * size + u] as number) ** 2 + (im[v * size + u] as number) ** 2;
          const bin = Math.min(binCount - 1, Math.floor(rho * binCount));
          bins[bin] = (bins[bin] as number) + power;
          totalPower += power;
          if (rho >= HIGH_FREQUENCY_CUTOFF) highPower += power;
        }
      }
    }
  }

  if (totalPower <= 0) return { bins, highFrequencyFraction: 0 };
  return {
    bins: bins.map((power) => power / totalPower),
    highFrequencyFraction: highPower / totalPower,
  };
}

/**
 * Radial power spectrum as `binCount` fractions summing to 1 (all
 * zeros for a flat image). Bin i covers spatial frequencies from
 * i/binCount to (i+1)/binCount of Nyquist; the last bin also takes
 * the diagonal corner frequencies beyond Nyquist. Low bins are
 * broad blotches, high bins are fine grain.
 */
export function radialPowerSpectrum(
  pixels: PixelBuffer,
  width: number,
  height: number,
  binCount = 16,
): number[] {
  const { lum } = readPlane(pixels, width, height);
  return radialSpectrum(lum, width, height, Math.max(1, binCount)).bins;
}

/**
 * Full read of an image: palette plus the temperament numbers.
 * Pixels are RGBA when the buffer is long enough, RGB otherwise.
 */
export function analyzeImage(
  pixels: PixelBuffer,
  width: number,
  height: number,
  paletteCount = 5,
): SpecimenAnalysis {
  const { lum, channels, opaque } = readPlane(pixels, width, height);
  const count = width * height;
  if (opaque === 0) {
    return {
      palette: [],
      meanLuminance: 0,
      contrast: 0,
      grainEnergy: 0,
      edgeDensity: 0,
      dominantHue: 0,
    };
  }

  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < count; i++) {
    const o = i * channels;
    if (channels === 4 && (pixels[o + 3] ?? 0) < 128) continue;
    const l = lum[i] as number;
    sum += l;
    sumSq += l * l;
  }
  const meanLuminance = sum / opaque;
  const variance = Math.max(0, sumSq / opaque - meanLuminance ** 2);
  const contrast = clamp01(2 * Math.sqrt(variance));

  // Saturation-weighted circular mean. Weighting by s^2 keeps
  // near-grey pixels, whose hue is mostly noise, from voting. The
  // stride is forced odd so a two-pixel-period texture can't alias
  // the sample onto one phase.
  let hueX = 0;
  let hueY = 0;
  let hueWeight = 0;
  let stride = Math.max(1, Math.floor(count / 262144));
  if (stride % 2 === 0) stride += 1;
  for (let i = 0; i < count; i += stride) {
    const o = i * channels;
    if (channels === 4 && (pixels[o + 3] ?? 0) < 128) continue;
    const { h, s } = rgbToHsl(pixels[o] ?? 0, pixels[o + 1] ?? 0, pixels[o + 2] ?? 0);
    const weight = s * s;
    if (weight < 1e-6) continue;
    const angle = (h * Math.PI) / 180;
    hueX += weight * Math.cos(angle);
    hueY += weight * Math.sin(angle);
    hueWeight += weight;
  }
  const resultant = Math.hypot(hueX, hueY);
  const dominantHue =
    hueWeight > 0 && resultant / hueWeight > 0.02
      ? ((Math.atan2(hueY, hueX) * 180) / Math.PI + 360) % 360
      : 0; // achromatic, or hues cancel: no meaningful angle

  const spectrum = radialSpectrum(lum, width, height, 16);

  return {
    palette: medianCutPalette(pixels, paletteCount, { channels }),
    meanLuminance,
    contrast,
    grainEnergy: clamp01(spectrum.highFrequencyFraction * contrast),
    edgeDensity: sobelEdgeDensity(lum, width, height),
    dominantHue,
  };
}
