import React, {useEffect, useLayoutEffect, useRef} from 'react'
import {useCurrentFrame, useVideoConfig} from 'remotion'
import {createFilmPost, type FilmPostEngine, type FilmPostOptions, type FilmPostPreset} from './film-post'

export interface FilmPostFrameInfo {
  frame: number
  fps: number
  time: number
  width: number
  height: number
  durationInFrames: number
}

export interface FilmPostCanvasProps {
  /** 宽（默认跟当前 Composition 一致）。 */
  width?: number
  /** 高（默认跟当前 Composition 一致）。 */
  height?: number
  /** 光学预设：cinema（35mm 电影辉光）/ anime80s（80s OVA 赛璐璐 + CRT）/ noir（高反差夜雨）/ clean（轻辉光）。 */
  preset?: FilmPostPreset
  /** 细粒度后处理参数覆盖（每帧可动态变化，例如随节拍增强 bloom）。 */
  postOptions?: Partial<FilmPostOptions>
  /**
   * 逐帧绘制回调：
   * - `ctx`：主画面画布（背景板、角色、道具）
   * - `emissive`：独立发光画布（已清为纯黑，只画霓虹、橱窗、灯芯、高光倒影与雨滴反光）
   */
  draw: (ctx: CanvasRenderingContext2D, emissive: CanvasRenderingContext2D, info: FilmPostFrameInfo) => void
  style?: React.CSSProperties
}

/**
 * Remotion 电影级双画布组件：业务代码只管画 `scene` 与 `emissive` 两张 2D 画布，
 * 组件内部自动做 4 级 WebGL2 高斯辉光、胶片晕染（halation）、暗部色偏与颗粒合成。
 */
export const FilmPostCanvas: React.FC<FilmPostCanvasProps> = ({
  width,
  height,
  preset = 'cinema',
  postOptions,
  draw,
  style,
}) => {
  const frame = useCurrentFrame()
  const config = useVideoConfig()
  const w = width ?? config.width
  const h = height ?? config.height

  const outRef = useRef<HTMLCanvasElement | null>(null)
  const runtimeRef = useRef<{
    w: number
    h: number
    preset: FilmPostPreset
    scene: HTMLCanvasElement
    sceneCtx: CanvasRenderingContext2D
    emissive: HTMLCanvasElement
    emissiveCtx: CanvasRenderingContext2D
    post: FilmPostEngine
  } | null>(null)

  useEffect(() => {
    return () => {
      runtimeRef.current?.post.dispose()
      runtimeRef.current = null
    }
  }, [])

  useLayoutEffect(() => {
    const out = outRef.current
    if (!out) return

    if (!runtimeRef.current || runtimeRef.current.w !== w || runtimeRef.current.h !== h || runtimeRef.current.preset !== preset) {
      runtimeRef.current?.post.dispose()
      out.width = w
      out.height = h
      const scene = document.createElement('canvas')
      scene.width = w
      scene.height = h
      const emissive = document.createElement('canvas')
      emissive.width = w
      emissive.height = h
      const sceneCtx = scene.getContext('2d')
      const emissiveCtx = emissive.getContext('2d')
      if (!sceneCtx || !emissiveCtx) return
      runtimeRef.current = {
        w,
        h,
        preset,
        scene,
        sceneCtx,
        emissive,
        emissiveCtx,
        post: createFilmPost(out, preset),
      }
    }

    const rt = runtimeRef.current
    rt.sceneCtx.setTransform(1, 0, 0, 1, 0, 0)
    rt.sceneCtx.globalAlpha = 1
    rt.sceneCtx.globalCompositeOperation = 'source-over'
    rt.sceneCtx.clearRect(0, 0, w, h)

    rt.emissiveCtx.setTransform(1, 0, 0, 1, 0, 0)
    rt.emissiveCtx.globalAlpha = 1
    rt.emissiveCtx.globalCompositeOperation = 'source-over'
    rt.emissiveCtx.fillStyle = '#000000'
    rt.emissiveCtx.fillRect(0, 0, w, h)

    draw(rt.sceneCtx, rt.emissiveCtx, {
      frame,
      fps: config.fps,
      time: frame / config.fps,
      width: w,
      height: h,
      durationInFrames: config.durationInFrames,
    })

    rt.post.render(rt.scene, rt.emissive, frame, postOptions)
  }, [frame, config.fps, config.durationInFrames, w, h, preset, postOptions, draw])

  return (
    <canvas
      ref={outRef}
      width={w}
      height={h}
      style={{
        width: '100%',
        height: '100%',
        display: 'block',
        ...style,
      }}
    />
  )
}
