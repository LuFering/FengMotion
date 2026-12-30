import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { closeSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { buildSync } from 'esbuild'
import { buildJre } from './prepare-backend-resources.mjs'

function temp(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fm-runtime-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('桌面 JVM 默认预算、开发态与显式覆盖，启动前只轮转一份', t => {
  const dir = temp(t)
  const outfile = path.join(dir, 'backend.cjs')
  buildSync({ entryPoints: [path.resolve(import.meta.dirname, '../electron/backend.ts')], outfile, platform: 'node', bundle: true })
  const { javaOptions, openBackendLog } = createRequire(import.meta.url)(outfile)
  const defaults = ['-XX:+UseG1GC', '-Xms64m', '-Xmx512m', '-XX:MaxMetaspaceSize=192m', '-XX:+ExitOnOutOfMemoryError']
  assert.deepEqual(javaOptions(true, {}), defaults)
  assert.deepEqual(javaOptions(false, {}), [])
  assert.deepEqual(javaOptions(false, { JAVA_OPTS: '-Dname="a b" -Xmx1g' }), ['-Dname=a b', '-Xmx1g'])
  assert.equal(javaOptions(true, { FENGMOTION_JAVA_XMX: '1g' })[2], '-Xmx1g')
  assert.deepEqual(javaOptions(true, { FENGMOTION_JAVA_XMX: '512m -bad' }), defaults)
  assert.deepEqual(javaOptions(true, { JAVA_OPTS: '-XX:+UseSerialGC -Xmx1g' }), [...defaults.slice(1,2), ...defaults.slice(3), '-XX:+UseSerialGC', '-Xmx1g'])
  const file = path.join(dir, 'backend.log')
  writeFileSync(file, 'new')
  writeFileSync(file + '.1', 'old')
  closeSync(openBackendLog(file))
  assert.equal(readFileSync(file, 'utf8'), 'new')
  truncateSync(file, 10 * 1024 * 1024)
  closeSync(openBackendLog(file))
  assert.equal(statSync(file).size, 0)
  assert.equal(statSync(file + '.1').size, 10 * 1024 * 1024)
  assert.ok(!existsSync(file + '.2'))
})

test('缺少 jlink 只复制独立 Java 21 运行时，拒绝无模块的目录', t => {
  const root = temp(t)
  const home = path.join(root, 'home')
  const out = path.join(root, 'out')
  for (const sub of ['bin', 'lib']) mkdirSync(path.join(home, sub), { recursive: true })
  const java = path.join('bin', process.platform === 'win32' ? 'java.exe' : 'java')
  writeFileSync(path.join(home, java), '')
  writeFileSync(path.join(home, 'release'), 'JAVA_VERSION="21.0.2"')
  assert.throws(() => buildJre(home, out), /模块/)
  writeFileSync(path.join(home, 'lib/modules'), 'runtime')
  writeFileSync(path.join(home, 'unrelated'), '')
  buildJre(home, out)
  assert.equal(readFileSync(path.join(out, 'lib/modules'), 'utf8'), 'runtime')
  assert.ok(existsSync(path.join(out, java)))
  assert.ok(!existsSync(path.join(out, 'unrelated')))
})

test('JDK 21 真实裁剪镜像包含启动、SQLite 与 HTTPS 模块，无 jlink 可回退复制', t => {
  const home = process.env.JAVA_HOME
  const exe = name => process.platform === 'win32' ? name + '.exe' : name
  if (!home || !existsSync(path.join(home, 'bin', exe('jlink'))) ||
      !/^JAVA_VERSION="21[."]/m.test(readFileSync(path.join(home, 'release'), 'utf8'))) {
    return t.skip('当前 JAVA_HOME 没有 JDK 21 jlink')
  }
  const root = temp(t)
  const linked = path.join(root, 'linked')
  const copied = path.join(root, 'copied')
  buildJre(home, linked)
  buildJre(linked, copied)
  for (const runtime of [linked, copied]) {
    const modules = execFileSync(path.join(runtime, 'bin', exe('java')), ['--list-modules'], { encoding: 'utf8' })
      .split(/\r?\n/).map(line => line.split('@')[0])
    for (const name of ['java.sql', 'java.net.http', 'java.desktop', 'java.instrument', 'java.security.jgss', 'jdk.crypto.ec']) {
      assert.ok(modules.includes(name), name)
    }
    assert.ok(!modules.includes('jdk.compiler'))
  }
})
