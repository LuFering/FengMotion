/**
 * 双画布 WebGL2 光学后处理（scene + emissive）：
 * - scene 画布放主画面（喷枪背景板、赛璐璐/手绘角色与道具）
 * - emissive 画布只放自发光元素（霓虹、橱窗、灯芯、高光倒影、雨滴反光）
 * - 经 4 级降采样高斯辉光 + 胶片晕染（halation）+ 色调/暗部色偏 + 确定性颗粒 + 暗角合成输出
 * - WebGL2 显式开启 preserveDrawingBuffer: true，确保 Remotion 无头逐帧截屏稳定不黑屏
 */

export type FilmPostPreset = 'cinema' | 'anime80s' | 'noir' | 'clean'

export interface FilmPostOptions {
  bloom: number
  halo: number
  thr: number
  sceneBloom: number
  soft: number
  sat: number
  lift: number
  contrast: number
  flick: number
  expo: number
  fade: number
  scan: number
  grille: number
  bleed: number
  rshift: number
  glow: number
  corner: number
  noiseA: number
  tint: [number, number, number]
  shadowTint: [number, number, number]
  halationTint: [number, number, number]
}

export const FILM_POST_PRESETS: Record<FilmPostPreset, FilmPostOptions> = {
  cinema: {
    bloom: 0.72,
    halo: 0.2,
    thr: 0.85,
    sceneBloom: 0.14,
    soft: 0.08,
    sat: 1.06,
    lift: 0.03,
    contrast: 0.14,
    flick: 0.006,
    expo: 1.04,
    fade: 0.02,
    scan: 0,
    grille: 0,
    bleed: 0,
    rshift: 0,
    glow: 0.24,
    corner: 0.24,
    noiseA: 0.015,
    tint: [1.0, 0.99, 0.97],
    shadowTint: [0.1, 0.1, 0.18],
    halationTint: [1.0, 0.36, 0.18],
  },
  anime80s: {
    bloom: 0.88,
    halo: 0.26,
    thr: 0.88,
    sceneBloom: 0.12,
    soft: 0.18,
    sat: 1.08,
    lift: 0.04,
    contrast: 0.16,
    flick: 0.01,
    expo: 1.06,
    fade: 0.03,
    scan: 0.16,
    grille: 0.05,
    bleed: 6,
    rshift: 1.8,
    glow: 0.35,
    corner: 0.28,
    noiseA: 0.018,
    tint: [1.0, 0.985, 0.97],
    shadowTint: [0.16, 0.08, 0.22],
    halationTint: [1.0, 0.32, 0.16],
  },
  noir: {
    bloom: 0.8,
    halo: 0.18,
    thr: 0.82,
    sceneBloom: 0.16,
    soft: 0.06,
    sat: 0.88,
    lift: 0.02,
    contrast: 0.24,
    flick: 0.008,
    expo: 1.02,
    fade: 0.04,
    scan: 0,
    grille: 0,
    bleed: 0,
    rshift: 0,
    glow: 0.28,
    corner: 0.34,
    noiseA: 0.022,
    tint: [0.96, 0.98, 1.02],
    shadowTint: [0.06, 0.09, 0.16],
    halationTint: [0.95, 0.45, 0.28],
  },
  clean: {
    bloom: 0.55,
    halo: 0.1,
    thr: 0.9,
    sceneBloom: 0.08,
    soft: 0,
    sat: 1.02,
    lift: 0.01,
    contrast: 0.06,
    flick: 0,
    expo: 1.0,
    fade: 0,
    scan: 0,
    grille: 0,
    bleed: 0,
    rshift: 0,
    glow: 0.15,
    corner: 0.14,
    noiseA: 0.008,
    tint: [1, 1, 1],
    shadowTint: [0.08, 0.08, 0.12],
    halationTint: [1.0, 0.5, 0.3],
  },
}

export function resolveFilmPostOptions(
  preset: FilmPostPreset = 'cinema',
  overrides?: Partial<FilmPostOptions>,
): FilmPostOptions {
  const base = FILM_POST_PRESETS[preset] ?? FILM_POST_PRESETS.cinema
  return {
    ...base,
    ...(overrides ?? {}),
    tint: overrides?.tint ? [...overrides.tint] as [number, number, number] : [...base.tint] as [number, number, number],
    shadowTint: overrides?.shadowTint
      ? [...overrides.shadowTint] as [number, number, number]
      : [...base.shadowTint] as [number, number, number],
    halationTint: overrides?.halationTint
      ? [...overrides.halationTint] as [number, number, number]
      : [...base.halationTint] as [number, number, number],
  }
}

export interface FilmPostEngine {
  readonly mode: 'webgl2' | 'canvas2d'
  render: (
    scene: HTMLCanvasElement,
    emissive: HTMLCanvasElement | null,
    frame: number,
    overrides?: Partial<FilmPostOptions>,
  ) => void
  dispose: () => void
}

const VS = `#version 300 es
in vec2 p;
out vec2 uv;
void main() {
  uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`

const PRE = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
uniform sampler2D scene, glow;
uniform vec2 px;
uniform float thr, sk, hasGlow;
vec3 tap(vec2 q) {
  vec3 s = texture(scene, q).rgb;
  float l = dot(s, vec3(0.3, 0.55, 0.15));
  vec3 g = hasGlow > 0.5 ? texture(glow, q).rgb : vec3(0.0);
  return g + s * smoothstep(thr, thr + 0.25, l) * sk;
}
void main() {
  vec3 c = tap(uv) * 0.4
    + (tap(uv + px * vec2(1.0, 1.0)) + tap(uv + px * vec2(-1.0, 1.0))
     + tap(uv + px * vec2(1.0, -1.0)) + tap(uv + px * vec2(-1.0, -1.0))) * 0.15;
  o = vec4(c, 1.0);
}`

const DOWN = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
uniform sampler2D src;
uniform vec2 px;
void main() {
  vec3 c = texture(src, uv).rgb * 0.25
    + (texture(src, uv + px * vec2(1.0, 1.0)).rgb + texture(src, uv + px * vec2(-1.0, 1.0)).rgb
     + texture(src, uv + px * vec2(1.0, -1.0)).rgb + texture(src, uv + px * vec2(-1.0, -1.0)).rgb) * 0.1875;
  o = vec4(c, 1.0);
}`

const BLUR = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
uniform sampler2D src;
uniform vec2 dir;
void main() {
  float w[5] = float[](0.2270270270, 0.1945945946, 0.1216216216, 0.0540540541, 0.0162162162);
  vec3 c = texture(src, uv).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    c += (texture(src, uv + dir * float(i) * 1.5).rgb + texture(src, uv - dir * float(i) * 1.5).rgb) * w[i];
  }
  o = vec4(c, 1.0);
}`

const COMP = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
uniform sampler2D scene, b1, b2, b3, b4;
uniform vec2 res;
uniform float frame, bloom, halo, soft, sat, lift, contrast, flick, expo, fade;
uniform float scan, grille, bleed, rshift, glow, corner, noiseA;
uniform vec3 tint, shadowTint, halationTint;

float h1(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 rgb2yc(vec3 c) { float Y = dot(c, vec3(0.299, 0.587, 0.114)); return vec3(Y, (c.b - Y) * 0.564, (c.r - Y) * 0.713); }
vec3 yc2rgb(vec3 y) { return vec3(y.x + 1.403 * y.z, y.x - 0.344 * y.y - 0.714 * y.z, y.x + 1.773 * y.y); }

vec3 samp(vec2 q) {
  vec2 s = 1.0 / res;
  vec3 c0 = texture(scene, q).rgb;
  vec3 bl = (texture(scene, q + s * vec2(1.0, 0.0)).rgb + texture(scene, q - s * vec2(1.0, 0.0)).rgb
           + texture(scene, q + s * vec2(0.0, 1.0)).rgb + texture(scene, q - s * vec2(0.0, 1.0)).rgb) * 0.25;
  vec3 base = mix(c0, bl, soft);
  if (bleed <= 0.01 && abs(rshift) <= 0.01) return base;
  float Y = rgb2yc(base).x;
  float cb = 0.0, cr = 0.0, n = 0.0;
  for (int i = -4; i <= 4; i++) {
    float fi = float(i);
    if (abs(fi) > bleed * 0.5) continue;
    cb += rgb2yc(texture(scene, q + s * vec2(fi, 0.0)).rgb).y;
    cr += rgb2yc(texture(scene, q + s * vec2(fi - rshift, 0.0)).rgb).z;
    n += 1.0;
  }
  return yc2rgb(vec3(Y, cb / max(n, 1.0), cr / max(n, 1.0)));
}

void main() {
  vec2 q = uv;
  vec3 c = samp(q) * expo;
  vec3 B = texture(b1, q).rgb * 0.55 + texture(b2, q).rgb * 0.6 + texture(b3, q).rgb * 0.5 + texture(b4, q).rgb * 0.4;
  vec3 Hh = (texture(b3, q).rgb + texture(b4, q).rgb * 1.3) * halationTint;
  c += B * bloom + Hh * halo;
  c = clamp(c, 0.0, 1.0);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = clamp(mix(vec3(l), c, sat), 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), contrast);
  c = c * tint;
  c = c * (1.0 - lift) + lift * shadowTint;
  c = mix(c, vec3(dot(c, vec3(0.3333))), fade);
  vec3 gb = texture(b1, q).rgb * 0.6 + texture(b2, q).rgb * 0.4;
  c += glow * max(gb - 0.15, 0.0);
  vec2 P = uv * res;
  c += (h2(P + frame * 17.0) - 0.5) * noiseA;
  if (scan > 0.001) {
    float L = dot(clamp(c, 0.0, 1.0), vec3(0.3, 0.59, 0.11));
    float ph = 0.5 - 0.5 * cos(6.2831853 * P.y / 3.0);
    c *= 1.0 - scan * ph * (1.0 - 0.6 * L);
  }
  if (grille > 0.001) {
    int gx = int(mod(floor(P.x), 3.0));
    vec3 m = vec3(1.0 - grille);
    if (gx == 0) m.r = 1.0 + grille * 2.0;
    else if (gx == 1) m.g = 1.0 + grille * 2.0;
    else m.b = 1.0 + grille * 2.0;
    c *= m;
  }
  vec2 u2 = (uv - 0.5) * 2.0;
  c *= 1.0 - corner * (u2.x * u2.x * u2.y * u2.y * 2.0 + 0.25 * (u2.x * u2.x + u2.y * u2.y));
  c *= 1.0 + (h1(frame * 0.73) - 0.5) * flick;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`

export function createFilmPost(
  outputCanvas: HTMLCanvasElement,
  preset: FilmPostPreset = 'cinema',
  baseOverrides?: Partial<FilmPostOptions>,
): FilmPostEngine {
  const defaults = resolveFilmPostOptions(preset, baseOverrides)
  const gl = outputCanvas.getContext('webgl2', {
    preserveDrawingBuffer: true,
    antialias: false,
    alpha: false,
  })

  if (!gl) {
    const ctx = outputCanvas.getContext('2d')
    return {
      mode: 'canvas2d',
      render(scene, emissive, _frame, overrides) {
        if (!ctx) return
        const o = resolveFilmPostOptions(preset, { ...defaults, ...(overrides ?? {}) })
        const w = outputCanvas.width
        const h = outputCanvas.height
        ctx.save()
        ctx.globalCompositeOperation = 'source-over'
        ctx.clearRect(0, 0, w, h)
        ctx.drawImage(scene, 0, 0, w, h)
        if (emissive && o.bloom > 0) {
          ctx.globalCompositeOperation = 'lighter'
          ctx.globalAlpha = Math.min(1, o.bloom * 0.85)
          ctx.filter = 'blur(12px)'
          ctx.drawImage(emissive, 0, 0, w, h)
          ctx.filter = 'blur(3px)'
          ctx.drawImage(emissive, 0, 0, w, h)
          ctx.filter = 'none'
        }
        ctx.restore()
      },
      dispose() {},
    }
  }

  const W = outputCanvas.width
  const H = outputCanvas.height
  const shaders: WebGLShader[] = []
  const programs: WebGLProgram[] = []
  const textures: WebGLTexture[] = []
  const fbos: WebGLFramebuffer[] = []

  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type)
    if (!shader) throw new Error('WebGL2 createShader failed')
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) || 'WebGL2 shader compile failed')
    }
    shaders.push(shader)
    return shader
  }

  const link = (fs: string): WebGLProgram => {
    const program = gl.createProgram()
    if (!program) throw new Error('WebGL2 createProgram failed')
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VS))
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs))
    gl.bindAttribLocation(program, 0, 'p')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'WebGL2 program link failed')
    }
    programs.push(program)
    return program
  }

  const P = { pre: link(PRE), down: link(DOWN), blur: link(BLUR), comp: link(COMP) }
  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  const makeTex = (w: number, h: number): WebGLTexture => {
    const t = gl.createTexture()
    if (!t) throw new Error('WebGL2 createTexture failed')
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    textures.push(t)
    return t
  }

  const makeFbo = (w: number, h: number) => {
    const t = makeTex(w, h)
    const f = gl.createFramebuffer()
    if (!f) throw new Error('WebGL2 createFramebuffer failed')
    gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
    fbos.push(f)
    return { t, f, w, h }
  }

  const tScene = makeTex(W, H)
  const tGlow = makeTex(W, H)
  const levels = [2, 4, 8, 16].map((d) => ({
    a: makeFbo(Math.max(1, Math.ceil(W / d)), Math.max(1, Math.ceil(H / d))),
    b: makeFbo(Math.max(1, Math.ceil(W / d)), Math.max(1, Math.ceil(H / d))),
  }))

  const U = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n)
  const bindT = (unit: number, t: WebGLTexture) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, t)
  }
  const upload = (t: WebGLTexture, src: HTMLCanvasElement) => {
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src)
  }
  const drawQuad = (target: { f: WebGLFramebuffer; w: number; h: number } | null) => {
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.f)
      gl.viewport(0, 0, target.w, target.h)
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, W, H)
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  return {
    mode: 'webgl2',
    render(scene, emissive, frame, overrides) {
      const o = overrides ? resolveFilmPostOptions(preset, { ...defaults, ...overrides }) : defaults
      upload(tScene, scene)
      if (emissive) upload(tGlow, emissive)

      gl.useProgram(P.pre)
      bindT(0, tScene)
      bindT(1, tGlow)
      gl.uniform1i(U(P.pre, 'scene'), 0)
      gl.uniform1i(U(P.pre, 'glow'), 1)
      gl.uniform2f(U(P.pre, 'px'), 1 / W, 1 / H)
      gl.uniform1f(U(P.pre, 'thr'), o.thr)
      gl.uniform1f(U(P.pre, 'sk'), o.sceneBloom)
      gl.uniform1f(U(P.pre, 'hasGlow'), emissive ? 1 : 0)
      drawQuad(levels[0].a)

      for (let i = 0; i < levels.length; i++) {
        const lv = levels[i]
        if (i > 0) {
          gl.useProgram(P.down)
          bindT(0, levels[i - 1].a.t)
          gl.uniform1i(U(P.down, 'src'), 0)
          gl.uniform2f(U(P.down, 'px'), 1 / levels[i - 1].a.w, 1 / levels[i - 1].a.h)
          drawQuad(lv.a)
        }
        gl.useProgram(P.blur)
        gl.uniform1i(U(P.blur, 'src'), 0)
        bindT(0, lv.a.t)
        gl.uniform2f(U(P.blur, 'dir'), 1 / lv.a.w, 0)
        drawQuad(lv.b)
        bindT(0, lv.b.t)
        gl.uniform2f(U(P.blur, 'dir'), 0, 1 / lv.a.h)
        drawQuad(lv.a)
      }

      gl.useProgram(P.comp)
      bindT(0, tScene)
      for (let i = 0; i < levels.length; i++) bindT(i + 1, levels[i].a.t)
      gl.uniform1i(U(P.comp, 'scene'), 0)
      gl.uniform1i(U(P.comp, 'b1'), 1)
      gl.uniform1i(U(P.comp, 'b2'), 2)
      gl.uniform1i(U(P.comp, 'b3'), 3)
      gl.uniform1i(U(P.comp, 'b4'), 4)
      gl.uniform2f(U(P.comp, 'res'), W, H)
      gl.uniform1f(U(P.comp, 'frame'), frame)
      gl.uniform1f(U(P.comp, 'bloom'), o.bloom)
      gl.uniform1f(U(P.comp, 'halo'), o.halo)
      gl.uniform1f(U(P.comp, 'soft'), o.soft)
      gl.uniform1f(U(P.comp, 'sat'), o.sat)
      gl.uniform1f(U(P.comp, 'lift'), o.lift)
      gl.uniform1f(U(P.comp, 'contrast'), o.contrast)
      gl.uniform1f(U(P.comp, 'flick'), o.flick)
      gl.uniform1f(U(P.comp, 'expo'), o.expo)
      gl.uniform1f(U(P.comp, 'fade'), o.fade)
      gl.uniform1f(U(P.comp, 'scan'), o.scan)
      gl.uniform1f(U(P.comp, 'grille'), o.grille)
      gl.uniform1f(U(P.comp, 'bleed'), o.bleed)
      gl.uniform1f(U(P.comp, 'rshift'), o.rshift)
      gl.uniform1f(U(P.comp, 'glow'), o.glow)
      gl.uniform1f(U(P.comp, 'corner'), o.corner)
      gl.uniform1f(U(P.comp, 'noiseA'), o.noiseA)
      gl.uniform3fv(U(P.comp, 'tint'), o.tint)
      gl.uniform3fv(U(P.comp, 'shadowTint'), o.shadowTint)
      gl.uniform3fv(U(P.comp, 'halationTint'), o.halationTint)
      drawQuad(null)
    },
    dispose() {
      for (const f of fbos) gl.deleteFramebuffer(f)
      for (const t of textures) gl.deleteTexture(t)
      for (const p of programs) gl.deleteProgram(p)
      for (const s of shaders) gl.deleteShader(s)
      if (buf) gl.deleteBuffer(buf)
    },
  }
}
