import assert from 'node:assert/strict'
import {after, before, test} from 'node:test'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

let server, buildSourceSkillDefinition, workflowService, executeWorkflow, cache
const storage = new Map()
globalThis.localStorage = {getItem: key => storage.get(key) ?? null, setItem: (key,value) => storage.set(key,String(value)), removeItem:key=>storage.delete(key)}
before(async()=>{
  cache=mkdtempSync(join(tmpdir(),'fm-step-definition-'))
  server=await createServer({root:fileURLToPath(new URL('..',import.meta.url)),cacheDir:cache,server:{middlewareMode:true},appType:'custom',logLevel:'silent'})
  ;({buildSourceSkillDefinition}=await server.ssrLoadModule('/src/features/workflow/model/sourceSkillDefinition.ts'))
  ;({workflowService}=await server.ssrLoadModule('/src/features/workflow/services/workflow/store.ts'))
  ;({executeWorkflow}=await server.ssrLoadModule('/src/features/workflow/services/workflowExecution.ts'))
})
after(async()=>{await server?.close();if(cache)rmSync(cache,{recursive:true,force:true})})
const description=(name,count)=>({skillId:'12345678-1234-4123-8123-123456789abc.0123456789ab',revision:4,status:'checked',executionReady:true,source:{packageId:'12345678-1234-4123-8123-123456789abc',commitSha:'a'.repeat(40),skillPath:'workflows/film/SKILL.md'},spec:{purpose:'video',steps:Array.from({length:count},(_,index)=>({id:`step-${index}`,title:`${name} 第${index+1}步`,instruction:`原文做法${index}`,sourceRef:`workflows/film/SKILL.md#L${index+1}`,checkpoint:index%2===0,outputs:[`public/${index}.png`]}))}})
test('source-defined counts, identities and order remain distinct without repository-name rules',()=>{
  for(const [name,count] of [['音乐',10],['解读',11],['宣传',15],['陌生流程',7]]){
    const source=description(name,count),before=JSON.stringify(source),graph=buildSourceSkillDefinition(source)
    assert.equal(graph.nodes.length,count);assert.equal(graph.edges.length,count-1)
    assert.ok(graph.nodes.every(n=>n.type==='skill-step'))
    graph.nodes.forEach((node,index)=>{assert.equal(node.params.stepId,source.spec.steps[index].id);assert.equal(node.params.title,source.spec.steps[index].title);assert.equal(node.params.sourceRef,source.spec.steps[index].sourceRef)})
    assert.equal(JSON.stringify(source),before)
  }
})
test('layout changes only geometry, never step ordering or instructions',()=>{
  const source=description('任意',5),graph=buildSourceSkillDefinition(source,{'step-0':{x:993,y:552},'step-1':{x:NaN,y:2}})
  assert.deepEqual(graph.nodes[0].position,{x:993,y:552});assert.ok(Number.isFinite(graph.nodes[1].position.x))
  assert.equal(graph.edges[0].source,'skill-step:step-0');assert.equal(graph.edges[0].target,'skill-step:step-1')
  assert.throws(()=>buildSourceSkillDefinition({...source,revision:0}))
  assert.throws(()=>buildSourceSkillDefinition({...source,spec:{...source.spec,purpose:'helper'}}))
})
test('direct import saves real steps, pinned revision and retained history; source mismatch rejects',()=>{
  const integration=description('陌生流程',7),skill={id:integration.skillId,enabled:true,name:'陌生流程',source:'new-owner/new-repo',description:'原始做法',...integration.source}
  const wf=workflowService.createFromSourceSkill(skill,undefined,{integration})
  assert.equal(wf.sourceGraphMode,'steps-v1');assert.equal(wf.sourceIntegrationRevision,4);assert.equal(wf.nodes.length,7)
  const saved=workflowService.saveWorkflow(wf.id,{nodes:wf.nodes,edges:wf.edges,sourceStepPositions:{'step-0':{x:800,y:80}}})
  assert.equal(saved.revision,wf.revision+1);assert.equal(saved.sourceIntegrationRevision,4);assert.deepEqual(saved.nodes,wf.nodes)
  const versions=JSON.parse(storage.get('fm-workflow-versions-v1'))
  assert.ok(versions.some(v=>v.id===`${wf.id}@1`));assert.ok(versions.some(v=>v.id===`${wf.id}@2`))
  assert.throws(()=>workflowService.createFromSourceSkill({...skill,commitSha:'b'.repeat(40)},undefined,{integration}))
})
test('source steps cannot accidentally execute as repeated generic creation jobs',async()=>{
  const graph=buildSourceSkillDefinition(description('任意',5));let calls=0
  const result=await executeWorkflow(graph,{resourceReferences:()=>[],create:async()=>{calls++;return{}},saveIO:async()=>{},onStatus(){},cancelled:()=>false})
  assert.equal(result.status,'failed');assert.match(result.error,/步骤画布/);assert.equal(calls,0)
})
