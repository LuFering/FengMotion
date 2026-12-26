/** 隔离联调。只读取引擎状态与目录，实际回复由显式在线验收核对。 */
import assert from 'node:assert/strict'
import { createStudioApiClient, installStudioHttpApi } from '../src/api/index.ts'
import {
  availabilityOf,
  getHarnessProbeSnapshot,
  matchHarness,
  modelsOf,
  refreshHarnesses,
} from '../src/features/harness/hooks/useHarnesses.ts'
import { resolveEngineSelection } from '../src/features/harness/model/selection.ts'

const baseUrl = process.env.FENGMOTION_API_BASE
assert(baseUrl, '请用 FENGMOTION_API_BASE 指定隔离服务的 /api 地址')
installStudioHttpApi(createStudioApiClient({ config: { baseUrl, mode: 'http' } }))
await refreshHarnesses(true)
const probe = getHarnessProbeSnapshot()
assert.equal(probe.listState, 'ready', probe.note ?? '引擎清单读取失败')
assert.equal(matchHarness(probe.harnesses, 'deepseek')?.id, 'dsh-sdk')
const ids = ['dsh-sdk', 'codex', 'claude', 'opencode']
assert.deepEqual(probe.harnesses.map(h => h.id).sort(), [...ids].sort())
for (const id of ids) {
  const engine = matchHarness(probe.harnesses, id)!
  const availability = availabilityOf(probe, id)
  const catalog = modelsOf(probe, id)
  console.log(id, availability.state, catalog.state, catalog.models.length, engine.reasonCode ?? '')
  assert.equal(catalog.state, 'ready', id + ' 模型目录请求失败')
  const expected = !engine.stale && engine.status === 'available' && probe.access !== 'demo'
  assert.equal(availability.state === 'available', expected, id + ' 状态映射不符')
  if (!expected) continue
  assert(catalog.models.length > 0, id + ' 目录为空')
  const modelIds = catalog.models.map(m => m.id)
  assert.equal(new Set(modelIds).size, modelIds.length, id + ' 目录含重复 ID')
  for (const model of catalog.models) {
    const selection = { harness: id, model: model.id }
    const resolved = resolveEngineSelection(probe, selection)
    assert.equal(resolved.blockReason, null)
    assert.deepEqual(resolved.submission, selection)
    for (const reasoningEffort of model.reasoningEfforts ?? []) {
      const withEffort = { ...selection, reasoningEffort }
      assert.deepEqual(resolveEngineSelection(probe, withEffort).submission, withEffort)
    }
  }
}
console.log('已通过四个引擎的状态与目录映射检查')
