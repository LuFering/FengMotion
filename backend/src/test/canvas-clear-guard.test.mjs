import assert from 'node:assert/strict'
import test from 'node:test'
import { CANVAS_CLEAR_GUARD_SNIPPET, installCanvasClearGuard } from '../../remotion/canvas-clear-guard.mjs'

function makeMockEnv({ width = 1920, height = 1080, matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, withReset = true } = {}) {
  const ops = []
  function MockCtx2D() {
    this.canvas = { width, height }
    this.filter = 'blur(4px)'
    this.shadowBlur = 10
    this.shadowColor = '#f00'
    this.globalCompositeOperation = 'source-over'
    this.globalAlpha = 0.5
    this.fillStyle = '#fff'
  }
  MockCtx2D.prototype.clearRect = function (x, y, w, h) {
    ops.push({ type: 'clearRect', x, y, w, h })
  }
  MockCtx2D.prototype.save = function () {
    ops.push({
      type: 'save',
      snapshot: {
        filter: this.filter,
        shadowBlur: this.shadowBlur,
        shadowColor: this.shadowColor,
        globalCompositeOperation: this.globalCompositeOperation,
        globalAlpha: this.globalAlpha,
        fillStyle: this.fillStyle,
      },
    })
  }
  MockCtx2D.prototype.restore = function () {
    ops.push({ type: 'restore' })
    const lastSave = [...ops].reverse().find((o) => o.type === 'save')
    if (lastSave) Object.assign(this, lastSave.snapshot)
  }
  MockCtx2D.prototype.getTransform = function () {
    return matrix
  }
  MockCtx2D.prototype.fillRect = function (x, y, w, h) {
    ops.push({
      type: 'fillRect',
      x, y, w, h,
      filter: this.filter,
      shadowBlur: this.shadowBlur,
      shadowColor: this.shadowColor,
      op: this.globalCompositeOperation,
      alpha: this.globalAlpha,
      fillStyle: this.fillStyle,
    })
  }
  if (withReset) {
    MockCtx2D.prototype.reset = function () {
      ops.push({ type: 'reset' })
    }
  }
  const env = { CanvasRenderingContext2D: MockCtx2D }
  return { env, ops, MockCtx2D }
}

test('全屏 clearRect 后触发 1x1 destination-out 提交且清除滤镜/阴影并成对 save/restore', () => {
  const { env, ops, MockCtx2D } = makeMockEnv()
  installCanvasClearGuard(env)
  const ctx = new MockCtx2D()
  ctx.clearRect(0, 0, 1920, 1080)

  assert.deepEqual(ops.map((o) => o.type), ['clearRect', 'save', 'fillRect', 'restore'])
  const fill = ops[2]
  assert.equal(fill.x, 0)
  assert.equal(fill.y, 0)
  assert.equal(fill.w, 1)
  assert.equal(fill.h, 1)
  assert.equal(fill.op, 'destination-out')
  assert.equal(fill.alpha, 1)
  assert.equal(fill.filter, 'none')
  assert.equal(fill.shadowBlur, 0)
  assert.equal(fill.shadowColor, 'rgba(0,0,0,0)')
  // restore 后调用方上下文完整恢复
  assert.equal(ctx.filter, 'blur(4px)')
  assert.equal(ctx.shadowBlur, 10)
  assert.equal(ctx.globalCompositeOperation, 'source-over')
  assert.equal(ctx.globalAlpha, 0.5)
})

test('局部与负宽高 clearRect 的提交像素严格落在清屏矩形内部', () => {
  const { env, ops, MockCtx2D } = makeMockEnv()
  installCanvasClearGuard(env)
  const ctx = new MockCtx2D()

  ctx.clearRect(100, 200, 0.5, 40)
  const f1 = ops.find((o) => o.type === 'fillRect')
  assert.equal(f1.x, 100)
  assert.equal(f1.y, 200)
  assert.equal(f1.w, 0.5)
  assert.equal(f1.h, 1)

  ops.length = 0
  ctx.clearRect(50, 60, -20, -10)
  const f2 = ops.find((o) => o.type === 'fillRect')
  assert.equal(f2.x, 30)
  assert.equal(f2.y, 50)
  assert.equal(f2.w, 1)
  assert.equal(f2.h, 1)
})

test('零尺寸清屏或零尺寸画布不触发额外绘制', () => {
  const { env, ops, MockCtx2D } = makeMockEnv()
  installCanvasClearGuard(env)
  const ctx = new MockCtx2D()
  ctx.clearRect(0, 0, 0, 100)
  ctx.clearRect(0, 0, 100, 0)
  assert.equal(ops.filter((o) => o.type === 'fillRect').length, 0)

  const zero = makeMockEnv({ width: 0, height: 1080 })
  installCanvasClearGuard(zero.env)
  const zctx = new zero.MockCtx2D()
  zctx.clearRect(0, 0, 1920, 1080)
  assert.equal(zero.ops.filter((o) => o.type === 'fillRect').length, 0)
})

test('reset() 同样触发 1x1 destination-out 且重复安装幂等', () => {
  const { env, ops, MockCtx2D } = makeMockEnv()
  installCanvasClearGuard(env)
  installCanvasClearGuard(env)
  const ctx = new MockCtx2D()
  ctx.reset()
  assert.deepEqual(ops.map((o) => o.type), ['reset', 'save', 'fillRect', 'restore'])
  assert.equal(ops[2].op, 'destination-out')

  ops.length = 0
  ctx.clearRect(0, 0, 1920, 1080)
  assert.equal(ops.filter((o) => o.type === 'fillRect').length, 1)
})

test('CANVAS_CLEAR_GUARD_SNIPPET 可独立求值并完成安装', () => {
  const { env, ops, MockCtx2D } = makeMockEnv()
  const run = new Function('globalThis', CANVAS_CLEAR_GUARD_SNIPPET)
  run(env)
  const ctx = new MockCtx2D()
  ctx.clearRect(0, 0, 1920, 1080)
  assert.equal(ops.filter((o) => o.type === 'fillRect').length, 1)
})
