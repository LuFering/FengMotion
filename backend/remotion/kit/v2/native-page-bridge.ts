/**
 * 生成隔离 HTML 页面使用的 postMessage bridge。
 *
 * 这段小模板由平台注入，不包含任何第三方实现。项目原有 Canvas / DOM / React 页面保持原样，
 * 只需显式暴露 window.renderAt(tMs)，或由创作方显式选择 window.seek(tMs) 适配器。
 */
import {resolveNativeDriver, type NativePageDriver, type NativePageTimeUnit} from './native-driver-contract.ts'
export type {NativePageDriver, NativePageTimeUnit} from './native-driver-contract.ts'
export type NativePageHandler = 'renderAt' | 'seek'

export type NativePageBridgeOptions = {
  html: string
  sourceUrl: string
  channel: string
  handler?: NativePageHandler
  /** 页面 handler 的原生单位；Remotion 输入始终为毫秒。 */
  timeUnit?: NativePageTimeUnit
  driver?: NativePageDriver
  readyTimeoutMs: number
  assetOrigins?: string[]
  /** 可从项目 src/native/*.ts 传入的小型页面适配器源码；原样在隔离 iframe 中执行。 */
  adapterScript?: string
}

function escapedAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
}

function serialized(value: string): string {
  // Prevent a generated config string from terminating the injected inline script.
  return JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026')
}

function allowedOrigin(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`NativeFilm assetOrigins 需要完整的 http(s) origin：${value}`)
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin === 'null'
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`NativeFilm assetOrigins 只能写不带路径、账号或参数的 http(s) origin：${value}`)
  }
  return url.origin
}

/** 只允许读取该项目静态目录中的文件，拒绝真实 API、跨源地址、认证参数与路径越界。 */
export function nativeStaticUrl(sourceUrl: string, requestedUrl: string): string {
  const source = new URL(sourceUrl)
  const target = new URL(requestedUrl, source)
  const publicPrefix = source.pathname.slice(0, source.pathname.indexOf('/native/'))
  const prefixes = ['native', 'uploads', 'assets', 'fonts', 'analysis', 'captions', 'data', 'textures'].map((directory) => `${publicPrefix}/${directory}/`)
  if (!['http:', 'https:'].includes(target.protocol) || target.origin !== source.origin || target.username || target.password
      || target.search || target.hash || !prefixes.some((prefix) => target.pathname.startsWith(prefix))) {
    throw new Error(`NativeFilm 只允许读取项目静态资源，禁止 API 或跨源请求：${target.pathname}`)
  }
  return target.href
}

function bridgeScript(channel: string, driver: NativePageDriver, legacyReady: boolean, readyTimeoutMs: number): string {
  const config = `{channel:${serialized(channel)},handler:${serialized(driver.handler)},timeUnit:${serialized(driver.timeUnit)},readiness:${JSON.stringify(driver.readiness ?? null)},legacyReady:${legacyReady},readyTimeoutMs:${readyTimeoutMs}}`
  return `(()=>{
  const cfg=${config};
  const send=(type,detail={})=>{try{window.parent.postMessage({__fengmotionNativeFilm:1,channel:cfg.channel,type,...detail},'*')}catch{}};
  const describe=(error)=>error instanceof Error?error.message:String(error);
  const fetches=new Map();let fetchId=0;
  window.addEventListener('message',event=>{const data=event.data;if(event.source!==window.parent||!data||data.__fengmotionNativeFilm!==1||data.channel!==cfg.channel||data.type!=='fetch-static-result')return;const pending=fetches.get(data.requestId);if(!pending)return;fetches.delete(data.requestId);clearTimeout(pending.timeout);if(data.error)pending.reject(new Error(data.error));else pending.resolve(new Response(data.body,{status:data.status,statusText:data.statusText,headers:data.headers}))});
  window.fetch=(input,init={})=>new Promise((resolve,reject)=>{const url=new URL(typeof input==='string'||input instanceof URL?input:input.url,document.baseURI).href;const method=String(init.method||(input&&input.method)||'GET').toUpperCase();if(method!=='GET'&&method!=='HEAD'){reject(new Error('NativeFilm 只允许 GET/HEAD 静态读取'));return}const requestId='fetch-'+fetchId++;const timeout=setTimeout(()=>{fetches.delete(requestId);reject(new Error('NativeFilm 静态资源读取超时：'+url))},cfg.readyTimeoutMs);fetches.set(requestId,{resolve,reject,timeout});send('fetch-static',{requestId,url,method})});
  // Local images are cross-origin to an opaque sandbox. Request them with CORS before src
  // is assigned so original Canvas code can measure pixels without tainting its canvas.
  try{const prototype=HTMLImageElement.prototype;const src=Object.getOwnPropertyDescriptor(prototype,'src');if(src&&src.set)Object.defineProperty(prototype,'src',{...src,set(value){try{if(!this.hasAttribute('crossorigin')){const base=new URL(document.baseURI);const target=new URL(String(value),base);const prefix=base.pathname.slice(0,base.pathname.indexOf('/native/'));if(target.origin===base.origin&&['native','uploads','assets','fonts','analysis','captions','data','textures'].some(directory=>target.pathname.startsWith(prefix+'/'+directory+'/')))this.crossOrigin='anonymous'}}catch{}src.set.call(this,value)}})}catch{}
  const memoryStorage=()=>{const values=new Map();return{get length(){return values.size},key(index){return Array.from(values.keys())[index]??null},getItem(key){key=String(key);return values.has(key)?values.get(key):null},setItem(key,value){values.set(String(key),String(value))},removeItem(key){values.delete(String(key))},clear(){values.clear()}}};
  for(const name of ['localStorage','sessionStorage']){try{Object.defineProperty(window,name,{configurable:true,value:memoryStorage()})}catch{}}
  try{const media=window.HTMLMediaElement&&window.HTMLMediaElement.prototype;if(media){const muted=Object.getOwnPropertyDescriptor(media,'muted');const volume=Object.getOwnPropertyDescriptor(media,'volume');const silence=element=>{muted&&muted.set&&muted.set.call(element,true);volume&&volume.set&&volume.set.call(element,0)};const originalPlay=media.play;media.play=function(...args){silence(this);return originalPlay.apply(this,args)};Object.defineProperty(media,'muted',{configurable:true,get(){return true},set(){silence(this)}});Object.defineProperty(media,'volume',{configurable:true,get(){return 0},set(){silence(this)}});const silenceAll=()=>document.querySelectorAll('audio,video').forEach(silence);new MutationObserver(silenceAll).observe(document,{childList:true,subtree:true});silenceAll()}}catch{}
  try{const Audio=window.AudioContext||window.webkitAudioContext;if(Audio){const SilentAudio=new Proxy(Audio,{construct(target,args){const context=Reflect.construct(target,args);const gain=context.createGain();gain.gain.value=0;gain.connect(context.destination);try{Object.defineProperty(context,'destination',{configurable:true,value:gain})}catch{}return context}});window.AudioContext=SilentAudio;if(window.webkitAudioContext)window.webkitAudioContext=SilentAudio}}catch{}
  window.addEventListener('error',event=>{pageFailed=true;send('error',{requestId:null,message:event.message||'原生页面脚本出错',filename:event.filename||'',line:event.lineno||0,column:event.colno||0})});
  window.addEventListener('unhandledrejection',event=>{pageFailed=true;send('error',{requestId:null,message:'原生页面未处理的异步错误：'+describe(event.reason)})});
  // Traverse only own data properties, retain the owner as this, never evaluate code.
  const resolvePath=path=>{let owner=window;const parts=path.split('.');for(let i=0;i<parts.length;i++){if(owner===null||(typeof owner!=='object'&&typeof owner!=='function'))return{owner:null,value:undefined};const property=Object.getOwnPropertyDescriptor(owner,parts[i]);if(!property)return{owner:null,value:undefined};if(!('value' in property))throw Error('驱动路径不允许 getter：'+path);if(i===parts.length-1)return{owner,value:property.value};owner=property.value}};
  const resolveHandler=()=>resolvePath(cfg.handler);
  let pageReady=false;let pageFailed=false;
  const paint=latestOnly=>new Promise(resolve=>requestAnimationFrame(()=>latestOnly?resolve():requestAnimationFrame(resolve)));
  let running=false;let queue=[];let activeId=null;const cancelled=new Set();
  const pump=async()=>{
    if(running)return;running=true;
    try{while(queue.length){const target=queue.shift();const {requestId,tMs,latestOnly}=target;activeId=requestId;
      try{if(cancelled.has(requestId))continue;if(!Number.isFinite(tMs)||tMs<0)throw new Error('seek 时间必须是非负毫秒数');const renderAt=resolveHandler();
        if(typeof renderAt.value!=='function')throw new Error('原生页面没有 window.'+cfg.handler+'(t)；请按技能适配后再渲染');
        await renderAt.value.call(renderAt.owner,cfg.timeUnit==='seconds'?tMs/1000:tMs);
        if(cancelled.has(requestId))continue;
        await paint(latestOnly);
        if(!cancelled.has(requestId))send('seek-complete',{requestId,tMs});
      }catch(error){if(!cancelled.has(requestId))send('error',{requestId,message:'原生页面 seek('+tMs+'ms) 失败：'+describe(error)})}finally{cancelled.delete(requestId);activeId=null}
    }}finally{running=false}
  };
  window.addEventListener('message',event=>{
    const data=event.data;if(event.source!==window.parent||!data||data.__fengmotionNativeFilm!==1||data.channel!==cfg.channel)return;
    if(data.type==='cancel-seek'){queue=queue.filter(target=>target.requestId!==data.requestId);if(activeId===data.requestId)cancelled.add(data.requestId);return}
    if(data.type!=='seek')return;
    if(!pageReady||pageFailed){send('error',{requestId:data.requestId,message:'原生页面 readiness 尚未完成或已失败'});return}
    if(data.latestOnly){for(const old of queue)send('seek-skipped',{requestId:old.requestId});queue=[]}
    queue.push({requestId:data.requestId,tMs:data.tMs,latestOnly:Boolean(data.latestOnly)});void pump();
  });
  const waitForHandler=async()=>{
    const deadline=performance.now()+cfg.readyTimeoutMs;
    const bounded=async(promise,label)=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' 超时')),Math.max(0,deadline-performance.now()))})])}finally{clearTimeout(timer)}};
    const waitPath=async(path,label)=>{while(performance.now()<deadline){const resolved=resolvePath(path);if(resolved.value!==undefined)return resolved;await new Promise(resolve=>setTimeout(resolve,25))}throw Error('原生页面没有 window.'+path+'；'+label+' 超时')};
    try{
      if(cfg.readiness){const ready=await waitPath(cfg.readiness.path,'readiness');if(cfg.readiness.type==='function'){if(typeof ready.value!=='function')throw Error('readiness function 路径不是函数：'+cfg.readiness.path);await bounded(Promise.resolve().then(()=>ready.value.call(ready.owner)),'readiness '+cfg.readiness.path)}else{if(!ready.value||typeof ready.value.then!=='function')throw Error('readiness promise 路径不是 Promise：'+cfg.readiness.path);await bounded(ready.value,'readiness '+cfg.readiness.path)}}
      const handler=await waitPath(cfg.handler,'handler');if(typeof handler.value!=='function')throw Error('handler 路径不是函数：'+cfg.handler);
      if(cfg.legacyReady){for(const name of ['ready','sceneReady','__filmReady','fengmotionNativeReady'])if(window[name]&&typeof window[name].then==='function')await bounded(window[name],'readiness '+name)}
      if(window.__fengmotionNativeAdapterPromise)await bounded(window.__fengmotionNativeAdapterPromise,'adapter readiness');
      if(document.fonts&&document.fonts.ready)await bounded(document.fonts.ready,'fonts readiness');
      await bounded(Promise.all(Array.from(document.images).map(image=>typeof image.decode==='function'?image.decode():Promise.resolve())),'images readiness');
      const timeline=typeof window.fengmotionTimeline==='function'?await bounded(Promise.resolve().then(()=>window.fengmotionTimeline()),'timeline readiness'):window.fengmotionTimeline;
      if(timeline&&JSON.stringify(timeline).length>262144)throw Error('原生轨道元数据超过256KiB');
      if(pageFailed)return;pageReady=true;send('ready',{timeline:timeline??null});
    }catch(error){pageFailed=true;send('error',{requestId:null,message:'原生页面 readiness 失败：'+describe(error)})}
  };
  const start=()=>{void waitForHandler()};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})()`
}

/**
 * 将原生页面封装为 srcDoc：保留页面正文，只插入 CSP、相对路径 base 与控制桥。
 * connect-src 只放行项目 public 静态路径前缀；额外 origin 只允许静态资源，不会开放 API fetch/XHR/WebSocket。
 */
export function buildNativePageDocument(options: NativePageBridgeOptions): string {
  const {sourceUrl, channel, readyTimeoutMs} = options
  let {html} = options
  const driver = resolveNativeDriver(options)
  if (!Number.isFinite(readyTimeoutMs) || readyTimeoutMs < 100) throw new Error('NativeFilm readyTimeoutMs 必须是至少 100ms 的有限数字')
  const source = new URL(sourceUrl)
  if (!['http:', 'https:'].includes(source.protocol)) throw new Error('NativeFilm 页面必须来自本地 http(s) staticFile 路径')
  if (!source.pathname.includes('/native/')) throw new Error('NativeFilm 页面必须位于 public/native/')
  const publicPrefix = source.pathname.slice(0, source.pathname.indexOf('/native/'))
  const localSources = ['native', 'uploads', 'assets', 'fonts', 'analysis', 'captions', 'data', 'textures'].map((directory) => `${source.origin}${publicPrefix}/${directory}/`)
  const origins = [...new Set((options.assetOrigins ?? []).map(allowedOrigin))]
  if (origins.includes(source.origin)) throw new Error('NativeFilm assetOrigins 不能开放页面自身的整个 origin；本地资源请放 public/native/ 或 public/uploads/')
  const sources = [...localSources, ...origins].join(' ')
  const policy = [
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' data: blob: ${sources}`,
    `style-src 'unsafe-inline' data: ${sources}`,
    `img-src data: blob: ${sources}`,
    `font-src data: blob: ${sources}`,
    `media-src data: blob: ${sources}`,
    `connect-src ${localSources.join(' ')}`,
    "frame-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    `base-uri ${source.origin}`,
    `worker-src data: blob: ${sources}`,
  ].join('; ')
  const prefix = `<meta http-equiv="Content-Security-Policy" content="${escapedAttribute(policy)}"><base href="${escapedAttribute(new URL('.', source).href)}"><script data-fengmotion-native-bridge>${bridgeScript(channel, driver, options.driver === undefined, readyTimeoutMs)}</script>`
  if (options.adapterScript?.trim()) {
    // Put project source after the native page's own inline/deferred scripts, before DOMContentLoaded.
    const adapter = options.adapterScript.replace(/<\/script/gi, '<\\/script')
    const adapterTag = `<script data-fengmotion-native-adapter>${adapter}</script>`
    html = /<\/body\s*>/i.test(html)
      ? html.replace(/<\/body\s*>/i, (body) => `${adapterTag}${body}`)
      : `${html}${adapterTag}`
  }
  const injected = /<head\b[^>]*>/i.test(html)
    ? html.replace(/<head\b[^>]*>/i, (head) => `${head}${prefix}`)
    : /<html\b[^>]*>/i.test(html)
      ? html.replace(/<html\b[^>]*>/i, (root) => `${root}<head>${prefix}</head>`)
      : /<body\b/i.test(html)
        ? html.replace(/<body\b/i, `<head>${prefix}</head><body`)
        : `<!doctype html><html><head>${prefix}</head><body>${html}</body></html>`
  return injected
}
