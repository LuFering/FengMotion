/**
 * 项目工程渲染脚本。
 *
 * <p>与 {@code render.mjs}（统一工程）的分工：那个渲染的是内置 {@code Film}
 * 组件 + scenes props；这个渲染的是 <strong>agent 写在项目目录里的 Remotion 源码</strong>。</p>
 *
 * <p>用法：
 * {@code node render-project.mjs --project <项目目录> --entry <相对入口> --composition <ID> --out <文件> [--browser <路径>] [--props <文件>]}</p>
 *
 * <p><strong>依赖不装在项目里</strong>：实测项目源码{@code import 'react'} /
 * {@code import 'remotion'} 能直接用共享运行时打包成功，所以项目只需保存源码，
 * 不必每项目几百 MB 依赖。</p>
 *
 * <p><strong>入口与 composition 必须显式给</strong>：不能假设每个作品都叫
 * {@code Main}、入口都叫 {@code src/index.tsx}。两者由后端从项目配置读出并校验，
 * 找不到就明确失败，而不是猜一个。</p>
 */

import { readFile, writeFile } from 'node:fs/promises'
import { existsSync, lstatSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { shotAssembly, shotTracks } from './shot-assembly.mjs'
import { KIT_IMPORT, kitProvenance, projectKitVersion } from './kit/resolve.mjs'
import { BUDGET_EXHAUSTED, BUDGET_EXIT_CODE, consumeStillsBudget } from './stills-budget.mjs'

import {
  cleanup,
  emitResult,
  parseArgs,
  renderProject,
  resolveNodeModules,
  routeLogsToStderr,
  runtimeVersions,
  stageWritableCopy,
  parseStills,
  resolveStillsFormat,
  describeRenderError,
} from './render-shared.mjs'

routeLogsToStderr()

function checkInside(project, target) {
  const relative = path.relative(project, target)
  if (!relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative)) {
    throw new Error('自检读写路径必须在当前工作区内')
  }
  let current = project
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part)
    const info = lstatSync(current, { throwIfNoEntry: false })
    if (info?.isSymbolicLink() || (info?.isFile() && info.nlink > 1)) throw new Error('自检路径不能包含符号链接或硬链接')
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.quality === 'background' && args.out && args.frame === undefined) {
    // 只调低当前渲染进程，在启动打包器、Chromium 和 FFmpeg 前设置。系统拒绝时仍限制并发。
    try {
      // 取低于正常的调度级别。最低优先级在繁忙机器上可能连浏览器心跳都无法及时处理。
      os.setPriority(Math.max(os.getPriority(), os.constants.priority.PRIORITY_BELOW_NORMAL))
      process.stderr.write(`stage background priority ${os.getPriority()}\n`)
    } catch (error) {
      process.stderr.write(`stage background priority unavailable (${error.code})\n`)
    }
  }
  const managed = Boolean(process.env.FENGMOTION_API_URL)
  if (managed) {
    const allowed = ['project', 'entry', 'composition', 'stills', 'out-dir', 'stills-format', 'quality', 'props']
    if (!args.stills || !args.project || path.resolve(args.project) !== process.cwd()
        || Object.keys(args).some(key => !allowed.includes(key))) {
      throw new Error('创作自检只允许在当前工作区使用 --stills')
    }
    checkInside(process.cwd(), path.resolve('film.config.json'))
    if (args.props) checkInside(process.cwd(), path.resolve(args.props))
  }

  const timelineOnly = args['timeline-only'] === 'true'
  /* 只读合成元数据（需求核对用）：不出帧、不出视频。 */
  const metaOnly = args['meta-only'] === 'true'
  /* 自检静图：--stills 0,30,149 --out-dir qa/passes/01。
     只出 PNG、不出视频、不登记版本，给创作 Agent 在交付前看几帧用。
     不传 --entry / --composition 时从项目的 film.config.json 读。 */
  const stillFrames = args.stills === undefined ? undefined : parseStills(args.stills)
  if ((stillFrames || metaOnly) && args.project && (!args.entry || !args.composition)) {
    const config = await readFilmConfig(path.resolve(args.project))
    args.entry ??= config.entry
    args.composition ??= config.compositionId
  }
  if (stillFrames && !args['out-dir']) {
    emitResult({ ok: false, error: '缺少 --out-dir（静图输出目录）' })
    process.exit(2)
  }
  if (!args.project || !args.entry || !args.composition || (!timelineOnly && !metaOnly && !stillFrames && !args.out)) {
    emitResult({ ok: false, error: (timelineOnly || metaOnly)
      ? '缺少 --project / --entry / --composition'
      : '缺少 --project / --entry / --composition / --out' })
    process.exit(2)
  }

  const projectDir = path.resolve(args.project)
  const timeline = args['shot-timeline'] ? JSON.parse(args['shot-timeline']) : null
  if (timeline && (args.entry !== '.fengmotion-shot-entry.tsx' || args.composition !== 'FengMotionShots')) {
    throw new Error('镜头装配必须使用后端入口和固定合成')
  }
  if (!existsSync(projectDir)) {
    emitResult({ ok: false, error: `项目目录不存在：${projectDir}` })
    process.exit(2)
  }

  /* 入口必须在项目目录内：否则一份被篡改的配置可以让渲染去读任意位置的文件。
     这是执行边界的一部分，不是保险丝。 */
  const entryAbs = path.resolve(projectDir, args.entry)
  if (managed) checkInside(projectDir, entryAbs)
  if (!entryAbs.startsWith(projectDir + path.sep)) {
    emitResult({ ok: false, error: `入口越界：${args.entry} 不在项目目录内` })
    process.exit(2)
  }
  if (!timeline && !existsSync(entryAbs)) {
    emitResult({ ok: false, error: `入口不存在：${args.entry}` })
    process.exit(2)
  }

  /* 输出目录必须在 chdir 到临时副本之前解析成绝对路径；
     也不能落进源码目录（src/、public/ 等）——那会改变源码指纹，被当成「改了工程」。 */
  const stillsOutDir = stillFrames ? path.resolve(args['out-dir']) : undefined
  if (stillsOutDir) {
    const relative = path.relative(projectDir, stillsOutDir)
    if (managed) {
      checkInside(projectDir, stillsOutDir)
      if (relative.split(path.sep).some(part => ['.git', '.fengmotion', '.claude', '.codex', '.agents', '.opencode', 'node_modules'].includes(part.toLowerCase()))) {
        throw new Error('工作区自检输出不能放在工具或控制目录里')
      }
      const ext = resolveStillsFormat(args['stills-format']) === 'png' ? 'png' : 'jpg'
      for (const frame of stillFrames) checkInside(projectDir, path.join(stillsOutDir, 'frame-' + String(frame).padStart(5, '0') + '.' + ext))
    }
    const first = relative.split(path.sep)[0].toLowerCase()
    if (!relative.startsWith('..') && !path.isAbsolute(relative)
        && ['', 'src', 'public', 'components', 'scenes', 'styles', 'assets', 'renders'].includes(first)) {
      emitResult({ ok: false, error: `--out-dir 不能放在源码或产物目录里（收到 ${args['out-dir']}），请用 qa/passes/NN 之类的目录` })
      process.exit(2)
    }
  }

  /* 自检硬上限：参数都合法后才计数（写错参数不扣次数），用完就不再出帧。
     提示同时写进 stdout 结果与 stderr，退出码 3 区别于参数错误（2）与渲染失败（1）。 */
  let stillsBudget
  if (stillFrames) {
    stillsBudget = await consumeStillsBudget(projectDir)
    if (!stillsBudget.ok) {
      process.stderr.write(stillsBudget.message + '\n')
      emitResult({ ok: false, code: BUDGET_EXHAUSTED, error: stillsBudget.message, used: stillsBudget.used, limit: stillsBudget.limit })
      process.exit(BUDGET_EXIT_CODE)
    }
  }

  // 优先复用宿主缓存。沙箱不能写全局缓存时，工作区内的回退缓存仍能跨临时副本复用。
  const workspaceCache = managed ? path.join(projectDir, '.fengmotion', 'remotion-bundle') : undefined
  if (workspaceCache) checkInside(projectDir, workspaceCache)
  const nodeModules = resolveNodeModules(import.meta.dirname)
  /* 动效组件包版本由项目的 film.config.json 锁定（未写为 v1）；写进出处，旧版本重渲染可追溯。 */
  const kitVersion = projectKitVersion(projectDir)
  const dependencies = { ...(await runtimeVersions(nodeModules)), [KIT_IMPORT]: kitProvenance(kitVersion) }
  const props = args.props ? JSON.parse(await readFile(args.props, 'utf8')) : {}

  /* 复制整个项目到可写目录再渲染：
     · AppImage 下项目可能在只读位置
     · Remotion 会往工程里写 .cache / .remotion
     入口路径要跟着换到副本里。 */
  // 截帧目录可以和样帧入口共存。只排除自检生成的帧，仍复制脚本、素材和其他输入。
  const skipStill = managed ? file => {
    const dir = path.dirname(file)
    return (dir === stillsOutDir || ['qa', 'sketches'].includes(path.relative(projectDir, file).split(path.sep)[0]))
      && /^frame-\d{5,}\.(?:jpg|png)$/.test(path.basename(file))
  } : undefined
  const workDir = await stageWritableCopy(projectDir, skipStill)
  const entryInWorkDir = path.join(workDir, path.relative(projectDir, entryAbs))

  try {
    if (timeline) await writeFile(entryInWorkDir, shotAssembly(timeline))
    const stillFormat = stillFrames ? resolveStillsFormat(args['stills-format']) : undefined
  const result = await renderProject({
      nodeModules,
      workDir,
      workspaceCache,
      entryPoint: entryInWorkDir,
      kitVersion,
      compositionId: args.composition,
      props,
      out: args.out ? path.resolve(args.out) : null,
      browser: args.browser || process.env.FENGMOTION_CHROME,
      quality: args.quality,
      timelineOnly,
      captions: timelineOnly && args['caption-cues'] ? JSON.parse(await readFile(args['caption-cues'], 'utf8')) : undefined,
      metaOnly,
      stillFrame: args.frame === undefined ? undefined : Number(args.frame),
      stillFrames,
      stillFormat,
      outDir: stillsOutDir,
      assemblyTimeline: timeline ? shotTracks(timeline) : undefined,
    }).catch((error) => {
      /* 页面报错（如模块顶层 TDZ）带上出错文件行：出片前检查据此回灌给 Agent。原始栈仍写 stderr。 */
      process.stderr.write(String(error?.stack ?? error) + '\n')
      throw new Error(describeRenderError(error, workDir))
    })
    const budget = stillsBudget?.enforced
      ? { stillsBudget: { used: stillsBudget.used, limit: stillsBudget.limit, remaining: stillsBudget.remaining } }
      : {}
    emitResult({ ok: true, output: args.out ?? null, ...result, dependencies, ...budget })
  } finally {
    await cleanup(workDir)
  }
}

/** 从项目的 film.config.json 读出 entry 与 compositionId（只用于静图自检的便捷默认）。 */
async function readFilmConfig(projectDir) {
  let config
  try {
    config = JSON.parse(await readFile(path.join(projectDir, 'film.config.json'), 'utf8'))
  } catch (error) {
    throw new Error(`读不到 film.config.json：${error?.message ?? error}；请先写好它，或显式传 --entry 与 --composition`)
  }
  if (config?.format === 'shot-timeline-v1') throw new Error('镜头装配工程请用 --entry/--composition 之外的后端渲染，不支持静图自检')
  if (typeof config?.entry !== 'string' || typeof config?.compositionId !== 'string') {
    throw new Error('film.config.json 需要 entry 与 compositionId')
  }
  return config
}

main().catch((error) => {
  emitResult({ ok: false, error: error?.message ?? String(error) })
  process.exit(1)
})
