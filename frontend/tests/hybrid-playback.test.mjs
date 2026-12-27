import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transform } from 'esbuild'
const source = await readFile('src/features/workbench/model/hybridPlayback.ts','utf8')
const { code } = await transform(source, { loader:'ts',format:'esm' })
const { HybridPlayback } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

function setup(t) {
  const sent = []
  let seconds = 1
  const port = { fps:24, frames:96, send:cmd => sent.push(cmd), setFrame:()=>{},
    clock:{getTime:()=>seconds, setTime:s=>{seconds=s}}, muted:false, repeat:false, loop:null }
  const media = {currentTime:0, readyState:4, paused:true, muted:false,
    pause(){this.paused=true}, async play(){this.paused=false} }
  const player = new HybridPlayback()
  player.update(port)
  t.after(()=>player.detach())
  return {player, port, media, sent}
}

test('代理未解码时不阻挡实时播放，解码就绪不抢走进行中的播放', t=>{
  const {player, media, sent} = setup(t)
  media.readyState=1
  player.attach(media)
  player.play()
  assert.equal(sent.at(-1).type,'play')
  media.readyState=4
  assert.ok(media.paused)
})
test('切换先互斥音源，暂停夹到末帧，过期落帧回执不能提前揭开实时层', t=>{
  const {player, media, sent} = setup(t)
  player.attach(media)
  player.play()
  assert.equal(media.currentTime,1)
  assert.ok(media.muted)
  player.receive({type:'proxy-paused',requestId:sent.at(-1).requestId})
  assert.ok(!media.muted)
  player.present()
  media.currentTime=3.91
  media.pause = function () { this.paused = true; this.currentTime = 3.999 }
  player.pause()
  assert.ok(media.paused && media.muted)
  const seek = sent.at(-1)
  assert.equal(seek.frame,95)
  assert.equal(player.snapshot().visible,true)
  player.receive({...seek,type:'frame-presented',requestId:seek.requestId-1})
  assert.equal(player.snapshot().visible,true)
  player.receive({...seek,type:'frame-presented'})
  assert.equal(player.snapshot().visible,false)
})
test('循环按右开边界回绕，拖动只定位代理，松手才回实时，取消后忽略晚到事件', t=>{
  const {player, media, sent, port} = setup(t)
  player.attach(media)
  player.update({...port,loop:{start:1,end:2}})
  player.play()
  media.currentTime=2
  player.tick()
  assert.equal(media.currentTime,1)
  player.scrub(2.75)
  assert.ok(media.paused)
  assert.equal(media.currentTime,2.75)
  assert.ok(!sent.some(c=>c.type==='seek'))
  player.endScrub()
  assert.equal(sent.at(-1).frame,66)
  player.detach()
  player.present()
  assert.ok(!player.snapshot().visible && media.paused)
})

test('回切超时上限 120ms，下一次播放忽略上一次回执和计时器', t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {player, media, sent} = setup(t)
  player.attach(media)
  player.play()
  player.pause()
  const seek=sent.at(-1)
  t.mock.timers.tick(119)
  assert.equal(player.snapshot().phase,'returning')
  player.play()
  player.receive({...seek,type:'frame-presented'})
  t.mock.timers.tick(1)
  assert.equal(player.snapshot().phase,'playing')
  player.pause()
  t.mock.timers.tick(120)
  assert.equal(player.snapshot().phase,'live')
  assert.ok(media.paused && media.muted)
})

test('播放中解码失败先停代理，再让实时播放器从同一帧继续出声', t=>{
  const {player, media, sent} = setup(t)
  player.attach(media)
  player.play()
  player.receive({type:'proxy-paused',requestId:sent.at(-1).requestId})
  media.currentTime=1.5
  player.tick()
  player.mediaError()
  assert.ok(media.muted && media.paused)
  assert.equal(player.snapshot().phase,'live')
  assert.deepEqual(sent.slice(-2),[{type:'seek',frame:36},{type:'play'}])
})

test('播放结束后重新定位，再播放应尊重新的时钟位置', t=>{
  const {player, media} = setup(t)
  player.attach(media)
  media.ended=true
  player.seek(1.5)
  player.play()
  assert.equal(media.currentTime,1.5)
})
