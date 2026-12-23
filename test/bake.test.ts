import { describe, expect, it } from 'vitest';

import { bakeMaps, type BakeParams } from '../src/core/bake';
import { fbmTileable, valueNoiseTileable } from '../src/core/noise';

// Baked maps are what Blender/Three.js actually consume, so they are
// checked as data: exact size, values in range, normals pointing out
// of the surface, and edges that meet their opposite side without a
// seam. The tileable noise underneath gets the same continuity check
// directly.

function material(overrides: BakeParams = {}): BakeParams {
  return {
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
    ...overrides,
  };
}

/** One channel of an RGBA map: min, max, mean, in byte units. */
function channelStats(map: Uint8ClampedArray, channel: number) {
  let min = 255;
  let max = 0;
  let sum = 0;
  const n = map.length / 4;
  for (let i = 0; i < n; i++) {
    const v = map[i * 4 + channel]!;
    min = Math.min(min, v);
    max = Math.max(max, v);
    sum += v;
  }
  return { min, max, mean: sum / n };
}

describe('bakeMaps', () => {
  it('bakes albedo, roughness and normal at the requested size', () => {
    const maps = bakeMaps(material(), 64);
    for (const map of [maps.albedo, maps.roughness, maps.normal]) {
      expect(map).toBeInstanceOf(Uint8ClampedArray);
      expect(map.length).toBe(64 * 64 * 4);
    }
  });

  it('honours other sizes, including a 256 tile and a rectangle', () => {
    expect(bakeMaps(material(), 32).albedo.length).toBe(32 * 32 * 4);
    expect(bakeMaps(material(), 256).albedo.length).toBe(256 * 256 * 4);
    expect(bakeMaps(material(), { width: 64, height: 32 }).normal.length).toBe(64 * 32 * 4);
  });

  it('rejects a nonsense size', () => {
    expect(() => bakeMaps(material(), 0)).toThrow();
    expect(() => bakeMaps(material(), -4)).toThrow();
  });

  it('keeps alpha opaque and every value a byte', () => {
    const maps = bakeMaps(material(), 64);
    for (const map of [maps.albedo, maps.roughness, maps.normal]) {
      expect(channelStats(map, 3)).toEqual({ min: 255, max: 255, mean: 255 });
      for (let c = 0; c < 3; c++) {
        const { min, max } = channelStats(map, c);
        expect(min).toBeGreaterThanOrEqual(0);
        expect(max).toBeLessThanOrEqual(255);
      }
    }
  });

  it('normal map points out of the surface (z positive everywhere)', () => {
    const { normal } = bakeMaps(material(), 128);
    // Tangent-space encoding: z = blue/255*2-1, so blue above 127 is
    // a normal leaning out of the surface, never into it.
    const z = channelStats(normal, 2);
    expect(z.min).toBeGreaterThan(127);
    expect(z.mean).toBeGreaterThan(180);
    // Mostly "up", not sideways noise: x/y average near neutral.
    expect(Math.abs(channelStats(normal, 0).mean - 127.5)).toBeLessThan(20);
    expect(Math.abs(channelStats(normal, 1).mean - 127.5)).toBeLessThan(20);
    // But not flat either — there is relief to light.
    expect(channelStats(normal, 0).max - channelStats(normal, 0).min).toBeGreaterThan(20);
  });

  it('albedo is built from the palette, not some other colours', () => {
    const params = material();
    const { albedo } = bakeMaps(params, 128);
    const mean = [0, 1, 2].map((c) => channelStats(albedo, c).mean);
    // Mean albedo lands inside the palette's bounding box, with a
    // little room for grain and crack darkening.
    (['r', 'g', 'b'] as const).forEach((channel, c) => {
      const values = params.palette!.map((p) => p[channel]);
      expect(mean[c]).toBeGreaterThanOrEqual(Math.min(...values) - 32);
      expect(mean[c]).toBeLessThanOrEqual(Math.max(...values) + 32);
    });
    // And it actually varies — a flat fill is not a material.
    const red = channelStats(albedo, 0);
    expect(red.max - red.min).toBeGreaterThan(30);
  });

  it('roughness map reflects the material roughness', () => {
    const rough = channelStats(bakeMaps(material({ roughness: 0.9 }), 64).roughness, 0);
    const smooth = channelStats(bakeMaps(material({ roughness: 0.1 }), 64).roughness, 0);
    expect(rough.mean).toBeGreaterThan(smooth.mean);
    expect(rough.mean).toBeGreaterThan(180);
    expect(smooth.mean).toBeLessThan(80);
  });

  it('tiles seamlessly: opposite edges meet without a seam', () => {
    const size = 128;
    const { albedo } = bakeMaps(material({ tileable: true }), size);
    const meanGap = (a: (i: number) => number, b: (i: number) => number) => {
      let sum = 0;
      for (let i = 0; i < size; i++) sum += Math.abs(a(i) - b(i));
      return sum / size;
    };
    for (let c = 0; c < 3; c++) {
      const at = (x: number, y: number) => albedo[(y * size + x) * 4 + c]!;
      // Left edge against right edge (they touch when tiled), compared
      // with the ordinary step between neighbouring interior columns.
      const seamX = meanGap(
        (y) => at(0, y),
        (y) => at(size - 1, y),
      );
      const stepX = meanGap(
        (y) => at(size / 2, y),
        (y) => at(size / 2 + 1, y),
      );
      expect(seamX, `channel ${c} vertical seam`).toBeLessThan(stepX * 2.5 + 4);

      const seamY = meanGap(
        (x) => at(x, 0),
        (x) => at(x, size - 1),
      );
      const stepY = meanGap(
        (x) => at(x, size / 2),
        (x) => at(x, size / 2 + 1),
      );
      expect(seamY, `channel ${c} horizontal seam`).toBeLessThan(stepY * 2.5 + 4);
    }
  });

  it('is deterministic, and a new seed gives a new surface', () => {
    const checksum = (map: Uint8ClampedArray) => {
      let sum = 0;
      for (let i = 0; i < map.length; i += 7) sum += map[i]!;
      return sum;
    };
    const first = bakeMaps(material({ seed: 7 }), 64);
    const again = bakeMaps(material({ seed: 7 }), 64);
    const other = bakeMaps(material({ seed: 8 }), 64);
    expect(again.albedo).toEqual(first.albedo);
    expect(again.normal).toEqual(first.normal);
    expect(checksum(other.albedo)).not.toBe(checksum(first.albedo));
  });

  it('bakes from an analysis-shaped input (palette + grainEnergy)', () => {
    const maps = bakeMaps({ palette: material().palette, grainEnergy: 0.6, contrast: 0.8 }, 32);
    expect(maps.albedo.length).toBe(32 * 32 * 4);
    expect(channelStats(maps.normal, 2).min).toBeGreaterThan(127);
  });
});

describe('tileable noise', () => {
  it('value noise is continuous across the tile edge, exactly', () => {
    for (const period of [1, 4, 7]) {
      for (const t of [0, 0.13, 0.37, 0.61, 0.89]) {
        const y = t * period;
        expect(valueNoiseTileable(0, y, period, 7)).toBeCloseTo(
          valueNoiseTileable(period, y, period, 7),
          10,
        );
        expect(valueNoiseTileable(y, 0, period, 7)).toBeCloseTo(
          valueNoiseTileable(y, period, period, 7),
          10,
        );
      }
    }
  });

  it('fbm is continuous across the tile edge, exactly', () => {
    for (const t of [0, 0.21, 0.53, 0.97]) {
      const y = t * 4;
      expect(fbmTileable(0, y, 4, { seed: 7 })).toBeCloseTo(fbmTileable(4, y, 4, { seed: 7 }), 10);
      expect(fbmTileable(y, 0, 4, { seed: 7 })).toBeCloseTo(fbmTileable(y, 4, 4, { seed: 7 }), 10);
    }
  });

  it('stays in range, varies across the tile, and is deterministic', () => {
    const values: number[] = [];
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        values.push(fbmTileable(x / 8, y / 8, 4, { seed: 3 }));
      }
    }
    expect(values.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.1);
    expect(fbmTileable(0.31, 0.77, 4, { seed: 3 })).toBe(fbmTileable(0.31, 0.77, 4, { seed: 3 }));
    expect(fbmTileable(0.31, 0.77, 4, { seed: 4 })).not.toBe(
      fbmTileable(0.31, 0.77, 4, { seed: 3 }),
    );
  });
});
