import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, mod

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  mod = await server.ssrLoadModule('/src/features/chat/components/conversation/workflowConfirmModel.ts')
})

after(async () => {
  await server?.close()
})

const makeState = (steps, activeRequestId = null) => ({
  projectId: 'p-1',
  workflowId: 'wf-1',
  skillId: 'music-mv',
  integrationRevision: 6,
  revision: 4,
  activeRequestId,
  canRender: false,
  steps,
})

test('resolvePendingConfirmation 识别待确认步骤及紧随其后的下一步', () => {
  const state = makeState([
    { id: 's0-setup', title: '准备环境与工作文件夹', status: 'awaiting_confirmation', checkpoint: true },
    { id: 's1-listen', title: '听懂这首歌', status: 'pending', checkpoint: false },
  ])
  const info = mod.resolvePendingConfirmation(state)
  assert.ok(info)
  assert.equal(info.step.id, 's0-setup')
  assert.equal(info.stepIndex, 0)
  assert.equal(info.totalSteps, 2)
  assert.equal(info.nextStep?.id, 's1-listen')
  assert.equal(info.nextStepIndex, 1)

  const instruction = mod.buildAdvanceInstruction(info)
  assert.match(instruction, /已确认第 1 步「准备环境与工作文件夹」/)
  assert.match(instruction, /开始第 2 步「听懂这首歌」/)
})

test('最后一步待确认时不再生成下一步指令，运行中或无待确认步时不显示', () => {
  const lastStep = makeState([
    { id: 's0-setup', title: '准备环境', status: 'completed', checkpoint: true },
    { id: 's9-final', title: '最终成片', status: 'awaiting_confirmation', checkpoint: true },
  ])
  const info = mod.resolvePendingConfirmation(lastStep)
  assert.ok(info)
  assert.equal(info.nextStep, null)
  assert.equal(mod.buildAdvanceInstruction(info), null)

  assert.equal(mod.resolvePendingConfirmation(makeState([
    { id: 's0-setup', title: '准备环境', status: 'awaiting_confirmation', checkpoint: true },
  ], 'req-running')), null)

  assert.equal(mod.resolvePendingConfirmation(makeState([
    { id: 's0-setup', title: '准备环境', status: 'needs_input', checkpoint: true },
  ])), null)
})
