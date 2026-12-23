# Example: rust on a gate

A worked specimen, end to end. The numbers below are illustrative of what a
close-up rust photo tends to produce — your gate will differ, that's rather
the point.

## Collecting it

Get close. Fill the frame with the worst patch: where the paint has lifted,
the orange is blooming, and the pits have gone almost black. Shoot on an
overcast day or in open shade — direct sun puts a white specular streak
across the metal, and that streak becomes a pale colour in the palette that
then shows up in the shader as chalk dust that was never on the gate.

Crop out the edges. Any grass, sky, or shadow creeping in gets real weight
in the palette and dilutes the specimen.

## Reading it

```js
import { analyseImage, makeGLSL } from '../src/specimen.js';

// pixels: [r, g, b] triples from the cropped photo, row by row
const analysis = analyseImage(pixels, width, height);
```

A typical read:

```js
{
  width: 1024,
  height: 1024,
  palette: [
    { r: 127, g: 65,  b: 34,  hex: '#7f4122', weight: 0.46 }, // rust ground
    { r: 61,  g: 38,  b: 27,  hex: '#3d261b', weight: 0.27 }, // pitted dark
    { r: 196, g: 120, b: 64,  hex: '#c47840', weight: 0.15 }, // fresh bloom
    { r: 168, g: 150, b: 128, hex: '#a89680', weight: 0.12 }, // surviving paint
  ],
  brightness: 0.36,
  contrast: 0.24,
  grain: 0.31,
}
```

How to read that as a surface:

- **The ground is orange-brown, not dark.** Nearly half the frame is
  `#7f4122`, so the shader should live there and visit the dark pits,
  not the other way round. Weight is what stops every rust shader from
  looking like burnt toast.
- **Contrast 0.24** is moderate: pits and bloom separate clearly, but
  nothing is near black or white. Push `u_contrast` up and it turns
  graphic; pull it down and it goes dusty.
- **Grain 0.31** is busy. Rust is fine-grained at close range — that
  number is what keeps the shader from looking like smooth camouflage.

## Exporting it

```js
const shader = makeGLSL(analysis);
```

The palette is baked in as `vec3` constants (heaviest first) and the
temperament stays adjustable through uniforms:

- `u_scale` — feature size. Low values: big slow blooms, like a hull.
  High values: fine pitting, like a nail head.
- `u_grain` — start near the measured 0.31. Toward 0 it reads as cast
  iron; toward 1, sandpaper.
- `u_contrast` — start near 0.24.

## Bending it

The specimen is a starting point, not a cage:

- Swap the fresh-bloom colour (`#c47840`) for a teal and the same numbers
  become oxidised copper.
- Drop the surviving-paint colour and renormalise the weights for rust
  with no paint left in it.
- Raise `u_scale` and lower `u_grain` for the same rust seen from across
  the street.

## Known limits

- The shader reproduces the *kind* of rust, not this gate's exact bloom
  shapes or drip streaks. Directional features dissolve into the noise
  for now (see the tileability/feature item on the roadmap).
- If your photo caught a highlight, it is in the palette. Reshoot in
  shade rather than trying to edit it out downstream.
