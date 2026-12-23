// Three.js export: the same shader as the GLSL export, driven by
// uniforms so a material can be tweaked live in a scene.
//
// THREE is passed in, never imported — the core stays light and the
// caller keeps whichever Three version their project already has.
// Anything with ShaderMaterial + Vector3 will do (r150+ for GLSL3).

import type { MaterialParams } from '../core/types';
import { generateGLSL, generateVertexGLSL, toMaterialUniforms } from './glsl';

/** The slice of THREE this exporter touches. Structural, on purpose. */
export interface ThreeLike {
  ShaderMaterial: new (options: Record<string, unknown>) => ThreeMaterialLike;
  Vector3: new (x: number, y: number, z: number) => unknown;
  GLSL3?: string;
  DoubleSide?: unknown;
  FrontSide?: unknown;
}

export interface ThreeMaterialLike {
  uniforms: Record<string, { value: unknown }>;
  needsUpdate: boolean;
  userData: Record<string, unknown>;
  dispose?: () => void;
}

export interface ThreeMaterialOptions {
  /** Render both faces. Default false (front only). */
  doubleSide?: boolean;
  /** Passed through to ShaderMaterial untouched. */
  [key: string]: unknown;
}

// Three prepends its own `#version 300 es`, attribute declarations
// (position/normal/uv), built-in matrices, and a fragment output
// `pc_fragColor` aliased to gl_FragColor. Our standalone shaders
// declare all of those themselves, so strip the duplicates and point
// fragColor at Three's output — a second `out vec4` would not link.
function adaptFragmentForThree(source: string): string {
  return source
    .replace(/^#version 300 es\s*$/m, '')
    .replace(/^out vec4 fragColor;\s*$/m, '#define fragColor pc_fragColor');
}

function adaptVertexForThree(source: string): string {
  return source
    .replace(/^#version 300 es\s*$/m, '')
    .replace(/^layout\(location = \d+\) in vec[23] (position|uv);\s*$/gm, '')
    .replace(/^uniform mat4 (modelViewMatrix|projectionMatrix);\s*$/gm, '');
}

function buildUniforms(params: Partial<MaterialParams>, THREE: ThreeLike) {
  const u = toMaterialUniforms(params);
  return {
    uPalette: { value: u.uPalette.map((c) => new THREE.Vector3(c[0], c[1], c[2])) },
    uPaletteCount: { value: u.uPaletteCount },
    uContrast: { value: u.uContrast },
    uGrain: { value: u.uGrain },
    uRoughness: { value: u.uRoughness },
    uScale: { value: u.uScale },
    uTile: { value: u.uTile },
    uSeed: { value: u.uSeed },
    uPattern: { value: u.uPattern },
  };
}

/**
 * A ShaderMaterial rendering the specimen. Unlit by design — the
 * palette already carries the light the photograph had. Roughness
 * rides along as a uniform for callers who want to drive their own
 * lighting or a companion material from the same numbers.
 *
 * The returned material carries `userData.update(params)` for live
 * tweaks; `updateThreeMaterial` below does the same from outside.
 */
export function createThreeMaterial(
  params: Partial<MaterialParams>,
  THREE: ThreeLike,
  options: ThreeMaterialOptions = {},
): ThreeMaterialLike {
  if (!THREE || typeof THREE.ShaderMaterial !== 'function' || typeof THREE.Vector3 !== 'function') {
    throw new TypeError(
      'createThreeMaterial needs THREE passed in: createThreeMaterial(params, THREE)',
    );
  }
  const { doubleSide, ...passthrough } = options;

  const material = new THREE.ShaderMaterial({
    ...passthrough,
    glslVersion: THREE.GLSL3 ?? '300 es',
    vertexShader: adaptVertexForThree(generateVertexGLSL()),
    fragmentShader: adaptFragmentForThree(generateGLSL(params, { uniforms: true })),
    uniforms: buildUniforms(params, THREE),
    ...(doubleSide && THREE.DoubleSide !== undefined ? { side: THREE.DoubleSide } : {}),
  });

  // Keep the constructor around so update can rebuild Vector3s
  // without the caller threading THREE through every tweak.
  material.userData.specimenThree = THREE;
  material.userData.update = (next: Partial<MaterialParams>) => updateThreeMaterial(material, next);
  return material;
}

/**
 * Push new params into a material from createThreeMaterial. Palette,
 * pattern, tiling — everything is a uniform, so nothing recompiles.
 * Partial params merge over the defaults, same as everywhere else;
 * pass the whole material if you are editing one field at a time.
 */
export function updateThreeMaterial(
  material: ThreeMaterialLike,
  params: Partial<MaterialParams>,
): ThreeMaterialLike {
  const THREE = material?.userData?.specimenThree as ThreeLike | undefined;
  if (!material?.uniforms || !THREE) {
    throw new TypeError('updateThreeMaterial expects a material from createThreeMaterial');
  }
  const next = buildUniforms(params, THREE);
  for (const [name, uniform] of Object.entries(next)) {
    const existing = material.uniforms[name];
    if (existing) existing.value = uniform.value;
    else material.uniforms[name] = uniform;
  }
  return material;
}

/** Alias matching the naming of the other exporters. */
export const exportThreeMaterial = createThreeMaterial;
