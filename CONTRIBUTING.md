# Contributing

Specimen is a small instrument, and contributions that keep it small are
the most welcome kind. A new reading has to change the shader in a way you
can see; a new option has to earn its place on the index card.

## Getting set up

```sh
git clone https://github.com/xzabir/specimen.git
cd specimen
npm install
npm run dev
```

Before opening a pull request:

```sh
npm run typecheck
npm test
npm run build
```

All three run in CI on Node 22, so if they pass locally they should pass
there.

## What helps most

- **A specimen that reads badly.** A photo (or a synthetic pixel array)
  where the palette, grain, or contrast comes out wrong, with a note on
  what the surface actually is. Failing specimens are data; "the shader
  looks off" without one is weather.
- **A better guess.** Roughness from grain + edges is a placeholder
  with good manners. If you have a reading that separates "rough surface"
  from "harsh light" using only one photo, the notebook wants it — with
  the reasoning written down, including where it breaks.
- **Tileability.** The noise wraps and baked tiles meet without a seam;
  the harder part is features that still read as an obvious repeat.
  Anything that makes a repeat harder to spot, with a 3×3 tiling before
  and after, is welcome.
- **Direction.** Brushed metal, rain streaks, wood grain: the reading has
  no compass yet. A dominant-direction estimate that survives real photos
  would unlock a whole shelf of surfaces.
- **Exports.** A lit Three.js material that plays with scene lights is
  the open ground. Keep the core dependency-free — wrappers take their
  host library as an argument, the way `createThreeMaterial(params,
THREE)` does.

## House rules

- **Tests use synthetic pixels.** Flat colour, checkerboards, gradients,
  hand-built noise. A material extractor should be checkable without a
  photo library, and a test that needs a 4 MB JPEG of a wall is a test
  nobody runs. If your change needs a fixture, generate it in the test.
- **Honest limits, in writing.** If a feature is an approximation, the
  docs say so in the same breath as the feature. No PBR claims from one
  photograph, no "captured" normals that were derived. Over-claiming is
  the one bug that can't be fixed in a patch release.
- **Small, specific commits.** One reading, one fix, one specimen at a
  time. The commit message should say what changed in the surface, not
  just in the code.
- **The demo runs the exported shader.** Whatever the preview shows must
  be what `generateGLSL` writes. No demo-only polish that the export
  doesn't get.

## Reporting a bad reading

Open an issue with: the photo or pixel array, the specimen it produced,
what you expected, and the light you shot in (overcast / shade / direct
sun changes everything, and the notebook records it). If you can't share
the photo, the specimen numbers plus a description of the surface still
help.
