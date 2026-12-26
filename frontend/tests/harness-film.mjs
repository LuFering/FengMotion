// 从首页发送到工作台预览、出片、下载。仅由 harness-live.browser.mjs 在线验收入口调用。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

async function pollJob(api, project, kind, requestId) {
  const path = project + '/' + kind + '/' + encodeURIComponent(requestId)
  for (const deadline = Date.now() + 1800000; Date.now() < deadline; ) {
    const job = await api(path)
    assert.equal('/projects/' + job.projectId, project)
    assert.equal(job.requestId, requestId)
    if (!['running', 'accepted', 'pending', 'queued'].includes(job.state)) return job
    await delay(1200)
  }
  throw Error('等待作业超时，保留原身份查询 ' + path)
}

function waitPost(page, path) {
  return page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith(path), {
    timeout: 90000,
  })
}

async function createDraft({ page, read, selected, posts }) {
  const { harness } = selected
  const concept =
    harness === 'codex'
      ? 'SUNRISE。干净的复古丝网版画。暖橘朝阳缓缓升出暗蓝色山脊，远山与近处松林以不同速度横移，一群小鸟依次掠过，淡奶油色底，右下角细小字标 SUNRISE。'
      : 'NIGHT TIDE。午夜蓝海湾，礁石上象牙白灯塔的淡金色灯束逐帧扫过远处帆船，海面三层错位波纹持续流动，少量星星，远岸微光，左上角小字标 NIGHT TIDE。'
  const prompt =
    '请直接制作一支完整原创的5秒静音动态短片，方案已确认，无需提问、规划或确认。' +
    concept +
    '横屏1280×720，30fps，150帧，从首帧到末帧均为完整画面。用独立绘制的SVG与Remotion useCurrentFrame做连续自然动效，画面饱满，文字仅英文。' +
    '仅在当前项目直接写可实时预览的工程工作稿，含 film.config.json、src/index.tsx（registerRoot，Composition id Main）等必要文件。' +
    '不使用外部素材、音乐、网络、安装包、子代理或技能，静帧自检仅使用本机已有浏览器。不渲染整片、不写MP4，由我在工作台点出片。不要给我代码片段，实际写入工作稿后简短回答。'
  await page.locator('.hf-composer textarea').fill(prompt)
  assert.deepEqual(await read(), selected)
  const [response] = await Promise.all([waitPost(page, '/creation-jobs'), page.locator('button.hf-send').click()])
  assert.equal(response.status(), 202)
  assert.equal(posts.length, 1)
  const [post] = posts
  for (const [k, v] of Object.entries(selected)) assert.equal(post[k], v)
  assert.equal(post.outputMode, 'draft')
  const project = new URL(response.url()).pathname.slice('/api'.length, -'/creation-jobs'.length)
  return { project, request: post.requestId, session: post.sessionId }
}

async function checkCreation({ api, previous, checkSelection }, evidence, record) {
  const { selected, project, request, session } = evidence
  assert.match(project, /^\/projects\/[a-zA-Z0-9_-]+$/)
  assert(request && session, '缺少已受理的创作请求或会话')
  const creation = await pollJob(api, project, 'creation-jobs', request)
  assert.equal(creation.sessionId, session)
  assert.deepEqual(creation.selection, selected)
  Object.assign(evidence, { creation: creation.state, creationError: creation.errorCode, draftKept: creation.draftKept })
  record('creation-finished')
  // 只有显式接回才允许检查中断保留稿。独立标记，不能计作完整成功的创作作业。
  if (!(previous && creation.state === 'failed' && creation.draftKept === true)) assert.equal(creation.state, 'edited')
  const history = await api('/chat-sessions/' + encodeURIComponent(session) + '/messages')
  const replies = history.items.filter(m => m.role === 'assistant')
  assert.equal(replies.length, 1)
  const [reply] = replies
  assert(reply.text?.trim())
  if (creation.state === 'edited') {
    assert.equal(reply.id, creation.result.assistantMessageId)
    assert.equal(reply.text.trim(), creation.result.reply.trim())
  }
  evidence.actual = checkSelection(selected, reply)
}

async function renderDraft({ api, page, capture, renderPosts, previews }, evidence, record) {
  const { project } = evidence
  const before = await api(project + '/source/state')
  assert(before.dirty && before.version === 0 && before.status === 'unrendered')
  if (evidence.before) assert.equal(before.sourceHash, evidence.before.sourceHash)
  evidence.before = before
  record('draft')
  await page.locator('.fw-live-frame').waitFor({ timeout: 100000 })
  await page.waitForFunction(() => !!window.previewEvidence.meta, null, { timeout: 90000 })
  const transport = page.getByRole('group', { name: '播放控制', exact: true })
  const play = transport.getByRole('button', { name: '播放', exact: true })
  const pause = transport.getByRole('button', { name: '暂停', exact: true })
  await transport.locator('.fw-transport-play:enabled').waitFor()
  if (await play.isVisible()) await play.click()
  await page.waitForFunction(() => window.previewEvidence.frames >= 5 && window.previewEvidence.frame >= 30, null, {
    timeout: 30000,
  })
  if (await pause.isVisible()) await pause.click()
  const preview = await page.evaluate(() => window.previewEvidence)
  assert(previews.has(preview.origin))
  assert.equal(preview.meta.id, 'Main')
  Object.assign(evidence, { live: preview.meta, frame: preview.frame, frameEvents: preview.frames })
  await capture('preview')
  record('preview')
  assert.deepEqual(await api(project + '/render-jobs'), [], '项目已提交过出片，请核对原请求')
  const [renderResponse] = await Promise.all([
    waitPost(page, '/api' + project + '/render-jobs'),
    page.locator('.wb-topbar-primary-btn[aria-label^="出片（"]').click(),
  ])
  assert.equal(renderResponse.status(), 202)
  assert.equal(renderPosts.length, 1)
  const [render] = renderPosts
  assert.equal(render.sourceHash, before.sourceHash)
  assert.equal(render.baseVersion, before.version)
  evidence.renderRequest = render.requestId
  record('render-accepted')
}

async function checkRender(api, evidence, record) {
  const { project, before, live, renderRequest } = evidence
  assert(before?.sourceHash && live && renderRequest, '缺少预览或出片证据')
  const job = await pollJob(api, project, 'render-jobs', renderRequest)
  Object.assign(evidence, { render: job.state, result: job.result, renderError: job.errorCode })
  record('render-finished')
  assert.equal(job.state, 'rendered', job.error ?? job.state)
  const film = job.result
  const after = await api(project + '/source/state')
  assert.equal(after.status, 'clean')
  assert.equal(after.dirty, false)
  assert.equal(after.sourceHash, before.sourceHash)
  assert.equal(film.sourceHash, before.sourceHash)
  assert.equal(after.renderedSourceHash, film.sourceHash)
  assert.equal(after.version, film.version)
  assert.equal(film.version, before.version + 1)
  assert.equal(film.compositionId, live.id)
  const jobs = await api(project + '/render-jobs')
  assert.deepEqual(jobs.map(j => j.requestId), [renderRequest])
  const versions = (await api(project + '/scene/versions')).items
  assert.equal(versions.length, 1)
  assert.equal(versions[0].artifactPath, film.artifactPath)
  assert.equal(versions[0].version, film.version)
  assert.equal(versions[0].film.sourceHash, film.sourceHash)
  for (const k of ['width', 'height', 'fps', 'durationInFrames']) assert.equal(film[k], live[k], k)
}

async function checkDownload({ page, shots, backend }, evidence, record) {
  const { project, result: film, selected: { harness } } = evidence
  const dlBtn = page.locator('.wb-topbar-dl')
  await dlBtn.waitFor({ timeout: 90000 })
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 45000 }), dlBtn.click()])
  const path = join(shots, harness + '.mp4')
  await dl.saveAs(path)
  const bytes = readFileSync(path)
  const artifact = await fetch(
    backend + '/api' + project + '/artifacts/content?path=' + encodeURIComponent(film.artifactPath),
    { redirect: 'error', signal: AbortSignal.timeout(60000) },
  )
  assert(artifact.ok && bytes.length > 0 && bytes.equals(Buffer.from(await artifact.arrayBuffer())))
  evidence.sha256 = createHash('sha256').update(bytes).digest('hex')
  evidence.bytes = bytes.length
  const out = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-count_frames',
        '-show_entries',
        'stream=codec_type,codec_name,width,height,r_frame_rate,nb_read_frames,duration:format=duration',
        '-of',
        'json',
        path,
      ],
      { encoding: 'utf8' },
    ),
  )
  evidence.probe = out
  record('downloaded')
  const videos = out.streams.filter(s => s.codec_type === 'video')
  assert.equal(videos.length, 1)
  const [video] = videos
  assert.equal(video.codec_name, 'h264')
  assert.equal(video.width, film.width)
  assert.equal(video.height, film.height)
  assert.equal(Number(video.nb_read_frames), film.durationInFrames)
  assert.deepEqual([film.width, film.height, film.fps, film.durationInFrames], [1280, 720, 30, 150])
  const [numerator, denominator] = video.r_frame_rate.split('/').map(Number)
  assert.equal(numerator / denominator, film.fps)
  assert.equal(Number(video.duration), film.durationInFrames / film.fps)
  // Remotion 可附带含尾部填充的静音 AAC 音轨。按视频流核时长、解码音轨核静音。
  const audio = out.streams.filter(s => s.codec_type === 'audio')
  assert(audio.length <= 1 && out.streams.length === 1 + audio.length)
  if (audio.length) {
    const pcm = execFileSync('ffmpeg', ['-nostdin', '-xerror', '-v', 'error', '-i', path, '-map', '0:a', '-f', 's16le', '-'],
      { maxBuffer: 4 * 1024 * 1024 })
    assert(pcm.length && pcm.every(sample => sample === 0), '短片音轨应为静音')
  }
  execFileSync('ffmpeg', ['-nostdin', '-xerror', '-v', 'error', '-i', path, '-f', 'null', '-'])
  const frames = []
  for (const p of [0.08, 0.5, 0.91]) {
    const file = join(shots, harness + '-frame-' + Math.round(100 * p) + '.png')
    execFileSync('ffmpeg', [
      '-nostdin',
      '-y',
      '-v',
      'error',
      '-ss',
      String(p * Number(video.duration)),
      '-i',
      path,
      '-frames:v',
      '1',
      file,
    ])
    frames.push(createHash('sha256').update(readFileSync(file)).digest('hex'))
  }
  assert.equal(new Set(frames).size, 3)
  evidence.frameHashes = frames
}

export async function verifyFilm(context) {
  const { page, previous, selected, shots, api, origin, capture, posts, renderPosts, errors } = context
  const evidence = previous ?? { selected }
  const file = join(shots, selected.harness + '-evidence.json')
  const record = stage => {
    evidence.stage = stage
    writeFileSync(file + '.tmp', JSON.stringify(evidence, null, 2))
    renameSync(file + '.tmp', file)
    console.log(selected.harness, stage)
  }
  if (!previous) {
    Object.assign(evidence, await createDraft(context))
    record('creation-accepted')
  }
  await checkCreation(context, evidence, record)
  if (previous) {
    const search = new URLSearchParams({ view: 'production', project: evidence.project.split('/').at(-1), session: evidence.session })
    await page.goto(origin + '/?' + search, { waitUntil: 'domcontentloaded' })
  }
  const submitted = !!evidence.renderRequest
  if (!submitted) await renderDraft(context, evidence, record)
  await checkRender(api, evidence, record)
  await checkDownload(context, evidence, record)
  await capture('delivered')
  assert.equal(posts.length, previous ? 0 : 1)
  assert.equal(renderPosts.length, submitted ? 0 : 1)
  assert.deepEqual(errors, [])
  record(evidence.creation === 'edited' ? 'verified' : 'verified-kept-draft')
  return evidence.stage
}
