#!/usr/bin/env node
// 离线协议替身。只发工具请求，字数、状态和交付文件都来自被测 JAR。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]()
const send = frame => console.log(JSON.stringify(frame))
const threadId = 'fixture-thread'
const turnId = 'fixture-turn'
let sequence = 0

async function tool(action, args) {
  const id = 'fixture-' + (++sequence)
  const params = { threadId, turnId, callId: id, tool: 'fm_bot_' + action, arguments: args }
  send({ id, method: 'item/tool/call', params })
  const reply = JSON.parse((await input.next()).value)
  assert.equal(reply.id, id)
  assert.equal(reply.result.success, true)
  return JSON.parse(reply.result.contentItems[0].text)
}

async function checkSubtitles(prompt) {
  assert(prompt.includes('fm_bot_list'))
  const text = prompt.split('先别改视频。\n')[1].split('\n').slice(0, 4).join('\n')
  const { bots } = await tool('list', {})
  const { botId, capability } = bots.find(bot => bot.capability === 'subtitle.line_length.v1')
  const args = { botId, capability, key: 'line-check', text, maxChars: 6 }
  const { taskId } = await tool('dispatch', args)
  assert.equal((await tool('dispatch', args)).taskId, taskId)
  for (let i = 0; i < 100; i++) {
    const { state } = await tool('status', { taskId })
    if (state === 'delivered') break
    assert(['queued', 'running'].includes(state))
    await delay(20)
  }
  const { report, artifact } = await tool('result', { taskId })
  assert.equal(artifact, '.fengmotion/bot-reports/' + taskId + '.json')
  assert.deepEqual(JSON.parse(await readFile(artifact, 'utf8')), report)
  return '离线协议核验，超限行号为 ' + report.overLimitLines.join('、')
}

for await (const line of input) {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') send({ id, result: {} })
  if (method === 'model/list') {
    const model = { id: 'fixture-subtitle', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }
    send({ id, result: { data: [model], nextCursor: null } })
  }
  if (method === 'thread/start') {
    assert.equal(params.dynamicTools.length, 5)
    send({ id, result: { thread: { id: threadId } } })
  }
  if (method === 'turn/start') {
    assert.equal(params.threadId, threadId)
    send({ id, result: { turn: { id: turnId } } })
    const text = await checkSubtitles(params.input[0].text)
    send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', id: 'reply', text } } })
    send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } })
  }
}
