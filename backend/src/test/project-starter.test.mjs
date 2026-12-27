import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PLACEHOLDER, starterFiles, writeStarter } from '../../remotion/project-starter.mjs'
import { parseStills } from '../../remotion/render-shared.mjs'
import { LATEST_KIT_VERSION } from '../../remotion/kit/resolve.mjs'

test('starter writes config, entry and placeholder scene with requested spec', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-starter-'))
  try {
    const result = await writeStarter(root, { width: '1920', height: '1080', fps: '30', seconds: '5', composition: 'Title' })
    assert.deepEqual(result.config, { entry: 'src/index.tsx', compositionId: 'Title', width: 1920, height: 1080, fps: 30, durationInFrames: 150, kit: LATEST_KIT_VERSION })
    assert.equal(LATEST_KIT_VERSION, 'v2', '新项目默认用 kit v2（旧项目不写 kit 仍按 v1）')
    const config = JSON.parse(await readFile(path.join(root, 'film.config.json'), 'utf8'))
    assert.equal(config.compositionId, 'Title')
    assert.match(await readFile(path.join(root, 'src/index.tsx'), 'utf8'), /id="Title"/)
    const scene = await readFile(path.join(root, 'src/Scene.tsx'), 'utf8')
    assert.ok(scene.includes(PLACEHOLDER))
    assert.match(scene, /<Sequence name="开场" from=\{0\} durationInFrames=\{FILM.durationInFrames\}>/)
    assert.match(scene, /from '@fengmotion\/kit'/, '起步画面演示从动效组件包导入')
    assert.equal(config.kit, LATEST_KIT_VERSION, '新项目锁定当前 kit 版本')
    assert.match(await readFile(path.join(root, 'src/film.ts'), 'utf8'), /durationInFrames: 150/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('starter refuses to touch an existing project', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-starter-existing-'))
  try {
    await mkdir(path.join(root, 'src'))
    await writeFile(path.join(root, 'src/index.tsx'), 'keep')
    await assert.rejects(writeStarter(root), /已有 src/)
    assert.equal(await readFile(path.join(root, 'src/index.tsx'), 'utf8'), 'keep')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('starter validates spec', () => {
  assert.throws(() => starterFiles({ width: '1921' }), /偶数/)
  assert.throws(() => starterFiles({ fps: '0' }), /fps/)
  assert.throws(() => starterFiles({ composition: '1bad' }), /composition/)
  assert.equal(starterFiles({ frames: '90' }).config.durationInFrames, 90)
})

test('parseStills keeps order, dedupes and rejects bad frames', () => {
  assert.deepEqual(parseStills('0, 30,149,30'), [0, 30, 149])
  assert.throws(() => parseStills(''), /stills_invalid/)
  assert.throws(() => parseStills('1,-2'), /stills_invalid/)
  assert.throws(() => parseStills('1.5'), /stills_invalid/)
  assert.throws(() => parseStills(Array.from({ length: 25 }, (_, i) => i).join(',')), /最多 24/)
})
