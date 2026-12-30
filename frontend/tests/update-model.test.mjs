import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatReleaseDate,
  formatUpdateBytes,
  parseReleaseNotes,
  shouldAutoOpenUpdateModal,
  updateIslandSignal,
} from '../src/features/settings/model/updateModel.ts'

const baseSnapshot = {
  phase: 'available',
  source: 'auto',
  currentVersion: '0.2.2',
  channel: 'auto',
  channelReason: null,
  autoCheckEnabled: true,
  autoRestartOnDownloaded: true,
  lastCheckedAt: '2026-12-31T01:00:00Z',
  release: {
    version: '0.2.3',
    tagName: 'v0.2.3',
    name: 'FengMotion v0.2.3',
    publishedAt: '2026-12-31T00:00:00Z',
    notes: '## 新增\n- 支持 **自动更新**\n- 查看 [说明](https://github.com/LuFering/FengMotion)\n- 忽略 [危险](javascript:alert(1))',
    releaseUrl: 'https://github.com/LuFering/FengMotion/releases/tag/v0.2.3',
    assetName: 'FengMotion-0.2.3-x86_64.AppImage',
    assetUrl: 'https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-x86_64.AppImage',
    assetSize: 350 * 1024 * 1024,
  },
  progress: null,
  downloadedFilePath: null,
  error: null,
}

test('parseReleaseNotes 解析标题、列表、加粗与安全链接并拦截非 https', () => {
  const blocks = parseReleaseNotes(baseSnapshot.release.notes)
  assert.equal(blocks.length, 2)
  assert.equal(blocks[0].type, 'heading')
  assert.equal(blocks[1].type, 'list')
  assert.equal(blocks[1].items.length, 3)
  assert.deepEqual(blocks[1].items[0].find(t => t.type === 'bold'), { type: 'bold', text: '自动更新' })
  assert.deepEqual(blocks[1].items[1].find(t => t.type === 'link'), {
    type: 'link',
    text: '说明',
    href: 'https://github.com/LuFering/FengMotion',
  })
  assert.equal(blocks[1].items[2].some(t => t.type === 'link'), false)
})

test('shouldAutoOpenUpdateModal 严格保证自动检查不弹框、手动检查弹框', () => {
  assert.equal(shouldAutoOpenUpdateModal(null, { ...baseSnapshot, source: 'auto' }), false)
  assert.equal(
    shouldAutoOpenUpdateModal({ ...baseSnapshot, phase: 'checking', source: 'manual' }, { ...baseSnapshot, source: 'manual' }),
    true,
  )
  assert.equal(
    shouldAutoOpenUpdateModal({ ...baseSnapshot, phase: 'available', source: 'manual' }, { ...baseSnapshot, source: 'manual' }),
    false,
  )
})

test('updateIslandSignal 准确映射各阶段状态与进度', () => {
  const avail = updateIslandSignal(baseSnapshot)
  assert.equal(avail.status, 'waiting')
  assert.equal(avail.destination, 'update')
  assert.equal(avail.stage, '发现新版本 v0.2.3')

  const dl = updateIslandSignal({
    ...baseSnapshot,
    phase: 'downloading',
    progress: { percent: 42.8, transferred: 100, total: 200, bytesPerSecond: 1024 },
  })
  assert.equal(dl.status, 'running')
  assert.equal(dl.progress, 0.42)
  assert.equal(dl.stage, '正在下载 v0.2.3 · 42%')

  const ready = updateIslandSignal({ ...baseSnapshot, phase: 'downloaded' })
  assert.equal(ready.status, 'waiting')
  assert.equal(ready.stage, 'v0.2.3 已就绪，点击重启')

  const idle = updateIslandSignal({ ...baseSnapshot, phase: 'up-to-date' })
  assert.equal(idle.status, 'cancelled')
})

test('格式化函数正常输出大小与日期', () => {
  assert.equal(formatUpdateBytes(512), '512 B')
  assert.equal(formatUpdateBytes(1536), '1.5 KB')
  assert.equal(formatUpdateBytes(5 * 1024 * 1024), '5.0 MB')
  assert.equal(formatReleaseDate('2026-12-31T00:00:00Z'), '2026-12-31')
})
