import { bench, describe } from 'vitest';

import { analyzeImage } from '../src/core/analysis';
import { bakeMaps } from '../src/core/bake';

// The two hot paths, at the sizes people actually hit: analysing a
// 512x512 frame (a downscaled photo) and baking a 256 tile for
// Blender. Fixtures are built once, outside the timed functions.

// A rust-ish 512x512 frame: broad blotches, dark pitting, fine
// speckle. Deterministic, so bench runs are comparable week to week.
const SIZE = 512;
const rgba = new Uint8ClampedArray(SIZE * SIZE * 4);
{
  let s = 987654321;
  const next = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const blotch =
        Math.sin(x * 0.021 + Math.sin(y * 0.013) * 2.1) *
        Math.cos(y * 0.017 + Math.sin(x * 0.009) * 1.7);
      const speckle = (next() - 0.5) * 46;
      const pit = next() > 0.985 ? -70 : 0;
      const i = (y * SIZE + x) * 4;
      rgba[i] = 128 + blotch * 52 + speckle + pit;
      rgba[i + 1] = 70 + blotch * 30 + speckle * 0.7 + pit;
      rgba[i + 2] = 40 + blotch * 18 + speckle * 0.5 + pit;
      rgba[i + 3] = 255;
    }
  }
}

const material = {
  palette: [
    { r: 56, g: 36, b: 24 },
    { r: 128, g: 64, b: 32 },
    { r: 198, g: 152, b: 104 },
  ],
  contrast: 0.45,
  grain: 0.35,
  roughness: 0.7,
  scale: 4,
  tileable: true,
  seed: 7,
};

// Keep results reachable so the work cannot be optimised away.
let sink: unknown;

describe('specimen hot paths', () => {
  bench('analyze 512x512', () => {
    sink = analyzeImage(rgba, SIZE, SIZE);
  });

  bench('bake 256 tile (albedo/roughness/normal)', () => {
    sink = bakeMaps(material, 256);
  });
});

export { sink };
