import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectAlphaBlob, GRID_H, GRID_W, SOLID_ALPHA } from '../live-preview/harness/canvasHit.ts'

function makeGrid(w = GRID_W, h = GRID_H) {
  return new Uint8Array(w * h)
}

function fillRect(alpha, w, x0, y0, x1, y1, val) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      alpha[y * w + x] = val
    }
  }
}

test('detectAlphaBlob: 全透明画布与空白区域返回 transparent', () => {
  const empty = makeGrid()
  assert.deepEqual(detectAlphaBlob(empty, GRID_W, GRID_H, 0.5, 0.5), { kind: 'transparent' })

  fillRect(empty, GRID_W, 20, 20, 40, 50, 255)
  assert.deepEqual(detectAlphaBlob(empty, GRID_W, GRID_H, 0.8, 0.8), { kind: 'transparent' })
})

test('detectAlphaBlob: 两个分离物体各自点击只框住被点物体', () => {
  const alpha = makeGrid()
  // 左侧女生区域
  fillRect(alpha, GRID_W, 10, 15, 45, 80, 255)
  // 右侧咖啡杯区域
  fillRect(alpha, GRID_W, 100, 55, 118, 76, 255)

  const cup = detectAlphaBlob(alpha, GRID_W, GRID_H, 109 / GRID_W, 65 / GRID_H)
  assert.equal(cup.kind, 'blob')
  assert.ok(cup.rect.x >= 98 / GRID_W && cup.rect.x <= 101 / GRID_W)
  assert.ok(cup.rect.w < 0.2 && cup.rect.h < 0.35)

  const girl = detectAlphaBlob(alpha, GRID_W, GRID_H, 25 / GRID_W, 45 / GRID_H)
  assert.equal(girl.kind, 'blob')
  assert.ok(girl.rect.x + girl.rect.w < 0.35)
})

test('detectAlphaBlob: 低透明光晕桥接两个实体时，SOLID_ALPHA 阈值保持紧致不粘连', () => {
  const alpha = makeGrid()
  // 淡淡的光晕桥（alpha=20 < SOLID_ALPHA=48）
  fillRect(alpha, GRID_W, 40, 40, 120, 60, 20)
  // 两个实体（alpha=255）
  fillRect(alpha, GRID_W, 20, 30, 50, 70, 255)
  fillRect(alpha, GRID_W, 110, 35, 130, 68, 255)

  const hit = detectAlphaBlob(alpha, GRID_W, GRID_H, 120 / GRID_W, 50 / GRID_H)
  assert.equal(hit.kind, 'blob')
  assert.ok(SOLID_ALPHA > 20)
  assert.ok(hit.rect.x > 0.6, `期望只框住右侧实体，实际 x=${hit.rect.x}`)
  assert.ok(hit.rect.w < 0.2, `期望宽度紧致，实际 w=${hit.rect.w}`)
})

test('detectAlphaBlob: 全不透明背景层返回 full', () => {
  const alpha = makeGrid()
  alpha.fill(255)
  assert.deepEqual(detectAlphaBlob(alpha, GRID_W, GRID_H, 0.5, 0.5), { kind: 'full' })
})
