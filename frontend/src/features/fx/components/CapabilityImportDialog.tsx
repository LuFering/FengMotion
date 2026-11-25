import { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui/dialog'
import '@/features/fx/styles/fx-import.css'
import { studioHttpApi } from '@/api'
import { listTechniques } from '@/features/fx/services/fxApiService'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { toast as emitToast } from '@/shared/lib/toast'

/** 单次最多导入条数（与后端校验一致） */
const MAX_IMPORT = 60

/**
 * 从 GitHub 导入画面源码。
 *
 * 为什么是「粘贴一个仓库地址」而不是「扫描本机目录」：
 * 上一版把「导入来源」做成了扫描本机 capabilities 目录的预览表 ——
 * 用户的心智是「我知道某个 GitHub 仓库里有技能，想拿进来」，
 * 而本机目录对他不可见、不可选，也不知道扫了什么。地址才是唯一自然的入口。
 *
 * 识别规则来自仓库自身的约定，不猜：技能仓库的通行约定是一个目录一份
 * SKILL.md，开头一段 front matter 写 name / description。这里只认这个约定：
 * 拉文件树 → 找 SKILL.md → 读 front matter。没有 front matter 的 SKILL.md
 * 仍然算技能（目录名就是名字），但描述如实留空，不从正文里编一句话。
 *
 * 边界：只读 GitHub 的公开接口，不下载仓库、不执行仓库里的任何代码；
 * 识别与导入分成两步，勾选之后才提交。
 */

type RepoRef = { owner: string; repo: string; branch?: string; subPath?: string }

/** 从各种 GitHub 链接形态里取出 owner/repo 与可选的分支、子目录 */
function parseRepoUrl(raw: string): RepoRef | null {
  const text = raw.trim()
  if (!text) return null
  /* 允许直接粘贴 owner/repo —— 用户经常只记得这个 */
  const bare = /^([A-Za-z0-9-_.]+)\/([A-Za-z0-9-_.]+)$/.exec(text)
  if (bare) return { owner: bare[1], repo: bare[2].replace(/\.git$/, '') }
  let url: URL
  try {
    url = new URL(text.startsWith('http') ? text : `https://${text}`)
  } catch {
    return null
  }
  if (!/^(www\.)?github\.com$/.test(url.hostname)) return null
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length < 2) return null
  const owner = parts[0]
  const repo = parts[1].replace(/\.git$/, '')
  /* /tree/<branch>/<path...> 与 /blob/<branch>/<path> 都要能识别 */
  if (parts[2] === 'tree' || parts[2] === 'blob') {
    return { owner, repo, branch: parts[3], subPath: parts.slice(4).join('/') || undefined }
  }
  return { owner, repo }
}

type FileType = 'tsx' | 'skill' | 'style'
type ImportKind = 'component' | 'shot' | 'style'

type SkillItem = {
  id: string
  name: string
  description: string
  path: string
  category: string
  action: 'add' | 'update' | 'possible_duplicate'
  fileType: FileType
  kind: ImportKind
}

const KIND_OPTIONS = [
  { value: 'component', label: '组件特效' },
  { value: 'shot', label: '镜头' },
  { value: 'style', label: '创作风格' },
]

const FILE_TYPE_LABEL: Record<FileType, string> = { tsx: 'TSX', skill: 'SKILL.md', style: 'style.json' }

const IGNORED_DIR = /(^|\/)(node_modules|__tests__|test|tests|dist|build)\//i

/** 与后端 FxGithubImportController.validate 一致：只认这三种文件 */
function fileTypeOf(path: string): FileType | null {
  if (IGNORED_DIR.test(path)) return null
  const base = path.split('/').pop() ?? ''
  if (/\.tsx$/i.test(base)) {
    if (/^index\.tsx$/i.test(base) || /\.(test|spec|stories)\.tsx$/i.test(base)) return null
    return 'tsx'
  }
  if (base === 'SKILL.md') return 'skill'
  if (base === 'style.json') return 'style'
  return null
}

/** 默认类型与后端 kindOf 一致：TSX → 组件特效，其余 → 创作风格 */
function defaultKind(type: FileType): ImportKind {
  return type === 'tsx' ? 'component' : 'style'
}

/** 只读开头一段 --- front matter 里的 key: value，不解析正文 */
function readFrontMatter(text: string): Record<string, string> {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!match) return {}
  const out: Record<string, string> = {}
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (kv) out[kv[1]] = kv[2].trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 名称与说明只取文件里真有的字段，没有就留空（规则同后端 toItem） */
function describe(type: FileType, path: string, text: string | null): { name: string; description: string; category: string } {
  const parts = path.split('/')
  const dirName = parts.length > 1 ? parts[parts.length - 2] : ''
  const parentName = parts.length > 2 ? parts[parts.length - 3] : ''
  if (type === 'tsx') return { name: (parts.pop() ?? path).replace(/\.tsx$/i, ''), description: '', category: dirName }
  if (type === 'skill') {
    const meta = text ? readFrontMatter(text) : {}
    return { name: meta.name || dirName || 'SKILL', description: meta.description || '', category: parentName }
  }
  let node: Record<string, unknown> = {}
  try { node = text ? JSON.parse(text) as Record<string, unknown> : {} } catch { node = {} }
  return {
    name: str(node.cn) || str(node.name) || dirName,
    description: str(node.line_cn) || str(node.line),
    category: str(node.category_cn) || str(node.category) || parentName,
  }
}

type Phase = 'idle' | 'scanning' | 'done'

/** GitHub 常见失败码换成能照着做的话；其余保留状态码便于排查 */
function githubError(step: string, status: number): Error {
  if (status === 404) return new Error('找不到这个仓库或分支：请确认地址拼写正确，且仓库是公开的。')
  if (status === 403 || status === 429) return new Error('GitHub 暂时限制了访问（未登录每小时约 60 次），请过几分钟再试。')
  if (status >= 500) return new Error(`GitHub 服务暂时不可用（HTTP ${status}），请稍后重试。`)
  return new Error(`${step}失败（HTTP ${status}）`)
}

async function listRepoFiles(ref: RepoRef): Promise<{ branchName: string; commit: string; paths: string[] }> {
  const base = `https://api.github.com/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`
  const metaResponse = await fetch(base, { headers: { Accept: 'application/vnd.github+json' } })
  if (!metaResponse.ok) throw githubError('读取仓库', metaResponse.status)
  const metadata = await metaResponse.json() as { default_branch?: string }
  const branch = ref.branch || metadata.default_branch
  if (!branch) throw new Error('无法确定仓库默认分支')
  const revisionResponse = await fetch(`${base}/commits/${encodeURIComponent(branch)}`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!revisionResponse.ok) throw githubError('读取分支版本', revisionResponse.status)
  const revision = await revisionResponse.json() as { sha?: string }
  if (!revision.sha || !/^[0-9a-f]{40}$/.test(revision.sha)) throw new Error('仓库版本无效')
  const treeResponse = await fetch(`${base}/git/trees/${revision.sha}?recursive=1`, { headers: { Accept: 'application/vnd.github+json' } })
  if (!treeResponse.ok) throw githubError('读取文件列表', treeResponse.status)
  const tree = await treeResponse.json() as { tree?: Array<{path: string; type: string}>; truncated?: boolean }
  if (tree.truncated) throw new Error('仓库文件列表过大，GitHub 返回不完整，暂不能安全识别')
  return { branchName: branch, commit: revision.sha, paths: (tree.tree ?? []).filter((item) => item.type === 'blob').map((item) => item.path) }
}

async function entryId(repo: string, path: string): Promise<string> {
  const data = new TextEncoder().encode(`${repo.toLowerCase()}\n${path}`)
  const hash = await crypto.subtle.digest('SHA-256', data)
  return `github:${Array.from(new Uint8Array(hash), (value) => value.toString(16).padStart(2, '0')).join('')}`
}

function rawUrl(ref: RepoRef, commit: string, path: string): string {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/')
  return `https://raw.githubusercontent.com/${ref.owner}/${ref.repo}/${commit}/${encodedPath}`
}

export function CapabilityImportDialog({ open, onOpenChange, onImported }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: () => void
}) {
  const [url, setUrl] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [repoName, setRepoName] = useState('')
  /* commit 用于取文件与提交；branchName 只用于显示（40 位 commit 对人没有意义） */
  const [branch, setBranch] = useState('')
  const [branchName, setBranchName] = useState('')
  /* 识别时的仓库：导入时用它，不再重新解析输入框——识别后改了地址也不会拿新仓库配旧 commit */
  const [scannedRef, setScannedRef] = useState<RepoRef | null>(null)
  const [busy, setBusy] = useState(false)
  /* 导入时逐个读取源码的进度；提交到后端那一段为 null */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  /* 每次打开都回到干净状态：上一轮的地址和勾选不该出现在下一次 */
  useEffect(() => {
    if (!open) return
    setUrl('')
    setPhase('idle')
    setError('')
    setSkills([])
    setSelected([])
    setRepoName('')
    setBranch('')
    setBranchName('')
    setScannedRef(null)
    setBusy(false)
    const t = window.setTimeout(() => inputRef.current?.focus(), 60)
    return () => window.clearTimeout(t)
  }, [open])

  async function scan() {
    const ref = parseRepoUrl(url)
    if (!ref) {
      setError('无法识别这个地址。请粘贴形如 https://github.com/owner/repo 的仓库链接。')
      setPhase('idle')
      return
    }
    setPhase('scanning')
    setError('')
    setSkills([])
    setSelected([])
    try {
      const { branchName: name, commit: defBranch, paths } = await listRepoFiles(ref)

      let candidates = paths.filter((path) => fileTypeOf(path) !== null)
      if (ref.subPath) candidates = candidates.filter((path) => path.startsWith(`${ref.subPath}/`))
      if (candidates.length === 0) throw new Error('没有找到可识别的文件。当前支持 .tsx、SKILL.md 与 style.json。')
      if (candidates.length > 2000) throw new Error('可识别文件超过 2000 个，请使用仓库子目录链接缩小范围。')
      const repo = `${ref.owner}/${ref.repo}`
      const existing = await listTechniques()
      const known = new Set(existing.map((item) => item.id))
      /* SKILL.md / style.json 体积小，识别时就读内容取名称与说明；最多读 200 个，其余用目录名、说明留空 */
      let metaBudget = 200
      const withAction = await Promise.all(candidates.map(async (path): Promise<SkillItem> => {
        const id = await entryId(repo, path)
        const fileType = fileTypeOf(path) as FileType
        let text: string | null = null
        if (fileType !== 'tsx' && metaBudget-- > 0) {
          try {
            const response = await fetch(rawUrl(ref, defBranch, path))
            if (response.ok) text = await response.text()
          } catch { text = null }
        }
        const info = describe(fileType, path, text)
        const possibleDuplicate = existing.some((item) => item.sourceProject?.toLowerCase() === ref.repo.toLowerCase() && item.sourcePath === path && !item.sourceUrl)
        return { id, ...info, path, fileType, kind: defaultKind(fileType), action: known.has(id) ? 'update' : possibleDuplicate ? 'possible_duplicate' : 'add' }
      }))

      /* 列表顺序：新增在前、更新其次、可能重复最后，同组按路径 */
      const rank = { add: 0, update: 1, possible_duplicate: 2 } as const
      withAction.sort((a, b) => rank[a.action] - rank[b.action] || a.path.localeCompare(b.path))
      setRepoName(`${ref.owner}/${ref.repo}`)
      setBranch(defBranch)
      setBranchName(name)
      setScannedRef(ref)
      setSkills(withAction)
      /* 新增的默认选上（最多 MAX_IMPORT 条）；更新的不默认勾选，避免误覆盖已有条目 */
      setSelected(withAction.filter((s) => s.action === 'add').slice(0, MAX_IMPORT).map((s) => s.id))
      setPhase('done')
    } catch (e) {
      setError(e instanceof Error ? e.message : '识别失败')
      setPhase('idle')
    }
  }

  async function confirm() {
    if (selected.length === 0) return
    setBusy(true)
    const picked = skills.filter((s) => selected.includes(s.id))
    setError('')
    setProgress({ done: 0, total: picked.length })
    try {
      if (picked.length > MAX_IMPORT) throw new Error(`每次最多导入 ${MAX_IMPORT} 个文件，请减少选择后分批导入。`)
      const ref = scannedRef
      if (!ref || !/^[0-9a-f]{40}$/.test(branch)) throw new Error('仓库信息已失效，请重新识别')
      const files = await Promise.all(picked.map(async (item) => {
        const response = await fetch(rawUrl(ref, branch, item.path))
        if (!response.ok) throw new Error(`读取 ${item.path} 失败（HTTP ${response.status}）`)
        const code = await response.text()
        if (new TextEncoder().encode(code).length > 300_000) throw new Error(`${item.path} 超过 300 KB`)
        setProgress((p) => (p ? { ...p, done: p.done + 1 } : p))
        return { path: item.path, code, kind: item.kind }
      }))
      setProgress(null)
      const result = await studioHttpApi().http.post<{ imported: number }>('/fx-techniques/github/import', { owner: ref.owner, repo: ref.repo, commit: branch, files })
      onOpenChange(false)
      onImported()
      /* 走全局轻提示总线；原先直接派发字符串，接收方要的是 { id, text }，提示框是空的 */
      emitToast(`已从 ${repoName} 导入 ${result.imported} 条，TSX 预览静帧在后台生成`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败，请重试')
    } finally { setBusy(false); setProgress(null) }
  }

  const adds = skills.filter((s) => s.action === 'add').length
  const updates = skills.filter((s) => s.action === 'update').length
  const dups = skills.filter((s) => s.action === 'possible_duplicate').length
  const selectable = skills.filter((s) => s.action !== 'possible_duplicate')
  const target = selectable.slice(0, MAX_IMPORT)
  const allChecked = target.length > 0 && target.every((s) => selected.includes(s.id))
  /* 识别后又改了地址：结果属于旧仓库，导入前必须重新识别 */
  const now = parseRepoUrl(url)
  const stale = phase === 'done' && !!scannedRef && (!now || now.owner !== scannedRef.owner || now.repo !== scannedRef.repo || now.branch !== scannedRef.branch || now.subPath !== scannedRef.subPath)
  const overLimit = selected.length > MAX_IMPORT
  const toggle = (s: SkillItem) => {
    if (s.action === 'possible_duplicate' || busy) return
    setSelected((prev) => (prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id]))
  }
  const footNote = busy
    ? (progress ? `正在读取源码 ${progress.done} / ${progress.total}…` : '正在保存到特效库…')
    : stale ? '地址已修改，请重新识别'
    : overLimit ? `每次最多导入 ${MAX_IMPORT} 个，请减少选择`
    : phase === 'done' ? `已选 ${selected.length} / ${selectable.length}`
    : phase === 'scanning' ? '正在识别…' : '粘贴地址后识别，再选择要导入的文件'

  return (
    <Dialog open={open} onOpenChange={(next) => { if (phase !== 'scanning' && !busy) onOpenChange(next) }}>
      <DialogContent className="fxi-dlg" showCloseButton aria-describedby={undefined} data-phase={phase}>
        <div className="fxi-head">
          <DialogTitle className="fxi-title">从 GitHub 导入</DialogTitle>
          <p className="fxi-sub">粘贴公开仓库地址，识别其中的特效源码与技能说明，勾选后保存到特效库。</p>
        </div>

        <div className="fxi-body">
          <div className="fxi-field">
            <label className="fxi-label" htmlFor="fxi-url">仓库地址</label>
            <div className="fxi-row">
              <input
                id="fxi-url"
                ref={inputRef}
                className="fxi-input"
                value={url}
                spellCheck={false}
                autoComplete="off"
                placeholder="https://github.com/owner/repo 或 owner/repo"
                aria-invalid={error && phase === 'idle' ? true : undefined}
                disabled={busy}
                onChange={(e) => { setUrl(e.target.value); if (error) setError('') }}
                onKeyDown={(e) => { if (e.key === 'Enter' && phase !== 'scanning' && !busy && url.trim()) void scan() }}
              />
              <button type="button" className="fxi-go" data-secondary={(phase === 'done' && !stale) || undefined}
                      disabled={phase === 'scanning' || busy || !url.trim()} onClick={() => void scan()}>
                {phase === 'scanning' ? <><span className="fxi-spin" aria-hidden="true" />识别中</> : phase === 'done' ? '重新识别' : '识别文件'}
              </button>
            </div>
            {phase === 'idle' && <p className="fxi-hint">也可以粘贴带分支或子目录的 /tree/ 链接，只识别该目录。</p>}
          </div>

          {error && <div className="fxi-error" role="alert">{error}</div>}

          {phase === 'scanning' && (
            /* 骨架沿用结果行的版式，识别完不跳 */
            <div className="fxi-result" role="status" aria-label="正在读取仓库文件列表">
              <div className="fxi-summary"><span className="fm-skeleton-line" style={{ width: 180, height: 10 }} /></div>
              <ul className="fxi-list" aria-hidden="true">
                {[62, 48, 70].map((w) => (
                  <li key={w} className="fxi-item fxi-skel">
                    <span className="fxi-skel-box" />
                    <div className="fxi-item-main">
                      <span className="fm-skeleton-line" style={{ width: `${w * 0.5}%`, height: 10 }} />
                      <span className="fm-skeleton-line" style={{ width: `${w}%`, height: 8 }} />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {phase === 'idle' && !error && (
            <dl className="fxi-types" aria-label="可识别的文件">
              <div><dt>.tsx</dt><dd>Remotion 组件源码，默认导入为组件特效，后台生成预览静帧</dd></div>
              <div><dt>SKILL.md</dt><dd>技能说明，读取开头的 name / description，默认导入为创作风格</dd></div>
              <div><dt>style.json</dt><dd>风格配置，默认导入为创作风格</dd></div>
              <p className="fxi-types-note">只保存所选文件，不执行仓库代码；每条可改「导入为」，每次最多 {MAX_IMPORT} 个。</p>
            </dl>
          )}

          {phase === 'done' && (
            <div className="fxi-result" data-stale={stale || undefined}>
              <div className="fxi-summary">
                <span className="fxi-repo"><b>{repoName}</b>{branchName && <span className="fxi-branch">{branchName}</span>}</span>
                <span className="fxi-counts">
                  {skills.length} 个文件 · 新增 <b>{adds}</b>{updates > 0 && <> · 更新 <b>{updates}</b></>}{dups > 0 && <> · 需核对 <b>{dups}</b></>}
                </span>
                <button type="button" className="fxi-selectall" disabled={busy || selectable.length === 0}
                        onClick={() => setSelected(allChecked ? [] : target.map((s) => s.id))}>
                  {allChecked ? '取消全选' : selectable.length > MAX_IMPORT ? `选择前 ${MAX_IMPORT} 个` : '全选'}
                </button>
              </div>
              <ul className="fxi-list">
                {skills.map((s) => {
                  const on = selected.includes(s.id)
                  const dup = s.action === 'possible_duplicate'
                  return (
                    <li key={s.id} className="fxi-item" data-on={on || undefined} data-dup={dup || undefined} onClick={() => toggle(s)}>
                      <span onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={on} disabled={dup || busy} aria-label={`选择 ${s.name}`} onCheckedChange={() => toggle(s)} />
                      </span>
                      <div className="fxi-item-main">
                        <div className="fxi-item-top">
                          <span className="fxi-item-name" title={s.name}>{s.name}</span>
                          {/* 新增是常态不标；只标需要注意的：更新会覆盖已有条目、可能重复不可选 */}
                          {s.action === 'update' && <span className="fxi-tag" data-kind="update" title="已导入过，导入会覆盖原条目">更新</span>}
                          {dup && <span className="fxi-tag" data-kind="dup" title="库里已有同项目同路径的本地条目">可能重复</span>}
                          {s.category && s.category !== s.name && <span className="fxi-cat">{s.category}</span>}
                        </div>
                        {s.description && <span className="fxi-item-desc">{s.description}</span>}
                        <span className="fxi-item-src"><em>{FILE_TYPE_LABEL[s.fileType]}</em>{s.path}</span>
                      </div>
                      <span className="fxi-kind" onClick={(e) => e.stopPropagation()}>
                        <MenuSelect
                          label="导入为"
                          value={s.kind}
                          options={KIND_OPTIONS}
                          ariaLabel={`${s.name} 导入为`}
                          align="end"
                          quiet
                          disabled={dup || busy}
                          onChange={(v) => setSkills((prev) => prev.map((x) => (x.id === s.id ? { ...x, kind: v as ImportKind } : x)))}
                        />
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>

        <div className="fxi-foot">
          <span className="fxi-foot-n" data-warn={(stale || overLimit) || undefined} aria-live="polite">
            {busy && <span className="fxi-spin" aria-hidden="true" />}{footNote}
          </span>
          <span className="fxi-spacer" />
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => onOpenChange(false)}>取消</Button>
          {phase === 'done' && (
            <Button size="sm" disabled={busy || stale || overLimit || selected.length === 0} onClick={() => void confirm()}>
              {busy ? '导入中…' : `导入 ${selected.length} 个`}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
