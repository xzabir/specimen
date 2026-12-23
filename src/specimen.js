// Specimen core: pull a palette and a few material numbers out of a
// photograph, then write them back out as a procedural shader.
// Pure functions only — the demo page does all the DOM work.

const clamp01 = (v) => Math.min(1, Math.max(0, v));

function toHex(r, g, b) {
  const part = (v) => Math.round(v).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

const luminance = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

// Accept a flat RGBA buffer (ImageData.data) or an array of [r, g, b].
function samplePoints(pixels, maxPoints = 24000) {
  const points = [];
  if (!pixels || pixels.length === 0) return points;

  if (Array.isArray(pixels[0])) {
    const step = Math.max(1, Math.floor(pixels.length / maxPoints));
    for (let i = 0; i < pixels.length; i += step) {
      const [r, g, b] = pixels[i];
      points.push([r, g, b]);
    }
    return points;
  }

  const total = Math.floor(pixels.length / 4);
  const step = Math.max(1, Math.floor(total / maxPoints));
  for (let i = 0; i < total; i += step) {
    const o = i * 4;
    if (pixels[o + 3] < 128) continue; // transparent pixels say nothing
    points.push([pixels[o], pixels[o + 1], pixels[o + 2]]);
  }
  return points;
}

// Bucket first, then merge neighbours. Median cut kept slicing the
// dominant colour in half, which made rust look like three equal
// colours when the photograph clearly had one lead and two supports.
export function extractPalette(pixels, count = 5) {
  const wanted = Math.max(1, Math.min(12, Math.round(count) || 5));
  const points = samplePoints(pixels);
  if (points.length === 0) return [];

  const buckets = new Map();
  for (const [r, g, b] of points) {
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const bucket = buckets.get(key) || { r: 0, g: 0, b: 0, n: 0 };
    bucket.r += r; bucket.g += g; bucket.b += b; bucket.n++;
    buckets.set(key, bucket);
  }

  const clusters = [];
  for (const bucket of [...buckets.values()].sort((a, b) => b.n - a.n)) {
    const centre = [bucket.r / bucket.n, bucket.g / bucket.n, bucket.b / bucket.n];
    let home = null;
    let nearest = 36; // colours closer than this are the same material
    for (const cluster of clusters) {
      const d = Math.hypot(cluster.r / cluster.n - centre[0],
        cluster.g / cluster.n - centre[1], cluster.b / cluster.n - centre[2]);
      if (d < nearest) { nearest = d; home = cluster; }
    }
    if (home) { home.r += bucket.r; home.g += bucket.g; home.b += bucket.b; home.n += bucket.n; }
    else clusters.push({ ...bucket });
  }

  clusters.sort((a, b) => b.n - a.n);
  const kept = clusters.slice(0, wanted);
  for (const extra of clusters.slice(wanted)) {
    let home = kept[0]; let nearest = Infinity;
    for (const cluster of kept) {
      const d = Math.hypot(cluster.r / cluster.n - extra.r / extra.n,
        cluster.g / cluster.n - extra.g / extra.n, cluster.b / cluster.n - extra.b / extra.n);
      if (d < nearest) { nearest = d; home = cluster; }
    }
    home.r += extra.r; home.g += extra.g; home.b += extra.b; home.n += extra.n;
  }

  return kept
    .map((c) => {
      const r = c.r / c.n, g = c.g / c.n, b = c.b / c.n;
      return { r: Math.round(r), g: Math.round(g), b: Math.round(b),
        hex: toHex(r, g, b), weight: c.n / points.length };
    })
    .sort((a, b) => b.weight - a.weight);
}

export function analyseImage(pixels, width, height) {
  // Two shapes arrive here: ImageData RGBA from the demo, and plain
  // [r, g, b] triples from tests and small scripts. Normalise early.
  if (pixels && Array.isArray(pixels[0])) {
    const flat = new Uint8ClampedArray(pixels.length * 4);
    pixels.forEach((px, i) => { flat.set([px[0], px[1], px[2], 255], i * 4); });
    pixels = flat;
  }
  if (!pixels || !width || !height || pixels.length < width * height * 4) {
    throw new TypeError("analyseImage needs pixels matching width × height");
  }

  const lum = new Float32Array(width * height);
  let sum = 0;
  let sumSq = 0;
  const rgb = [0, 0, 0];
  let seen = 0;

  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (pixels[o + 3] < 128) continue;
    const l = luminance(pixels[o], pixels[o + 1], pixels[o + 2]);
    lum[i] = l;
    sum += l;
    sumSq += l * l;
    rgb[0] += pixels[o];
    rgb[1] += pixels[o + 1];
    rgb[2] += pixels[o + 2];
    seen++;
  }
  if (seen === 0) {
    return { width, height, palette: [], contrast: 0, grain: 0, mean: 0, brightness: 0, meanColor: { r: 0, g: 0, b: 0 }, roughness: 0 };
  }

  const mean = sum / seen;
  const variance = Math.max(0, sumSq / seen - mean * mean);
  const contrast = clamp01(Math.sqrt(variance) * 2);

  // Grain is whatever changes between neighbouring pixels: photocopier
  // speckle scores high, a smooth gradient scores near zero.
  let diff = 0;
  let pairs = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (x + 1 < width) { diff += Math.abs(lum[i] - lum[i + 1]); pairs++; }
      if (y + 1 < height) { diff += Math.abs(lum[i] - lum[i + width]); pairs++; }
    }
  }
  const grain = pairs ? clamp01((diff / pairs) * 2.5) : 0;

  const meanColor = {
    r: Math.round(rgb[0] / seen),
    g: Math.round(rgb[1] / seen),
    b: Math.round(rgb[2] / seen),
  };

  return {
    width,
    height,
    palette: extractPalette(pixels, 5),
    contrast,
    grain,
    mean,
    brightness: mean,
    meanColor,
    // A rough guess, in both senses: flat and smooth reads polished,
    // contrasty and grainy reads like it would catch on a fingertip.
    roughness: clamp01(0.3 + contrast * 0.4 + grain * 0.35),
  };
}

const f = (v) => {
  const n = Number.isFinite(v) ? v : 0;
  return n.toFixed(4);
};

// params: { palette, scale, grain, contrast, paletteMix, seed, mean }
// grain / contrast / paletteMix are 0..1; scale is fbm frequency.
export function makeGLSL(params = {}) {
  const raw = Array.isArray(params.palette) && params.palette.length
    ? params.palette
    : [
        { r: 46, g: 29, b: 22 },
        { r: 107, g: 58, b: 38 },
        { r: 176, g: 106, b: 53 },
        { r: 201, g: 123, b: 63 },
        { r: 216, g: 199, b: 178 },
      ];

  // The ramp runs dark to light whatever order the palette arrived in.
  const stops = raw
    .map((c) => ({ r: c.r ?? 0, g: c.g ?? 0, b: c.b ?? 0 }))
    .sort((a, b) => luminance(a.r, a.g, a.b) - luminance(b.r, b.g, b.b))
    .slice(0, 8);
  while (stops.length < 2) stops.push(stops[0]);

  const scale = Math.max(0.1, params.scale ?? 4);
  const grain = clamp01(params.grain ?? 0.35);
  const contrast = 0.55 + clamp01(params.contrast ?? 0.45) * 1.7;
  const paletteMix = clamp01(params.paletteMix ?? params.mix ?? 1);
  const seed = Number.isFinite(params.seed) ? params.seed : 7;

  const meanColor = params.meanColor
    ? params.meanColor
    : stops.reduce(
        (acc, c) => ({ r: acc.r + c.r / stops.length, g: acc.g + c.g / stops.length, b: acc.b + c.b / stops.length }),
        { r: 0, g: 0, b: 0 },
      );

  const declarations = stops
    .map((c, i) => `const vec3 STOP_${i} = vec3(${f(c.r / 255)}, ${f(c.g / 255)}, ${f(c.b / 255)}); // ${toHex(c.r, c.g, c.b)}`)
    .join("\n");

  const rampBranches = stops
    .slice(0, -1)
    .map((_, i) => `  if (t < ${f(i + 1)}) return mix(STOP_${i}, STOP_${i + 1}, t - ${f(i)});`)
    .join("\n");

  return `// Specimen — procedural material extracted from a photograph.
// Palette: ${stops.map((c) => toHex(c.r, c.g, c.b)).join("  ")}
//
// Three.js: use as fragmentShader with a vertex shader that passes
//   varying vec2 vUv;  (vUv = uv;)
// Plain WebGL: same, plus optionally set u_offset (pan) and u_aspect.
// For Blender, bake a tile to PNG and use it as an image texture.

precision highp float;

varying vec2 vUv;
uniform vec2 u_offset;
uniform float u_aspect;
uniform vec2 u_resolution;
uniform float u_grain;
uniform float u_contrast;

const float SCALE = ${f(scale)};
const float GRAIN = ${f(grain)};
const float CONTRAST = ${f(contrast)};
const float PALETTE_MIX = ${f(paletteMix)};
const float SEED = ${f(seed)};
const vec3 MEAN = vec3(${f(meanColor.r / 255)}, ${f(meanColor.g / 255)}, ${f(meanColor.b / 255)});

${declarations}

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 fr = fract(p);
  vec2 u = fr * fr * (3.0 - 2.0 * fr);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    value += amp * noise(p);
    p = rot * p * 2.03 + 11.7;
    amp *= 0.52;
  }
  return value;
}

vec3 paletteRamp(float t) {
  t = clamp(t, 0.0, 1.0) * ${f(stops.length - 1)};
${rampBranches}
  return STOP_${stops.length - 1};
}

vec3 specimen(vec2 uv) {
  vec2 p = uv * SCALE + SEED;

  // Warp the domain so blotches pool and bleed instead of sitting
  // on a grid — this is most of what makes it read as a material.
  vec2 warp = vec2(fbm(p), fbm(p + vec2(5.2, 1.3)));
  float body = fbm(p + 1.9 * warp);

  // Ridged noise, pinched hard, gives pits and hairline cracks.
  float ridge = 1.0 - abs(2.0 * fbm(p * 2.3 + warp) - 1.0);
  float crack = smoothstep(0.90, 0.995, ridge);

  float t = body * 0.85 + warp.x * 0.30;
  t = clamp((t - 0.5) * (CONTRAST + u_contrast) + 0.5, 0.0, 1.0);
  t *= 1.0 - crack * 0.55;

  vec3 colour = paletteRamp(t);

  // Palette mix 0 keeps the structure, drops to a mean-tinted mono.
  float lum = dot(colour, vec3(0.2126, 0.7152, 0.0722));
  colour = mix(MEAN * (0.35 + lum * 1.3), colour, PALETTE_MIX);

  // Speckle at a fixed fine scale, like grain in the photograph.
  float speckle = hash(floor(uv * SCALE * 90.0) + SEED);
  colour += (speckle - 0.5) * max(GRAIN + u_grain, 0.0) * 0.28;
  colour -= crack * 0.08;

  return clamp(colour, 0.0, 1.0);
}

void main() {
  float aspect = u_aspect > 0.0 ? u_aspect : (u_resolution.y > 0.0 ? u_resolution.x / u_resolution.y : 1.0);
  vec2 uv = vec2(vUv.x * aspect, vUv.y) + u_offset;
  gl_FragColor = vec4(specimen(uv), 1.0);
}
`;
}
