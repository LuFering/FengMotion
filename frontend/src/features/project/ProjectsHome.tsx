import { useEffect, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { MessageSquare01 } from '@untitledui/icons'
import type { ProjectSummary } from './model/projects'
import { studioHttpApi } from '@/api'
import { listCreationJobs, type CreationJob } from '@/features/creation/services/creationClient'
import { Button } from '@/shared/ui/button'
import './styles/projects-home.css'

type Snapshot={version:number|null;job:CreationJob|null;error:string;poster?:string;requestError?:string}
const status=(s:Snapshot|undefined)=>s?.job?.state==='running'||s?.job?.state==='accepted'||s?.job?.state==='cancelling'?'正在制作':s?.job?.state==='failed'||s?.job?.state==='interrupted'?'需要处理':s?.version?'可继续创作':'尚未制作'
export function ProjectsHome({projects,loading,error,onRefresh,onCreate,onOpen,onChat,embedded=false}:{projects:ProjectSummary[];loading:boolean;error:string|null;onRefresh:()=>void;onCreate:()=>Promise<unknown>;onOpen:(id:string,mode:'conversation'|'production')=>void;onChat:()=>void;embedded?:boolean}){
  const [q,setQ]=useState(''),[creating,setCreating]=useState(false),[failure,setFailure]=useState('')
  const [failedCovers,setFailedCovers]=useState<Set<string>>(new Set())
  const [states,setStates]=useState<Record<string,Snapshot>>({})
  const ids=projects.map(p=>p.id).join(',')
  useEffect(()=>{
    let alive=true
    let fetching=false
    let timer: ReturnType<typeof setTimeout> | null = null
    const scheduleNext = (hasRunning: boolean) => {
      if (timer) { clearTimeout(timer); timer = null }
      // 对标 T3 Code：全部项目空闲时零后台轮询，仅在至少 1 个项目处于运行态时维持 7 秒刷新
      if (!alive || !hasRunning || document.hidden) return
      timer = setTimeout(() => { timer = null; void read() }, 7000)
    }
    const read=async()=>{if(fetching||document.hidden)return;fetching=true;let hasRunning=false;try{const results=await Promise.all(projects.map(async p=>{
      try{const [scene,jobs]=await Promise.all([studioHttpApi().task.currentScene(p.id),listCreationJobs(p.id)]);const job=jobs.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).find(j=>j.state==='running'||j.state==='accepted'||j.state==='cancelling')??jobs[0]??null;if(job && (job.state==='running'||job.state==='accepted'||job.state==='cancelling'))hasRunning=true;return [p.id,{version:scene.initialized?scene.version:null,job,error:'',poster:scene.initialized?`${studioHttpApi().config.baseUrl}/projects/${encodeURIComponent(p.id)}/poster?version=${scene.version}`:undefined}] as const}
      catch(e){return [p.id,{version:null,job:null,error:e instanceof Error?e.message:'状态读取失败'}] as const}
    }));if(alive)setStates(Object.fromEntries(results))}finally{fetching=false;scheduleNext(hasRunning)}}
    void read()
    const visible=()=>{if(!document.hidden)void read(); else if(timer){clearTimeout(timer);timer=null}}
    document.addEventListener('visibilitychange',visible)
    return()=>{alive=false;if(timer)clearTimeout(timer);document.removeEventListener('visibilitychange',visible)}
  // IDs control the scope; titles update separately through props.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[ids])
  const filtered=projects.filter(p=>`${p.name} ${p.tagline}`.toLowerCase().includes(q.toLowerCase()))
  return <section className={`ph-page${embedded?' ph-page-embedded':''}`} aria-label="我的创作项目">
    <header><div><h1>{embedded?'全部项目':'我的创作'}</h1></div><div><Button variant="outline" onClick={onChat}><UiIcon icon={MessageSquare01} size="sm" />{embedded?'返回对话':'直接进入对话'}</Button><Button disabled={creating} onClick={()=>{setCreating(true);setFailure('');void onCreate().catch(e=>setFailure(e instanceof Error?e.message:'创建失败')).finally(()=>setCreating(false))}}><UiIcon icon={SemIcons.folder} size="sm" />{creating?'正在创建…':'新建项目'}</Button></div></header>
    <div className="ph-tools"><label><UiIcon icon={SemIcons.search} size="sm" /><input value={q} onChange={e=>setQ(e.target.value)} aria-label="搜索项目" placeholder="搜索项目"/></label><button type="button" onClick={onRefresh} aria-label="刷新项目"><UiIcon icon={SemIcons.refresh} size="md" /></button><span>{projects.length} 个项目</span></div>
    {(error||failure)&&<p role="alert">{error||failure}<button type="button" onClick={onRefresh}>重试读取</button></p>}
    {loading&&!projects.length?<div className="ph-grid" role="status" aria-label="正在读取项目">{/* 骨架沿用真实卡片的网格与尺寸，加载完不跳 */}{Array.from({length:6},(_,i)=><div key={i} className="ph-card ph-card-skel" aria-hidden="true"><span className="fm-skeleton-media ph-skel-cover"/><div className="ph-copy"><span className="fm-skeleton-line fm-skeleton-line-wide"/><span className="fm-skeleton-line"/></div></div>)}</div>:!filtered.length?<div className="ph-empty"><UiIcon icon={SemIcons.film} size="xl" /><h2>{q?'没有找到这个项目':'从你的第一个作品开始'}</h2>{q && <p>换个名称试试。</p>}</div>:<div className="ph-grid">{filtered.map(p=>{
      const s=states[p.id]
      return <article key={p.id} className="ph-card"><button className="ph-cover" type="button" onClick={()=>onOpen(p.id,s?.version?'production':'conversation')} aria-label={`打开项目：${p.name}`}>{(p.cover||s?.poster)&&!failedCovers.has(`${p.id}:${s?.version}`)?<img src={p.cover||s?.poster} alt="" loading="lazy" onError={()=>setFailedCovers(prev=>new Set([...prev,`${p.id}:${s?.version}`]))}/>:<UiIcon icon={SemIcons.film} size="xl" />}<span>{s?.error?'状态未确认':!s?'读取状态…':status(s)}</span></button><div className="ph-copy"><h2 title={p.name}>{p.name}</h2><p title={s?.job?.error??p.tagline}>{s?.job?.state==='failed'||s?.job?.state==='interrupted'?s.job.error||'上次制作未完成':p.tagline|| (s?.version?`当前工程 v${s.version}`:'写下需求，开始制作')}</p><div><time dateTime={p.updatedAt}>{new Date(p.updatedAt).toLocaleDateString('zh-CN')}</time><button type="button" onClick={()=>onOpen(p.id,s?.version?'production':'conversation')}>继续创作<UiIcon icon={SemIcons.forward} size="sm" /></button>{s?.version&&<button type="button" aria-label={`预览 ${p.name}`} onClick={()=>onOpen(p.id,'production')}><UiIcon icon={SemIcons.play} size="sm" /></button>}</div></div></article>
    })}</div>}
  </section>
}
