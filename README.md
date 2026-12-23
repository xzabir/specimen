# Specimen

Field notes for surfaces.

Photograph the rust blooming through the paint on a gate. The condensation
beading on a cold window at 7am. Photocopier grain on a flyer that's been
copied one too many times. A crack wandering across concrete, ink bleeding
into cheap paper, paint peeling in curls off a sun-baked door.

Specimen takes a picture like that and pulls a material out of it — not the
photo itself, tiled and stretched until it falls apart, but a small set of
editable numbers: the colours that are actually there, how hard they contrast,
how fine the grain is. From those numbers it writes a procedural shader you
can scale forever, recolour, roughen, calm down.

A texture remembers one wall. A specimen remembers what the wall was *like*.

## Status: v0.1, honestly

This is the first cut, and it is small on purpose.

What works:

- Palette extraction from raw pixels — the dominant colours, weighted by how
  much of the frame they cover.
- A rough read of the surface: overall brightness, contrast, and grain
  (how much neighbouring pixels jump around — photocopier speckle scores
  high, a smooth painted wall scores low).
- Exporting that read as a self-contained GLSL fragment shader.
- The demo in `index.html`: three built-in specimens (oxidised steel,
  cracked concrete, ink in paper), upload or drag in your own photo,
  tune scale/grain/contrast/palette-mix against a live preview running
  the exact exported shader, then copy or download the GLSL — or a PNG
  tile for Blender.

What doesn't, yet:

- The library itself still just takes pixels. Image loading lives in the
  demo page, not in `src/specimen.js`.
- The shader is an approximation, not a reconstruction. It rebuilds a
  surface with the same palette and temperament; it does not redraw your
  exact crack in the exact place. If you need the crack, keep the photo.
- No tileability fix yet. The noise in the shader wraps, but strong
  directional features in the source (a long scratch, a drip) aren't
  understood as features — they just melt into the palette.
- Three.js and Blender exports are on the roadmap, not in the box.

## How extraction works

Three passes over the pixels, no magic:

1. **Palette.** Pixels are bucketed into a coarse colour grid and the
   heaviest buckets win, each refined to the average colour of the pixels
   that fell into it. Ask for five colours from a rust photo and you tend to
   get something like: deep brown-black in the pits, two oranges, a dusty
   tan where the paint survives, and a pale grey where the light caught it.
   Each colour comes back with a `weight` — its share of the frame — so
   downstream code knows the tan is the ground and the bright orange is an
   accent, not the other way round.

2. **Contrast and brightness.** Luminance of every pixel, averaged
   (brightness) and spread (contrast). Cracked concrete in hard sun:
   high contrast. Condensation on glass in flat morning light: low
   contrast, high brightness. These two numbers decide how aggressively
   the shader separates its colours.

3. **Grain.** The average jump between neighbouring pixels. Fine, busy
   surfaces — photocopier grain, sandpaper, bleeding ink feathering into
   paper fibres — jump a lot from pixel to pixel. Smooth ones — still
   water, fresh paint — barely jump at all. Grain sets the scale and
   strength of the fine noise layer in the shader.

That's the whole specimen: a palette with weights, three numbers, and the
dimensions it came from. Small enough to print on an index card, which is
the point — you can edit it by hand.

## Usage

```js
import { extractPalette, analyseImage, makeGLSL } from './src/specimen.js';

// Pixels are [r, g, b] triples, 0–255, row by row.
const pixels = [
  [122, 62, 32], [130, 68, 36], [64, 40, 28],
  [196, 120, 64], [128, 66, 34], [58, 36, 26],
];

const palette = extractPalette(pixels, 3);
// [
//   { r: 127, g: 65, b: 34, hex: '#7f4122', weight: 0.5 },
//   { r: 61,  g: 38, b: 27, hex: '#3d261b', weight: 0.33 },
//   { r: 196, g: 120, b: 64, hex: '#c47840', weight: 0.17 },
// ]

const analysis = analyseImage(pixels, 3, 2);
// { width: 3, height: 2, palette: [...], brightness: 0.35,
//   contrast: 0.21, grain: 0.24 }

const shader = makeGLSL(analysis);
// A GLSL fragment shader string, ready to drop into a WebGL program,
// Shadertoy-style harness, or a <canvas> of your own.
```

## What the GLSL looks like

`makeGLSL` bakes the palette in as constants and exposes the temperament as
uniforms, so you can keep tweaking after export:

```glsl
precision mediump float;

uniform vec2  u_resolution;
uniform float u_scale;    // how large the surface features are
uniform float u_grain;    // fine speckle, from the source photo
uniform float u_contrast; // how hard the colours separate

// palette, heaviest first
const vec3 C0 = vec3(0.498, 0.255, 0.133); // #7f4122
const vec3 C1 = vec3(0.239, 0.149, 0.106); // #3d261b
const vec3 C2 = vec3(0.769, 0.471, 0.251); // #c47840

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
             f.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution * u_scale;
  float n = noise(uv * 4.0) * 0.65 + noise(uv * 16.0) * 0.35;
  n = clamp((n - 0.5) * (0.5 + u_contrast) + 0.5, 0.0, 1.0);
  vec3 col = mix(C1, C0, smoothstep(0.25, 0.55, n));
  col = mix(col, C2, smoothstep(0.65, 0.9, n));
  col += (hash(gl_FragCoord.xy) - 0.5) * u_grain * 0.35;
  gl_FragColor = vec4(col, 1.0);
}
```

Scale it up and it stays rust. Push `u_grain` and it goes from cast iron to
sandpaper. Swap `C2` for a teal and the same specimen becomes oxidised
copper — which is the kind of lie a material library should let you tell.

## Collecting good specimens

Notes from the field, learned the obvious way:

- **Fill the frame.** A photo of a whole gate gives you sky, grass, and a
  palette that describes a garden. Get close enough that the surface is
  the subject.
- **Flat light beats pretty light.** A specular highlight becomes a pale
  colour in the palette and then haunts the shader as chalk. Overcast
  days are specimen days.
- **Watch the edges.** Vignetting and shadows read as dark colours with
  real weight. Crop tight.
- **Grain needs resolution.** Photocopier speckle photographed from across
  the room is just grey. If the grain matters, get near enough to see it.

See [`examples/rust.md`](examples/rust.md) for a worked example.

## Roadmap

- **Three.js material export** — `makeThreeMaterial(analysis)` returning a
  `ShaderMaterial` with the uniforms wired up, plus a small demo page.
- **Blender-compatible export** — bake the shader to tileable albedo /
  roughness / bump maps, and later a node-group export so the parameters
  stay editable inside Blender instead of freezing into PNGs.
- **Tileability fixes** — wrap-aware noise is in; the harder part is
  detecting strong directional features (drips, scratches, cracks) and
  either repeating them deliberately or dissolving them honestly.
- **Camera capture** — collecting a specimen is one step in the demo
  already; pointing a phone camera at a wall and landing straight in
  the shader is the next one.
- **More of the surface** — a roughness estimate, a dominant direction
  (brushed metal, wood grain, rain streaks), and a two-scale grain read
  for surfaces that are coarse and fine at once, like concrete.

## Development

No dependencies. Node's built-in test runner:

```sh
node --test
```

Tests use synthetic pixel arrays — flat colour, checkerboards, gradients —
because a material extractor should be checkable without a photo library.

## Licence

MIT. See [LICENSE](LICENSE).
