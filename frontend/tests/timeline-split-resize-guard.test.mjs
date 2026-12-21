/**
 * 回归测试：画面/时间线分隔高度在容器尺寸变化时持续重新夾逼。
 *
 * 背景：useTimelineSplit 过去只在用户正在拖拽/按键调整的那一刻夾逼一次，
 * 初始从 localStorage 读档和容器尺寸变化（换小窗口）都不会重新夾逼，于是
 * 大屏上保存的时间线高度会原样带进小窗口，把画面监看区挤到看不清。
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const HOOK_PATH = 'src/features/workbench/hooks/stage/useTimelineSplit.ts'
const readRel = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

let server, mod

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  mod = await server.ssrLoadModule('/' + HOOK_PATH)
})

after(async () => {
  await server?.close()
})

test('clampTimelineHeight：大屏保存的高度在小容器下被正确夾到刚好留出画面区最低高度', () => {
  assert.equal(mod.MIN_TIMELINE, 150)
  assert.equal(mod.MIN_STAGE, 200)

  // 大屏上把时间线拖到 520px 并保存；带到一个只有 400px 高、播放条占 48px 的小窗口容器。
  // 400 - 200(MIN_STAGE) - 48 = 152，应被夾到 152，确保画面区刚好留够 200px。
  assert.equal(mod.clampTimelineHeight(520, 400, 48), 152)

  // 容器够大（900px）时，偏好值原样放行——换回大屏要能还原成原来拖好的高度。
  assert.equal(mod.clampTimelineHeight(520, 900, 48), 520)

  // 容器小到连 MIN_TIMELINE 都不够分时，时间线退到自己的最低高度。
  assert.equal(mod.clampTimelineHeight(520, 250, 48), 150)
})

test('useTimelineSplit：有效高度用 ResizeObserver 持续重新夾逼，不是只在交互那一刻夾逼一次', () => {
  const code = readRel(HOOK_PATH)

  assert.match(code, /preferredHeight/)
  assert.ok(code.includes('const [height, setHeightState] = useState<number | null>(preferredHeight)'))
  assert.match(code, /useLayoutEffect\(\(\) => \{[\s\S]*new ResizeObserver\(resync\)[\s\S]*ro\.observe\(node\)/)
  assert.ok(code.includes('[preferredHeight])'))
  assert.match(code, /export function clampTimelineHeight/)
  assert.ok(code.includes('`fm-tl-height:${projectId}`'))
})
