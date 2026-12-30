#!/usr/bin/env node
// Deterministic model fixture. The real server owns tool execution, approvals, storage and SSE.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'

const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const receive = async () => JSON.parse((await input.next()).value)
const send = value => console.log(JSON.stringify(value))
let threadId
for (;;) {
  const frame = await input.next()
  if (frame.done) break
  const { id, method, params } = JSON.parse(frame.value)
  const answer = result => send({ id, result })
  if (method === 'initialize') answer({})
  if (method === 'model/list') answer({ data: [{ id: 'fixture-environment', isDefault: true,
    supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }], nextCursor: null })
  if (method === 'thread/start') {
    assert.equal(params.isolatedDynamicTools, true)
    assert.deepEqual(params.environments, [])
    threadId = randomUUID()
    answer({ thread: { id: threadId }, isolatedDynamicTools: true })
  }
  if (method !== 'turn/start') continue
  const turnId = randomUUID()
  answer({ turn: { id: turnId } })
  const common = { threadId, turnId }
  const notify = (method, p) => send({ method, params: { ...common, ...p } })
  const call = async (tool, args = {}) => {
    const callId = randomUUID()
    send({ id: callId, method: 'item/tool/call', params: { ...common, callId, tool, arguments: args } })
    const response = await receive()
    assert.equal(response.id, callId)
    const fact = JSON.parse(response.result.contentItems[0].text)
    assert.equal(response.result.success, !fact.error)
    if (!fact.error) assert.equal(fact.authority, 'fact')
    assert.doesNotMatch(JSON.stringify(fact), /normalizedPath|environment-fixture-[a-zA-Z0-9]{6}/)
    return fact
  }
  try {
    const prompt = params.input.map(item => item.text || '').join('\n')
    const request = prompt.split('\n用户消息：').at(-1)
    assert.doesNotMatch(prompt, /normalizedPath|environment-fixture-[a-zA-Z0-9]{6}/)
    const project = prompt.match(/本轮项目 ([a-z0-9-]+)，/)?.[1]
    let reply
    if (request.includes('我在哪儿')) {
      const state = await call('app_state')
      assert.equal(state.view, 'home')
      reply = '你在首页，可以从这里查看最近的创作。'
    } else if (request.includes('屏幕亮一点') || request.includes('屏幕暗一点')) {
      const state = await call('app_state')
      assert.equal(state.view, 'home')
      if (request.includes('试两种')) {
        const first = await call('app_set_theme', { theme: state.theme === 'tactile' ? 'light' : 'tactile' })
        assert(first.applied)
      }
      const result = await call('app_set_theme', { theme: request.includes('亮一点') ? 'light' : 'dark' })
      reply = result.applied ? '主题已切换。' : '主题没有改动。'
    } else if (request.includes('挂到')) {
      const sources = await call('env_sources_list')
      const source = sources.items.find(row => request.includes(row.name))
      assert(source)
      const mounted = await call('env_attach', { sourceId: source.sourceId })
      reply = mounted.error === 'user_denied' ? '收到，我先保留现状。你可以继续看看源库里的授权记录。'
        : '已挂载。现在可以先核对项目中可用的源码，再决定从哪个页面开始录制。'
    } else if (request.startsWith('请把以下材料')) {
      const result = await call('workbench_prefill_draft', { projectId: project, text: request.split('\n').slice(1).join('\n') })
      reply = result.applied ? '展示思路已经放到工作台草稿里。' : '这次没有改动工作台草稿。'
    } else if (request.includes('刚刚改了啥') || request.includes('环境，看看这次改了什么') || request.includes('自动同步环境变更')) {
      const list = await call('env_project_list')
      const envId = list.items[0]?.envId
      assert(envId)
      const automatic = request.includes('已自动同步')
      const result = automatic ? await call('env_diff', { envId }) : await call('env_refresh', { envId })
      if (result.error === 'user_denied') reply = '这次先保留现有快照。等你允许后，我再核对源码里的变化。'
      else {
        assert(!result.error, JSON.stringify(result))
        const diff = result.refreshDiff
        if (diff.hasChanges) {
          const path = diff.addedFiles.samples.find(p => p.endsWith('.tsx')) ?? 'App.tsx'
          const file = await call('env_read', { envId, relativePath: path })
          assert(!file.error, JSON.stringify(file))
          reply = '我对照了快照和源码。建议先用一个全景交代导航，再把镜头切到这次更新的页面。'
        } else reply = '我核对了这次的同步结果，现有快照已经是最新的。'
      }
    } else if (request.includes('补拍')) {
      const list = await call('env_project_list')
      const result = await call('env_capture', { envId: list.items[0].envId })
      assert(!result.error, JSON.stringify(result))
      reply = '已补拍界面，可以用这张画面核对实际布局。'
    } else if (request.includes('上一条')) {
      assert.match(prompt, /刚刚改了啥/)
      reply = '延续刚才的同步，先交代导航变化，再落到具体页面。'
    } else throw new Error('Unknown fixture prompt')
    notify('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', id: randomUUID(), text: reply } })
    notify('turn/completed', { turn: { id: turnId, status: 'completed' } })
  } catch (error) {
    notify('turn/completed', { turn: { id: turnId, status: 'failed', error: { message: error.message } } })
  }
}
