/**
 * Canvas2D 清屏提交防残影守卫（实时预览侧，与 backend/remotion/canvas-clear-guard.mjs 保持一致）。
 *
 * 在部分无头/硬件加速 Chromium 合成路径下，连续多帧复用的 <canvas> 若某帧仅调用
 * clearRect() / reset() 而无后续绘制指令，合成器可能保留上一帧纹理。
 * 清屏后通过 save → 关闭 filter/shadow → destination-out 1×1 fillRect → restore
 * 提交一次零视觉副作用的绘制操作。
 */
const GUARD_KEY = Symbol.for('fengmotion.canvasClearGuard')

type GuardedProto = {
  [GUARD_KEY]?: boolean
  clearRect?: (x: number, y: number, w: number, h: number) => void
  reset?: () => void
}

function patchPrototype(ctor: { prototype?: GuardedProto } | undefined) {
  const proto = ctor?.prototype
  if (!proto || proto[GUARD_KEY]) return
  proto[GUARD_KEY] = true

  const origClearRect = proto.clearRect
  if (typeof origClearRect === 'function') {
    proto.clearRect = function clearRectWithCommit(this: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
      origClearRect.call(this, x, y, w, h)
      const cv = this.canvas
      if (
        !cv || !(cv.width > 0) || !(cv.height > 0) ||
        !Number.isFinite(x) || !Number.isFinite(y) ||
        !Number.isFinite(w) || !Number.isFinite(h) ||
        w === 0 || h === 0
      ) {
        return
      }
      const rx = w < 0 ? x + w : x
      const ry = h < 0 ? y + h : y
      const rw = Math.abs(w)
      const rh = Math.abs(h)
      let isFullIdentity = false
      if (typeof this.getTransform === 'function') {
        const m = this.getTransform()
        if (m && m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0) {
          isFullIdentity = rx <= 0 && ry <= 0 && rx + rw >= cv.width && ry + rh >= cv.height
        }
      }
      try {
        this.save()
        if ('filter' in this) this.filter = 'none'
        this.shadowBlur = 0
        this.shadowColor = 'rgba(0,0,0,0)'
        this.globalCompositeOperation = 'destination-out'
        this.globalAlpha = 1
        this.fillStyle = '#000'
        if (isFullIdentity) {
          this.fillRect(0, 0, 1, 1)
        } else {
          this.fillRect(rx, ry, Math.min(1, rw), Math.min(1, rh))
        }
      } finally {
        this.restore()
      }
    }
  }

  const origReset = proto.reset
  if (typeof origReset === 'function') {
    proto.reset = function resetWithCommit(this: CanvasRenderingContext2D) {
      origReset.call(this)
      const cv = this.canvas
      if (!cv || !(cv.width > 0) || !(cv.height > 0)) return
      try {
        this.save()
        this.globalCompositeOperation = 'destination-out'
        this.globalAlpha = 1
        this.fillStyle = '#000'
        this.fillRect(0, 0, 1, 1)
      } finally {
        this.restore()
      }
    }
  }
}

export function installCanvasClearGuard(targetGlobal: Record<string, unknown> = globalThis as unknown as Record<string, unknown>) {
  if (!targetGlobal) return
  patchPrototype(targetGlobal.CanvasRenderingContext2D as { prototype?: GuardedProto } | undefined)
  patchPrototype(targetGlobal.OffscreenCanvasRenderingContext2D as { prototype?: GuardedProto } | undefined)
}

// 作为副作用模块最先导入时立即安装，确保早于项目入口执行。
installCanvasClearGuard()
