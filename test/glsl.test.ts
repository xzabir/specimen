import { describe, expect, it } from 'vitest';

import { generateGLSL } from '../src/exporters/glsl';
import type { MaterialParams } from '../src/core/types';

// The GLSL export is a string a stranger pastes into their renderer, so
// it is checked like one: palette colours present, uniforms declared
// when asked for, and never a NaN where a number should be.

function material(overrides: Partial<MaterialParams> = {}): MaterialParams {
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
    tile: true,
    seed: 7,
    pattern: 'rust',
    ...overrides,
  };
}

const hexOf = ({ r, g, b }: { r: number; g: number; b: number }) =>
  '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** A colour counts as present as a hex comment or normalised vec3. */
function carriesColour(source: string, colour: { r: number; g: number; b: number }): boolean {
  if (source.toLowerCase().includes(hexOf(colour))) return true;
  const channels = [colour.r, colour.g, colour.b].map((v) => v / 255);
  const pattern = new RegExp(
    channels.map((v) => v.toFixed(3).slice(0, 5).replace('.', '\\.')).join('[^0-9]+'),
  );
  return pattern.test(source);
}

describe('generateGLSL', () => {
  it('emits a complete fragment shader', () => {
    const source = generateGLSL(material());
    expect(source).toMatch(/precision\s+\w+\s+float\s*;/);
    expect(source).toMatch(/void\s+main\s*\(/);
    expect(source).toMatch(/gl_FragColor|fragColor/);
  });

  it('bakes every palette colour into the shader', () => {
    const params = material();
    const source = generateGLSL(params);
    for (const colour of params.palette) {
      expect(carriesColour(source, colour), `missing ${hexOf(colour)}`).toBe(true);
    }
    expect(source).toContain('uPaletteCount = 3');
  });

  it('declares the material as uniforms when asked', () => {
    const source = generateGLSL(material(), { uniforms: true });
    expect(source).toMatch(/uniform\s+vec3\s+uPalette\[\d+\]\s*;/);
    expect(source).toMatch(/uniform\s+int\s+uPaletteCount\s*;/);
    expect(source).toMatch(/uniform\s+float\s+uContrast\s*;/);
    expect(source).toMatch(/uniform\s+float\s+uGrain\s*;/);
    expect(source).toMatch(/uniform\s+float\s+uScale\s*;/);
    expect(source).toMatch(/uniform\s+float\s+uSeed\s*;/);
  });

  it('baked mode needs no uniforms: the same names are constants', () => {
    const source = generateGLSL(material());
    expect(source).not.toMatch(/^\s*uniform\s/m);
    expect(source).toMatch(/const\s+float\s+uGrain\s*=\s*0\.3500\s*;/);
    expect(source).toMatch(/const\s+float\s+uContrast\s*=\s*0\.4500\s*;/);
  });

  it('contains no NaN, Infinity or undefined', () => {
    const source = generateGLSL(material());
    expect(source).not.toMatch(/\bNaN\b/);
    expect(source).not.toMatch(/\bInfinity\b/);
    expect(source).not.toMatch(/\bundefined\b/);
  });

  it('survives non-finite parameters without emitting NaN', () => {
    const source = generateGLSL(
      material({ grain: NaN, contrast: Infinity, scale: NaN, seed: NaN, roughness: -Infinity }),
    );
    expect(source).toMatch(/void\s+main\s*\(/);
    expect(source).not.toMatch(/\bNaN\b|\bInfinity\b|\bundefined\b/);
  });

  it('still produces a shader for an empty palette', () => {
    const source = generateGLSL(material({ palette: [] }));
    expect(source).toMatch(/void\s+main\s*\(/);
    expect(source).not.toMatch(/\bNaN\b|\bundefined\b/);
  });

  it('still produces a shader for a single-colour palette', () => {
    const only = { r: 90, g: 120, b: 140 };
    const source = generateGLSL(material({ palette: [only] }));
    expect(source).toMatch(/void\s+main\s*\(/);
    expect(carriesColour(source, only)).toBe(true);
    expect(source).toContain('uPaletteCount = 1');
    expect(source).not.toMatch(/\bNaN\b|\bundefined\b/);
  });

  it('is deterministic for the same material', () => {
    expect(generateGLSL(material())).toBe(generateGLSL(material()));
    expect(generateGLSL(material(), { uniforms: true })).toBe(
      generateGLSL(material(), { uniforms: true }),
    );
  });

  it('changing the palette changes the shader', () => {
    const teal = material({
      palette: [
        { r: 18, g: 60, b: 58 },
        { r: 64, g: 160, b: 150 },
      ],
    });
    const source = generateGLSL(teal);
    expect(source).not.toBe(generateGLSL(material()));
    expect(carriesColour(source, teal.palette[1]!)).toBe(true);
  });

  it('grain, scale and tile are reflected in the baked constants', () => {
    const calm = generateGLSL(material({ grain: 0, scale: 2, tile: false }));
    const rough = generateGLSL(material({ grain: 1, scale: 12, tile: true }));
    expect(calm).not.toBe(rough);
    expect(calm).toMatch(/uGrain\s*=\s*0\.0000/);
    expect(rough).toMatch(/uGrain\s*=\s*1\.0000/);
    expect(calm).toMatch(/uTile\s*=\s*0\.0000/);
    expect(rough).toMatch(/uTile\s*=\s*1\.0000/);
  });

  it('builds the surface from noise, not a flat fill', () => {
    const source = generateGLSL(material());
    expect(source).toMatch(/noise|fbm/i);
    expect(source).toMatch(/hash/i);
  });
});
