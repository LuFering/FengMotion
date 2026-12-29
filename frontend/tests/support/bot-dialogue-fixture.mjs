import { project } from '../workbench-fixture.mjs'

export const brief = '给《海岸线的清晨》写三个开场镜头。先听到海，再看见人，最后才出片名。'
export const script = `| 镜号 | 画面 | 口播 | 时长 |
| --- | --- | --- | --- |
| 01 | 黑场先入浪声，慢慢亮起一线晨光。 | 六点，海先醒了。 | 3 秒 |
| 02 | 贴着沙滩跟拍，一双赤脚踩进浪里。 | 我们赶在太阳前面， | 3 秒 |
| 03 | 镜头抬向海平线，片名落在天空的留白里。 | 来跟夏天打个招呼。 | 4 秒 |

**拍摄提示**　第一道浪退下去再切到脚步，让两个镜头共用一段潮声。`
export const note = '保留海边的环境声。'
export const caption = {
  projectId: project.id, sessionId: 'wave', baseVersion: 1, sourceHash: 'draft',
  updatedAt: project.updatedAt, botId: 'subtitle', role: 'subtitle', botName: '小字', capability: 'subtitle.reflow.v1',
  taskId: 'captions', requestId: 'reflow', track: 'captions/main.srt', manual: true, maxChars: 12,
}
export const candidate = {
  ...caption, state: 'delivered', changedFiles: ['public/captions/reflow-caption.srt'], candidateHash: 'candidate',
  reflowed: 2, summary: '调整了两句字幕的停顿。',
  diff: [
    { time: 1, before: '清晨六点，潮水把第一道光推到了岸边', after: '清晨六点，\n潮水把第一道光推到了岸边' },
    { time: 2.5, before: '我们沿着浪花的方向，找到了回家的路', after: '我们沿着浪花的方向，\n找到了回家的路' },
  ],
}

/** 保留真实请求身份。仅变更下一次轮询可读到的阶段，最终按只读作业契约交付。 */
export async function dialogueApi(page, reply = script) {
  const root = '/api/projects/' + project.id
  const now = project.updatedAt
  const session = { id: 'opening', projectId: project.id, createdAt: now, updatedAt: now, messageCount: 0 }
  const calls = { sessions: [], messages: [], jobs: [], notes: [], applied: [] }
  let phase = 'analyzing'
  let jobTime
  let draft = { name: 'decisions', file: 'decisions.md', exists: true, content: note, sha256: 'original',
    template: false, size: Buffer.byteLength(note), updatedAt: now }
  const snapshot = () => {
    const { requestId, sessionId, userMessageId } = calls.jobs.at(-1)
    const state = phase ? 'running' : 'awaiting_info'
    return { projectId: project.id, requestId, sessionId, userMessageId, state, phase, createdAt: jobTime, startedAt: jobTime, error: null,
      result: phase ? null : { requestId, userMessageId, state, reply, agentMs: 3200, version: null, artifactPath: null,
        durationInFrames: 0, width: 0, height: 0, fps: 0, resources: [] } }
  }
  await page.route('**/api/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const json = value => route.fulfill({ json: value })
    if (req.method() === 'POST') {
      if (path === root + '/chat-sessions') {
        calls.sessions.push(req.postDataJSON())
        return json({ ...session, title: calls.sessions.at(-1).title })
      }
      if (path === '/api/chat-sessions/' + session.id + '/messages') {
        calls.messages.push(req.postDataJSON())
        return json({ id: calls.messages.length === 1 ? 'opening-brief' : 'follow-' + calls.messages.length, sessionId: session.id, role: 'user', text: calls.messages.at(-1).text, createdAt: now })
      }
      if (path === root + '/creation-jobs') {
        calls.jobs.push(req.postDataJSON())
        jobTime = new Date().toISOString()
        return json(snapshot())
      }
      if (path === root + '/bot-tasks/captions/apply') {
        calls.applied.push(req.postDataJSON())
        return json({ ...candidate, state: 'applied' })
      }
    }
    if (req.method() === 'GET' && calls.jobs.length && path === root + '/creation-jobs/' + calls.jobs.at(-1).requestId) {
      return json(snapshot())
    }
    if (path === root + '/workflow/drafts/decisions') {
      if (req.method() === 'PUT') {
        calls.notes.push(req.postDataJSON())
        const content = calls.notes.at(-1).content
        draft = { ...draft, content, size: Buffer.byteLength(content), sha256: 'adopted' }
      }
      return json(draft)
    }
    return route.fallback()
  })
  return { calls, snapshot, progress(next) { phase = next } }
}
