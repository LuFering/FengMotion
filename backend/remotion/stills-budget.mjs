/**
 * 截帧自检的硬上限。
 *
 * <p>指引里写「通常 2–3 轮」只是建议，实测 Agent 会一路截到第 16 轮。这里把它变成硬约束：
 * 同一工作副本里每调用一次 {@code render-project.mjs --stills} 记一次，用完就不再出帧。</p>
 *
 * <p><strong>计数放在 {@code .fengmotion/stills-budget.json}</strong>：源码指纹与写回清单只看
 * src/、public/、film.config.json 等源码条目，复制渲染副本时也跳过 .fengmotion，所以计数不会让
 * 工程看起来「改过了」，也不会被写回项目。后端在 Agent 开工前写入上限（新建 6 次、修改 3 次）。</p>
 *
 * <p>文件缺失时：项目有 prompt.original.md（创作工程）就按默认上限重建，已用次数取 qa/passes 下
 * 已有的轮次目录数，删掉计数文件换不回额度；没有原文的独立工程（如组件包演示）不限次数。</p>
 */

import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'

export const BUDGET_FILE = path.join('.fengmotion', 'stills-budget.json')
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

/**
 * 记一次截帧。
 *
 * @param projectDir 工程目录（Agent 的工作副本）
 * @param env        环境变量（FENGMOTION_STILLS_LIMIT 可改默认上限）
 * @returns 允许时 {ok:true, enforced, used, limit, remaining}；用完时 {ok:false, used, limit, message}
 */
export async function consumeStillsBudget(projectDir, env = process.env) {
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
