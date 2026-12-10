/**
 * 真 3D 电影摄影引擎与 35mm 光学后处理管线（基于运行时预装的 `three`）。
 *
 * 封装经实测验证的电影质感核心能力：
 * - `createCinema3DEngine`：一键初始化 `WebGLRenderer(preserveDrawingBuffer: true)` + `RoomEnvironment` PBR 环境反射；
 * - `createCinema3DPost`：HalfFloat 4×MSAA `EffectComposer` + 高阈值 `UnrealBloomPass` + 17 点连续平滑水平拉丝 / 暖红 Halation / ACES Filmic / Split-Toning / 35mm 细颗粒 / 宽银幕遮幅；
 * - `createBokehTexture` & `createRainyGlassMaterial`：真实光学球差散景贴图与 GLSL 动态滑落雨滴玻璃材质。
 */
import * as THREE from 'three'
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js'
import {EffectComposer} from 'three/examples/jsm/postprocessing/EffectComposer.js'
import {RenderPass} from 'three/examples/jsm/postprocessing/RenderPass.js'
import {UnrealBloomPass} from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import {ShaderPass} from 'three/examples/jsm/postprocessing/ShaderPass.js'
import {
  type Cinema3DPostOptions,
  type Cinema3DPreset,
  resolveCinema3DOptions,
} from './cinema3d-presets'

const Cinema3DFilmShader = {
  uniforms: {
    tDiffuse: {value: null},
    uTime: {value: 0},
    uResolution: {value: new THREE.Vector2(1920, 1080)},
    uFocusEdgeBlur: {value: 0.36},
    uExposure: {value: 1.12},
    uFade: {value: 1.0},
    uLetterbox: {value: 0.105},
    uGrain: {value: 0.032},
    uVignette: {value: 0.44},
    uShadowTint: {value: new THREE.Vector3(0.84, 0.96, 1.12)},
    uHighlightTint: {value: new THREE.Vector3(1.06, 1.01, 0.93)},
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uFocusEdgeBlur;
    uniform float uExposure;
    uniform float uFade;
    uniform float uLetterbox;
    uniform float uGrain;
    uniform float uVignette;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec3 acesFilm(vec3 x) {
      const float a = 2.51;
      const float b = 0.03;
      const float c = 2.43;
      const float d = 0.59;
      const float e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }

    void main() {
      float lb = 1.0;
      if (uLetterbox > 0.001) {
        lb = smoothstep(uLetterbox - 0.002, uLetterbox + 0.001, vUv.y)
           * smoothstep(uLetterbox - 0.002, uLetterbox + 0.001, 1.0 - vUv.y);
        if (lb < 0.001) {
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
          return;
        }
      }

      vec2 center = vUv - 0.5;
      float r2 = dot(center, center);
      vec2 texel = 1.0 / uResolution;

      // 极克制边缘径向色散
      vec2 caOffset = center * (0.0014 * r2 + 0.0003);
      vec3 base;
      base.r = texture2D(tDiffuse, vUv + caOffset).r;
      base.g = texture2D(tDiffuse, vUv).g;
      base.b = texture2D(tDiffuse, vUv - caOffset).b;

      // 镜头边缘光学柔和衰减
      float blurAmt = uFocusEdgeBlur * smoothstep(0.10, 0.44, r2);
      if (blurAmt > 0.01) {
        vec3 acc = base * 0.44;
        float rad = blurAmt * 3.0;
        acc += texture2D(tDiffuse, vUv + vec2( rad,  0.0) * texel).rgb * 0.14;
        acc += texture2D(tDiffuse, vUv + vec2(-rad,  0.0) * texel).rgb * 0.14;
        acc += texture2D(tDiffuse, vUv + vec2( 0.0,  rad) * texel).rgb * 0.14;
        acc += texture2D(tDiffuse, vUv + vec2( 0.0, -rad) * texel).rgb * 0.14;
        base = mix(base, acc, 0.65);
      }

      // 17 点连续平滑高斯水平拉丝 + 35mm 胶片暖红 Halation（避免宽步长点状重影）
      vec3 streak = vec3(0.0);
      vec3 halation = vec3(0.0);
      float wSum = 0.0;
      for (int i = -8; i <= 8; i++) {
        float fi = float(i);
        float w = exp(-(fi * fi) / 22.0);
        wSum += w;
        vec3 s = texture2D(tDiffuse, vUv + vec2(fi * 2.2 * texel.x, 0.0)).rgb;
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        streak += s * smoothstep(0.88, 1.8, lum) * w;

        vec3 h = texture2D(tDiffuse, vUv + vec2(fi * 1.4 * texel.x, fi * 0.6 * texel.y)).rgb;
        float hlum = dot(h, vec3(0.2126, 0.7152, 0.0722));
        halation += h * smoothstep(0.92, 1.85, hlum) * w;
      }
      base += (streak / wSum) * vec3(0.11, 0.14, 0.21);
      base += (halation / wSum) * vec3(0.16, 0.065, 0.02);

      // ACES Filmic 色调映射 + 冷暖分离调色
      vec3 col = acesFilm(base * uExposure);
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col *= mix(uShadowTint, uHighlightTint, smoothstep(0.06, 0.72, luma));

      // 胶片黑位与暗角
      col = mix(vec3(0.012, 0.018, 0.028), col, 0.97);
      col = pow(max(col, vec3(0.0)), vec3(0.97));
      float vig = 1.0 - smoothstep(0.18, 0.68, r2) * uVignette;
      col *= vig;

      // 确定性 35mm 细颗粒
      float grain = hash12(gl_FragCoord.xy + fract(uTime * 17.31) * 513.0) - 0.5;
      col += grain * (1.0 - luma * 0.55) * uGrain;

      col *= uFade * lb;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
}

export interface Cinema3DEngine {
  renderer: THREE.WebGLRenderer
  envTexture: THREE.Texture
  /** 为一组 Scene 挂载统一 PBR 微环境反射贴图。 */
  attachEnvironment: (scenes: THREE.Scene[], intensity?: number) => void
  dispose: () => void
}

/** 初始化 Remotion 确定性渲染兼容的 Three.js 电影渲染器与 PBR 环境反射。 */
export function createCinema3DEngine(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
): Cinema3DEngine {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  })
  renderer.setSize(width, height, false)
  renderer.setPixelRatio(1)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  // 统一交由 Cinema3DFilmShader 做 ACES + Halation，避免双重色调映射发灰
  renderer.toneMapping = THREE.NoToneMapping

  const pmrem = new THREE.PMREMGenerator(renderer)
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04)

  return {
    renderer,
    envTexture: envRT.texture,
    attachEnvironment(scenes, intensity = 0.28) {
      for (const s of scenes) {
        s.environment = envRT.texture
        s.environmentIntensity = intensity
      }
    },
    dispose() {
      envRT.dispose()
      pmrem.dispose()
      renderer.dispose()
    },
  }
}

export interface Cinema3DPostPipeline {
  composer: EffectComposer
  renderPass: RenderPass
  bloomPass: UnrealBloomPass
  filmPass: ShaderPass
  /** 切换当前镜头并按需覆写后处理参数。 */
  setShot: (scene: THREE.Scene, camera: THREE.Camera, overrides?: Partial<Cinema3DPostOptions>) => void
  render: (timeSec: number) => void
  dispose: () => void
}

/** 创建 35mm 电影光学后处理管线。 */
export function createCinema3DPost(
  renderer: THREE.WebGLRenderer,
  initialScene: THREE.Scene,
  initialCamera: THREE.Camera,
  width: number,
  height: number,
  preset: Cinema3DPreset = 'noirRain',
  overrides?: Partial<Cinema3DPostOptions>,
): Cinema3DPostPipeline {
  const baseOpts = resolveCinema3DOptions(preset, overrides)
  const rt = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    samples: 4,
  })
  const composer = new EffectComposer(renderer, rt)
  const renderPass = new RenderPass(initialScene, initialCamera)
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    baseOpts.bloomStrength,
    baseOpts.bloomRadius,
    baseOpts.bloomThreshold,
  )
  const filmPass = new ShaderPass(Cinema3DFilmShader)
  filmPass.uniforms.uResolution.value.set(width, height)

  const applyOpts = (opts: Cinema3DPostOptions) => {
    bloomPass.strength = opts.bloomStrength
    bloomPass.radius = opts.bloomRadius
    bloomPass.threshold = opts.bloomThreshold
    filmPass.uniforms.uFocusEdgeBlur.value = opts.edgeBlur
    filmPass.uniforms.uExposure.value = opts.exposure
    filmPass.uniforms.uFade.value = opts.fade
    filmPass.uniforms.uLetterbox.value = opts.letterbox
    filmPass.uniforms.uGrain.value = opts.grain
    filmPass.uniforms.uVignette.value = opts.vignette
    filmPass.uniforms.uShadowTint.value.set(...opts.shadowTint)
    filmPass.uniforms.uHighlightTint.value.set(...opts.highlightTint)
  }

  applyOpts(baseOpts)
  composer.addPass(renderPass)
  composer.addPass(bloomPass)
  composer.addPass(filmPass)

  return {
    composer,
    renderPass,
    bloomPass,
    filmPass,
    setShot(scene, camera, shotOverrides) {
      renderPass.scene = scene
      renderPass.camera = camera
      applyOpts(resolveCinema3DOptions(preset, {...overrides, ...shotOverrides}))
    },
    render(timeSec: number) {
      filmPass.uniforms.uTime.value = timeSec
      composer.render()
    },
    dispose() {
      composer.dispose()
      rt.dispose()
    },
  }
}

/** 生成带真实镜头球差亮边缘的大光圈散景 Bokeh 贴图（供 Three.js Sprite 使用）。 */
export function createBokehTexture(size = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const ctx = c.getContext('2d')!
  const half = size / 2
  const g = ctx.createRadialGradient(half, half, size * 0.03, half, half, size * 0.47)
  g.addColorStop(0, 'rgba(255,255,255,0.86)')
  g.addColorStop(0.62, 'rgba(255,255,255,0.58)')
  g.addColorStop(0.84, 'rgba(255,255,255,0.78)')
  g.addColorStop(0.96, 'rgba(255,255,255,0.16)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** GLSL 动态雨滴滑落湿玻璃材质（uniforms: uTime 秒数, uSweep 车灯横扫强度 0~1）。 */
export function createRainyGlassMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: {value: 0},
      uSweep: {value: 0},
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSweep;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float rainLayer(vec2 uv, float t, float scale) {
        vec2 aspect = vec2(2.0, 1.0);
        vec2 st = uv * scale * aspect;
        st.y += t * 0.25;
        vec2 id = floor(st);
        vec2 gv = fract(st) - 0.5;
        float n = hash21(id);
        float densityGate = step(0.32, hash21(id + vec2(17.3, 9.1)));
        float sizeScale = 0.65 + 0.7 * hash21(id + vec2(5.7, 31.4));
        float time = t + n * 6.2831;
        float w = uv.y * 10.0;
        float x = (n - 0.5) * 0.65;
        x += (0.4 - abs(x)) * sin(3.0 * w) * pow(sin(w), 6.0) * 0.35;
        float y = -sin(time + sin(time + sin(time) * 0.5)) * 0.36;
        vec2 dropPos = (gv - vec2(x, y)) / aspect;
        float drop = smoothstep(0.052 * sizeScale, 0.012 * sizeScale, length(dropPos));

        vec2 trailPos = (gv - vec2(x, t * 0.25)) / aspect;
        trailPos.y = (fract(trailPos.y * 7.0) - 0.5) / 7.0;
        float trail = smoothstep(0.024 * sizeScale, 0.006 * sizeScale, length(trailPos));
        float fogTrail = smoothstep(-0.04, 0.04, dropPos.y);
        fogTrail *= smoothstep(0.45, y, gv.y);
        float lum = 0.55 + 0.45 * hash21(id + vec2(41.2, 13.8));
        return densityGate * lum * max(drop, trail * fogTrail * 0.45);
      }

      void main() {
        float r1 = rainLayer(vUv, uTime * 0.9, 4.6);
        float r2 = rainLayer(vUv + vec2(0.37, 0.19), uTime * 0.62, 7.8);
        float drops = clamp(r1 + r2 * 0.6, 0.0, 1.0);

        vec3 mistCol = vec3(0.07, 0.13, 0.20);
        vec3 dropHighlight = mix(vec3(0.76, 0.66, 0.54), vec3(0.78, 0.88, 0.96), uSweep);
        vec3 col = mistCol * 0.28 + dropHighlight * drops * (0.42 + uSweep * 0.52);
        float alpha = 0.05 + drops * (0.34 + uSweep * 0.22);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
}
