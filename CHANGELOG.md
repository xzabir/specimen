# Changelog

Field log, newest entry first. Dates are when the entry was written, not
when the idea occurred — the notebook is honest about that much.

## Unreleased

The rebuild. Specimen started as one JavaScript file and a demo page;
the reading deserved better instruments than that.

- Core rewritten in TypeScript around one contract: `analyzeImage`
  reads pixels into a `SpecimenAnalysis`, `createMaterial` turns it
  into editable `MaterialParams`, and every exporter consumes
  `MaterialParams` and nothing else. `PRESETS` holds the four built-in
  temperaments — rust, concrete, ink, condensation.
- The reading grew up: median-cut palette with an Otsu split so the
  dominant colour keeps its lead, grain measured from the radial power
  spectrum instead of neighbour jumps, Sobel edge density, dominant
  hue.
- Exporters: GLSL ES 3.00 with the material baked in as constants (or
  declared as `uPalette`-style uniforms), a Three.js ShaderMaterial
  helper, a Blender Python node-tree script, material JSON, and
  `bakeMaps` for albedo / roughness / normal tiles that wrap without a
  seam.
- Demo rebuilt with Vite: preset drawer, palette editing, live preview
  running the exact exported shader, copy/download GLSL, PNG tile, and
  baked maps.
- CI on every push, demo deployed to GitHub Pages from `main`.

Still not on npm. Clone it, `npm run dev`, pin a surface.

## 0.1.0 — 2026-12-23

First specimens: rust, concrete, ink, and the shader they turn into.

- `analyzeImage` — palette with weights, brightness, contrast, grain, and
  a roughness guess from raw pixels (RGBA buffer or `[r, g, b]` triples).
  Transparent pixels ignored; palette buckets merged so the dominant
  colour keeps its lead.
- `extractPalette` — the palette pass on its own.
- `generateGLSL` — self-contained fragment shader: domain-warped fbm body,
  ridged-noise pits and hairline cracks, palette ramp dark to light, fine
  speckle at the measured grain. Temperament adjustable through uniforms
  after export.
- `createThreeMaterial` — thin Three.js helper; you pass your own `THREE`
  namespace, the core stays dependency-free.
- Demo page: three built-in specimens, upload or drag in your own photo,
  live preview running the exact exported shader, copy/download the GLSL
  or a PNG tile for Blender.
- Docs: how the reading works, the Blender bake route, a worked rust
  example. Limits written down where they belong — this is not PBR
  capture, and the normal map is derived, not measured.
