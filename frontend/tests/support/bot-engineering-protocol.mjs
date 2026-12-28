#!/usr/bin/env node
// 只替代 Codex app-server 的工具选择、语义断点和对话。工程文件、任务状态和画面均由真实 JAR 产生。
import assert from 'node:assert/strict'
import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const send = value => console.log(JSON.stringify(value))
const capabilities = { subtitle: 'subtitle.reflow.v1', asset: 'asset.repair.v1', render: 'render.repair.v1' }
let threadId, turnId, hasTools

async function tool(action, args) {
  const id = randomUUID()
  const params = { threadId, turnId, callId: id, tool: 'fm_bot_' + action, arguments: args }
  send({ id, method: 'item/tool/call', params })
  const reply = JSON.parse((await lines.next()).value)
  assert.equal(reply.id, id)
  const value = JSON.parse(reply.result.contentItems[0].text)
  assert(reply.result.success || ['failed', 'cancelled'].includes(value.state), JSON.stringify(value))
  return value
}

async function turn(prompt) {
  if (!hasTools) {
    if (prompt.includes('独立的只读样本试跑')) {
      assert(prompt.includes('清晨的茶园'))
      return '茶园迎来晨光。'
    }
    if (prompt.includes('项目事实：')) {
      const facts = JSON.parse(prompt.split('项目事实：')[1].split('\n创作偏好')[0])
      assert.equal(facts.uploadCount, 3)
      assert.equal(facts.draft.width, 640)
      assert.equal(facts.draft.height, 360)
      assert.equal(facts.draft.fps, 10)
      assert.deepEqual(facts.uploads.map(x => x.name), ['brand.png', 'finish.png', 'stage.png'])
      send({ method: 'item/agentMessage/delta', params: { threadId, turnId, delta: '正在编写分镜' } })
      return 'FengMotion 是视频创作工作室，3 张图片 ' + facts.uploads.map(x => x.name).join('、') + '，640×360，10 fps。'
    }
    // 小字在独立子会话只接收句子，不能再次派遣。
    const marker = 'CUES_JSON='
    const at = prompt.lastIndexOf(marker)
    assert(at >= 0, '子会话没有字幕输入')
    const cues = JSON.parse(prompt.slice(at + marker.length).trim())
    return JSON.stringify(cues.map(text => text.replace(/([，。！？])(?=.)/u, '$1\n')))
  }
  const request = [...prompt.matchAll(/【工程核验 (subtitle|asset|render) (\w+)(?: ([a-z0-9-]+))?】/gi)].at(-1)
  assert(request, '未找到隔离工程用例')
  const [, kind, scenario, previousTaskId] = request
  if (scenario === 'success' && kind === 'render') {
    appendFileSync('src/index.tsx', '\n// 同回合主创先编辑，随后交给白白核对入口。\n')
  }
  const { bots } = await tool('list', {})
  if (scenario === 'parallel') {
    const jobs = []
    for (const [role, input] of [['render', {}], ['subtitle', { maxChars: 10 }], ['asset', { replacement: 'uploads/hero.png' }]]) {
      const { botId, capability } = bots.find(bot => bot.capability === capabilities[role])
      const task = await tool('dispatch', { key: role, botId, capability, input })
      assert(task.taskId)
      jobs.push({ taskId: task.taskId })
    }
    const deadline = Date.now() + 300_000
    const pending = []
    for (const ref of jobs) {
      while (['queued', 'running'].includes((await tool('status', ref)).state)) {
        assert(Date.now() < deadline)
        await delay(700)
      }
      const result = await tool('result', ref)
      if (result.state === 'delivered') pending.push(ref)
      else assert.equal(result.state, 'unchanged', result.summary)
    }
    for (const ref of pending) assert.equal((await tool('apply', ref)).state, 'applied')
    return '已核对入口、采用字幕与素材。'
  }
  const { botId, capability } = bots.find(bot => bot.capability === capabilities[kind])
  const input = {
    subtitle: { track: 'captions/main.json', maxChars: 10 },
    asset: { replacement: 'uploads/hero.png' },
    render: { compositionId: 'Main' },
  }[kind]
  if (scenario === 'question' || scenario === 'distinct') {
    delete input.track
    delete input.replacement
    delete input.compositionId
  }
  if (previousTaskId) input.previousTaskId = previousTaskId
  const key = 'verify-' + scenario
  const args = { key, botId, capability, input }
  const { taskId } = await tool('dispatch', args)
  assert(taskId)
  assert.equal((await tool('dispatch', args)).taskId, taskId, '重复派遣应复用同一任务')
  assert.equal((await tool('dispatch', { ...args, key: key + '-alias' })).taskId, taskId, '同一回合换键仍应复用任务')
  if (scenario === 'distinct') {
    const wide = await tool('dispatch', { ...args, key: 'default-width', input: {} })
    assert.notEqual(wide.taskId, taskId, '10 字与默认行宽是两项委托')
    const explicit = await tool('dispatch', { ...args, key: 'explicit-width', input: { maxChars: 16 } })
    assert.equal(explicit.taskId, wide.taskId, '默认值与显式 16 字应复用任务')
    const until = Date.now() + 15000
    let state
    do {
      await delay(100)
      state = (await tool('status', { taskId: wide.taskId })).state
    } while (['queued', 'running'].includes(state) && Date.now() < until)
    assert.equal(state, 'awaiting_info')
  }
  if (scenario === 'question' && kind === 'subtitle') {
    for (const track of ['main', 'other']) {
      const guess = { ...args, key: 'guess-' + track, input: { ...input, track: 'captions/' + track + '.json' } }
      assert.equal((await tool('dispatch', guess)).taskId, taskId, '换键猜选未经确认的字幕轨应复用同一追问')
    }
  }
  const deadline = Date.now() + 240_000
  let task
  do {
    await delay(300)
    task = await tool('status', { taskId })
    assert(Date.now() < deadline, '检查工具状态超时')
  } while (['queued', 'running', 'cancelling'].includes(task.state))
  if (task.state === 'delivered') {
    const delivered = await tool('result', { taskId })
    assert.equal(delivered.taskId, taskId)
    if (['success', 'answer', 'recovery'].includes(scenario)) {
      task = await tool('apply', { taskId })
      assert.equal(task.state, 'applied', JSON.stringify(task))
    }
  }
  return task.question || task.error || task.summary || ('工程任务状态 ' + task.state)
}

for await (const line of lines) {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') send({ id, result: {} })
  if (method === 'model/list') {
    const model = { id: 'fixture-engineering', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }
    send({ id, result: { data: [model], nextCursor: null } })
  }
  if (method === 'thread/start' || method === 'thread/resume') {
    threadId = params.threadId || randomUUID()
    hasTools = method === 'thread/resume' || !!params.dynamicTools?.length
    if (method === 'thread/start' && hasTools) {
      const names = params.dynamicTools.map(tool => tool.name)
      for (const action of ['list', 'dispatch', 'status', 'result', 'apply', 'cancel']) assert(names.includes('fm_bot_' + action))
    }
    send({ id, result: { thread: { id: threadId } } })
  }
  if (method === 'turn/start') {
    assert.equal(params.threadId, threadId)
    turnId = randomUUID()
    send({ id, result: { turn: { id: turnId } } })
    const text = await turn(params.input.map(item => item.text || '').join('\n'))
    send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', id: randomUUID(), text } } })
    send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } })
  }
}
