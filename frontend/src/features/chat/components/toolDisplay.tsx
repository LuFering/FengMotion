import type { ChatMessageToolCall } from '@/api/types/chat'
import { type SearchCall } from '@/features/chat/components/WebSearchTrace'
import { type TaskItem, type TaskStepChip } from '@/features/chat/components'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { ToolIcon } from '@/features/chat/components/ToolIcons'
import { FileKindIcon } from '@/features/chat/components/FileKindIcon'
import { isKnownFileName } from '@/features/chat/model/fileKind'
import { botTrace } from '@/features/chat/model/botTrace'

/** 一行里最多直接显示几个文件，其余收成「+N」 */
const MAX_CHIPS = 3

const botActions = new Map([
  ['fm_bot_list', '查看可用成员'],
  ['fm_bot_dispatch', '委托成员'],
  ['fm_bot_status', '查询任务进度'],
  ['fm_bot_result', '取回任务结果'],
  ['fm_bot_cancel', '请求停止任务'],
  ['fm_bot_apply', '采用到工作稿'],
])

const toolActions = new Map([
  ['commandexecution', '运行命令'], ['exec_command', '运行命令'], ['bash', '运行命令'], ['shell', '运行命令'],
  ['read', '读取文件'], ['read_file', '读取文件'], ['readfile', '读取文件'],
  ['filechange', '修改文件'], ['apply_patch', '应用修改'], ['edit', '编辑文件'], ['write', '写入文件'],
  ['glob', '查找文件'], ['grep', '搜索内容'], ['list_dir', '查看目录'],
  ['read_image', '查看图片'], ['view_image', '查看图片'], ['imageview', '查看图片'],
  ['update_plan', '更新计划'], ['todo_write', '更新清单'],
])

function botAction(call: ChatMessageToolCall) {
  const name = call.name.toLowerCase()
  const label = botActions.get(name)
  if (!label) return undefined
  const { ability, report } = botTrace(call)
  if (name === 'fm_bot_dispatch') return ability?.action ?? label
  if (report && name === 'fm_bot_result') return '取回检查报告'
  return label
}

/** 折叠行仅提示已知动作，不透出命令、路径或工具参数。 */
export function activeToolAction(calls?: ChatMessageToolCall[]) {
  const active = calls?.findLast(call => !call.done && !call.isError)
  if (!active) return undefined
  return botAction(active) ?? (isSearchTool(active.name) ? '网页搜索' : toolActions.get(active.name.toLowerCase()))
}

/** 自动任务只展示已知状态，工具参数中的任务编号不作为文案。 */
function botStep(call: ChatMessageToolCall) {
  return botTrace(call).state ?? ''
}

/**
 * 把工具调用转成 TaskList 的任务。
 *
 * ⚠️ 只处理**非搜索类**调用：网页搜索有自己的一套轨迹（WebSearchTrace），
 * 它回答的是「去查了什么来源」，和「执行了哪些命令」不是一件事。
 * 混在一张任务列表里，两类信息会互相稀释。
 *
 * 按时间顺序归组：只把**相邻**的同名调用并成一组（bash、bash、read、bash → bash·2、read·1、bash·1）。
 * 不跨时间合并同名调用 —— 那会把后发生的命令挪到前面，执行顺序就乱了。
 * 组和步骤都带稳定 id（取首个调用的 callId）：新调用到达时只在组底部长出新的一行，
 * 不会因为标题里的次数变了而整组重建、所有行重新生长一遍。
 */
/** @param stopped 这一轮被用户停止：还没收到结果的调用标「已停止」，不再像还在跑 */
/**
 * @param stopped 用户停止了这一轮：没收到结果的步骤标「已停止」
 * @param turnFailed 这一轮失败或断线结束：没收到结果的步骤标「未完成」，不再像还在跑
 *                   （不叫 failed：组内已有同名变量表示失败次数）
 */
export function toolCallsToTasks(calls: SearchCall[], running: boolean, stopped = false, turnFailed = false): TaskItem[] {
  return groupAdjacent(calls).map(({ name, list, start }) => {
    const failed = list.filter((c) => c.isError).length
    const done = list.filter((c) => c.done === true).length
    const allDone = done === list.length
    const current = [...list].reverse().find((c) => c.done !== true)
    const action = list.every(call => botAction(call) === botAction(list[0])) ? botAction(list[0]) : botActions.get(name.toLowerCase())
    const detail = !action && current?.arguments ? shortArgs(current.arguments) : ''
    return {
      id: list[0].callId ?? `${name}-${start}`,
      title: `${action ?? name} · ${list.length} 次${failed > 0 ? ` · ${failed} 失败` : ''}`,
      /* 运行中的标题带上正在执行的那一条的说明，让人一眼知道它此刻在干什么 */
      runningTitle: running && !allDone ? action ? `正在${action}` : `正在执行 ${name}${detail ? ` · ${detail.length > 48 ? `${detail.slice(0, 48)}…` : detail}` : ''}` : undefined,
      action: action ?? toolActions.get(name.toLowerCase()) ?? name,
      icon: action ? <UiIcon icon={SemIcons.bot} size="sm" className="tl-task-icon" />
        : <ToolIcon name={name} className="tl-task-icon" />,
      steps: list.map((call, i) => {
        const chips = !action && call.arguments ? toolChips(call.arguments) : []
        const detail = action ? [botAction(call) !== action && botAction(call), botStep(call)].filter(Boolean).join(' · ') || action
          : (call.arguments && shortArgs(call.arguments)) || NO_ARG_HINT[name] || name
        const status = call.isError ? { label: '失败', tone: 'error' as const }
          : stopped && call.done !== true ? { label: '已停止' }
          : turnFailed && !running && call.done !== true ? { label: '未完成', tone: 'error' as const }
          : null
        // 只有路径时，由文件标签承载文件名与完整路径。错误和停止标记替代文件时保留原文。
        const pathOnly = !status && chips.length === 1 && chips[0].title && truncate(chips[0].title) === detail
        return {
          id: call.callId ?? `${name}-${start + i}`,
          label: pathOnly ? '' : detail,
          running: running && !status && call.done !== true,
          chips: status ? [status] : chips.length > 0 ? chips : undefined,
        }
      }),
    }
  })
}

/** 相邻的同名调用归成一组；start 是组内首个调用在原列表里的位置。 */
function groupAdjacent(calls: SearchCall[]): { name: string; list: SearchCall[]; start: number }[] {
  const groups: { name: string; list: SearchCall[]; start: number }[] = []
  calls.forEach((call, index) => {
    const last = groups.at(-1)
    if (last && last.name === call.name) last.list.push(call)
    else groups.push({ name: call.name, list: [call], start: index })
  })
  return groups
}

/**
 * TaskList 的 revealed 是「单元数」：每个任务 1 个标题单元 + 每步 1 个单元。
 * 按真实到达数算，不编造进度。分组口径必须与 toolCallsToTasks 一致。
 */
export function toolCallsRevealed(calls: SearchCall[]): number {
  return groupAdjacent(calls).reduce((total, g) => total + 1 + g.list.length, 0)
}

/**
 * 从工具参数里抽出「这一步碰到了哪些文件」。
 *
 * 对应 BoardUI 任务列表的 chips：步骤行右侧跟一串小标签，
 * 每个标签是一个文件名 + 文件类型图标。它解决的问题是
 * 「Read / 写 / 编辑 这些动词本身没有信息量」——真正想知道的是
 * 它读了哪个文件。
 *
 * 只从参数里取真实出现的路径，不做推测：
 * 认 file_path / path / file 这类字段，以及命令里看起来像文件名的词。
 */
export function toolChips(rawArgs: string): TaskStepChip[] {
  const args = stripWorktreePrefix(rawArgs)
  let parsed: Record<string, unknown> | null = null
  try {
    const v = JSON.parse(args)
    if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v as Record<string, unknown>
  } catch {
    /* 非 JSON：下面按命令文本找 */
  }

  const paths: string[] = []
  if (parsed) {
    for (const k of ['file_path', 'path', 'file', 'target', 'filename']) {
      const v = parsed[k]
      if (typeof v === 'string' && v.trim()) paths.push(v.trim())
    }
  }
  /* 命令里出现的文件：只认常见扩展名的词，去掉引号与结尾标点；纯参数、URL、通配符不算 */
  if (paths.length === 0) {
    const text = stripShellWrapper(parsed ? String(parsed.command ?? parsed.cmd ?? '') : args)
    for (const raw of text.split(/[\s|;&<>()]+/)) {
      const word = raw.replace(/^["'`]+|["'`,:]+$/g, '')
      if (!word || word.startsWith('-') || /^[a-z]+:\/\//i.test(word) || /[*?{}$]/.test(word)) continue
      const base = word.split('/').pop() ?? ''
      if (isKnownFileName(base)) paths.push(word)
    }
  }

  /* 同一个文件只出一次；同名不同目录的带上父目录区分（两个 index.tsx 不能长得一模一样） */
  const unique = [...new Set(paths)]
  const baseOf = (p: string) => p.replace(/\/+$/, '').split('/').pop() || p
  const counts = new Map<string, number>()
  for (const p of unique) counts.set(baseOf(p), (counts.get(baseOf(p)) ?? 0) + 1)
  const labelOf = (p: string) => {
    const base = baseOf(p)
    if ((counts.get(base) ?? 0) < 2) return base
    const parts = p.replace(/\/+$/, '').split('/')
    return parts.length > 1 ? `${parts[parts.length - 2]}/${base}` : base
  }

  const shown = unique.slice(0, MAX_CHIPS).map((p) => ({ label: labelOf(p), title: p, icon: <FileKindIcon name={baseOf(p)} /> }))
  const rest = unique.slice(MAX_CHIPS)
  return rest.length > 0 ? [...shown, { label: `+${rest.length}`, title: rest.join('\n') }] : shown
}

/**
 * 参数摘要。
 *
 * ⚠️ 不能直接把 JSON 原文截断显示 —— 实测步骤行会变成
 * `{"description":"Run echo hello and report out...`，用户读不出「在干什么」。
 * 工具参数是有结构的，要按已知字段取「人话」那一段：
 *   command / description / file_path / path / pattern / query / url
 * 都不认识时才退回「键名：值」的压缩形式。
 */
/**
 * 无参数工具的中文说明。
 *
 * 有些工具的意图完全由「调用本身」表达（`list_agents` 不带任何参数）。
 * 此时行内容只能靠工具名，但直接写英文名读起来是「代码」不是「动作」。
 * 只列确实见过且语义明确的几个；没收录的退回工具名，不硬编。
 */
export const NO_ARG_HINT: Record<string, string> = {
  list_agents: '查看子代理列表',
  list_tasks: '查看任务列表',
  list_jobs: '查看后台任务',
  exit_plan_mode: '退出计划模式',
  get_goal: '查看当前目标',
}

/**
 * 工作稿临时目录前缀（形如 `/tmp/fengmotion-scene-edit-<数字>/`）只是后端拷出来改的副本位置，
 * 对用户没有意义：展示时剥掉，只留工程内相对路径。对话页与工作台的工具记录都经这里。
 */
const WORKTREE_PREFIX = /[^\s"'`=]*?fengmotion-scene-edit-[0-9A-Za-z_-]+[\\/]/g
export function stripWorktreePrefix(text: string): string {
  return text.replace(WORKTREE_PREFIX, '')
}

/** 剥掉 Codex / shell 工具最外层包裹的 `bash -lc '...'` / `zsh -lc "..."` / `sh -c '...'`，只留真正执行的命令。 */
export function stripShellWrapper(cmd: string): string {
  const s = cmd.replace(/\s+/g, ' ').trim()
  const wrapped = s.match(/^(?:\/[^\s]*\/)?(?:bash|zsh|sh)\s+-[a-z]*c\s+(['"])([\s\S]*)\1$/)
  if (wrapped) return wrapped[2].trim()
  return s.replace(/^(?:\/[^\s]*\/)?(?:bash|zsh|sh)\s+-[a-z]*c\s+/, '').trim()
}

export function shortArgs(rawArgs: string): string {
  const args = stripWorktreePrefix(rawArgs)
  let parsed: Record<string, unknown> | null = null
  try {
    const v = JSON.parse(args)
    if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v as Record<string, unknown>
  } catch {
    /* 不是 JSON（例如纯命令字符串）：直接当文本用 */
  }

  if (!parsed) {
    const oneLine = stripShellWrapper(args)
    return oneLine.length > 72 ? `${oneLine.slice(0, 72)}…` : oneLine
  }

  /* ── 数组参数（todo_write 的 todos）───────────────────────
     它的唯一字段是一个对象数组，下面那套「取字符串字段」的逻辑
     一个都取不到，结果整行显示「（无参数）」—— 看起来像调用失败了。
     这里按语义翻译：给出条目数 + 正在做的那条。 */
  if (Array.isArray(parsed.todos)) {
    const list = parsed.todos as { content?: unknown; status?: unknown }[]
    const doing = list.find((t) => t?.status === 'in_progress')
    const doingText = typeof doing?.content === 'string' ? doing.content.trim() : ''
    const head = `更新任务清单 · ${list.length} 项`
    return truncate(doingText ? `${head}：${doingText}` : head)
  }

  /* ── 交付参数（present 的 files）─────────────────────────
     和 todo_write 同因：唯一字段是对象数组，取字符串字段那套取不到，
     整行会显示「（无参数）」，看起来像调用失败。这里给出文件名。 */
  if (Array.isArray(parsed.files)) {
    const list = parsed.files as { path?: unknown }[]
    const names = list
      .map((f) => (typeof f?.path === 'string' ? f.path.split(/[\\/]/).pop() ?? '' : ''))
      .filter(Boolean)
    const head = `交付 ${list.length} 个文件`
    return truncate(names.length > 0 ? `${head}：${names.join('、')}` : head)
  }

  /* 优先级按「哪个字段最能说明这一步在干什么」排 */
  const KEYS = ['description', 'command', 'cmd', 'query', 'pattern', 'file_path', 'path', 'url', 'prompt']
  for (const k of KEYS) {
    const v = parsed[k]
    if (typeof v === 'string' && v.trim()) {
      const cleaned = (k === 'command' || k === 'cmd') ? stripShellWrapper(v) : v.trim()
      return truncate(cleaned)
    }
  }

  /* 兜底：取前两个**标量**字段，拼成「键：值」。
     数组/对象也接进来 —— 它们至少说明「带了什么」，比什么都不说强。 */
  const parts = Object.entries(parsed)
    .filter(([, v]) => v !== null && v !== undefined)
    .slice(0, 2)
    .map(([k, v]) => {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        return `${k}=${String(v)}`
      }
      if (Array.isArray(v)) return `${k}[${v.length}]`
      return `${k}={…}`
    })

  /* 真的没有任何参数（如 list_agents 的参数就是 `{}`）。
     返回空串，让调用方用工具名兜底 —— 「无参数」占满一整行却什么也没说，
     连着几次调用就是几行废话。这类工具靠调用本身表达意图。 */
  if (parts.length === 0) return ''
  return truncate(parts.join(' '))
}

export function truncate(t: string): string {
  const oneLine = t.replace(/\s+/g, ' ').trim()
  return oneLine.length > 72 ? `${oneLine.slice(0, 72)}…` : oneLine
}

/** 一行文案：动词按工具与状态选（正在读 / 读了），对象取最有信息量的那个字段，文件名另给图标。 */
export function describeCall(call: ChatMessageToolCall, live: boolean): { verb: string; object: string; file: string | null } {
  const n = call.name.toLowerCase()
  const action = botAction(call)
  if (action) return { verb: (live ? '正在' : '') + action, object: botStep(call), file: null }
  const raw = call.arguments ? stripWorktreePrefix(call.arguments) : ''
  let parsed: Record<string, unknown> | null = null
  try { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v as Record<string, unknown> } catch { /* 非 JSON */ }
  const str = (k: string) => { const v = parsed?.[k]; return typeof v === 'string' && v.trim() ? v.trim() : '' }
  const path = shortPath(str('file_path') || str('path') || str('file') || str('filename'))
  const base = path ? (path.split('/').pop() || path) : ''
  const tense = (doing: string, done: string) => (live ? doing : done)
  if (n === 'read' || n.includes('read_file') || n.includes('readfile')) return { verb: tense('正在读', '读了'), object: path, file: base || null }
  if (n === 'read_image' || n === 'imageview' || n === 'view_image') return { verb: tense('正在看图', '看了图'), object: path || str('imagePath'), file: base || null }
  if (n === 'write' || n.includes('write') || n.includes('edit') || n.includes('str_replace') || n === 'filechange' || n === 'apply_patch') return { verb: tense('正在写', '写了'), object: path, file: base || null }
  if (n.includes('bash') || n.includes('shell') || n === 'commandexecution' || n.includes('terminal')) {
    const cmd = str('command') || str('cmd') || shortArgs(raw)
    return { verb: tense('正在运行', '运行了'), object: compressCommand(cmd), file: null }
  }
  if (n.includes('glob') || n === 'ls' || n.includes('list_dir')) return { verb: tense('正在找', '找了'), object: str('pattern') || path || shortArgs(raw), file: null }
  if (n.includes('grep') || n.includes('search') && !n.includes('web')) return { verb: tense('正在搜', '搜了'), object: str('pattern') || str('query') || shortArgs(raw), file: null }
  if (n.includes('web_search') || n === 'websearch') return { verb: tense('正在查', '查了'), object: str('query') || shortArgs(raw), file: null }
  if (n.includes('fetch') || n.includes('http')) return { verb: tense('正在读网页', '读了网页'), object: str('url') || shortArgs(raw), file: null }
  if (n === 'plan' || n === 'todo_write' || n === 'update_plan') return { verb: tense('正在整理计划', '整理了计划'), object: shortArgs(raw).replace(/^更新任务清单 · /, ''), file: null }
  if (n === 'imagegeneration') return { verb: tense('正在生成参考图', '生成了参考图'), object: str('prompt'), file: null }
  if (n === 'askuserquestion' || n.includes('request_user_input')) return { verb: tense('正在提问', '向你提问'), object: '', file: null }
  return { verb: tense(`正在调用 ${call.name}`, `调用了 ${call.name}`), object: shortArgs(raw), file: null }
}

/** 路径只留认得出的部分：技能包内文件从技能名起算（music-mv/SKILL.md），不把 .fengmotion/skills/ 前缀摆给用户。 */
function shortPath(path: string): string {
  return path.replace(/^(?:\.\/)?\.fengmotion\/skills\//, '')
}

/** 命令压缩成一眼能认的样子：剥掉外层 bash/zsh/sh -lc 外壳与脚本长路径前缀，保留真正执行的命令。 */
function compressCommand(cmd: string): string {
  let s = cmd.replace(/\s+/g, ' ').trim()
  const shellWrapped = s.match(/^(?:\/[^\s]*\/)?(?:bash|zsh|sh)\s+-[a-z]*c\s+(['"])([\s\S]*)\1$/)
  if (shellWrapped) {
    s = shellWrapped[2].trim()
  } else {
    s = s.replace(/^(?:\/[^\s]*\/)?(?:bash|zsh|sh)\s+-[a-z]*c\s+/, '').trim()
  }
  s = s.replace(/(?:^|\s)(?:python3?|node|npx|bash|sh)\s+(?:[^\s]*\/)?([^\s/]+\.(?:py|mjs|js|sh|ts))/g, (_m, script: string) => ` ${script}`).trim()
  s = s.replace(/(?:^|\s)[^\s]*\/([^\s/]+)/g, (_m, tail: string) => ` ${tail}`).trim()
  return s.length > 72 ? `${s.slice(0, 72)}…` : s
}

/** 哪些工具算联网搜索。只认明确是搜索的，不把 read_page 这类读页算进来。 */
export function isSearchTool(name: string): boolean {
  const n = name.toLowerCase();
  return n === "web_search" || n === "websearch" || n === "web-search"
    || n === "search_web" || n === "search" || n.includes("web_search");
}

/** 同一正文位置也可能交替出现命令和搜索，按到达顺序渲染，避免跨搜索归并命令。 */
export function groupToolTraces(calls: SearchCall[]) {
  const traces: { search: boolean; calls: SearchCall[] }[] = []
  for (const call of calls) {
    const search = isSearchTool(call.name)
    const last = traces.at(-1)
    if (last?.search === search) last.calls.push(call)
    else traces.push({ search, calls: [call] })
  }
  return traces
}
