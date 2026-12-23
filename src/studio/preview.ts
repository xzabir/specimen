// WebGL preview that runs the exact fragment shader we export.
// No three.js, no post chain: one fullscreen triangle, the generated
// GLSL verbatim, and whatever uniforms that shader happens to declare.
//
// The one liberty is in the vertex shader: uPreviewRepeat scales vUv so
// the tile slider can show 3×3 repeats and prove the seams vanish. The
// exported fragment shader is untouched.

export interface PreviewParams {
  seed: number;
  contrast: number;
  grain: number;
  roughness: number;
  scale: number;
  /** Repeats shown across the frame (a viewing aid, not exported). */
  tileRepeat: number;
  /** Whether the material itself wraps seamlessly. */
  tileable: boolean;
  patternIndex: number;
  palette: string[]; // hex, ground first
}

const VERT_ES3 = `#version 300 es
layout(location = 0) in vec2 a_pos;
uniform float uPreviewRepeat;
out vec2 vUv;
void main() {
  vUv = (a_pos * 0.5 + 0.5) * uPreviewRepeat;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const VERT_ES1 = `
attribute vec2 a_pos;
uniform float uPreviewRepeat;
varying vec2 vUv;
void main() {
  vUv = (a_pos * 0.5 + 0.5) * uPreviewRepeat;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [0.5, 0.5, 0.5];
  const n = parseInt(m[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

interface UniformInfo {
  loc: WebGLUniformLocation | null;
  type: number;
}

export class Preview {
  private gl: WebGLRenderingContext;
  private program: WebGLProgram | null = null;
  private uniforms = new Map<string, UniformInfo>();
  private raf = 0;
  private start = performance.now();
  private params: PreviewParams | null = null;
  private shaderSource = '';
  private repeatOverride: number | null = null;
  readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const options = { antialias: false, preserveDrawingBuffer: true };
    // The core exporter writes GLSL ES 3.00, so WebGL2 first; the
    // bench's own fallback shader is ES 1.00 and runs on either.
    const gl = (canvas.getContext('webgl2', options) ??
      canvas.getContext('webgl', options)) as WebGLRenderingContext | null;
    if (!gl) throw new Error('WebGL is not available in this browser.');
    this.gl = gl;

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  private resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(2, Math.round(rect.width * dpr));
    const h = Math.max(2, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.draw();
  };

  /** Compile a fragment shader. Throws with the GLSL log on failure. */
  setShader(fragmentSource: string) {
    if (fragmentSource === this.shaderSource && this.program) return;
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh) || 'unknown shader error';
        gl.deleteShader(sh);
        throw new Error(log);
      }
      return sh;
    };
    const isES3 = /^\s*(?:\/\/[^\n]*\n\s*)*#version\s+300\s+es/.test(fragmentSource);
    // Only prepend what is missing, so self-contained exports stay verbatim.
    let src = fragmentSource;
    if (!isES3) {
      if (!/precision\s+\w+\s+float/.test(src)) src = 'precision highp float;\n' + src;
      if (!/varying\s+vec2\s+vUv/.test(src) && /\bvUv\b/.test(src)) {
        src = src.replace(/(precision[^\n]*\n)/, '$1varying vec2 vUv;\n');
      }
    }
    const vs = compile(gl.VERTEX_SHADER, isES3 ? VERT_ES3 : VERT_ES1);
    let fs: WebGLShader;
    try {
      fs = compile(gl.FRAGMENT_SHADER, src);
    } catch (err) {
      gl.deleteShader(vs);
      throw err;
    }
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) || 'link failed';
      gl.deleteProgram(program);
      throw new Error(log);
    }
    if (this.program) gl.deleteProgram(this.program);
    this.program = program;
    this.shaderSource = fragmentSource;
    this.uniforms.clear();
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      if (info) {
        this.uniforms.set(info.name, {
          loc: gl.getUniformLocation(program, info.name),
          type: info.type,
        });
      }
    }
    this.draw();
  }

  setParams(params: PreviewParams) {
    this.params = params;
    this.draw();
  }

  private setFloat(names: string[], value: number) {
    const gl = this.gl;
    for (const name of names) {
      const uniform = this.uniforms.get(name);
      if (!uniform?.loc) continue;
      if (uniform.type === gl.INT) gl.uniform1i(uniform.loc, Math.round(value));
      else gl.uniform1f(uniform.loc, value);
    }
  }

  private applyUniforms(width: number, height: number) {
    const gl = this.gl;
    const p = this.params;
    const repeat = this.repeatOverride ?? p?.tileRepeat ?? 1;
    this.setFloat(['uPreviewRepeat'], repeat);
    const res = this.uniforms.get('u_resolution');
    if (res?.loc) gl.uniform2f(res.loc, width, height);
    this.setFloat(['u_aspect'], height > 0 ? width / height : 1);
    this.setFloat(['u_time', 'time'], (performance.now() - this.start) / 1000);
    if (!p) return;
    this.setFloat(['u_seed', 'uSeed', 'seed'], p.seed);
    this.setFloat(['u_contrast', 'uContrast', 'contrast'], p.contrast);
    this.setFloat(['u_grain', 'uGrain', 'grain'], p.grain);
    this.setFloat(['u_roughness', 'uRoughness', 'roughness'], p.roughness);
    this.setFloat(['u_scale', 'uScale', 'scale'], p.scale);
    this.setFloat(['u_tile', 'uTile'], p.tileable ? 1 : 0);
    this.setFloat(['u_tileRepeat', 'u_repeat'], p.tileRepeat);
    this.setFloat(['uPattern', 'u_pattern'], p.patternIndex);
    this.setFloat(['uPaletteCount'], p.palette.length);
    p.palette.slice(0, 8).forEach((hex, i) => {
      const [r, g, b] = hexToRgb(hex);
      for (const name of [`uPalette[${i}]`, `u_palette[${i}]`, `u_color${i}`]) {
        const uniform = this.uniforms.get(name);
        if (uniform?.loc) gl.uniform3f(uniform.loc, r, g, b);
      }
    });
  }

  draw() {
    const gl = this.gl;
    if (!this.program) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    const loc = gl.getAttribLocation(this.program, 'a_pos');
    if (loc >= 0) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }
    this.applyUniforms(this.canvas.width, this.canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Keep u_time alive for shaders that animate; cheap enough to always run. */
  startLoop() {
    const tick = () => {
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(tick);
  }

  /**
   * Render one square tile offscreen at `size` px (a single repeat,
   * whatever the tile slider says) and hand back a 2D canvas.
   */
  renderTile(size = 1024): HTMLCanvasElement {
    const prevW = this.canvas.width;
    const prevH = this.canvas.height;
    this.canvas.width = size;
    this.canvas.height = size;
    this.repeatOverride = 1;
    this.draw();
    const out = document.createElement('canvas');
    out.width = size;
    out.height = size;
    out.getContext('2d')!.drawImage(this.canvas, 0, 0);
    this.repeatOverride = null;
    this.canvas.width = prevW;
    this.canvas.height = prevH;
    this.draw();
    return out;
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
  }
}
