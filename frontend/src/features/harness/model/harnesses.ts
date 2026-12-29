/**
 * 执行引擎（harness）品牌展示元数据与规范 ID 映射。
 *
 * 原则：
 * 1. 后端 `/api/harnesses` 与 `/api/harnesses/{id}/models` 是可用性与模型目录的唯一事实来源；
 * 2. 本文件只提供已知品牌的名称、图标与品牌色，绝不硬编码模型列表或可用状态；
 * 3. 历史别名 `deepseek` 统一映射到规范 ID `dsh-sdk`；
 * 4. 后端返回的未知引擎 ID 自动使用中性图标与展示名，不静默回落到 DeepSeek 或其他品牌。
 */
import type { HarnessCapabilities, HarnessDescriptor, HarnessModel, HarnessStatus, PermissionMode } from '@/api/harnesses'

export type { PermissionMode }
export const permissionOptions = [
  { value: 'plan', label: '规划（只读）', hint: '只分析、讨论与出方案，不修改工程', icon: 'lock' },
  { value: 'approval_required', label: '需要审批', hint: '每次改文件与执行命令前都请你确认', icon: 'shield' },
  { value: 'auto_accept_edits', label: '自动接受编辑', hint: '项目内改文件自动放行，执行命令前请你确认', icon: 'edit' },
  { value: 'auto', label: '自动', hint: '项目内常规操作自动放行，高风险或越界操作请你确认', icon: 'sparkles' },
  { value: 'full_access', label: '完全访问', hint: '全自动执行编辑与命令，中途不打断', icon: 'warning' },
] as const

export function supportedPermissions(caps?: HarnessCapabilities): PermissionMode[] {
  return permissionOptions.map(option => option.value).filter(mode => {
    if (mode === 'plan' && caps?.readOnlyPlan === false) return false
    if (mode !== 'plan' && mode !== 'full_access' && caps?.interactiveApproval !== true) return false
    return Array.isArray(caps?.permissionModes) ? caps.permissionModes.includes(mode) : mode === 'plan' || mode === 'full_access'
  })
}

export const DEFAULT_HARNESS_ID = 'dsh-sdk'
export const GLOBAL_MODEL_SCOPE = '全局模型 · 首页、工作台和工作流共用'

const OPENCODE_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">' +
      '<rect x="3" y="4" width="18" height="16" rx="4" stroke="#0D9488" stroke-width="2"/>' +
      '<path d="M8.5 9.5L11.5 12L8.5 14.5M12.5 14.5H16" stroke="#0D9488" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>',
  )

const AGY_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">' +
      '<path d="M12 3.5L19.5 18.5H15.8L12 10.6L8.2 18.5H4.5L12 3.5Z" stroke="#6366F1" stroke-width="2" stroke-linejoin="round"/>' +
      '<circle cx="12" cy="17.2" r="1.6" fill="#6366F1"/>' +
    '</svg>',
  )

export const NEUTRAL_HARNESS_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">' +
      '<path d="M12 3L19.5 7.3V16.7L12 21L4.5 16.7V7.3L12 3Z" stroke="#71717A" stroke-width="1.9" stroke-linejoin="round"/>' +
      '<circle cx="12" cy="12" r="2.4" fill="#71717A"/>' +
    '</svg>',
  )

export interface Harness {
  id: string
  name: string
  /** 按钮上的短名 */
  short: string
  /** 兜底字形（图标加载失败时用） */
  mark: string
  /** 品牌图标路径或 data URI（可用于 CSS mask 或 <img>） */
  icon: string
  color: string
  /** 是否命中已知前端品牌表；false 表示未知品牌（中性展示） */
  isKnownBrand?: boolean
  /** 仅用于展示的占位，不参与目录、检测或执行。 */
  placeholderNote?: string
}

/** 历史别名映射：旧存储/旧参数 `deepseek` 统一映射到规范 ID `dsh-sdk`。 */
const HARNESS_ALIAS: Record<string, string> = {
  deepseek: DEFAULT_HARNESS_ID,
}

/** 将引擎 ID 规范化；空白返回空串，历史别名 `deepseek` 转为 `dsh-sdk`，未知 ID 原样保留。 */
export function normalizeHarnessId(id: string | null | undefined): string {
  const trimmed = typeof id === 'string' ? id.trim() : ''
  if (!trimmed) return ''
  const lower = trimmed.toLowerCase()
  if (Object.hasOwn(HARNESS_ALIAS, lower)) return HARNESS_ALIAS[lower]
  return HARNESSES.some(h => h.id === lower) ? lower : trimmed
}

/** 判断两个引擎 ID 在规范化后是否指向同一引擎。 */
export function isSameHarnessId(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeHarnessId(a)
  const nb = normalizeHarnessId(b)
  return Boolean(na && nb && na === nb)
}

/** 已知引擎品牌元数据（仅用于名称/图标/品牌色，不作为可用性或模型目录来源）。 */
export const HARNESSES: Harness[] = [
  { id: 'dsh-sdk', name: 'DeepSeek Harness', short: 'DeepSeek', mark: 'DS', icon: './assets/brand/deepseek.svg', color: '#4D6BFE', isKnownBrand: true },
  { id: 'codex', name: 'Codex', short: 'Codex', mark: 'CX', icon: './assets/brand/openai.svg', color: 'var(--fg)', isKnownBrand: true },
  { id: 'claude', name: 'Claude Code', short: 'Claude', mark: 'CC', icon: './assets/brand/claude.svg', color: '#D97757', isKnownBrand: true },
  { id: 'opencode', name: 'OpenCode', short: 'OpenCode', mark: 'OC', icon: OPENCODE_ICON, color: '#0D9488', isKnownBrand: true },
  { id: 'agy', name: 'Antigravity CLI', short: 'AGY', mark: 'AG', placeholderNote: '暂未开放，请选择其他引擎。', icon: AGY_ICON, color: '#6366F1', isKnownBrand: true },
]

export function isHarnessPlaceholder(id: string | null | undefined): boolean {
  const normalized = normalizeHarnessId(id).toLowerCase()
  return HARNESSES.some(h => h.id === normalized && !!h.placeholderNote)
}

function deriveMark(label: string): string {
  const clean = label.replace(/[^A-Za-z0-9\u4e00-\u9fff]+/g, ' ').trim()
  if (!clean) return 'AI'
  const parts = clean.split(/\s+/)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return clean.slice(0, 2).toUpperCase()
}

/** 按引擎 ID 解析展示品牌；未知品牌返回中性图标与原名，绝不回落到 DeepSeek。 */
export function resolveHarnessBrand(id: string | null | undefined, fallbackName?: string | null): Harness {
  const normalized = normalizeHarnessId(id)
  const known = HARNESSES.find((item) => item.id === normalized)
  if (known) {
    return known
  }
  const displayName = fallbackName?.trim() || normalized || '未知引擎'
  return {
    id: normalized || 'unknown',
    name: displayName,
    short: displayName,
    mark: deriveMark(displayName),
    icon: NEUTRAL_HARNESS_ICON,
    color: 'var(--dim)',
    isKnownBrand: false,
  }
}

/**
 * 合并后端实际探测到的引擎与已知品牌清单：
 * - 后端返回的全部引擎（包含未知品牌）排在前面；
 * - 未被后端返回的已知引擎保留在后，方便在设置与菜单中查看未安装状态。
 */
export function mergeHarnessesForDisplay(discovered: readonly HarnessDescriptor[]): Harness[] {
  const result: Harness[] = []
  const seen = new Set<string>()
  for (const desc of discovered) {
    const normalized = normalizeHarnessId(desc.id)
    if (!normalized || isHarnessPlaceholder(normalized) || seen.has(normalized)) continue
    seen.add(normalized)
    const brand = resolveHarnessBrand(desc.id, desc.name)
    result.push({
      ...brand,
      id: desc.id,
      name: brand.isKnownBrand ? brand.name : (desc.name?.trim() || desc.id),
      short: brand.isKnownBrand ? brand.short : (desc.name?.trim() || desc.id),
    })
  }
  for (const known of HARNESSES) {
    if (seen.has(known.id)) continue
    seen.add(known.id)
    result.push(known)
  }
  return result
}

/** 所有关键词都要命中同一条模型及其引擎。服务商来自真实目录的名称或模型 ID。 */
export function filterHarnessModels(models: HarnessModel[], brand: Harness, name: string | undefined, query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  const engine = [brand.id, brand.name, brand.short, name].join(' ').toLowerCase()
  const remaining = terms.filter(term => !engine.includes(term))
  if (!remaining.length) return { models, harnessHit: true }
  return {
    harnessHit: false,
    models: models.filter(model => {
      const text = (model.id + ' ' + model.label).toLowerCase()
      return remaining.every(term => text.includes(term))
    }),
  }
}

/** 同引擎切换时只保留支持的档位。ACP 的选项尚未返回时，留待参数校验。 */
export function effortForModel(effort: string | undefined, model: Pick<HarnessModel, 'reasoningEfforts'>, isAcp: boolean) {
  if (!effort) return undefined
  if (isAcp && !model.reasoningEfforts) return effort
  return model.reasoningEfforts?.includes(effort) ? effort : undefined
}

/** 仅在 ID 含有额外信息时另起一行。选择和搜索始终使用原始 ID。 */
export function showModelId(model: { id: string; label?: string }): boolean {
  const normalize = (name: string) => name.toLowerCase().replace(/[\s-]+/g, '-')
  return !!model.label && normalize(model.label) !== normalize(model.id)
}

/** 后端真实思考强度枚举的中文展示名；未知档位原样透传，不丢弃也不伪造。 */
export const EFFORT_LABELS: Record<string, string> = {
  none: '关闭',
  off: '关闭',
  minimal: '极简',
  low: '低',
  medium: '中',
  standard: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
  ultra: '超强',
  persistent: '持续',
  default: '默认',
}

export function formatEffortLabel(effort: string | null | undefined): string {
  const trimmed = typeof effort === 'string' ? effort.trim() : ''
  if (!trimmed) return ''
  return EFFORT_LABELS[trimmed.toLowerCase()] ?? trimmed
}

export interface HarnessReasonInfo {
  /** 短标签，例如「需登录」「未安装」「配置有误」 */
  badge: string | null
  /** 建议动作类型 */
  action: 'login' | 'config' | 'recheck'
  /** 给用户看的下一步修复指引 */
  guidance: string
}

/** 根据后端可选的 reasonCode 与状态给出可操作指引。 */
export function describeHarnessReason(
  reasonCode: string | null | undefined,
  status: HarnessStatus | undefined,
  note?: string | null,
): HarnessReasonInfo {
  const code = (reasonCode ?? '').trim().toLowerCase()
  const text = (note ?? '').trim()
  if (
    code === 'login_required'
    || code === 'auth_required'
    || code === 'unauthenticated'
    || code === 'not_logged_in'
    || /登录|鉴权|auth|login/i.test(text)
  ) {
    return {
      badge: '需登录',
      action: 'login',
      guidance: '请在终端完成该引擎登录后，点击「重新检测」。',
    }
  }
  if (code === 'not_installed' || code === 'binary_not_found' || code === 'missing_cli') {
    return {
      badge: '未安装',
      action: 'recheck',
      guidance: '请在本机安装对应 CLI 并确保位于 PATH 后，点击「重新检测」。',
    }
  }
  if (code === 'start_failed' || code === 'launch_failed' || code === 'probe_failed' || code === 'timeout') {
    return {
      badge: code === 'timeout' ? '检测超时' : '启动失败',
      action: 'recheck',
      guidance: '检查 CLI 版本、运行环境或代理配置后，点击「重新检测」。',
    }
  }
  if (code === 'catalog_unavailable' || code === 'misconfigured' || status === 'misconfigured') {
    return {
      badge: code === 'catalog_unavailable' ? '目录不可用' : '配置有误',
      action: 'config',
      guidance: '请检查该引擎的账号、provider 或模型配置后，点击「重新检测」。',
    }
  }
  if (code === 'stale') {
    return {
      badge: '目录过期',
      action: 'recheck',
      guidance: '当前显示的是上次探测缓存，请点击「重新检测」刷新。',
    }
  }
  return {
    badge: null,
    action: 'recheck',
    guidance: status === 'available' ? '' : '安装或修复该引擎配置后，点击「重新检测」。',
  }
}

/** 兼容旧调用方类型导出（不再用于界面展示未接线的假偏好）。 */
export type Reasoning = 'off' | 'standard' | 'enhanced'
export interface ModelPrefs {
  reasoning: Reasoning
  context: 32 | 64 | 128
}
export const REASONING_LABEL: Record<Reasoning, string> = {
  off: '关闭',
  standard: '标准',
  enhanced: '增强',
}
export const DEFAULT_PREFS: ModelPrefs = { reasoning: 'standard', context: 64 }
export const prefsKey = (harnessId: string, model: string) => `${normalizeHarnessId(harnessId)}:${model}`

const STORE = 'fengmotion:model-prefs'

export function loadPrefs(): Record<string, ModelPrefs> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}')
    return v && typeof v === 'object' ? (v as Record<string, ModelPrefs>) : {}
  } catch {
    return {}
  }
}

export function savePrefs(prefs: Record<string, ModelPrefs>) {
  try {
    localStorage.setItem(STORE, JSON.stringify(prefs))
  } catch { /* localStorage 不可用时静默降级为内存态 */ }
}
