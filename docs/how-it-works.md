# How it works

_Dissection notes. Everything below is small enough to check by hand, and
that's deliberate — if a step can't be explained on an index card, it
doesn't belong in the instrument yet._

Specimen is three stages: a **reading** (`analyzeImage`) that turns pixels
into a handful of numbers, a **material** (`createMaterial`) that turns
the reading into editable `MaterialParams`, and **exporters**
(`generateGLSL`, `createThreeMaterial`, `exportBlender`, `bakeMaps`) that
turn those numbers back into a surface. Exporters only ever consume
`MaterialParams`, never pixels, so a material can be saved, hand-edited,
and re-exported without the photo it came from.

## The reading

### 1. Palette

Median-cut, with one deliberate deviation. Pixels are sampled (capped, so
a 50-megapixel photo doesn't slow the read), transparent ones skipped,
and repeatedly split into boxes along whichever channel ranges widest.
The textbook split point is the population median — but on a photograph
with one dominant colour the median falls inside that colour and slices
it in half, inventing two equal colours where the frame has one lead and
two supports. Instead the split minimises total within-box variance
(Otsu's criterion), which lands in the valley between colour clusters
and coincides with the median on smooth gradients.

Each colour comes back with a `weight` — its share of the frame, heaviest
first. Weight is what stops every rust shader from looking like burnt
toast: the tan is the ground, the bright orange is an accent, not the
other way round. Ask for five colours from a rust photo and you tend to
get: deep brown-black in the pits, two oranges, a dusty tan where the
paint survives, a pale grey where the light caught it. A flat image
returns one colour however many you ask for.

### 2. Brightness and contrast

Luminance of every pixel (Rec. 709 weights), averaged for
`meanLuminance`, spread — standard deviation, scaled — for `contrast`.
Cracked concrete in hard sun: high contrast. Condensation on glass in
flat morning light: low contrast, high brightness. These two numbers
decide how aggressively the shader separates its colours, and they are
also where the lighting of the day leaks in. There is no way around that
from a single photo; the field notes just say shoot in flat light. The
reading also notes the `dominantHue` — a saturation-weighted circular
mean, so near-grey pixels don't get to vote on an angle they don't have.

### 3. Grain and edges

Grain is measured in the frequency domain, because neighbour differences
can't tell fine speckle from one hard crack: speckle puts its energy at
high spatial frequencies, a crack spreads it across all of them. A small
2D FFT of the luminance plane gives a radial power spectrum;
`grainEnergy` is the high-frequency share of that energy, scaled by
contrast. Photocopier grain and sandpaper score high; smooth paint
barely registers. Alongside it, a Sobel pass reports `edgeDensity` — the
share of the frame that is an edge: cracks, drips, letterforms.

One known blindness: grain is a single number, so a surface that is coarse
_and_ fine at once (concrete: big aggregate, fine sand) gets averaged into
a middle reading that describes neither scale. A two-scale read is on the
roadmap.

## The material

`createMaterial` translates the reading field by field: palette as
measured, contrast as measured, grain from `grainEnergy`, scale pushed
finer by grain and edges (busier surfaces are finer surfaces), roughness
guessed from grain and edges — flat and smooth reads polished, busy and
edgy reads like it would catch on a fingertip. It is a guess, in both
senses, and should be treated as a starting slider position, not a
measurement. Naming a pattern (`rust`, `concrete`, `ink`,
`condensation`) keeps the photo's colours but leans the temperament
toward that preset: rust behaviour in your gate's exact oranges. The seed
is hashed from the palette and the measured numbers, so the same photo
always becomes the same surface.

## The writing

`generateGLSL` bakes the material into a GLSL ES 3.00 fragment shader as
constants — `uPalette[8]` with `uPaletteCount`, `uContrast`, `uGrain`,
`uRoughness`, `uScale`, `uTile`, `uSeed`, `uPattern` — or, with
`{ uniforms: true }`, declares the same names as uniforms for a host
renderer to drive. The palette arrives dominant-first, but a ramp wants
an order, so the shader sorts its palette dark to light itself; baked
constants and uniforms render the same surface either way. The vertex
side only has to pass `in vec2 vUv;` — `generateVertexGLSL()` writes it.

Inside, four things happen:

1. **Domain-warped fractal noise** forms the body. Plain fbm sits on a
   grid and reads as camouflage; warping the domain with more fbm makes
   blotches pool and bleed into each other. This is most of what makes it
   read as a material instead of a pattern.
2. **Ridged noise, pinched hard,** gives pits and hairline cracks — the
   dark seams where rust eats in or concrete splits. Each pattern
   arranges these differently: rust blooms, concrete clouds and cracks,
   ink feathers, condensation beads.
3. **The palette ramp.** The noise value, pushed around by contrast and
   darkened in the cracks, indexes the palette dark-to-light.
4. **Speckle.** A hash at a fixed fine scale, strength set by the measured
   grain. This is the photocopier layer.

With `tile` on, the noise lattice wraps at an even integer period —
even, so every pattern, including condensation's half-frequency streaks,
meets itself at the tile edge. `bakeMaps` runs the same recipe on the
CPU into albedo, roughness, and normal maps; the normal is the gradient
of a height field the recipe invents from its own noise, plausible under
light, fictional as topography.

Scale it up and it stays rust. Push `grain` and it goes from cast iron
to sandpaper. Swap the fresh-bloom colour for a teal and the same
material becomes oxidised copper — which is the kind of lie a material
library should let you tell.

## What is not being measured

Worth stating plainly, because shader demos invite over-claiming:

- **No height was captured.** Where a normal map appears, it is derived
  from a height field the recipe synthesises from its own noise.
  Plausible under light, fictional as topography.
- **No direction was read.** Scratches, drips, brushed metal, wood grain —
  anything with a prevailing direction currently dissolves into the
  palette. The reading has no compass yet.
- **No features were located.** The crack in your photo is not in the
  shader; _crack-ness_, at roughly your contrast and grain, is.
- **This is not PBR capture.** One photograph cannot separate "this
  surface is rough" from "this surface was lit harshly", and the
  roughness number doesn't claim to.

## Why so small

A material is a palette and seven numbers. That fits in a commit message,
survives being emailed, and can be edited by someone who has never seen
the original wall. Every addition to the reading has to earn its place
against that — a new number must change the shader in a way you can see,
or it stays in the notebook and out of the code.
