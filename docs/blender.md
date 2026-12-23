# Specimen in Blender

_Blender doesn't speak GLSL fragment shaders, so there are two routes in:
a Python script that rebuilds the material as an editable node tree, and
a bake that freezes it into texture tiles. The script keeps the numbers
alive inside Blender; the bake keeps them exact. Pick per job._

## Route one: the node tree

```ts
import { exportBlender } from '../src/index';

const script = exportBlender(material, { name: 'Gate rust' });
```

Save that as `gate-rust.py` and run it from Blender's Scripting workspace
(or `blender --background --python gate-rust.py`). It builds a Principled
BSDF material — texture coordinate → mapping → pattern texture → contrast
→ palette colour ramp into Base Color, roughness variation around the
measured value, fine noise through a Bump node for grain — and assigns it
to the active object. Re-running replaces the material of the same name,
so tuning in Specimen and re-exporting is a loop, not a pile-up.

One honest caveat, also written in the script header: Blender's noise is
not this noise, and its 3D textures don't wrap on a UV tile the way the
GLSL lattice does. Palette, contrast, grain, roughness, scale, seed, and
pattern temperament carry over; the exact blotches do not. Rust becomes
distorted Noise, ink a tight ramp, condensation Voronoi distance. For
the exact tile, bake.

## Route two: baked tiles

1. In the [demo](https://xzabir.github.io/specimen/), collect your
   specimen and tune scale / grain / contrast until the preview looks like
   the surface you remember — or call `bakeMaps(material, 1024)` and write
   the `albedo`, `roughness`, and `normal` buffers out as PNGs yourself.
2. Download the maps (the demo's **Baked maps** button gives you the set
   at 1024²).
3. In Blender: **Shading** workspace → Principled BSDF → Image Texture
   nodes, as below.

| tile                     | plug into                | colour space |
| ------------------------ | ------------------------ | ------------ |
| albedo (the colour tile) | Base Color               | sRGB         |
| roughness                | Roughness                | Non-Color    |
| normal                   | Normal Map node → Normal | Non-Color    |

Set each Image Texture node's extension to **Repeat** if you intend to
tile, and drive all three from the same Mapping node so they stay in
register when you change scale. One Texture Coordinate (UV or Object) →
one Mapping → three Image Textures. If the roughness drifts out of
alignment with the colour, the surface reads as dirty plastic; keep them
locked together.

Roughness tile too strong or too weak? Put a ColorRamp or a Math
(multiply/add) node between it and the Roughness input and remap the
range rather than rebaking. The specimen's `roughness` number was a guess
from grain and edges — your lighting setup gets the final vote.

## Honest notes on the maps

- **The normal map is derived, not measured.** It is computed from a
  height field the recipe invents from its own noise. It catches light
  plausibly and breaks up flatness, which is most of what you want from
  it — but it is not the topography of the wall you photographed. If the
  exact pits matter, you need photogrammetry, not this.
- **This is not PBR capture.** The albedo still carries some of the light
  from the day of the photo. Shoot in flat, overcast light and it gets
  close enough for background surfaces, props, and stylised work. For a
  hero asset under studio lighting, treat the specimen as a starting
  palette, not a scan.
- **Tiling wraps, repeats still show.** With `tile` on, the baked maps
  repeat without a seam — but rust's strong dark pits are exactly the
  feature the eye tracks across a repeat. Tile it 3×3 in the viewport
  before committing. Bigger scale (features larger relative to the tile)
  and lower contrast both hide repeats; so does breaking the surface up
  with a second, larger-scale variation of your own.

## Baking your own, bigger

The demo tile is a convenience. `bakeMaps(material, 2048)` bakes at 2K
on the CPU, deterministic to the byte — same material, same maps, every
run. Or take the exported GLSL and render it flat anywhere that runs a
fragment shader — a WebGL page, a Shadertoy-style harness with `vUv`
supplied — at whatever resolution you need. The shader is procedural, so
resolution is free; just remember the speckle layer is scale-dependent,
and grain that looked right at 512 can look like sand at 4096. Retune
`grain` at final size.
