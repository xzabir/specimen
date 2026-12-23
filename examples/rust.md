# Example: rust on a gate

_A worked specimen, end to end. The numbers below are illustrative of what
a close-up rust photo tends to produce — your gate will differ, that's
rather the point._

## Collecting it

Get close. Fill the frame with the worst patch: where the paint has
lifted, the orange is blooming, and the pits have gone almost black. Shoot
on an overcast day or in open shade — direct sun puts a white specular
streak across the metal, and that streak becomes a pale colour in the
palette that then shows up in the shader as chalk dust that was never on
the gate.

Crop out the edges. Any grass, sky, or shadow creeping in gets real weight
in the palette and dilutes the specimen.

## Reading it

```ts
import { analyzeImage, createMaterial, generateGLSL } from '../src/index';

// pixels: RGBA bytes from the cropped photo (ImageData.data), row by row
const analysis = analyzeImage(pixels, width, height);
```

A typical read:

```ts
{
  palette: [
    { r: 127, g: 65, b: 34, weight: 0.46 },   // rust ground
    { r: 61, g: 38, b: 27, weight: 0.27 },    // pitted dark
    { r: 196, g: 120, b: 64, weight: 0.15 },  // fresh bloom
    { r: 168, g: 150, b: 128, weight: 0.12 }, // surviving paint
  ],
  meanLuminance: 0.36,
  contrast: 0.24,
  grainEnergy: 0.31,
  edgeDensity: 0.08,
  dominantHue: 24,
}
```

How to read that as a surface:

- **The ground is orange-brown, not dark.** Nearly half the frame is
  `#7f4122`, so the shader should live there and visit the dark pits, not
  the other way round. Weight is what stops every rust shader from looking
  like burnt toast.
- **Contrast 0.24** is moderate: pits and bloom separate clearly, but
  nothing is near black or white. Push `contrast` up in the material and
  it turns graphic; pull it down and it goes dusty.
- **Grain 0.31** is busy. Rust is fine-grained at close range — that
  number is what keeps the shader from looking like smooth camouflage.
- **Edge density 0.08** is the pitting talking: a real share of the frame
  is boundary between bloom and pit.

## Making the material

```ts
const material = createMaterial(analysis, 'rust');
```

Naming the pattern keeps the gate's exact colours but leans the
temperament toward the rust preset — blooming patches that pit and spread
from dark centres. Leave the pattern off and you get `custom`: the photo's
own numbers, unleaned. Either way the material is plain data now —
palette, contrast, grain, roughness, scale, tile, seed, pattern — and
the seed is hashed from the reading, so this gate always becomes this
surface.

## Exporting it

```ts
const fragmentShader = generateGLSL(material);
```

The material is baked into the shader as constants — `uPalette` sorted
dark to light for the ramp, `uContrast`, `uGrain`, `uScale`, `uSeed` and
friends alongside — so it renders in any WebGL2 context with a vertex
shader passing `vUv`, no uniforms to set. Want to tweak it live instead?
`generateGLSL(material, { uniforms: true })` declares the same names as
uniforms, which is what `createThreeMaterial(material, THREE)` drives —
see [three.ts](three.ts) in this folder. Want it in Blender? The node
tree or the baked tiles, both in [docs/blender.md](../docs/blender.md).

## Bending it

The material is a starting point, not a cage:

- Swap the fresh-bloom colour (`#c47840`) for a teal and the same numbers
  become oxidised copper.
- Drop the surviving-paint colour from the palette and the surface is all
  rust, no paint left in it.
- Raise `scale` and lower `grain` for the same rust seen from across
  the street.
- Same gate, ten years later: darken the ground, raise contrast, let the
  paint weight fall to almost nothing.

## Known limits, for this gate specifically

- The shader reproduces the _kind_ of rust, not this gate's exact bloom
  shapes or drip streaks. Directional features dissolve into the noise
  for now.
- If your photo caught a highlight, it is in the palette. Reshoot in
  shade rather than trying to edit it out downstream.
- A baked tile repeats without a seam, but rust's dark pits are exactly
  what the eye tracks across a repeat. Tile it 3×3 and look before
  shipping.
