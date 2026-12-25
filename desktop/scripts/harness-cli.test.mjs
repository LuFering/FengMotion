import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

// 把 electron/harness-cli.ts 当场编译成 CommonJS 再加载：被测对象是源码本身，
// 不依赖 electron/build 是否刚构建过。它只引用 Node 内置模块，可以脱离 Electron 运行。
function loadHarnessCli(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'fengmotion-harness-cli-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const source = readFileSync(new URL('../electron/harness-cli.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const file = path.join(directory, 'harness-cli.cjs')
  writeFileSync(file, outputText)
  return createRequire(import.meta.url)(file)
}

/** 内存文件系统：files 记录可执行文件，directories 记录目录及其归属与权限。 */
function fakeFileSystem() {
  const files = new Set()
  const directories = new Map()
  return {
    executable(...names) {
      names.forEach((name) => files.add(name))
      return this
    },
    directory(name, { uid = 1000, mode = 0o755 } = {}) {
      directories.set(name, { uid, mode })
      return this
    },
    probe: {
      isExecutableFile: (file) => files.has(file),
      inspectDirectory: (dir) => {
        const entry = directories.get(dir)
        if (!entry) return null
        if (entry.uid !== 0 && entry.uid !== 1000) return { trusted: false, reason: '不属于当前用户或 root' }
        if ((entry.mode & 0o002) !== 0) return { trusted: false, reason: '其他用户可写' }
        return { trusted: true }
      },
      subdirectories: (parent) => [...directories.keys()].filter((name) => path.posix.dirname(name) === parent).map((name) => path.posix.basename(name)),
    },
  }
}

const DARWIN_GUI_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

test('macOS 图标启动：PATH 缺少的目录按引擎补到末尾，带空格的主目录原样保留，不传覆盖参数', (t) => {
  const { planHarnessLaunch, applyPathEntries } = loadHarnessCli(t)
  const home = '/Users/Zhang San'
  const fs = fakeFileSystem()
    .directory(path.posix.join(home, '.local', 'bin'))
    .directory(path.posix.join(home, '.opencode', 'bin'))
    .directory('/opt/homebrew/bin')
    .executable(path.posix.join(home, '.local', 'bin', 'agy'), path.posix.join(home, '.opencode', 'bin', 'opencode'))
    .executable('/opt/homebrew/bin/codex', '/opt/homebrew/bin/claude', '/opt/homebrew/bin/node')

  const env = { PATH: DARWIN_GUI_PATH, HOME: home }
  const plan = planHarnessLaunch({ env, platform: 'darwin', home, probe: fs.probe })

  assert.deepEqual(plan.missing, ['dsh'])
  assert.deepEqual(plan.args, [], '类 Unix 平台优先只补 PATH，不传 --fengmotion.harness.*-bin')
  assert.deepEqual(plan.pathEntries, [
    path.posix.join(home, '.local', 'bin'),
    path.posix.join(home, '.opencode', 'bin'),
    '/opt/homebrew/bin',
  ])
  assert.equal(plan.found.opencode, path.posix.join(home, '.opencode', 'bin', 'opencode'))
  assert.equal(plan.found.codex, '/opt/homebrew/bin/codex')
  assert.equal(plan.found.agy, path.posix.join(home, '.local', 'bin', 'agy'))
  assert.equal(plan.node, '/opt/homebrew/bin/node')
  assert.ok(plan.warnings.some((warning) => warning.includes('dsh')), '缺失的引擎要如实提醒')
  assert.equal(env.PATH, DARWIN_GUI_PATH, '不修改传入的环境变量')

  const applied = applyPathEntries(env, plan.pathEntries, 'darwin')
  assert.equal(applied.PATH, `${DARWIN_GUI_PATH}:${plan.pathEntries.join(':')}`)
  assert.deepEqual(Object.keys(applied), Object.keys(env), '除 PATH 外原样继承')
})

test('Linux 桌面会话：命令已在 PATH 上时不补目录、不改 PATH', (t) => {
  const { planHarnessLaunch, applyPathEntries } = loadHarnessCli(t)
  const fs = fakeFileSystem().directory('/usr/local/bin').executable('/usr/local/bin/codex', '/usr/bin/node')
  const env = { PATH: '/usr/local/bin:/usr/bin', HOME: '/home/me' }
  const plan = planHarnessLaunch({ env, platform: 'linux', home: '/home/me', probe: fs.probe })

  assert.equal(plan.found.codex, '/usr/local/bin/codex')
  assert.deepEqual(plan.pathEntries, [])
  assert.deepEqual(plan.configured, [])
  assert.deepEqual(applyPathEntries(env, plan.pathEntries, 'linux'), env)
  assert.notEqual(applyPathEntries(env, plan.pathEntries, 'linux'), env)
})

test('nvm 多版本：取最新且放有引擎命令的版本目录', (t) => {
  const { planHarnessLaunch } = loadHarnessCli(t)
  const versions = '/home/me/.nvm/versions/node'
  const fs = fakeFileSystem()
  for (const version of ['v18.20.4', 'v20.15.1', 'v22.1.0']) {
    fs.directory(path.posix.join(versions, version)).directory(path.posix.join(versions, version, 'bin'))
  }
  fs.executable(path.posix.join(versions, 'v20.15.1', 'bin', 'codex'), path.posix.join(versions, 'v22.1.0', 'bin', 'node'))

  const plan = planHarnessLaunch({ env: { PATH: '/usr/bin:/bin', HOME: '/home/me' }, platform: 'linux', home: '/home/me', probe: fs.probe })
  assert.equal(plan.found.codex, path.posix.join(versions, 'v20.15.1', 'bin', 'codex'))
  assert.deepEqual(plan.pathEntries, [path.posix.join(versions, 'v20.15.1', 'bin'), path.posix.join(versions, 'v22.1.0', 'bin')])
  assert.equal(plan.node, path.posix.join(versions, 'v22.1.0', 'bin', 'node'))
})

test('显式配置优先：环境变量或 SPRING_APPLICATION_JSON 指定的引擎不做自动发现、不覆盖', (t) => {
  const { planHarnessLaunch } = loadHarnessCli(t)
  const fs = fakeFileSystem().directory('/home/me/.local/bin').executable('/home/me/.local/bin/codex', '/usr/bin/node')
  const base = { PATH: '/usr/bin:/bin', HOME: '/home/me' }
  const planOptions = { platform: 'linux', home: '/home/me', probe: fs.probe }

  const canonical = planHarnessLaunch({ ...planOptions, env: { ...base, FENGMOTION_HARNESS_CODEXBIN: '/opt/codex/codex' } })
  assert.deepEqual(canonical.configured, ['codex'])
  assert.equal(canonical.found.codex, undefined)
  assert.deepEqual(canonical.args, [])
  assert.deepEqual(canonical.pathEntries, [], '显式配置的引擎不触发目录补全')

  const legacy = planHarnessLaunch({ ...planOptions, env: { ...base, FENGMOTION_HARNESS_CODEX_BIN: '/opt/codex/codex', FENGMOTION_HARNESS_CLAUDE_BIN: '' } })
  assert.deepEqual(legacy.configured, ['codex'], '旧式下划线写法同样识别；空值不算配置')
  assert.deepEqual(legacy.pathEntries, [])

  const nested = planHarnessLaunch({
    ...planOptions,
    env: { ...base, SPRING_APPLICATION_JSON: JSON.stringify({ fengmotion: { harness: { 'codex-bin': '/opt/codex/codex' } } }) },
  })
  assert.deepEqual(nested.configured, ['codex'])
  assert.deepEqual(nested.pathEntries, [])

  const flat = planHarnessLaunch({
    ...planOptions,
    env: { ...base, SPRING_APPLICATION_JSON: JSON.stringify({ 'fengmotion.harness.claude-bin': '/opt/claude/claude' }) },
  })
  assert.deepEqual(flat.configured, ['claude'], '未显式配置的引擎照常发现')
  assert.equal(flat.found.codex, '/home/me/.local/bin/codex')
  assert.deepEqual(flat.pathEntries, ['/home/me/.local/bin'])

  const broken = planHarnessLaunch({ ...planOptions, env: { ...base, SPRING_APPLICATION_JSON: '{not json' } })
  assert.deepEqual(broken.configured, [], 'JSON 损坏时按未配置处理，不抛异常')
})

test('Windows：npm 的 .cmd 包装脚本必须显式传完整路径，.exe 只补 PATH', (t) => {
  const { planHarnessLaunch, applyPathEntries } = loadHarnessCli(t)
  const home = 'C:\\Users\\Al Ice'
  const npm = 'C:\\Users\\Al Ice\\AppData\\Roaming\\npm'
  const local = path.win32.join(home, '.local', 'bin')
  const fs = fakeFileSystem().directory(npm).directory(local).directory('C:\\Program Files\\nodejs')
    .executable(path.win32.join(npm, 'codex.cmd'), path.win32.join(npm, 'opencode.cmd'), path.win32.join(local, 'dsh.exe'), 'C:\\Program Files\\nodejs\\node.exe')

  const env = { PATH: 'C:\\Windows\\system32;C:\\Windows', APPDATA: 'C:\\Users\\Al Ice\\AppData\\Roaming', USERPROFILE: home, ProgramFiles: 'C:\\Program Files' }
  const plan = planHarnessLaunch({ env, platform: 'win32', home, probe: fs.probe })

  assert.deepEqual(plan.args, [
    '--fengmotion.harness.codex-bin=C:\\Users\\Al Ice\\AppData\\Roaming\\npm\\codex.cmd',
    '--fengmotion.harness.opencode-bin=C:\\Users\\Al Ice\\AppData\\Roaming\\npm\\opencode.cmd',
  ], '路径中的空格原样留在单个参数里，不加引号')
  assert.ok(!plan.args.some((arg) => arg.includes('dsh')), '.exe 可由后端按名字解析，不传参数')
  assert.deepEqual(plan.pathEntries, [npm, local, 'C:\\Program Files\\nodejs'])
  assert.deepEqual(plan.missing, ['claude', 'agy'])
  assert.equal(plan.node, 'C:\\Program Files\\nodejs\\node.exe')

  const applied = applyPathEntries(env, plan.pathEntries, 'win32')
  assert.equal(applied.PATH, `${env.PATH};${plan.pathEntries.join(';')}`)
  assert.equal(env.PATH, 'C:\\Windows\\system32;C:\\Windows')
})

test('Windows：包装脚本即使已在 PATH 上也要传完整路径；目录比较不区分大小写', (t) => {
  const { planHarnessLaunch } = loadHarnessCli(t)
  const npm = 'C:\\Users\\me\\AppData\\Roaming\\npm'
  const fs = fakeFileSystem().directory(npm).directory('C:\\Windows').executable(path.win32.join(npm, 'codex.cmd'), 'C:\\Windows\\node.exe')
  const env = { PATH: `c:\\windows;c:\\users\\me\\appdata\\roaming\\npm`, APPDATA: 'C:\\Users\\me\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\me' }

  const plan = planHarnessLaunch({ env, platform: 'win32', home: 'C:\\Users\\me', probe: fs.probe })
  assert.deepEqual(plan.args, [`--fengmotion.harness.codex-bin=${path.win32.join(npm, 'codex.cmd')}`])
  assert.deepEqual(plan.pathEntries, [], '已在 PATH 上的目录不重复追加')
})

test('安全：相对路径、不可信目录与同名目录都不会被采用，也不产生相对参数', (t) => {
  const { planHarnessLaunch } = loadHarnessCli(t)
  const fs = fakeFileSystem()
    .directory('/home/me/.opencode/bin', { uid: 1234 })
    .directory('/usr/local/bin', { mode: 0o777 })
    .directory('/home/me/.local/bin/codex')
    .executable('/home/me/.opencode/bin/codex', '/usr/local/bin/claude', '/home/me/.local/bin/codex', '/usr/bin/node')

  const plan = planHarnessLaunch({ env: { PATH: '/usr/bin:.', APPDATA: '', USERPROFILE: '' }, platform: 'linux', home: '/home/me', probe: fs.probe })
  assert.deepEqual(plan.missing, ['dsh', 'codex', 'claude', 'opencode', 'agy'])
  assert.deepEqual(plan.pathEntries, [])
  assert.deepEqual(plan.args, [])
  assert.ok(plan.warnings.some((warning) => warning.includes('/home/me/.opencode/bin') && warning.includes('不属于当前用户或 root')))
  assert.ok(plan.warnings.some((warning) => warning.includes('/usr/local/bin') && warning.includes('其他用户可写')))
  assert.equal(plan.node, '/usr/bin/node', 'PATH 上的 node 仍然可用')

  // 主目录或环境变量是相对路径时，不能拼出依赖工作目录的相对候选路径
  const relativeHome = planHarnessLaunch({ env: { PATH: '/usr/bin' }, platform: 'linux', home: 'me', probe: fs.probe })
  assert.deepEqual(relativeHome.pathEntries, [])
  assert.deepEqual(relativeHome.missing, ['dsh', 'codex', 'claude', 'opencode', 'agy'])
  assert.ok(relativeHome.warnings.every((warning) => !warning.includes('/me/') || warning.includes('/home/me/')))
})

test('找不到 node 时提醒：Node 脚本形式的引擎 CLI 会启动失败；没有引擎时不打扰', (t) => {
  const { planHarnessLaunch } = loadHarnessCli(t)
  const fs = fakeFileSystem().directory('/home/me/.local/bin').executable('/home/me/.local/bin/codex')
  const withEngine = planHarnessLaunch({ env: { PATH: '/usr/bin' }, platform: 'linux', home: '/home/me', probe: fs.probe })
  assert.equal(withEngine.node, null)
  assert.ok(withEngine.warnings.some((warning) => warning.includes('未找到 node')))

  const empty = fakeFileSystem().probe
  const withoutEngine = planHarnessLaunch({ env: {}, platform: 'linux', home: '/home/me', probe: empty })
  assert.equal(withoutEngine.node, null)
  assert.ok(!withoutEngine.warnings.some((warning) => warning.includes('未找到 node')))
  assert.equal(withoutEngine.warnings.filter((warning) => warning.includes('未找到 ')).length, 5)
})

test('只登记五个引擎命令，属性名与后端 fengmotion.harness.* 对应', (t) => {
  const { HARNESS_CLIS, applyPathEntries } = loadHarnessCli(t)
  assert.deepEqual(HARNESS_CLIS.map((spec) => [spec.id, spec.command, spec.property]), [
    ['dsh', 'dsh', 'bin'],
    ['codex', 'codex', 'codex-bin'],
    ['claude', 'claude', 'claude-bin'],
    ['opencode', 'opencode', 'opencode-bin'],
    ['agy', 'agy', 'agy-bin'],
  ])

  assert.equal(applyPathEntries({ PATH: '/a::' }, ['/b', '/c'], 'linux').PATH, '/a:/b:/c')
  assert.equal(applyPathEntries({}, ['/b'], 'linux').PATH, '/b')
  assert.deepEqual(applyPathEntries({ PATH: '/a' }, [], 'linux'), { PATH: '/a' })
})

test('桌面壳通过共享模块发现引擎，不再各自硬编码探测路径', () => {
  const backend = readFileSync(new URL('../electron/backend.ts', import.meta.url), 'utf8')
  assert.match(backend, /planHarnessLaunch\(\{ env: process\.env \}\)/)
  assert.match(backend, /applyPathEntries\(process\.env, harness\.pathEntries\)/)
  assert.doesNotMatch(backend, /dshCandidates/)
  const build = readFileSync(new URL('./build-electron.mjs', import.meta.url), 'utf8')
  assert.match(build, /'harness-cli'/)
  assert.match(build, /require\("\.\/harness-cli\.cjs"\)/)
})
