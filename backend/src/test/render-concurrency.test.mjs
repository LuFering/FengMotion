import {test} from 'node:test'
import assert from 'node:assert/strict'
import {renderConcurrency} from '../../remotion/render-shared.mjs'
test('desktop rendering uses one page by default and accepts explicit bounded concurrency',()=>{
 assert.equal(renderConcurrency(''),1)
 for(const n of ['1','2','4'])assert.equal(renderConcurrency(n),Number(n))
})
test('invalid concurrency never silently re-enables CPU-sized parallel rendering',()=>{
 for(const value of ['0','-1','1.5','NaN','Infinity','5','50%'])assert.throws(()=>renderConcurrency(value),/render_concurrency_invalid/)
})
