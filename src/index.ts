/**
 * Specimen — photograph a material, keep the shader.
 *
 * `analyzeImage` reads pixels into a SpecimenAnalysis;
 * `createMaterial` turns that reading into editable MaterialParams
 * (or start from PRESETS). Everything downstream consumes
 * MaterialParams: `generateGLSL`, `createThreeMaterial`,
 * `exportBlender`, and `bakeMaps` for texture maps.
 */

export const VERSION = '0.2.0';

export type {
  MaterialParams,
  MaterialUniforms,
  Pattern,
  PresetPattern,
  RGB,
  SpecimenAnalysis,
  Vec3,
  WeightedRGB,
} from './core/types';

export {
  DEFAULT_PARAMS,
  MAX_PALETTE_COLORS,
  PATTERN_INDEX,
  PRESETS,
  clampParams,
  createMaterial,
  paramsToUniforms,
} from './core/material';

export {
  analyzeImage,
  luminancePlane,
  radialPowerSpectrum,
  sobelEdgeDensity,
} from './core/analysis';

export { bakeMaps, type BakeParams, type BakedMaps } from './core/bake';

export {
  clamp01,
  colorDistance,
  hexToRgb,
  hslToRgb,
  kMeansPalette,
  luminance,
  medianCutPalette,
  mixRgb,
  paletteRamp,
  relativeLuminance,
  rgbToHex,
  rgbToHsl,
  type HSL,
  type PaletteOptions,
  type PixelBuffer,
} from './core/color';

export {
  createRng,
  fbm,
  fbmTileable,
  hash,
  ridgedFbm,
  ridgedFbmTileable,
  valueNoise,
  valueNoiseTileable,
  type FbmOptions,
} from './core/noise';

export {
  MAX_PALETTE,
  PATTERN_NAMES,
  generateGLSL,
  generateVertexGLSL,
  normalizeParams,
  toMaterialUniforms,
  type GenerateGLSLOptions,
  type NormalizedParams,
} from './exporters/glsl';

export {
  createThreeMaterial,
  exportThreeMaterial,
  updateThreeMaterial,
  type ThreeLike,
  type ThreeMaterialLike,
  type ThreeMaterialOptions,
} from './exporters/three';

export { exportBlender, exportMaterialJSON, type BlenderOptions } from './exporters/blender';

export { downloadBlob, downloadJSON, downloadText } from './exporters/download';
