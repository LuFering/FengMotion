import assert from 'node:assert/strict'
import {before,after,test} from 'node:test'
import {createServer} from 'vite'
import {fileURLToPath} from 'node:url'
let server,store
const saved=new Map()
before(async()=>{globalThis.sessionStorage={getItem:k=>saved.get(k)??null,setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)};server=await createServer({root:fileURLToPath(new URL('..',import.meta.url)),server:{middlewareMode:true},appType:'custom',logLevel:'silent'});store=await server.ssrLoadModule('/src/features/home/model/homeDraft.ts')})
after(async()=>{delete globalThis.sessionStorage;await server?.close()})
test('首页离开返回保持File和用途；只有明确清理才清空',()=>{
 const file=new File(['image'],'logo.png',{type:'image/png'})
 const draft={text:'产品宣传',workdirPath:'project-a',attachments:[{file,purpose:'reference',name:file.name}]}
 store.writeHomeDraft(draft)
 const restored=store.readHomeDraft()
 assert.equal(restored.text,'产品宣传');assert.equal(restored.workdirPath,'project-a');assert.equal(restored.attachments[0].file,file);assert.equal(restored.attachments[0].purpose,'reference')
 assert.equal(JSON.parse(saved.get('fengmotion:home-draft')).attachments,undefined,'File不能冒充持久化')
 store.clearHomeDraft();assert.deepEqual(store.readHomeDraft(),{text:'',attachments:[],workdirPath:null})
})
test('本机存储不可用仍保留本页的完整草稿',()=>{
 const write=sessionStorage.setItem;sessionStorage.setItem=()=>{throw Error('不可用')}
 store.writeHomeDraft({text:'不能丢',attachments:[],workdirPath:null})
 assert.equal(store.readHomeDraft().text,'不能丢');sessionStorage.setItem=write;store.clearHomeDraft()
})
