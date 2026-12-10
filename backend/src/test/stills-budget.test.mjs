import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BUDGET_EXHAUSTED, BUDGET_EXIT_CODE, BUDGET_FILE, DEFAULT_STILLS_LIMIT, consumeStillsBudget,
} from '../../remotion/stills-budget.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.resolve(here, '../../remotion/render-project.mjs')

async function tempProject(withPrompt = true) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-stills-budget-'))
  if (withPrompt) await writeFile(path.join(root, 'prompt.original.md'), '做一条 10 秒短片\n')
  return root
}

test('budget file written by backend is enforced and counted per call', async () => {
  const root = await tempProject()
  try {
    await mkdir(path.join(root, '.fengmotion'), { recursive: true })
    await writeFile(path.join(root, BUDGET_FILE), JSON.stringify({ limit: 2, used: 0 }))
    const first = await consumeStillsBudget(root, {})
    assert.deepEqual([first.ok, first.used, first.remaining], [true, 1, 1])
    const second = await consumeStillsBudget(root, {})
    assert.deepEqual([second.ok, second.used, second.remaining], [true, 2, 0])
    const third = await consumeStillsBudget(root, {})
    assert.equal(third.ok, false)
    assert.match(third.message, /自检次数已用完（2\/2）/)
    assert.match(third.message, /请按现有画面完成，并在回复里说明还有哪些已知问题/)
    const saved = JSON.parse(await readFile(path.join(root, BUDGET_FILE), 'utf8'))
    assert.equal(saved.used, 2, '被拒的调用不再累加已用次数')
    assert.equal(saved.refused, 1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('missing budget file in a creation project rebuilds from qa/passes and cannot be reset by deleting it', async () => {
  const root = await tempProject()
  try {
    for (let i = 1; i <= DEFAULT_STILLS_LIMIT; i += 1) {
      await mkdir(path.join(root, 'qa', 'passes', String(i).padStart(2, '0')), { recursive: true })
    }
    const result = await consumeStillsBudget(root, {})
    assert.equal(result.ok, false, `默认上限 ${DEFAULT_STILLS_LIMIT}，已有 ${DEFAULT_STILLS_LIMIT} 轮目录即用完`)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('default limit is configurable by env and corrupt files fall back', async () => {
  const root = await tempProject()
  try {
    await mkdir(path.join(root, '.fengmotion'), { recursive: true })
    await writeFile(path.join(root, BUDGET_FILE), '{not json')
    const env = { FENGMOTION_STILLS_LIMIT: '1' }
    assert.equal((await consumeStillsBudget(root, env)).ok, true)
    assert.equal((await consumeStillsBudget(root, env)).ok, false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('standalone projects without prompt.original.md are not limited', async () => {
  const root = await tempProject(false)
  try {
    for (let i = 0; i < 10; i += 1) assert.equal((await consumeStillsBudget(root, {})).ok, true)
    assert.equal((await consumeStillsBudget(root, {})).enforced, false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('render-project --stills refuses with exit code 3 and a Chinese message when the budget is used up', async () => {
  const root = await tempProject()
  try {
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src', 'index.tsx'), 'export {}\n')
    await writeFile(path.join(root, 'film.config.json'), JSON.stringify({ entry: 'src/index.tsx', compositionId: 'Main' }))
    await mkdir(path.join(root, '.fengmotion'), { recursive: true })
    await writeFile(path.join(root, BUDGET_FILE), JSON.stringify({ limit: 0, used: 0 }))
    const outcome = await new Promise((resolve) => {
      execFile(process.execPath, [script, '--project', root, '--stills', '0', '--out-dir', path.join(root, 'qa', 'passes', '01')],
        (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }))
    })
    assert.equal(outcome.code, BUDGET_EXIT_CODE)
    const result = JSON.parse(outcome.stdout.trim().split('\n').at(-1))
    assert.equal(result.ok, false)
    assert.equal(result.code, BUDGET_EXHAUSTED)
    assert.match(result.error, /自检次数已用完/)
    assert.match(outcome.stderr, /自检次数已用完/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
