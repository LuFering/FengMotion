#!/usr/bin/env node
// 只替代 Codex app-server 的模型目录和回复。状态、停止、历史和项目采用均由隔离 JAR 执行。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'

const send = value => console.log(JSON.stringify(value))
const shots = revised => `| 镜号 | 画面 | 口播 | 时长 |
| --- | --- | --- | --- |
| 01 | 晨光越过山脊，茶垄从薄雾里露出来。 | 天刚亮，山谷就醒了。 | 4 秒 |
| 02 | 跟着采茶人的手，轻摘两片新芽。 | 趁露水还在，把第一捧春天摘下来。 | 6 秒 |
| 03 | 茶篮上的蓝丝带迎风摆动，镜头慢慢拉远。 | ${revised ? '蓝丝带在风里晃，春天就装进了茶篮。' : '这满满一篮，是山谷的春天。'} | 5 秒 |`

function response(prompt) {
  // 续接时可能包含历史记录。按当前输入最后一次出现的场景来选，勿误用提示中的表单样例。
  const request = [...prompt.matchAll(/茶篮上那根蓝丝带|把茶篮上那个小细节|结尾用晨雾还是夕阳|form answers[^\n]*ending|我第一次拍|拍一座海边灯塔|【中断协议】/g)].at(-1)?.[0]
  assert(request, '未找到角色页验收输入')
  if (request === '茶篮上那根蓝丝带') return shots(false)
  if (request === '把茶篮上那个小细节') return shots(true)
  if (request === '结尾用晨雾还是夕阳') return `<question-form id="ending" title="茶园的结尾">
{"questions":[{"id":"choice","label":"最后一镜选哪种光线？","type":"radio","required":true,"options":["晨雾","夕阳"]}]}
</question-form>`
  if (request.startsWith('form answers')) return '最后一句可以改成「晨雾还未散尽，蓝丝带已经把春天系在了茶篮上。」'
  if (request === '拍一座海边灯塔') return '夏夜的灯塔亮起红色灯光，镜头沿着海浪缓慢推近。'
  if (request === '我第一次拍') return null // 等后端收到用户的停止请求后终止这轮。
  throw new Error('角色页验收主动中断')
}

let threadId
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') send({ id, result: {} })
  if (method === 'model/list') {
    const model = { id: 'fixture-role', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }
    send({ id, result: { data: [model], nextCursor: null } })
  }
  if (method === 'thread/start' || method === 'thread/resume') {
    threadId = params.threadId || randomUUID()
    send({ id, result: { thread: { id: threadId } } })
  }
  if (method === 'turn/start') {
    assert.equal(params.threadId, threadId)
    const turnId = randomUUID()
    send({ id, result: { turn: { id: turnId } } })
    let text
    try {
      text = response(params.input.map(item => item.text || '').join('\n'))
    } catch (error) {
      send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'failed', error: { message: error.message } } } })
      continue
    }
    if (text === null) continue
    send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', id: randomUUID(), text } } })
    send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } })
  }
}
