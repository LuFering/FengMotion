import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { installBrowserGlobals, spy, stateSpy } from './support/fake-studio.mjs'

installBrowserGlobals()
let server, submit, sheet
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
    plugins: [{
      name: 'simulate-async-annotation-sheet', enforce: 'pre',
      resolveId(id) { if (id.endsWith('/model/annotationSheet')) return '\0test:annotation-sheet' },
      load(id) {
        if (id !== '\0test:annotation-sheet') return
        return 'export const buildAnnotationSheet = frames => globalThis.testAnnotationSheet(frames)'
      },
    }],
  })
  submit = (await server.ssrLoadModule('/src/features/workbench/hooks/submit/useWorkbenchSubmit.ts')).executeWorkbenchSubmit
})
after(async () => {
  delete globalThis.testAnnotationSheet
  await server?.close()
})

const prompt = '节奏不变\n[1] 右边改成黄色\n[2] 慢一点'
function context() {
  sheet = spy(async () => 'data:image/jpeg;base64,AAAA')
  globalThis.testAnnotationSheet = sheet
  const target = { id: 'a', role: 'target', kind: 'preview', label: '区域' }
  const snapshot = { version: 2, scope: 'selection', pinned: true, intentAction: 'modify', references: [target] }
  return {
    projectId: 'p', boundSessionId: 's', activeSessionRef: { current: 's' }, targetEpochRef: { current: 1 },
    aiModifyTargetCapability: { allowed: true }, spanModifyCapability: { allowed: true },
    sessionDraft: { draft: { text: prompt, targetSnapshot: snapshot } },
    setRealModifyError: stateSpy(''), submitRealModify: spy(async () => true),
    targetEvaluation: {
      status: 'valid_annotations', live: false, target, sourceHash: 'v2',
      frames: [{ index: 1, image: 'first' }],
      scopes: [
        { kind: 'region', baseVersion: 2, atMs: 0, frameWidth: 100, frameHeight: 100, region: { x: 0, y: 0, width: 20, height: 20 } },
        { kind: 'timeRange', baseVersion: 2, timeRange: { startMs: 0, endMs: 1000 } },
      ],
    },
  }
}

test('联合批注只发送一张编号图和一个作业，沿用主输入框最新文字', async () => {
  const args = context()
  assert.equal(await submit(args, prompt), true)
  assert.deepEqual(sheet.calls, [[args.targetEvaluation.frames]])
  assert.equal(args.submitRealModify.calls.length, 1)
  const [text, batch, image] = args.submitRealModify.calls[0]
  assert.equal(text, prompt)
  assert.equal(image, 'data:image/jpeg;base64,AAAA')
  assert.equal(batch.scope.kind, 'annotations')
  assert.deepEqual(batch.scope.items.map(item => item.instruction), ['右边改成黄色', '慢一点'])
  assert.deepEqual(batch.scope.items.map(item => item.scope), args.targetEvaluation.scopes)
})

test('拼图期间切会话、清空选区或解码失败都不提交', async () => {
  const args = context()
  const changedSession = submit(args, prompt)
  args.activeSessionRef.current = 'other'
  assert.equal(await changedSession, false)
  assert.equal(args.setRealModifyError.value, '')
  args.activeSessionRef.current = 's'
  const changedTarget = submit(args, prompt)
  args.targetEpochRef.current++
  assert.equal(await changedTarget, false)
  assert.match(args.setRealModifyError.value, /目标已变化/)
  globalThis.testAnnotationSheet = async () => { throw new Error('无法解码参考图') }
  assert.equal(await submit(args, prompt), false)
  assert.match(args.setRealModifyError.value, /解码/)
  assert.equal(args.submitRealModify.calls.length, 0)
})

test('编号不完整或缺少任何一项能力时不生成图也不提交', async () => {
  const args = context()
  assert.equal(await submit(args, '缺少编号'), false)
  args.aiModifyTargetCapability.allowed = false
  assert.equal(await submit(args, prompt), false)
  args.aiModifyTargetCapability.allowed = true
  args.spanModifyCapability.allowed = false
  assert.equal(await submit(args, prompt), false)
  assert.equal(sheet.calls.length, 0)
  assert.equal(args.submitRealModify.calls.length, 0)
})
