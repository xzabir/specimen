// Specimen studio: the bench. Preset drawer on the left, the material
// under the lamp in the middle, temperament and palette on the right.
//
// The core library does the measuring and shader writing — analyzeImage
// reads the photograph, createMaterial turns the reading into an editable
// material, and generateGLSL writes the shader the preview runs
// verbatim (and which the PNG tile and baked maps are rendered from).
// This file is presentation,
// plus small local fallbacks so the bench never sits empty.

import { PRESETS, analyzeImage, createMaterial, generateGLSL } from '../index';
import { PATTERN_INDEX } from '../core/material';
import type { MaterialParams, Pattern, PresetPattern, RGB } from '../core/types';
import { Preview } from './preview';

/* ————————————————— state ————————————————— */

interface Swatch {
  hex: string;
  /** Share of the frame, when we actually measured it. */
  weight?: number;
}

interface Specimen {
  id: Pattern;
  no: string;
  name: string;
  label: string;
  note: string;
  palette: Swatch[];
  brightness: number;
  contrast: number; // 0–1, as MaterialParams speaks it
  grain: number;
  roughness: number;
  scale: number;
  /** Repeats shown in the preview, to check the seams. Not exported. */
  tileRepeat: number;
  seed: number;
  pattern: Pattern;
}

const PRESET_META: Record<
  PresetPattern,
  { no: string; name: string; label: string; note: string }
> = {
  rust: {
    no: '001',
    name: 'Oxidised steel',
    label: 'Rust, blooming through gate paint',
    note: 'Pits go near-black, blooms run orange, the surviving paint holds a dusty tan. High grain, harder contrast.',
  },
  concrete: {
    no: '002',
    name: 'Cracked concrete',
    label: 'Concrete, hairline crack, hard sun',
    note: 'Mostly one grey arguing with itself. The crack is the darkest thing here and it is barely there.',
  },
  ink: {
    no: '003',
    name: 'Ink in paper',
    label: 'Ink bleeding into cheap paper',
    note: 'Feathered edges, photocopier speckle, a ground that was never quite white to begin with.',
  },
  condensation: {
    no: '004',
    name: 'Condensation',
    label: 'Condensation beading on a cold window, 7am',
    note: 'Flat morning light, almost no contrast. Droplets read as pale blue-grey pools on glass.',
  },
};
const PRESET_ORDER: PresetPattern[] = ['rust', 'concrete', 'ink', 'condensation'];

const rgbToHex = ({ r, g, b }: RGB) =>
  '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

const hexToRgb = (hex: string): RGB => {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};

const luminance = ({ r, g, b }: RGB) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

function specimenFromMaterial(
  meta: { id: Pattern; no: string; name: string; label: string; note: string },
  material: MaterialParams,
  brightness: number,
  weights?: number[],
): Specimen {
  return {
    ...meta,
    palette: material.palette.map((c, i) => ({ hex: rgbToHex(c), weight: weights?.[i] })),
    brightness,
    contrast: material.contrast,
    grain: material.grain,
    roughness: material.roughness,
    scale: material.scale,
    tileRepeat: 1,
    seed: material.seed,
    pattern: material.pattern,
  };
}

const presets: Specimen[] = PRESET_ORDER.map((id) => {
  const material = PRESETS[id];
  const brightness =
    material.palette.reduce((sum, c) => sum + luminance(c), 0) / material.palette.length;
  return specimenFromMaterial({ id, ...PRESET_META[id] }, material, brightness);
});

let state: Specimen = structuredClone(presets[0]!);
let currentGLSL = '';

/* ————————————————— small helpers ————————————————— */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fmt = (v: number, d = 2) => v.toFixed(d);
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'specimen';

function normaliseHex(value: string): string | null {
  let h = value.trim().toLowerCase();
  if (!h.startsWith('#')) h = `#${h}`;
  if (/^#[0-9a-f]{3}$/.test(h)) h = '#' + [...h.slice(1)].map((c) => c + c).join('');
  return /^#[0-9a-f]{6}$/.test(h) ? h : null;
}

function materialParams(): MaterialParams {
  return {
    palette: state.palette.map((c) => hexToRgb(c.hex)),
    contrast: state.contrast,
    grain: state.grain,
    roughness: state.roughness,
    scale: state.scale,
    tile: true, // specimens always wrap; the slider only previews repeats
    seed: state.seed,
    pattern: state.pattern,
  };
}

/* ————————————————— shader ————————————————— */

function buildGLSL(): string {
  try {
    return generateGLSL(materialParams());
  } catch {
    return localGLSL();
  }
}

/**
 * The bench's own shader, kept for browsers without WebGL2 (the core
 * export is GLSL ES 3.00). Same recipe: periodic fbm so tiles wrap,
 * palette baked in, temperament on uniforms with baked defaults.
 */
function localGLSL(): string {
  const stops = [...state.palette];
  while (stops.length < 5) stops.push(stops[stops.length - 1] ?? { hex: '#888888' });
  const vec = (hex: string) => {
    const { r, g, b } = hexToRgb(hex);
    return `vec3(${fmt(r / 255, 3)}, ${fmt(g / 255, 3)}, ${fmt(b / 255, 3)})`;
  };
  return `// ${state.label}
// Specimen Nº ${state.no} — palette and grain measured from a photograph,
// surface rebuilt as periodic noise, so the tile repeats cleanly.

precision highp float;

varying vec2 vUv;

uniform vec2  u_resolution;
uniform float u_seed;
uniform float u_contrast;   // 0 = one flat wash, 1 = graphic
uniform float u_grain;      // fine speckle, from the source photo
uniform float u_roughness;  // 0 = wet sheen, 1 = bone dry
uniform float u_scale;      // feature repetitions across the tile

const vec3 C0 = ${vec(stops[0]!.hex)}; // ${stops[0]!.hex}, the ground
const vec3 C1 = ${vec(stops[1]!.hex)}; // ${stops[1]!.hex}
const vec3 C2 = ${vec(stops[2]!.hex)}; // ${stops[2]!.hex}
const vec3 C3 = ${vec(stops[3]!.hex)}; // ${stops[3]!.hex}
const vec3 C4 = ${vec(stops[4]!.hex)}; // ${stops[4]!.hex}

float hash(vec2 p, vec2 period) {
  p = mod(p, period);
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p, vec2 period) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i, period), hash(i + vec2(1.0, 0.0), period), u.x),
    mix(hash(i + vec2(0.0, 1.0), period), hash(i + vec2(1.0, 1.0), period), u.x),
    u.y);
}

float fbm(vec2 p, vec2 period) {
  float value = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    value += amp * noise(p, period);
    p = p * 2.0 + vec2(17.0, 9.0);
    period *= 2.0;
    amp *= 0.52;
  }
  return value;
}

vec3 paletteRamp(float t) {
  t = clamp(t, 0.0, 1.0) * 4.0;
  vec3 c = mix(C0, C1, smoothstep(0.0, 1.0, t));
  c = mix(c, C2, smoothstep(1.0, 2.0, t));
  c = mix(c, C3, smoothstep(2.0, 3.0, t));
  c = mix(c, C4, smoothstep(3.0, 4.0, t));
  return c;
}

void main() {
  // No host set the uniforms: fall back to the baked temperament.
  float scale = u_scale > 0.0 ? u_scale : ${fmt(state.scale)};
  float contrast = u_scale > 0.0 ? u_contrast : ${fmt(state.contrast)};
  float grain = u_scale > 0.0 ? u_grain : ${fmt(state.grain)};
  float roughness = u_scale > 0.0 ? u_roughness : ${fmt(state.roughness)};
  float seed = u_scale > 0.0 ? u_seed : ${fmt(state.seed, 1)};

  float aspect = u_resolution.y > 0.0 ? u_resolution.x / u_resolution.y : 1.0;
  vec2 cells = vec2(max(2.0, floor(scale * aspect + 0.5)),
                    max(2.0, floor(scale + 0.5)));
  vec2 offset = vec2(mod(seed * 7.0, 64.0), mod(seed * 13.0, 64.0));
  vec2 p = vUv * cells + offset;

  // Warp the domain so blotches pool and bleed instead of sitting on a grid.
  vec2 warp = vec2(fbm(p, cells), fbm(p + vec2(5.0, 1.0), cells));
  float body = fbm(p + (warp - 0.5) * 3.2, cells);

  // Ridged noise, pinched hard, gives pits and hairline cracks.
  float ridge = 1.0 - abs(2.0 * fbm(p * 2.0 + warp * 2.0, cells * 2.0) - 1.0);
  float crack = smoothstep(0.90, 0.995, ridge);

  float t = body * 0.85 + warp.x * 0.30;
  t = clamp((t - 0.5) * (0.6 + contrast * 1.6) + 0.5, 0.0, 1.0);
  t *= 1.0 - crack * 0.55;

  vec3 colour = paletteRamp(t);

  // Dry surfaces go matte and a touch desaturated; wet ones keep a sheen.
  float lum = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  colour = mix(colour, vec3(lum), roughness * 0.18);
  colour += pow(body, 3.0) * (1.0 - roughness) * 0.16;

  // Speckle at a fixed fine scale, like grain in the photograph.
  float speckle = hash(floor(p * 24.0), cells * 24.0);
  colour += (speckle - 0.5) * grain * 0.30;
  colour -= crack * 0.08;

  gl_FragColor = vec4(clamp(colour, 0.0, 1.0), 1.0);
}
`;
}

/* ————————————————— DOM ————————————————— */

const preview = new Preview($<HTMLCanvasElement>('preview'));
const statusEl = $<HTMLElement>('status');
let statusTimer = 0;

function setStatus(message: string, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle('is-error', isError);
  window.clearTimeout(statusTimer);
  if (!isError) {
    statusTimer = window.setTimeout(() => {
      statusEl.textContent =
        'Preview is running the exact shader below — what you see is what you export.';
    }, 6000);
  }
}

const SLIDERS = [
  {
    key: 'contrast',
    label: 'Contrast',
    min: 0,
    max: 1,
    step: 0.01,
    hint: 'how hard the colours separate',
  },
  {
    key: 'grain',
    label: 'Grain',
    min: 0,
    max: 1,
    step: 0.01,
    hint: 'fine speckle, from the photograph',
  },
  {
    key: 'roughness',
    label: 'Roughness',
    min: 0,
    max: 1,
    step: 0.01,
    hint: '0 wet sheen — 1 bone dry (for lit renderers)',
  },
  {
    key: 'scale',
    label: 'Scale',
    min: 1,
    max: 12,
    step: 0.5,
    hint: 'feature repetitions across the tile',
  },
  {
    key: 'tileRepeat',
    label: 'Tile',
    min: 1,
    max: 6,
    step: 1,
    hint: 'repeats in the preview — the seams should vanish',
  },
] as const;
type SliderKey = (typeof SLIDERS)[number]['key'];

const sliderEls = new Map<SliderKey, { input: HTMLInputElement; output: HTMLOutputElement }>();

function buildSliders() {
  const host = $('sliders');
  for (const cfg of SLIDERS) {
    const row = document.createElement('div');
    row.className = 'slider-row';
    row.innerHTML = `
      <div class="slider-head">
        <label for="slider-${cfg.key}">${cfg.label}</label>
        <output id="out-${cfg.key}" for="slider-${cfg.key}"></output>
      </div>
      <input id="slider-${cfg.key}" type="range" min="${cfg.min}" max="${cfg.max}" step="${cfg.step}"
             aria-describedby="hint-${cfg.key}">
      <span class="slider-hint" id="hint-${cfg.key}">${cfg.hint}</span>`;
    host.append(row);
    const input = row.querySelector('input') as HTMLInputElement;
    const output = row.querySelector('output') as HTMLOutputElement;
    sliderEls.set(cfg.key, { input, output });
    input.addEventListener('input', () => {
      state[cfg.key] = Number(input.value);
      syncSlider(cfg.key);
      pushParams();
      // Tile repeats are a viewing aid; everything else is baked into
      // the shader, so regenerate it (debounced while dragging).
      if (cfg.key !== 'tileRepeat') scheduleRegen();
    });
  }
}

function syncSlider(key: SliderKey) {
  const cfg = SLIDERS.find((s) => s.key === key)!;
  const { input, output } = sliderEls.get(key)!;
  input.value = String(state[key]);
  input.style.setProperty('--fill', `${((state[key] - cfg.min) / (cfg.max - cfg.min)) * 100}%`);
  output.value =
    key === 'tileRepeat' ? `${state.tileRepeat} × ${state.tileRepeat}` : fmt(state[key]);
}

function buildRail() {
  const rail = $('presetRail');
  rail.replaceChildren();
  presets.forEach((preset, index) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset';
    btn.setAttribute('role', 'option');
    btn.dataset.id = preset.id;
    btn.setAttribute('aria-selected', String(state.id === preset.id));
    btn.title = `${preset.label} (key ${index + 1})`;
    const [a, b, c] = preset.palette.map((s) => s.hex);
    btn.innerHTML = `
      <span class="preset-swatch" style="background:
        radial-gradient(120% 90% at 20% 15%, ${c} 0%, transparent 55%),
        radial-gradient(90% 120% at 85% 80%, ${b} 0%, transparent 60%),
        linear-gradient(140deg, ${a}, ${b})"></span>
      <span class="preset-row"><span class="preset-name">${preset.name}</span>
      <span class="preset-no">Nº ${preset.no}</span></span>
      <span class="preset-sub">${preset.label}</span>
      <span class="preset-dots">${preset.palette.map((s) => `<i style="background:${s.hex}"></i>`).join('')}</span>`;
    btn.addEventListener('click', () => selectPreset(preset));
    rail.append(btn);
  });
}

function buildPalette() {
  const host = $('palette');
  host.replaceChildren();
  state.palette.forEach((swatch, i) => {
    const row = document.createElement('div');
    row.className = 'swatch';
    const share =
      swatch.weight !== undefined
        ? `${Math.round(swatch.weight * 100)}% of frame`
        : i === 0
          ? 'the ground'
          : `stop ${i + 1}`;
    row.innerHTML = `
      <label class="swatch-chip" style="background:${swatch.hex}" title="Recolour stop ${i + 1}">
        <input type="color" value="${swatch.hex}" aria-label="Colour stop ${i + 1}">
      </label>
      <input class="swatch-hex" value="${swatch.hex.toUpperCase()}" spellcheck="false"
             aria-label="Hex for colour stop ${i + 1}" maxlength="7">
      <span class="swatch-weight">${share}</span>
      ${swatch.weight !== undefined ? `<span class="swatch-bar"><i style="width:${Math.round(swatch.weight * 100)}%"></i></span>` : ''}`;
    const chip = row.querySelector('.swatch-chip') as HTMLElement;
    const picker = row.querySelector('input[type="color"]') as HTMLInputElement;
    const hexInput = row.querySelector('.swatch-hex') as HTMLInputElement;
    const apply = (hex: string) => {
      state.palette[i]!.hex = hex;
      chip.style.background = hex;
      picker.value = hex;
      hexInput.value = hex.toUpperCase();
      pushParams();
      scheduleRegen();
    };
    picker.addEventListener('input', () => apply(picker.value));
    hexInput.addEventListener('change', () => {
      const hex = normaliseHex(hexInput.value);
      if (hex) {
        apply(hex);
        setStatus(`Stop ${i + 1} recoloured to ${hex.toUpperCase()}.`);
      } else {
        hexInput.value = state.palette[i]!.hex.toUpperCase();
        setStatus('That hex didn’t parse — kept the old colour.', true);
      }
    });
    host.append(row);
  });
}

function syncLabel() {
  $('labelNo').textContent = `SPECIMEN Nº ${state.no} — ${state.name.toUpperCase()}`;
  $('labelName').textContent = state.label;
  $('labelNote').textContent = state.note;
  $('readBrightness').textContent = fmt(state.brightness);
  ($('seedInput') as HTMLInputElement).value = String(state.seed);
  document
    .querySelectorAll('.preset')
    .forEach((el) =>
      el.setAttribute('aria-selected', String((el as HTMLElement).dataset.id === state.id)),
    );
  pushParams();
}

/* ————————————————— regeneration ————————————————— */

function pushParams() {
  preview.setParams({
    seed: state.seed,
    contrast: state.contrast,
    grain: state.grain,
    roughness: state.roughness,
    scale: state.scale,
    tileRepeat: state.tileRepeat,
    tileable: true,
    patternIndex: PATTERN_INDEX[state.pattern],
    palette: state.palette.map((c) => c.hex),
  });
  $('readContrast').textContent = fmt(state.contrast);
  $('readGrain').textContent = fmt(state.grain);
  $('readSeed').textContent = String(state.seed);
}

let regenTimer = 0;
function scheduleRegen() {
  window.clearTimeout(regenTimer);
  regenTimer = window.setTimeout(regenerate, 90);
}

function regenerate() {
  currentGLSL = buildGLSL();
  try {
    preview.setShader(currentGLSL);
  } catch {
    // No WebGL2 here: the core export is GLSL ES 3.00, so run the
    // bench's ES 1.00 version of the same material and say so.
    currentGLSL = localGLSL();
    preview.setShader(currentGLSL);
    setStatus(
      'This browser has no WebGL2, so the preview (and export) is the ES 1.00 bench shader.',
      true,
    );
  }
  pushParams();
  $('shaderCode').textContent = currentGLSL;
  $('shaderMeta').textContent = `${currentGLSL.split('\n').length} lines · seed ${state.seed}`;
}

function selectPreset(preset: Specimen) {
  state = structuredClone(preset);
  $('sourceCard').hidden = true;
  SLIDERS.forEach((s) => syncSlider(s.key));
  buildPalette();
  syncLabel();
  regenerate();
  setStatus(`Nº ${preset.no} on the bench — ${preset.label.toLowerCase()}.`);
}

function shuffleSeed() {
  state.seed = Math.floor(Math.random() * 100000);
  syncLabel();
  scheduleRegen();
  setStatus(`Seed ${state.seed}. Same surface, different weather.`);
}

/* ————————————————— upload ————————————————— */

async function takePhoto(file: File) {
  if (!file.type.startsWith('image/')) {
    setStatus('That wasn’t an image — specimens are taken from photographs.', true);
    return;
  }
  setStatus(`Measuring ${file.name}…`);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('could not read that image'));
      img.src = url;
    });
    const maxSide = 256;
    const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(2, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

    const analysis = analyzeImage(imageData.data, canvas.width, canvas.height, 5);
    if (!analysis.palette.length) throw new Error('no colours found — is it fully transparent?');
    const material = createMaterial(analysis, 'custom');
    const weights = analysis.palette.map((c) => c.weight);

    const pretty =
      file.name
        .replace(/\.[^.]+$/, '')
        .replace(/[-_]+/g, ' ')
        .trim() || 'Untitled surface';
    state = specimenFromMaterial(
      {
        id: 'custom',
        no: '005',
        name: 'Your photograph',
        label: pretty.charAt(0).toUpperCase() + pretty.slice(1),
        note: 'Taken from your photograph just now. Palette weighted by coverage; grain from the power spectrum, edges from Sobel.',
      },
      material,
      analysis.meanLuminance,
      weights,
    );

    const sourceImg = $<HTMLImageElement>('sourceImg');
    sourceImg.src = url;
    $('sourceName').textContent = file.name;
    $('sourceMeta').textContent = `${img.naturalWidth}×${img.naturalHeight}`;
    $('sourceCard').hidden = false;
    SLIDERS.forEach((s) => syncSlider(s.key));
    buildPalette();
    syncLabel();
    regenerate();
    setStatus(
      `Specimen taken: ${state.palette.length} colours, grain ${fmt(analysis.grainEnergy)}, ` +
        `brightness ${fmt(analysis.meanLuminance)}. Tune it, then take it away.`,
    );
  } catch (err) {
    URL.revokeObjectURL(url);
    setStatus(
      `Couldn’t take a specimen from that file (${err instanceof Error ? err.message : String(err)}).`,
      true,
    );
  }
}

/* ————————————————— exports ————————————————— */

function download(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const canvasBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png'),
  );

async function copyShader() {
  try {
    await navigator.clipboard.writeText(currentGLSL);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = currentGLSL;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  setStatus('Shader copied — paste it into WebGL, Shadertoy, anywhere GLSL lives.');
}

/**
 * Baked maps, rendered from the exact preview shader: albedo is the
 * shader itself at 1024²; height, roughness and the normal map are
 * derived from it with wrapped edges, so every map tiles.
 * (core/bake's CPU bakeMaps takes ~9s at 512² and blocks the page;
 * this path is the same material, effectively instant.)
 */
function deriveMaps(albedo: HTMLCanvasElement) {
  const size = albedo.width;
  const src = albedo
    .getContext('2d', { willReadFrequently: true })!
    .getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = (0.2126 * src[i * 4]! + 0.7152 * src[i * 4 + 1]! + 0.0722 * src[i * 4 + 2]!) / 255;
  }
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)]!;
  const make = (fill: (x: number, y: number, out: Uint8ClampedArray, i: number) => void) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) fill(x, y, img.data, (y * size + x) * 4);
    ctx.putImageData(img, 0, 0);
    return canvas;
  };
  const grey = (value: number, out: Uint8ClampedArray, i: number) => {
    const v = Math.round(clamp(value, 0, 1) * 255);
    out[i] = out[i + 1] = out[i + 2] = v;
    out[i + 3] = 255;
  };
  return {
    albedo,
    height: make((x, y, out, i) => grey(at(x, y), out, i)),
    roughness: make((x, y, out, i) => grey(state.roughness * 0.7 + (1 - at(x, y)) * 0.3, out, i)),
    normal: make((x, y, out, i) => {
      const dx = (at(x - 1, y) - at(x + 1, y)) * 2.2;
      const dy = (at(x, y - 1) - at(x, y + 1)) * 2.2;
      const len = Math.hypot(dx, dy, 1);
      out[i] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }),
  };
}

async function downloadMaps() {
  setStatus('Baking maps at 1024² from the preview shader…');
  await new Promise((r) => setTimeout(r, 30));
  const base = slug(state.label);
  const maps = deriveMaps(preview.renderTile(1024));
  for (const [name, canvas] of Object.entries(maps)) {
    download(await canvasBlob(canvas), `${base}-${name}.png`);
  }
  setStatus(
    'Baked albedo, height, roughness and normal maps — four PNGs, edges wrapped so they tile.',
  );
}

/* ————————————————— wiring ————————————————— */

function init() {
  buildRail();
  buildSliders();
  SLIDERS.forEach((s) => syncSlider(s.key));
  buildPalette();
  syncLabel();
  regenerate();
  preview.startLoop();

  $('shuffleBtn').addEventListener('click', shuffleSeed);
  ($('seedInput') as HTMLInputElement).addEventListener('change', (e) => {
    const value = Math.round(Number((e.target as HTMLInputElement).value));
    if (Number.isFinite(value)) {
      state.seed = clamp(value, 0, 2147483646);
      syncLabel();
      scheduleRegen();
      setStatus(`Seed set to ${state.seed}.`);
    } else syncLabel();
  });

  const fileInput = $<HTMLInputElement>('fileInput');
  $('uploadBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void takePhoto(file);
    fileInput.value = '';
  });

  // Drag a photograph anywhere onto the sheet.
  let dragDepth = 0;
  const frame = $('stageFrame');
  const hint = $('dropHint');
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    frame.classList.add('dragging');
    hint.hidden = false;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) {
      dragDepth = 0;
      frame.classList.remove('dragging');
      hint.hidden = true;
    }
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    frame.classList.remove('dragging');
    hint.hidden = true;
    const file = e.dataTransfer?.files?.[0];
    if (file) void takePhoto(file);
  });

  $('copyBtn').addEventListener('click', () => void copyShader());
  $('glslBtn').addEventListener('click', () => {
    download(new Blob([currentGLSL], { type: 'text/plain' }), `${slug(state.label)}.glsl`);
    setStatus('GLSL downloaded — self-contained, material baked in as constants.');
  });
  $('pngBtn').addEventListener('click', async () => {
    download(await canvasBlob(preview.renderTile(1024)), `${slug(state.label)}-tile.png`);
    setStatus('PNG tile downloaded at 1024². Tile it — the noise wraps.');
  });
  $('mapsBtn').addEventListener('click', () => void downloadMaps());

  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (target.matches('input, textarea, select') || target.isContentEditable) return;
    if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      shuffleSeed();
    }
    const index = ['1', '2', '3', '4'].indexOf(e.key);
    if (index >= 0 && presets[index]) selectPreset(presets[index]!);
  });
}

init();
