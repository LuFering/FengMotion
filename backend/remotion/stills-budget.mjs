/** 创作态由后端按轮次计数。独立 CLI 与正式出片前检查继续使用本地预算。 */
import { lstat, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'

export const BUDGET_FILE = path.join('.fengmotion', 'stills-budget.json')
const TURN_FILE = path.join('.fengmotion', 'stills-turn')
export const DEFAULT_STILLS_LIMIT = 12
export const BUDGET_EXHAUSTED = 'stills_budget_exhausted'
export const BUDGET_EXIT_CODE = 3

/** 上限用完时给 Agent 的提示（同时写进结果 JSON 的 error）。 */
export function exhaustedMessage(used, limit) {
  return `${BUDGET_EXHAUSTED}: 自检次数已用完（${used}/${limit}）：请按现有画面完成，并在回复里说明还有哪些已知问题。不要再截帧，也不要删改 .fengmotion 下的文件。`
}

function normalizeLimit(value, fallback) {
  const limit = Number(value)
  return Number.isInteger(limit) && limit >= 0 && limit <= 100 ? limit : fallback
}

/** 已有的 qa/passes/NN 轮次目录数（计数文件丢失时用来估已用次数）。 */
async function existingPasses(projectDir) {
  try {
    const entries = await readdir(path.join(projectDir, 'qa', 'passes'), { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory() && /^\d+$/.test(entry.name)).length
  } catch {
    return 0
  }
}

async function readBudget(file) {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'))
    if (value && typeof value === 'object') return value
  } catch { /* 损坏按缺失处理 */ }
  return null
}

async function writeBudget(file, budget) {
  await mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(budget, null, 2) + '\n')
  await rename(temp, file)
}

export function resolveProjectRoot(dir) {
  try { return realpathSync(dir) } catch { return path.resolve(dir) }
}

async function consumeTurn(project, api) {
  try {
    if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/api$/.test(api)) throw new Error()
    if (!(await lstat(path.join(project, '.fengmotion'))).isDirectory()) throw new Error()
    const file = path.join(project, TURN_FILE)
    const stat = await lstat(file)
    if (!stat.isFile() || stat.size !== 36) throw new Error()
    const permit = await readFile(file, 'utf8')
    if (!/^[a-f0-9-]{36}$/.test(permit)) throw new Error()
    const response = await fetch(api + '/internal/stills-budget/consume', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, permit }),
    })
    if (!response.ok) throw new Error()
    const { ok, used, limit } = await response.json()
    if (typeof ok !== 'boolean' || !Number.isInteger(used) || !Number.isInteger(limit)
        || used < 0 || used > limit || limit > 100 || (ok && !used)) throw new Error()
    return ok ? { ok, enforced: true, used, limit, remaining: limit - used }
      : { ok, used, limit, message: exhaustedMessage(used, limit) }
  } catch {
    throw new Error('stills_budget_inactive: 无法确认当前工作区的截帧预算，请检查本轮是否仍在运行。')
  }
}

/**
 * 记一次截帧。
 *
 * @param projectDir 工程目录（Agent 的工作副本）
 * @param env        环境变量（FENGMOTION_STILLS_LIMIT 可改默认上限）
 * @returns 允许时 {ok:true, enforced, used, limit, remaining}；用完时 {ok:false, used, limit, message}
 */
export async function consumeStillsBudget(projectDir, env = process.env) {
  if (env.FENGMOTION_API_URL || existsSync(path.join(projectDir, TURN_FILE))) {
    return consumeTurn(resolveProjectRoot(projectDir), env.FENGMOTION_API_URL)
  }
  const file = path.join(projectDir, BUDGET_FILE)
  const fallback = normalizeLimit(env.FENGMOTION_STILLS_LIMIT, DEFAULT_STILLS_LIMIT)
  let budget = await readBudget(file)
  if (!budget) {
    if (!existsSync(path.join(projectDir, 'prompt.original.md'))) return { ok: true, enforced: false }
    budget = { limit: fallback, used: await existingPasses(projectDir), rebuilt: true }
  }
  const limit = normalizeLimit(budget.limit, fallback)
  const used = Math.max(0, Number.isInteger(budget.used) ? budget.used : 0)
  if (used >= limit) {
    await writeBudget(file, { ...budget, limit, used, refused: (Number(budget.refused) || 0) + 1 })
    return { ok: false, used, limit, message: exhaustedMessage(used, limit) }
  }
  await writeBudget(file, { ...budget, limit, used: used + 1 })
  return { ok: true, enforced: true, used: used + 1, limit, remaining: limit - used - 1 }
}
