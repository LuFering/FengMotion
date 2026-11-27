import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'

/* Offline browser fixtures: use the real Conversation, draft store, cards and scrolling hook.
   Agent/service hooks are replaced before bundling. No development server or real AI request. */
const root = fileURLToPath(new URL('..', import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), 'fm-r10-ui-'))
const output = process.env.FM_R10_EVIDENCE_DIR ? resolve(process.env.FM_R10_EVIDENCE_DIR) : null
const mocks = new Map([
  ['@/features/chat/hooks/reply/useSendMessage', `export function useSendMessage(a) {
    const send = (text) => { window.__sent.push({ text, projectId: a.activeThread?.projectId, sessionId: a.props.activeSessionId }); return 'started' }
    return { send, submit: send, retryLastRound: () => send('retry fixture'), retrySaveReply: async () => {} }
  }`],
  ['@/features/chat/hooks/reply/useServerReply', `export const useServerReply = () => ({ startServerReply() {}, stopReply() {} })`],
  ['@/features/chat/hooks/reply/useReplyStreamState', `const noop = () => {}; export const useReplyStreamState = ({ props }) => ({
    loadMessages: props.threads.loadMessages, pending: false, stopping: false, pendingStartedAt: null,
    breakdown: null, contextUsed: null, contextWindow: null, toolsTokens: null, jobs: [], agentPhase: null,
    deliverablesRef: {current: []}, setPending: noop, setPendingStartedAt: noop, clearRoundTrace: noop,
    setAgentPhase: noop, setBreakdown: noop, setContextUsed: noop, setContextWindow: noop, setJobs: noop,
    setStopping: noop, setToolsTokens: noop, setUsage: noop })`],
  ['@/features/chat/hooks/composer/useComposerModel', `export const useComposerModel = () => ({
    engineStatus: null, engineChecking: false, harnessLoading: false, backendModels: [], effectiveEffort: null,
    effectiveModel: '', requestModel: undefined, selectedHarness: undefined, composerHarnesses: [],
    composerContextUsage: null, composerPromptTokens: null, composerMeterPanel: null })`],
  ['@/features/chat/hooks/thread/useCreationTurns', `export const useCreationTurns = () => ({ loaded: true,
    turnOf: () => null, outcomeOf: () => null, progressOf: () => null, running: null, cancel: async () => {} })`],
  ['@/features/chat/services/roundOutcomeBackfill', `export const backfillRoundOutcomes = async () => {}`],
  ['@/features/skills/components/SkillPicker', `export const SkillPicker = () => null`],
  ['@/features/chat/components/LeiBoxComposer', `import {createElement as h} from 'react';
    export function LeiBoxComposer(p) { window.__rawSubmit = p.onSubmit; return h('div', {'data-fixture-composer': true},
      h('textarea', { 'aria-label': p.placeholder, value: p.draft, onChange: e => p.onDraftChange?.(e.target.value) }),
      h('button', { disabled: p.busy, onClick: () => p.onSubmit?.({text: p.draft || 'fixture requirement'}) }, 'fixture send')) }`],
])
for (const [id, source] of [...mocks]) mocks.set(join(root, 'src', id.slice(2)), source)

const entry = join(scratch, 'entry.tsx')
writeFileSync(entry, `
import React, { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Conversation } from '@/features/chat/Conversation'
import { useChat } from '@/features/chat/hooks/useChat'
import { QuestionFormCard } from '@/features/chat/components/QuestionFormCard'
import { useScrollFollow } from '@/features/chat/hooks/thread/useScrollFollow'
import '@/styles/brand.css'
import '@/styles/tokens.css'
import '@/styles/theme-v3.css'
import '@/styles/icons.css'
import '@/features/chat/styles/conversation.css'
window.__sent = []; window.__created = 0
window.fetch = async () => new Response(JSON.stringify({ initialized: false, version: 0 }), { headers: {'Content-Type':'application/json'} })
const noop = () => {}
const session = (id, projectId, title) => ({ id, projectId, title, origin: projectId ? 'server' : 'local', workdir: null,
  messagesLoaded: true, createdAt: 1, updatedAt: 1, messages: [
    { id: id+'-user', role: 'user', text: title+'需求', sessionId: id },
    { id: id+'-ai', role: 'ai', text: title+'回复', sessionId: id, taskId: id+'-user' }] })
const projects = ['p1','p2'].map((id,i) => ({id,name: i ? '新项目' : '旧项目', tagline:'',stage:'idea',updatedAt:new Date(0).toISOString()}))
function ConversationFixture() {
  const chat = useChat()
  const [route, setRoute] = useState({ projectId: 'p1', sessionId: 'old' })
  const [sessions, setSessions] = useState(() => [session('old','p1','旧会话'),session('alternate','p1','另一会话'),session('local',null,'本页会话')])
  window.__route = route
  window.__setRoute = (projectId, sessionId) => setRoute({ projectId, sessionId })
  const threads = { sessions, activeId: route.sessionId, setActiveId: sessionId => setRoute(r => ({...r, sessionId})),
    syncSession: async () => {}, loadMessages: async () => {}, update: noop, rename: noop, moveTo: noop,
    create: async ({projectId}) => { window.__created++; const s = {...session('created-'+window.__created,projectId,'未命名对话'),messages:[]};
      setSessions(list => [s,...list]); setRoute(r => ({...r,sessionId:s.id})); return {session:s,error:null} } }
  return <div id="pane-conversation"><Conversation chat={chat} projects={projects} openProject={route.projectId}
    threads={threads} activeSessionId={route.sessionId} projectsLoading={false} projectsError={null} sessionsError={null}
    onRefreshProjects={noop} onRetrySessions={noop} onOpenWorkbench={noop}
    onSelectProject={projectId => setRoute({projectId,sessionId:projectId==='p1'?'old':null})}
    onCreateProject={async () => ({id:'p3'})} onNewProject={async () => ({id:'p3',name:'新建项目'})}/></div>
}
const form = { id: 'direction', title: '先确认制作方向', questions: Array.from({length:7},(_,i) => ({
  id: 'q'+i, label: i===0?'发布画幅':i===1?'视频时长':'第 '+(i+1)+' 项制作需求',type:'radio',options:['推荐方向','备选方向','另一个方向'] })) }
function ScrollFixture({ owner }) {
  const scrollRef = useRef(null), contentRef = useRef(null)
  const [shown, setShown] = useState(false), [interactive,setInteractive] = useState(false), [mount,setMount] = useState(0)
  const {away,toBottom} = useScrollFollow(scrollRef,contentRef,owner,'[data-question-form-interactive="true"]')
  window.__showCard = value => { setShown(true); setInteractive(value) }
  window.__activateCard = () => setInteractive(true)
  window.__remountCard = () => setMount(n=>n+1)
  window.__toBottom = () => toBottom()
  return <div id="pane-conversation"><div className="cv3"><div className="cv3-main">
    <header className="cv3-head">离线交互回归夹具</header>
    <div className="cv3-scroll" ref={scrollRef}><div className="cv3-view" ref={contentRef}><div className="cv3-col">
      <div style={{height:1500}}>历史消息（仅用于验证上翻位置）</div>
      {shown && <QuestionFormCard key={mount} form={form} revealKey="round-1:direction" interactive={interactive} onSubmit={()=>{throw Error('不得回答夹具卡')}}/>}
    </div></div><div className="cv3-seat" style={{minHeight:160}}><p>离线夹具 · 未发起 AI 制作</p>{away&&<button onClick={()=>toBottom()}>回到最新</button>}</div></div>
  </div></div></div>
}
function App() { const [mode,setMode] = useState('conversation'); const [owner,setOwner] = useState('one')
  window.__mountScroll = key => {setOwner(key);setMode('scroll')}
  window.__mountConversation = () => setMode('conversation')
  return mode==='conversation'?<ConversationFixture/>:<ScrollFixture key={owner} owner={owner}/>
}
createRoot(document.getElementById('root')).render(<App/>)
`)

let browser, page, bundle, css
const pageErrors = [], consoleErrors = []
before(async () => {
  const result = await build({ configFile: false, root, cacheDir: join(scratch, 'cache'), logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [{ name: 'r10-offline-service-fixtures', enforce: 'pre',
      resolveId(id) { const key=id.replace(/\.(tsx?|jsx?)$/, ''); if (mocks.has(key)) return '\0r10:'+key },
      load(id) { if (id.startsWith('\0r10:')) return mocks.get(id.slice(5)) } }, react()],
    resolve: { alias: { '@': join(root, 'src'), react: join(root, 'node_modules/react'), 'react-dom': join(root, 'node_modules/react-dom') } },
    build: { write: false, lib: { entry, name: 'R10Fixture', formats: ['iife'] }, minify: false, sourcemap: false } })
  const assets = (Array.isArray(result) ? result : [result]).flatMap(result => result.output)
  bundle = assets.find(item => item.type === 'chunk' && item.isEntry).code
  css = assets.filter(item => item.type === 'asset' && item.fileName.endsWith('.css')).map(item => item.source).join('\n')
  browser = await chromium.launch({ headless: true })
  page = await browser.newPage({ viewport: {width:1440,height:900} })
  page.on('pageerror', error => pageErrors.push(String(error.stack ?? error)))
  page.on('console', message => { if(message.type()==='error') consoleErrors.push(message.text()) })
  await page.route('**/*', route => route.abort())
  await page.setContent('<html data-theme="dark"><body><div id="root"></div></body></html>')
  await page.addStyleTag({content: css+'\n*{box-sizing:border-box}body{margin:0;font-family:system-ui,sans-serif;background:var(--bg);color:var(--fg)}button,textarea{font:inherit}textarea{width:100%;min-height:80px}button{cursor:pointer}#pane-conversation{margin-left:0} .cv3-main{width:100%}'})
  await page.addScriptTag({content: bundle})
  try { await page.waitForSelector('[data-fixture-composer]',{timeout:8000}) }
  catch(error) { throw new Error([...pageErrors,...consoleErrors].join('\n') || String(error)) }
})
after(async () => { await browser?.close(); rmSync(scratch, {recursive:true,force:true}) })
const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const routeTo = async (pid,sid) => { await page.evaluate(([p,s])=>window.__setRoute(p,s),[pid,sid]); await frames() }
const sentCount = () => page.evaluate(()=>window.__sent.length)
const showScroll = async owner => { await page.evaluate(key=>window.__mountScroll(key),owner); await page.waitForFunction(()=>Boolean(window.__showCard)); await frames() }
const cardPosition = () => page.evaluate(() => { const box=document.querySelector('.cv3-scroll'),card=document.querySelector('.qf'); return {top:box.scrollTop,head:card.getBoundingClientRect().top-box.getBoundingClientRect().top,bottom:box.scrollHeight-box.clientHeight-box.scrollTop} })

test('非空发送只落当前同源会话，切项目残留旧会话及旧输入框回调均被拦', async () => {
  await page.getByRole('textbox').fill('离线需求')
  await page.getByRole('button',{name:'fixture send'}).click()
  assert.deepEqual(await page.evaluate(()=>window.__sent[0]),{text:'离线需求',projectId:'p1',sessionId:'old'})
  await page.evaluate(()=>{window.__oldSubmit=window.__rawSubmit})
  await routeTo('p2','old')
  assert.equal(await page.locator('.cv3-crumb-project').innerText(),'新项目')
  assert.equal(await page.getByText('旧会话需求',{exact:true}).count(),0)
  await page.evaluate(()=>{window.__rawSubmit({text:'非空错配消息'});window.__oldSubmit({text:'迟到的旧消息'})})
  assert.equal(await sentCount(),1)
  assert.equal(await page.getByRole('button',{name:'fixture send'}).isDisabled(),true)
})

test('已有项目无会话只创建对话，不发需求；项目回调不能覆盖刚创建的会话', async () => {
  await routeTo('p2',null)
  assert.equal(await page.getByText('请先创建或选择对话',{exact:true}).count(),1)
  assert.equal(await page.getByText('请先关联项目',{exact:true}).count(),0)
  await page.evaluate(()=>window.__rawSubmit({text:'创建前不能发送'}))
  assert.equal(await sentCount(),1)
  await page.getByRole('button',{name:'新建对话',exact:true}).click()
  await page.waitForFunction(()=>window.__route.sessionId==='created-1')
  assert.equal(await page.evaluate(()=>window.__created),1)
  assert.equal(await sentCount(),1)
  assert.equal(await page.getByText('对话已创建。写下需求并发送，即可开始制作。',{exact:true}).count(),1)
})

test('点具体会话最后保留该行选择；选未分组会话会清除旧项目', async () => {
  await routeTo('p1','old')
  await page.locator('.cv3-switch-btn').click()
  await page.locator('.cv3-session[aria-label="另一会话"]').click()
  await page.waitForFunction(()=>window.__route.sessionId==='alternate')
  assert.equal(await page.evaluate(()=>window.__route.projectId),'p1')
  await page.locator('.cv3-switch-btn').click()
  await page.locator('.cv3-group[data-ungrouped] .cv3-group-head').click()
  await page.locator('.cv3-session[aria-label="本页会话"]').click()
  await page.waitForFunction(()=>window.__route.sessionId==='local')
  assert.equal(await page.evaluate(()=>window.__route.projectId),null)
})

test('首张可交互长卡定位卡头、保持0/7且不会被后续高度观察拉回末尾', async () => {
  await showScroll('first-card')
  await page.evaluate(()=>window.__showCard(true))
  await page.waitForSelector('[data-question-form-interactive="true"]')
  await frames()
  let position=await cardPosition()
  assert.ok(Math.abs(position.head-24)<3,JSON.stringify(position))
  assert.ok(position.bottom>100,JSON.stringify(position))
  assert.equal(await page.locator('.qf-progress').innerText(),'0/7')
  assert.equal(await page.locator('[aria-checked="true"]').count(),0)
  await page.evaluate(()=>{document.querySelector('.cv3-view').style.paddingBottom='80px'})
  await frames()
  position=await cardPosition()
  assert.ok(Math.abs(position.head-24)<3,JSON.stringify(position))
  if(output){mkdirSync(output,{recursive:true});for(const theme of ['dark','light','tactile']){
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme)
    await page.screenshot({path:join(output,'question-head-'+theme+'.png')})
  }}
})

test('正在上翻历史时新卡不抢位置；回到底部后同一轮卡重挂也不再定位', async () => {
  await showScroll('reading-history')
  const box=await page.locator('.cv3-scroll').boundingBox()
  const initial=await page.locator('.cv3-scroll').evaluate(el=>el.scrollTop)
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
  await page.mouse.wheel(0,-480)
  await page.waitForFunction(start=>document.querySelector('.cv3-scroll').scrollTop<start-100,initial)
  await frames()
  const before=await page.locator('.cv3-scroll').evaluate(el=>el.scrollTop)
  await page.evaluate(()=>window.__showCard(true))
  await frames()
  const position=await cardPosition()
  assert.ok(Math.abs(position.top-before)<3,JSON.stringify({before,position}))
  await page.evaluate(()=>window.__toBottom())
  await frames()
  await page.evaluate(()=>window.__remountCard())
  await frames()
  assert.ok((await cardPosition()).bottom<3)
})

test('卡片先只读后变为可交互时才定位，窄窗顶部仍可读', async () => {
  await showScroll('becomes-interactive')
  await page.evaluate(()=>window.__showCard(false))
  await page.waitForSelector('.qf')
  await frames()
  assert.ok((await cardPosition()).bottom<3)
  await page.evaluate(()=>window.__activateCard())
  await frames()
  assert.ok(Math.abs((await cardPosition()).head-24)<3)
  await page.setViewportSize({width:720,height:900})
  await frames()
  assert.ok(Math.abs((await cardPosition()).head-24)<3)
  if(output)await page.screenshot({path:join(output,'question-head-narrow.png')})
})

test('冷启动、创建及多次切换会话没有未捕获异常或 Hook 顺序错误', () => {
  assert.deepEqual(pageErrors, [])
  assert.deepEqual(consoleErrors.filter(message => /hooks|rendered (more|fewer)|React error/i.test(message)), [])
})
