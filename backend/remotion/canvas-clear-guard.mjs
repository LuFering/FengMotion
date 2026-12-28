/**
 * Canvas2D 清屏提交防残影守卫。
 *
 * 在部分无头/硬件加速（ANGLE）Chromium 合成路径下，连续多帧复用的 <canvas> 若在某一帧
 * 仅调用 clearRect() 或 reset() 而没有任何后续绘制指令，Skia/合成器可能保留上一帧纹理不提交，
 * 导致旧画面跨镜头悬停残影。
 *
 * 修复策略：在 clearRect() / reset() 执行后，通过 save → 关闭 filter/shadow →
 * destination-out 1×1 透明擦除 fillRect → restore 提交一次零视觉副作用的 GPU 绘制指令。
 */

export function installCanvasClearGuard(targetGlobal = globalThis) {
  const GUARD_KEY = Symbol.for('fengmotion.canvasClearGuard')
  const patchPrototype = (Ctor) => {
    const proto = Ctor && Ctor.prototype
    if (!proto || proto[GUARD_KEY]) return
    proto[GUARD_KEY] = true

    const origClearRect = proto.clearRect
    if (typeof origClearRect === 'function') {
      proto.clearRect = function clearRectWithCommit(x, y, w, h) {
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
      proto.reset = function resetWithCommit() {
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

  if (!targetGlobal) return
  patchPrototype(targetGlobal.CanvasRenderingContext2D)
  patchPrototype(targetGlobal.OffscreenCanvasRenderingContext2D)
}

/** 可直接内联至打包产物顶部的自执行脚本片段（与 installCanvasClearGuard 行为完全一致）。 */
export const CANVAS_CLEAR_GUARD_SNIPPET = `(${installCanvasClearGuard.toString()})(typeof globalThis !== 'undefined' ? globalThis : window);`
