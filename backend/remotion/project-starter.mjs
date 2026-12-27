/**
 * 新项目起步骨架。
 *
 * <p>由创作 Agent 在项目（工作稿）目录里<strong>主动执行</strong>，后端不会自动放置：
 * 后端按源码指纹判断「这一轮有没有改工程」，并在 film.config.json 可读时自动出片。
 * 若后端自己往空项目里写骨架，空项目就会被当成「有作品」渲出一条占位片。</p>
 *
 * <p>骨架的画面文件带占位标记 {@link PLACEHOLDER}。后端读取工程配置时只要发现源码里还有
 * 这个标记，就判为「不可渲染」（film_entry_placeholder）：Agent 写入真实画面并删掉标记之后才会出片。</p>
 *
 * <p>不依赖任何 npm 包：渲染依赖由 FengMotion 共享运行时提供，项目里不装 node_modules。</p>
 *
 * <p>用法：{@code node project-starter.mjs --project . [--width 1920] [--height 1080] [--fps 30]
 * [--seconds 5 | --frames 150] [--composition Main] [--background '#000000']}</p>
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync, lstatSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { KIT_IMPORT, LATEST_KIT_VERSION } from './kit/resolve.mjs'

/** 占位标记；必须与后端 ProjectFilmConfig.STARTER_PLACEHOLDER 一致。 */
export const PLACEHOLDER = 'fengmotion:starter-placeholder'

function parse(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]
    if (key?.startsWith('--')) out[key.slice(2)] = argv[i + 1]
  }
  return out
}

function integer(value, fallback, min, max, name) {
  if (value === undefined) return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} 必须是 ${min}–${max} 的整数（收到 ${value}）`)
  return n
}

/**
 * 按参数生成骨架文件内容（不写盘）。
 *
 * @returns {{ config: object, files: Record<string, string> }}
 */
export function starterFiles(options = {}) {
  const width = integer(options.width, 1920, 2, 3840, 'width')
  const height = integer(options.height, 1080, 2, 3840, 'height')
  if (width % 2 || height % 2) throw new Error('width / height 必须为偶数')
  const fps = integer(options.fps, 30, 1, 60, 'fps')
  const seconds = options.seconds === undefined ? undefined : Number(options.seconds)
  if (seconds !== undefined && !(seconds > 0 && seconds <= 600)) throw new Error(`seconds 必须在 0–600 之间（收到 ${options.seconds}）`)
  const durationInFrames = options.frames !== undefined
    ? integer(options.frames, 150, 1, 600 * fps, 'frames')
    : Math.max(1, Math.round((seconds ?? 5) * fps))
  const compositionId = options.composition ?? 'Main'
  if (!/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(compositionId)) throw new Error('composition 只能用字母开头的字母、数字和短横线')
  const background = options.background ?? '#000000'
  if (!/^#[0-9a-fA-F]{3,8}$/.test(background)) throw new Error('background 需要形如 #000000 的颜色')

  /* kit：锁定动效组件包版本，之后 kit 出新版本时这个项目仍按这一版渲染。 */
  const config = { entry: 'src/index.tsx', compositionId, width, height, fps, durationInFrames, kit: LATEST_KIT_VERSION }
  const files = {
    'film.config.json': JSON.stringify(config, null, 2) + '\n',
    'src/film.ts': `/** 画布规格：改尺寸 / 帧率 / 时长时同时改 film.config.json。 */
export const FILM = {
  width: ${width},
  height: ${height},
  fps: ${fps},
  durationInFrames: ${durationInFrames},
  background: '${background}',
} as const
`,
    'src/index.tsx': `import React from 'react'
import {Composition, registerRoot} from 'remotion'
import {Scene} from './Scene'
import {FILM} from './film'

const Root: React.FC = () => (
  <Composition
    id="${compositionId}"
    component={Scene}
    durationInFrames={FILM.durationInFrames}
    fps={FILM.fps}
    width={FILM.width}
    height={FILM.height}
  />
)

registerRoot(Root)
`,
    'src/Scene.tsx': `// ${PLACEHOLDER} —— 起步骨架的占位画面。写入真实画面后删掉这一行，后端才会出片。
import React from 'react'
import {AbsoluteFill, Sequence} from 'remotion'
/* 动效组件包：数字滚动、柱状/折线图、逐字入场、卡片依次入场、Logo、转场、安全区都在这里，
   优先用它们，不够再自己写。可用组件：CountUp BarChart LineChart TextReveal StaggerIn
   FeatureCard LogoReveal SceneSequence SafeArea CenterGrid layoutGuide */
import {SafeArea, TextReveal} from '${KIT_IMPORT}'
import {FILM} from './film'

export const Scene: React.FC = () => {
  return (
    <AbsoluteFill style={{backgroundColor: FILM.background}}>
      <Sequence name="开场" from={0} durationInFrames={FILM.durationInFrames}>
        <SafeArea>
          <TextReveal text="把这里换成真实画面" fontSize={96} color="#ffffff" />
        </SafeArea>
      </Sequence>
    </AbsoluteFill>
  )
}
`,
  }
  return { config, files }
}

/**
 * 写入骨架。只用于还没有工程的项目：已有 src/ 或 film.config.json 时拒绝，不覆盖任何文件。
 */
export async function writeStarter(projectDir, options = {}) {
  const root = path.resolve(projectDir)
  if (!existsSync(root) || !lstatSync(root).isDirectory()) throw new Error(`项目目录不存在：${root}`)
  for (const name of ['src', 'film.config.json']) {
    if (existsSync(path.join(root, name))) throw new Error(`项目里已有 ${name}：起步骨架只用于还没有工程的新项目，不会覆盖现有文件`)
  }
  const { config, files } = starterFiles(options)
  await mkdir(path.join(root, 'src'), { recursive: true })
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(root, name), text, { flag: 'wx' })
  return { config, files: Object.keys(files) }
}

async function main() {
  const args = parse(process.argv.slice(2))
  try {
    const result = await writeStarter(args.project ?? '.', args)
    process.stdout.write(JSON.stringify({ ok: true, ...result,
      next: `把真实画面写进 src/Scene.tsx（可拆更多组件），并删掉第一行的 ${PLACEHOLDER} 标记；不要安装依赖。` }) + '\n')
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: error?.message ?? String(error) }) + '\n')
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main()
