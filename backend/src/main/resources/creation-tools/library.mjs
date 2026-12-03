import {appendFile, lstat, mkdir, readFile, realpath, stat, writeFile} from 'node:fs/promises'
import path from 'node:path'
import {createHash} from 'node:crypto'

// Only talks to the current local backend. Never executes fetched source or changes the selected workflow.
const args=process.argv.slice(2), command=args.shift()
const value=(flag)=>{const at=args.indexOf(flag);return at<0?null:args[at+1]}
const root=process.cwd()
const one=value=>String(value??'').replace(/[\r\n]/g,' ')
async function log(file,entry){const target=path.join(root,file);if((await lstat(target).catch(()=>null))?.isSymbolicLink())throw Error('记录文件不能是符号链接');await appendFile(target,`\n${JSON.stringify({at:new Date().toISOString(),...entry})}\n`)}
async function get(route,query){
  const base=new URL(process.env.FENGMOTION_API_URL||'')
  if(base.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(base.hostname)||base.username||base.password)throw Error('当前本机后端地址不可用')
  const url=new URL(base.href.replace(/\/$/,'')+route)
  for(const [key,val] of Object.entries(query))if(val!==null&&val!==undefined)url.searchParams.set(key,String(val))
  const response=await fetch(url,{signal:AbortSignal.timeout(35000),redirect:'error'})
  const result=await response.json()
  if(!response.ok)throw Error(result.error?.message||result.message||`HTTP ${response.status}`)
  return result
}
async function localFile(relative){
  if(!relative||path.isAbsolute(relative)||relative.split(/[\\/]/).some(p=>p==='..'||p==='.'))throw Error('输出路径必须位于当前项目')
  const file=path.resolve(root,relative)
  if(!file.startsWith(root+path.sep))throw Error('输出路径越界')
  await mkdir(path.dirname(file),{recursive:true})
  const parent=await realpath(path.dirname(file)),base=await realpath(root)
  if(parent!==base&&!parent.startsWith(base+path.sep))throw Error('输出目录越界')
  return file
}
try {
  if(command==='search'){
    const q=value('--query');if(!q?.trim())throw Error('请用 --query 填写想找的组件、动画或风格')
    const result=await get('/retrieval/search',{q,kinds:value('--kinds')||'technique,capability,skill',limit:value('--limit')||8})
    await log('retrieval-agent-log.md',{action:'search',query:q,status:result.status,hits:result.hits?.map(h=>({kind:h.kind,id:h.id,chunk:h.chunk}))||[]})
    console.log(JSON.stringify(result))
  }else if(command==='read'){
    const kind=value('--kind'),id=value('--id');if(!kind||!id)throw Error('请提供 --kind 与 --id')
    const result=await get('/retrieval/source',{kind,id,path:value('--path'),offset:value('--offset')||0})
    if(typeof result.content!=='string'||!result.path)throw Error('接口未返回原文，不能把清单当作已读取')
    const out=value('--out');if(out){
      if(result.nextOffset!==null&&result.nextOffset!==undefined)throw Error('文件尚未读完；请先分页阅读，不能把不完整源码写成完整文件')
      const file=await localFile(out)
      await writeFile(file,result.content,{flag:'wx'})
    }
    await log('retrieval-agent-log.md',{action:'read',kind,id,sourceVersion:result.sourceVersion,path:result.path,nextOffset:result.nextOffset,out:out||null})
    console.log(JSON.stringify(result))
  }else if(command==='use'){
    const kind=value('--kind'),id=value('--id'),file=value('--file'),reason=value('--reason')
    if(!kind||!id||!file||!reason)throw Error('采用记录需要 --kind --id --file --reason')
    const prior=await readFile(path.join(root,'retrieval-agent-log.md'),'utf8').catch(()=>'')
    const reads=prior.split('\n').filter(Boolean).map(s=>{try{return JSON.parse(s)}catch{return null}}).filter(r=>r?.action==='read'&&r.kind===kind&&r.id===id)
    const read=reads.at(-1)
    if(!read)throw Error('请先读取真实条目，再记录采用')
    const target=await localFile(file),real=await realpath(target)
    const fileStat=await stat(real)
    if(!real.startsWith(await realpath(root)+path.sep)||!fileStat.isFile())throw Error('采用位置不是项目内文件')
    // 禁止先写完文件、事后补刷 read + use 应付登记（允许 2 秒内由 read --out 同拍写出的文件）
    const earliestReadMs=Math.min(...reads.map(r=>Date.parse(r.at)).filter(Number.isFinite))
    if(Number.isFinite(earliestReadMs)&&earliestReadMs>fileStat.mtimeMs+2000){
      throw Error('不能先写完文件再事后补读补登：目标文件修改时间早于首次读取该库条目的时间，请按已读配方真实修改文件后再登记采用')
    }
    const sha256=createHash('sha256').update(await readFile(real)).digest('hex')
    const entry={action:'use',kind,id,sourceVersion:read.sourceVersion,file,sha256,reason:one(reason),verification:'agent-declared-file-present'}
    await log('reference-usage.md',entry)
    console.log(JSON.stringify({...entry,note:'已记录来源和实际文件；是否恰当运用仍需审片，不等于效果通过'}))
  }else throw Error('用法：library.mjs search --query 内容 | read --kind 类型 --id 标识 [--path 文件] [--offset 字符偏移] [--out 项目内新文件] | use --kind 类型 --id 标识 --file 工程文件 --reason 用途')
}catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1}
