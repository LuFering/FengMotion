/** 真实 Chromium 截帧。只用临时目录和回环额度接口，不下载浏览器。 */
import {strict as assert} from 'node:assert'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdir, mkdtemp, rm, stat, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {promisify} from 'node:util'

const run = promisify(execFile)
const script = path.resolve(import.meta.dirname, '../../remotion/render-project.mjs')
const enabled = process.env.FENGMOTION_NATIVE_BROWSER_TEST === '1'

test('managed stills reuse a workspace bundle across output folders when global cache is unwritable',
  {skip: !enabled, timeout: 180000}, async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'fm-managed-stills-'))
    t.after(() => rm(root, {recursive: true, force: true}))
    await mkdir(path.join(root, '.fengmotion'))
    const permit = randomUUID()
    await writeFile(path.join(root, '.fengmotion/stills-turn'), permit)
    await writeFile(path.join(root, 'film.config.json'), JSON.stringify({entry:'index.tsx', compositionId:'Main'}))
    await writeFile(path.join(root, 'index.tsx'), `import React from 'react'
      import {registerRoot, Composition, AbsoluteFill} from 'remotion'
      const Movie = () => <AbsoluteFill style={{backgroundColor:'green'}} />
      registerRoot(() => <Composition id="Main" component={Movie} width={320} height={180} durationInFrames={10} fps={24} />)`)
    let used = 0
    const server = createServer(async (req, res) => {
      let raw = ''
      for await (const part of req) raw += part
      const body = JSON.parse(raw)
      if (req.url !== '/api/internal/stills-budget/consume' || body.permit !== permit || body.project !== root) {
        res.writeHead(403).end()
        return
      }
      res.end(JSON.stringify({ok: true, used: ++used, limit: 2}))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    const env = {...process.env, FENGMOTION_API_URL: `http://127.0.0.1:${server.address().port}/api`,
      FENGMOTION_BUNDLE_CACHE: path.join(root, 'film.config.json', 'blocked'),
      FENGMOTION_CHROME: process.env.FENGMOTION_NATIVE_BROWSER_EXECUTABLE || process.env.FENGMOTION_CHROME}
    delete env.FENGMOTION_BUNDLE_CACHE_DISABLE
    for (const [folder, expected] of [['qa/passes/first', 'workdir-built'], ['qa/样帧 B', 'workdir-cache']]) {
      const {stdout} = await run(process.execPath, [script, '--stills', String(used), '--out-dir', folder, '--project', '.'],
        {cwd: root, env, timeout: 80000})
      const result = JSON.parse(stdout.trim().split('\n').at(-1))
      assert.equal(result.bundleSource, expected)
      assert.equal(result.stillsBudget.used, used)
      assert.ok((await stat(result.stills[0].file)).size > 0)
    }
    assert.equal(used, 2)
  })
