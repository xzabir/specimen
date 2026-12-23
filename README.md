# Specimen

[![CI](https://github.com/xzabir/specimen/actions/workflows/ci.yml/badge.svg)](https://github.com/xzabir/specimen/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

_Field notes for surfaces._

Photograph the rust blooming through paint on a gate. Condensation beading
on a cold window at 7am. Photocopier grain on a flyer copied one too many
times. A crack wandering across concrete, ink bleeding into cheap paper,
paint peeling in curls off a sun-baked door.

Specimen pulls a material out of a picture like that — not the photo itself,
tiled and stretched until it falls apart, but a small set of editable
numbers: the colours that are actually there and how much of the frame each
one covers, how hard they contrast, how fine the grain is, roughly how rough
the surface reads. From those numbers it writes a procedural GLSL shader you
can scale forever, recolour, roughen, or calm down.

A texture remembers one wall. A specimen remembers what the wall was _like_.

**Demo:** [xzabir.github.io/specimen](https://xzabir.github.io/specimen/) —
four kept specimens (oxidised steel, cracked concrete, ink in paper,
condensation), or drop in your own photo and tune contrast / grain /
roughness / scale and the palette against a live preview running the exact
shader you'd export. Copy the shader, download it as `.glsl`, take a PNG
tile, or bake albedo / roughness / normal maps.

## Quickstart

Specimen isn't on npm yet, so today you clone it:

```sh
git clone https://github.com/xzabir/specimen.git
cd specimen
npm install
npm run dev        # demo page, locally
```

The library itself is three calls. Hand it pixels, get back a reading;
hand the reading to the material maker; hand the material to the shader
writer:

```ts
import { analyzeImage, createMaterial, generateGLSL } from './src/index';

// From a canvas, a decoded image, anywhere you can get RGBA bytes:
const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);

const analysis = analyzeImage(data, width, height);
// {
//   palette: [
//     { r: 127, g: 65, b: 34, weight: 0.46 },  // rust ground
//     { r: 61, g: 38, b: 27, weight: 0.27 },   // pitted dark
//     { r: 196, g: 120, b: 64, weight: 0.15 }, // fresh bloom
//     { r: 168, g: 150, b: 128, weight: 0.12 },// surviving paint
//   ],
//   meanLuminance: 0.36, contrast: 0.24, grainEnergy: 0.31,
//   edgeDensity: 0.08, dominantHue: 24,
// }

const material = createMaterial(analysis, 'rust');
// MaterialParams: the palette above, plus contrast, grain, roughness,
// scale, tile, seed, pattern — small enough to print on an index card.

const fragmentShader = generateGLSL(material);
// A self-contained GLSL ES 3.00 fragment shader string. The material is
// baked in as constants (uPalette, uContrast, uGrain, uScale, ...), so
// it renders with no uniforms set at all. Expects `in vec2 vUv;` from
// your vertex shader — generateVertexGLSL() writes one.
```

That's the whole loop: photo → numbers → shader. The numbers are small
enough to print on an index card, which is the point — you can edit a
material by hand, commit it, diff it.

## API

### `analyzeImage(pixels, width, height, paletteCount?)`

Reads a surface. `pixels` is a flat RGBA buffer (`ImageData.data`, a
`Uint8ClampedArray`, a plain number array) or flat RGB triples, row by
row, channels 0–255; the length decides which. Transparent pixels
(alpha < 128) are ignored — they say nothing about the surface.
`paletteCount` defaults to 5.

Returns a `SpecimenAnalysis`:

| field           | what it is                                                                                                              |
| --------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `palette`       | dominant colours, ground first, each `{ r, g, b, weight }`; `weight` is the share of the frame that colour covers       |
| `meanLuminance` | average luminance, 0–1                                                                                                  |
| `contrast`      | spread of luminance, 0–1 — hard sun scores high, flat morning light low                                                 |
| `grainEnergy`   | how much of the image's energy lives at fine spatial frequencies, 0–1 — photocopier speckle high, fresh paint near zero |
| `edgeDensity`   | share of the frame that is an edge — cracks, drips, letterforms                                                         |
| `dominantHue`   | hue of the dominant colour in degrees, 0–360; achromatic surfaces report 0 rather than a meaningless angle              |

### `createMaterial(analysis, pattern?)`

Turns a reading into `MaterialParams`, the editable material every
exporter consumes: `palette` (1–8 colours, ground first), `contrast`,
`grain`, `roughness`, `scale` (feature repetitions across the tile,
0.1–64), `tile`, `seed`, and `pattern` — `'rust'`, `'concrete'`,
`'ink'`, `'condensation'`, or `'custom'`. Without a pattern the material
is `custom`: the photo's own palette and temperament. Naming one keeps
the photo's colours but nudges the temperament toward that preset.
`PRESETS` holds the four built-in temperaments if you'd rather start
there, `clampParams(partial)` pulls any hand-edited material back inside
the ranges the shader understands, and `paramsToUniforms(params)`
translates a material into the exact uniform set the shader declares.

### `generateGLSL(params, options?)`

Writes the shader. Takes `MaterialParams` (partial is fine — missing
fields fall back to defaults) and returns a complete GLSL ES 3.00
fragment shader. By default the material is baked in as constants named
like the uniforms — `uPalette[8]`, `uPaletteCount`, `uContrast`,
`uGrain`, `uRoughness`, `uScale`, `uTile`, `uSeed`, `uPattern` — so it
renders with nothing set. Pass `{ uniforms: true }` and the same shader
declares them as real uniforms instead; that is the variant the Three.js
exporter drives, so preview and export cannot drift apart.
`generateVertexGLSL()` writes the matching vertex shader.

The generated shader domain-warps fractal noise so blotches pool and
bleed instead of sitting on a grid, pinches ridged noise into pits and
hairline cracks, walks the palette as a dark-to-light ramp, and adds
fine speckle at the measured grain. With `tile` on, the noise wraps at
an even lattice period, so the material repeats without a seam. See
[docs/how-it-works.md](docs/how-it-works.md) for the full dissection.

### `createThreeMaterial(params, THREE, options?)`

A thin Three.js helper: builds a `THREE.ShaderMaterial` from the uniform
variant of the shader, with the uniforms wired up. Params first, your
own `THREE` namespace second, so the core library stays dependency-free.
`updateThreeMaterial(material, params)` pushes new params in live —
nothing recompiles. Worked example in [examples/three.ts](examples/three.ts).
It is deliberately thin and unlit — the palette already carries the
light the photograph had — see the limits below.

### `bakeMaps(params, size?)`

Bakes the material to texture maps on the CPU: `albedo`, `roughness`,
and a tangent-space `normal` map, each RGBA bytes at `size`² (default
256, or `{ width, height }` for a rectangle). Same recipe as the shader,
for tools that want pixels instead of GLSL. With tiling on, every layer
wraps and the maps repeat without a seam.

### `exportBlender(params, options?)`

Writes a Blender Python script that rebuilds the material as an editable
shader node tree — palette ramp, contrast, roughness variation, grain
bump — instead of freezing it into PNGs. Run it from Blender's Scripting
workspace; re-running replaces the material of the same name.
`exportMaterialJSON(params)` is the material as portable JSON, for
saving, diffing, or hand-editing. See [docs/blender.md](docs/blender.md).

### The small print

Colour and noise helpers are exported too, because a field kit should
open: `medianCutPalette` and `kMeansPalette` (the palette passes on
their own, weighted colours out), `rgbToHex` / `hexToRgb`, `rgbToHsl` /
`hslToRgb`, `luminance`, `paletteRamp`, and deterministic noise —
`valueNoise`, `fbm`, `ridgedFbm`, plus tileable variants that wrap
exactly at an integer period. Same seed, same surface, forever; no
`Math.random` anywhere.

## Honest limits

Lab notebook rules: write down what the instrument can't do.

- **This is not PBR capture.** One photograph under one light cannot tell
  you albedo, roughness, metalness, and height separately, and Specimen
  doesn't pretend otherwise. `roughness` is an educated guess from grain
  and edges. The palette still has the lighting of the day you shot it
  baked in — a specular highlight becomes a pale colour and then haunts
  the shader as chalk. Shoot in flat light.
- **The normal map is derived, not measured.** Baked normals come from a
  height field the recipe invents from its own noise. It will catch
  light plausibly; it is not the topography of your wall.
- **Approximation, not reconstruction.** The shader rebuilds a surface
  with the same palette and temperament. It does not redraw your exact
  crack in the exact place. If you need the crack, keep the photo.
- **Directional features dissolve.** A long scratch, a drip, wood grain
  running one way — the current read has no notion of direction, so these
  melt into the palette. Noted on the roadmap.
- **Tiling wraps the noise, not the features.** With `tile` on, baked
  maps and the shader repeat without a seam — but a strong feature can
  still read as an obvious repeat. Tile it 3×3 and look before shipping.

## Collecting good specimens

Notes from the field, learned the obvious way:

- **Fill the frame.** A photo of a whole gate gives you sky, grass, and a
  palette that describes a garden. Get close enough that the surface is
  the subject.
- **Flat light beats pretty light.** Overcast days are specimen days.
- **Watch the edges.** Vignetting and shadows read as dark colours with
  real weight. Crop tight.
- **Grain needs resolution.** Photocopier speckle photographed from across
  the room is just grey. If the grain matters, get near enough to see it.

Worked example: [examples/rust.md](examples/rust.md) — one gate, end to end.

## Roadmap

- **A real Three.js wrapper.** `createThreeMaterial` is an unlit
  ShaderMaterial and a handshake today. Next: a material that plays with
  scene lights, using the baked height-derived maps so a specimen can sit
  in a lit scene without looking pasted on.
- **More of the surface.** A dominant-direction read (brushed metal, rain
  streaks), two-scale grain for surfaces that are coarse and fine at once,
  like concrete.
- **Camera capture in the demo.** Point a phone at a wall, land straight
  in the shader.
- **Publish to npm**, so the clone-and-dev dance becomes an install.

## Development

```sh
npm install
npm run dev         # demo
npm run typecheck
npm test
npm run lint
npm run build       # demo + library + declarations, all into dist/
```

Tests use synthetic pixel arrays — flat colour, checkerboards, gradients —
because a material extractor should be checkable without a photo library.
See [CONTRIBUTING.md](CONTRIBUTING.md) if you want to add a specimen, a
pass, or a better guess.

## Licence

MIT. See [LICENSE](LICENSE).
