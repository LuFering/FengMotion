import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'

const desktopRoot = path.resolve(import.meta.dirname, '..')
const tscBin = path.join(desktopRoot, 'node_modules', 'typescript', 'bin', 'tsc')
const outDir = mkdtempSync(path.join(tmpdir(), 'fm-updater-core-test-'))

execFileSync(process.execPath, [
  tscBin,
  path.join(desktopRoot, 'electron', 'updater-core.ts'),
  '--ignoreConfig',
  '--target', 'es2023',
  '--module', 'commonjs',
  '--moduleResolution', 'node10',
  '--skipLibCheck',
  '--types', 'node',
  '--strict',
  '--ignoreDeprecations', '6.0',
  '--outDir', outDir,
], { stdio: 'inherit' })

const require = createRequire(import.meta.url)
const core = require(path.join(outDir, 'updater-core.js'))

test.after(() => {
  rmSync(outDir, { recursive: true, force: true })
})

test('compareSemver 正确比较标准版本、v 前缀与预发布段', () => {
  assert.equal(core.compareSemver('v0.2.3', '0.2.2'), 1)
  assert.equal(core.compareSemver('0.2.2', 'v0.2.2'), 0)
  assert.equal(core.compareSemver('0.2.3-beta.1', '0.2.3'), -1)
  assert.equal(core.compareSemver('0.2.3-beta.2', '0.2.3-beta.10'), -1)
  assert.equal(core.compareSemver('1.0.0', '0.9.9'), 1)
  assert.equal(core.compareSemver('0.2.2+build.1', '0.2.2'), 0)
})

test('detectUpdateChannel 按系统、打包态、便携版与签名状态分流', () => {
  assert.equal(core.detectUpdateChannel({ packaged: false, platform: 'linux', env: {} }).channel, 'manual-download')
  assert.equal(core.detectUpdateChannel({ packaged: true, platform: 'win32', env: {} }).channel, 'auto')
  assert.equal(
    core.detectUpdateChannel({ packaged: true, platform: 'win32', env: { PORTABLE_EXECUTABLE_FILE: 'C:/fm.exe' } }).channel,
    'manual-download',
  )
  assert.equal(
    core.detectUpdateChannel({ packaged: true, platform: 'linux', env: { APPIMAGE: '/opt/fm.AppImage' } }).channel,
    'auto',
  )
  assert.equal(core.detectUpdateChannel({ packaged: true, platform: 'linux', env: {} }).channel, 'manual-download')
  assert.equal(core.detectUpdateChannel({ packaged: true, platform: 'darwin', env: {}, macSigned: true }).channel, 'auto')
  assert.equal(core.detectUpdateChannel({ packaged: true, platform: 'darwin', env: {}, macSigned: false }).channel, 'manual-download')
})

test('selectReleaseAsset 精确匹配各平台发行版资产', () => {
  const assets = [
    { name: 'FengMotion-0.2.3-mac-arm64.dmg', browser_download_url: 'https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-mac-arm64.dmg', size: 100 },
    { name: 'FengMotion-0.2.3-win-x64-setup.exe', browser_download_url: 'https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-win-x64-setup.exe', size: 200 },
    { name: 'FengMotion-0.2.3-win-x64-portable.exe', browser_download_url: 'https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-win-x64-portable.exe', size: 150 },
    { name: 'FengMotion-0.2.3-x86_64.AppImage', browser_download_url: 'https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-x86_64.AppImage', size: 300 },
    { name: 'evil.exe', browser_download_url: 'https://evil.example/evil.exe', size: 1 },
  ]
  assert.equal(core.selectReleaseAsset(assets, { platform: 'darwin', arch: 'arm64', isPortable: false })?.name, 'FengMotion-0.2.3-mac-arm64.dmg')
  assert.equal(core.selectReleaseAsset(assets, { platform: 'win32', arch: 'x64', isPortable: false })?.name, 'FengMotion-0.2.3-win-x64-setup.exe')
  assert.equal(core.selectReleaseAsset(assets, { platform: 'win32', arch: 'x64', isPortable: true })?.name, 'FengMotion-0.2.3-win-x64-portable.exe')
  assert.equal(core.selectReleaseAsset(assets, { platform: 'linux', arch: 'x64', isPortable: false })?.name, 'FengMotion-0.2.3-x86_64.AppImage')
})

test('parseGitHubRelease 过滤草稿并保留更新日志与安全链接', () => {
  assert.equal(core.parseGitHubRelease({ draft: true, tag_name: 'v0.2.3' }, { platform: 'linux', arch: 'x64', isPortable: false }), null)
  const parsed = core.parseGitHubRelease({
    draft: false,
    tag_name: 'v0.2.3',
    name: 'FengMotion v0.2.3',
    published_at: '2026-12-31T00:00:00Z',
    body: '## 更新内容\n- 新增自动更新',
    html_url: 'https://evil.example/hijack',
    assets: [],
  }, { platform: 'linux', arch: 'x64', isPortable: false })
  assert.equal(parsed?.version, '0.2.3')
  assert.equal(parsed?.releaseUrl, 'https://github.com/LuFering/FengMotion/releases/tag/v0.2.3')
  assert.equal(parsed?.notes, '## 更新内容\n- 新增自动更新')
})
