import {test} from 'node:test'
import assert from 'node:assert/strict'
import {renderAcceleration, renderConcurrency, renderGl, resolveStillsFormat, resolveStillsMaxEdge, stillScale} from '../../remotion/render-shared.mjs'
test('desktop rendering uses one page by default and accepts explicit bounded concurrency',()=>{
 assert.equal(renderConcurrency(''),1)
 for(const n of ['1','2','4'])assert.equal(renderConcurrency(n),Number(n))
})
test('invalid concurrency never silently re-enables CPU-sized parallel rendering',()=>{
 for(const value of ['0','-1','1.5','NaN','Infinity','5','50%'])assert.throws(()=>renderConcurrency(value),/render_concurrency_invalid/)
})
test('renderGl auto-selects hardware angle when GPU is present and honors overrides',()=>{
 assert.equal(renderGl('', 'linux', true), 'angle')
 assert.equal(renderGl('', 'linux', false), undefined)
 assert.equal(renderGl('', 'win32', false), 'angle')
 assert.equal(renderGl('', 'darwin', false), 'angle')
 assert.equal(renderGl('vulkan', 'linux', false), 'vulkan')
 assert.equal(renderGl('default', 'linux', true), undefined)
 assert.equal(renderGl('none', 'win32', true), undefined)
 assert.throws(()=>renderGl('metal', 'darwin', true), /render_gl_invalid/)
})
test('stillScale downscales high-res stills to fit 960px longest edge and keeps small fixtures at 1',()=>{
 assert.equal(stillScale({width: 640, height: 360}), 1)
 assert.equal(stillScale({width: 1920, height: 1080}), 0.5)
 assert.equal(stillScale({width: 1080, height: 1920}), 0.5)
 assert.equal(stillScale({width: 1920, height: 1080}, 0), 1)
})

test('hardware encoding is optional and independent of GL', () => {
 assert.equal(renderAcceleration('auto', 'darwin', false), 'if-possible')
 assert.equal(renderAcceleration('auto', 'win32', false), 'if-possible')
 assert.equal(renderAcceleration('auto', 'linux', true), 'if-possible')
 assert.equal(renderAcceleration('auto', 'linux', false), 'disable')
 for (const mode of ['software', '', 'unknown']) assert.equal(renderAcceleration(mode, 'linux', true), 'disable')
})

test('stills format defaults to jpeg and clamps maxEdge unless unbounded is set', () => {
 assert.equal(resolveStillsFormat(''), 'jpeg')
 assert.equal(resolveStillsFormat('jpg'), 'jpeg')
 assert.equal(resolveStillsFormat('JPEG'), 'jpeg')
 assert.equal(resolveStillsFormat('png'), 'png')
 assert.throws(() => resolveStillsFormat('bmp'), /stills_format_invalid/)
 assert.equal(resolveStillsMaxEdge('', false), 960)
 assert.equal(resolveStillsMaxEdge('1920', false), 1280)
 assert.equal(resolveStillsMaxEdge('0', false), 1280)
 assert.equal(resolveStillsMaxEdge('1920', true), 1920)
 assert.equal(resolveStillsMaxEdge('0', true), 0)
})
