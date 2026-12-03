import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {mkdtemp,readFile,rm,utimes,writeFile} from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {spawn} from 'node:child_process'
const script=path.resolve(import.meta.dirname,'../main/resources/creation-tools/library.mjs')
const run=(cwd,api,args)=>new Promise(resolve=>{const p=spawn(process.execPath,[script,...args],{cwd,env:{...process.env,FENGMOTION_API_URL:api}});let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('close',code=>resolve({code,out,err}))})
test('AI can search, read source, copy and record actual use without changing a bound workflow',async()=>{
 const cwd=await mkdtemp(path.join(os.tmpdir(),'fm-library-'));const requests=[]
 const server=createServer((req,res)=>{requests.push(req.url);res.setHeader('content-type','application/json');const u=new URL(req.url,'http://localhost');res.end(JSON.stringify(u.pathname.endsWith('/search')?{status:'DEGRADED_LITERAL_WITH_HITS',hits:[{kind:'skill',id:'style',chunk:0,text:'纸张'}]}:{kind:'skill',id:'style',sourceVersion:'fixed',entryPath:'shared/style.ts',path:'shared/style.ts',content:'export const ink = "blue";',files:[{path:'shared/style.ts',sizeBytes:26}],nextOffset:null}))})
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const api=`http://127.0.0.1:${server.address().port}/api`
 try{
  await writeFile(path.join(cwd,'binding.json'),'main-workflow')
  assert.equal((await run(cwd,api,['search','--query','纸张风格'])).code,0)
  assert.equal((await run(cwd,api,['read','--kind','skill','--id','style','--out','src/ink.ts'])).code,0)
  assert.equal((await run(cwd,api,['use','--kind','skill','--id','style','--file','src/ink.ts','--reason','用于背景'])).code,0)
  assert.match(await readFile(path.join(cwd,'reference-usage.md'),'utf8'),/agent-declared-file-present/)
  assert.equal(await readFile(path.join(cwd,'binding.json'),'utf8'),'main-workflow')
  assert.notEqual((await run(cwd,api,['read','--kind','skill','--id','style','--out','../bad'])).code,0)
  assert.notEqual((await run(cwd,api,['use','--kind','skill','--id','never-read','--file','src/ink.ts','--reason','fake'])).code,0)
  // 禁止先写完文件，10 秒后再事后补刷 read + use
  const preWritten=path.join(cwd,'src/backfill.ts')
  await writeFile(preWritten,'export const crude = true;')
  const tenSecAgo=new Date(Date.now()-10_000)
  await utimes(preWritten,tenSecAgo,tenSecAgo)
  assert.equal((await run(cwd,api,['read','--kind','capability','--id','retro-style'])).code,0)
  const backfillUse=await run(cwd,api,['use','--kind','capability','--id','retro-style','--file','src/backfill.ts','--reason','事后补登'])
  assert.notEqual(backfillUse.code,0)
  assert.match(backfillUse.err,/不能先写完文件再事后补读补登/)
  assert.ok(requests.some(r=>r.includes('skill')))
 }finally{await new Promise(r=>server.close(r));await rm(cwd,{recursive:true,force:true})}
})
