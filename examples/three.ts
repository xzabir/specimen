// A specimen on a mesh, in Three.js.
//
// Run it inside any Three.js setup: collect a specimen from pixels you
// already have, or use the hand-written rust below — a material is
// just numbers, and numbers can be typed.
//
//   npm install three
//
// createThreeMaterial is a thin helper: a ShaderMaterial built from
// the same GLSL the exporter writes, driven by uniforms so it can be
// tweaked live. It is unlit by design — the palette already carries
// the light the photograph had — so treat the mesh as a surface
// sample, not a lit prop.

import * as THREE from 'three';
import {
  PRESETS,
  analyzeImage,
  createMaterial,
  createThreeMaterial,
  updateThreeMaterial,
} from '../src/index';
import type { MaterialParams } from '../src/index';

// Option A: read a real photo. `imageData` is what you get from drawing
// an <img> to a canvas and calling getImageData on it. analyzeImage
// measures the surface; createMaterial turns the reading into the
// editable material every exporter consumes.
export function materialFromPhoto(imageData: ImageData): MaterialParams {
  const analysis = analyzeImage(imageData.data, imageData.width, imageData.height);
  return createMaterial(analysis, 'rust');
}

// Option B: the gate from examples/rust.md, typed in by hand. Palette
// ground first, accents after; the rest is temperament.
export const rustGate: MaterialParams = {
  palette: [
    { r: 127, g: 65, b: 34 },
    { r: 61, g: 38, b: 27 },
    { r: 196, g: 120, b: 64 },
    { r: 168, g: 150, b: 128 },
  ],
  contrast: 0.62,
  grain: 0.58,
  roughness: 0.92,
  scale: 4,
  tile: true,
  seed: 7,
  pattern: 'rust',
};

// Or start from a built-in temperament and bend it:
//   const material = { ...PRESETS.concrete, seed: 42 };
export const concrete = PRESETS.concrete;

export function mountSpecimen(canvas: HTMLCanvasElement, params: MaterialParams) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 0.4, 3.2);
  camera.lookAt(0, 0, 0);

  // Params first, your THREE namespace second, so the core library
  // never has to depend on it. The material comes back typed as the
  // structural slice Specimen touches; cast it for the mesh.
  const material = createThreeMaterial(params, THREE);
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 64),
    material as unknown as THREE.Material,
  );
  scene.add(mesh);

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = canvas;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener('resize', resize);

  renderer.setAnimationLoop(() => {
    // Slow turntable. The shader is in UV space, so the surface moves
    // with the mesh like paint, not like a projection.
    mesh.rotation.y += 0.003;
    renderer.render(scene, camera);
  });

  return {
    // Bending it live: push new params in, nothing recompiles —
    // palette, pattern and tiling are all uniforms.
    update(next: MaterialParams) {
      updateThreeMaterial(material, next);
    },
    dispose() {
      window.removeEventListener('resize', resize);
      renderer.setAnimationLoop(null);
      material.dispose?.();
      renderer.dispose();
    },
  };
}

// The uniforms stay yours after creation, too:
//   material.uniforms.uGrain.value = 0.6;    // cast iron -> sandpaper
//   material.uniforms.uContrast.value = 0.1; // graphic -> dusty
