import { test } from 'node:test';
import assert from 'node:assert/strict';

import { extractPalette, analyseImage, makeGLSL } from '../src/specimen.js';

// Pixels are [r, g, b] triples, 0-255, row by row. All fixtures are
// synthetic: if the extractor needs a real photo to be checked, the
// numbers it produces aren't pinned down well enough.

const repeat = (pixel, n) => Array.from({ length: n }, () => [...pixel]);

function solid(width, height, pixel) {
  return repeat(pixel, width * height);
}

function checkerboard(width, height) {
  const pixels = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.push((x + y) % 2 === 0 ? [0, 0, 0] : [255, 255, 255]);
    }
  }
  return pixels;
}

function horizontalGradient(width, height) {
  const pixels = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = Math.round((x / (width - 1)) * 255);
      pixels.push([v, v, v]);
    }
  }
  return pixels;
}

// Rust-ish: mostly one orange-brown, some dark pitting, a little pale tan.
function rustPixels() {
  return [
    ...repeat([128, 64, 32], 60),
    ...repeat([56, 36, 24], 30),
    ...repeat([198, 152, 104], 10),
  ];
}

function assertColourNear(colour, [r, g, b], tolerance = 12) {
  assert.ok(Math.abs(colour.r - r) <= tolerance, `r: ${colour.r} !~= ${r}`);
  assert.ok(Math.abs(colour.g - g) <= tolerance, `g: ${colour.g} !~= ${g}`);
  assert.ok(Math.abs(colour.b - b) <= tolerance, `b: ${colour.b} !~= ${b}`);
}

test('extractPalette finds the dominant colour first', () => {
  const palette = extractPalette(rustPixels(), 3);
  assert.equal(palette.length, 3);
  assertColourNear(palette[0], [128, 64, 32]);
  assertColourNear(palette[1], [56, 36, 24]);
  assertColourNear(palette[2], [198, 152, 104]);
});

test('extractPalette weights sum to 1 and descend', () => {
  const palette = extractPalette(rustPixels(), 3);
  const total = palette.reduce((sum, c) => sum + c.weight, 0);
  assert.ok(Math.abs(total - 1) < 0.02, `weights sum to ${total}`);
  assert.ok(palette[0].weight > palette[1].weight);
  assert.ok(palette[1].weight > palette[2].weight);
  assert.ok(Math.abs(palette[0].weight - 0.6) < 0.05);
});

test('extractPalette hex matches its rgb channels', () => {
  for (const colour of extractPalette(rustPixels(), 3)) {
    assert.match(colour.hex, /^#[0-9a-f]{6}$/i);
    const [r, g, b] = [1, 3, 5].map((i) =>
      parseInt(colour.hex.slice(i, i + 2), 16),
    );
    assertColourNear(colour, [r, g, b], 1);
  }
});

test('extractPalette respects the requested count', () => {
  const pixels = [
    ...repeat([255, 0, 0], 10),
    ...repeat([0, 255, 0], 10),
    ...repeat([0, 0, 255], 10),
    ...repeat([255, 255, 0], 10),
  ];
  assert.equal(extractPalette(pixels, 2).length, 2);
  assert.equal(extractPalette(pixels, 4).length, 4);
  assert.ok(extractPalette(pixels).length <= 5, 'default count is at most 5');
});

test('extractPalette of a flat colour is that colour, weight 1', () => {
  const palette = extractPalette(solid(4, 4, [90, 120, 140]), 5);
  assert.equal(palette.length, 1);
  assertColourNear(palette[0], [90, 120, 140]);
  assert.ok(Math.abs(palette[0].weight - 1) < 0.001);
});

test('extractPalette of no pixels is empty, not a crash', () => {
  assert.deepEqual(extractPalette([], 5), []);
});

test('extractPalette is deterministic', () => {
  assert.deepEqual(extractPalette(rustPixels(), 3), extractPalette(rustPixels(), 3));
});

test('analyseImage echoes dimensions and carries a palette', () => {
  const analysis = analyseImage(rustPixels(), 10, 10);
  assert.equal(analysis.width, 10);
  assert.equal(analysis.height, 10);
  assert.ok(Array.isArray(analysis.palette));
  assert.ok(analysis.palette.length >= 1);
  assertColourNear(analysis.palette[0], [128, 64, 32]);
});

test('analyseImage: flat surface has no contrast and no grain', () => {
  const analysis = analyseImage(solid(8, 8, [128, 128, 128]), 8, 8);
  assert.ok(analysis.contrast < 0.01, `contrast ${analysis.contrast}`);
  assert.ok(analysis.grain < 0.01, `grain ${analysis.grain}`);
  assert.ok(Math.abs(analysis.brightness - 0.5) < 0.05);
});

test('analyseImage: brightness runs dark to light within 0..1', () => {
  const dark = analyseImage(solid(4, 4, [0, 0, 0]), 4, 4);
  const light = analyseImage(solid(4, 4, [255, 255, 255]), 4, 4);
  assert.ok(dark.brightness < 0.05);
  assert.ok(light.brightness > 0.95);
  for (const a of [dark, light]) {
    assert.ok(a.brightness >= 0 && a.brightness <= 1);
    assert.ok(a.contrast >= 0 && a.contrast <= 1);
    assert.ok(a.grain >= 0 && a.grain <= 1);
  }
});

test('analyseImage: checkerboard is high contrast, high grain', () => {
  const analysis = analyseImage(checkerboard(8, 8), 8, 8);
  assert.ok(analysis.contrast > 0.4, `contrast ${analysis.contrast}`);
  assert.ok(analysis.grain > 0.5, `grain ${analysis.grain}`);
  assert.ok(Math.abs(analysis.brightness - 0.5) < 0.05);
});

test('analyseImage: smooth gradient has far less grain than a checkerboard', () => {
  const gradient = analyseImage(horizontalGradient(32, 8), 32, 8);
  const checker = analyseImage(checkerboard(32, 8), 32, 8);
  assert.ok(gradient.grain < 0.2, `gradient grain ${gradient.grain}`);
  assert.ok(gradient.grain < checker.grain);
  assert.ok(gradient.contrast > 0.1, 'a full black-to-white ramp has contrast');
});

test('analyseImage rejects empty input', () => {
  assert.throws(() => analyseImage([], 0, 0));
});

test('makeGLSL emits a fragment shader with the palette baked in', () => {
  const analysis = analyseImage(rustPixels(), 10, 10);
  const shader = makeGLSL(analysis);
  assert.equal(typeof shader, 'string');
  assert.match(shader, /precision\s+\w+\s+float\s*;/);
  assert.match(shader, /void\s+main\s*\(/);
  assert.match(shader, /gl_FragColor/);
  // Dominant rust colour present, as a hex comment or normalised vec3.
  const dominant = analysis.palette[0];
  const asVec3 = [dominant.r, dominant.g, dominant.b]
    .map((v) => (v / 255).toFixed(3))
    .join(', ');
  assert.ok(
    shader.toLowerCase().includes(dominant.hex.toLowerCase()) ||
      shader.includes(asVec3),
    `shader should carry ${dominant.hex} / vec3(${asVec3})`,
  );
});

test('makeGLSL exposes grain and contrast as uniforms', () => {
  const shader = makeGLSL(analyseImage(checkerboard(8, 8), 8, 8));
  assert.match(shader, /uniform\s+vec2\s+u_resolution\s*;/);
  assert.match(shader, /uniform\s+float\s+u_grain\s*;/);
  assert.match(shader, /uniform\s+float\s+u_contrast\s*;/);
});

test('makeGLSL still produces a shader for an empty palette', () => {
  const shader = makeGLSL({
    width: 0,
    height: 0,
    palette: [],
    brightness: 0.5,
    contrast: 0,
    grain: 0,
  });
  assert.match(shader, /void\s+main\s*\(/);
  assert.match(shader, /gl_FragColor/);
});

test('makeGLSL is deterministic for the same analysis', () => {
  const analysis = analyseImage(rustPixels(), 10, 10);
  assert.equal(makeGLSL(analysis), makeGLSL(analysis));
});
