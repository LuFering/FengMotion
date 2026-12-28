import { cleanTrackText as clipText, qualifiedName } from './clip-path.mjs'
import { CANVAS_CLEAR_GUARD_SNIPPET } from './canvas-clear-guard.mjs'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'

// 仅在出片前检查时注入。按真实浏览器排版测量字幕，跨嵌套 span 的字也可合并。
function measureCaptions(cues, frame, fps, width, height) {
  const clean = text => text.replace(/\s/g, '')
  const active = new Map()
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]
    if (frame * 1000 >= cue.startMs * fps && frame * 1000 < cue.endMs * fps) {
      const key = clean(cue.text)
      if (key) active.set(key, active.has(key) ? -1 : i)
    }
  }
  const matched = new Set(), outside = new Set()
  if (active.size) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!clean(text.data)) continue
      for (let el = text.parentElement; el && el !== document.body; el = el.parentElement) {
        const id = active.get(clean(el.textContent))
        if (id === undefined || id < 0) continue
        if (matched.has(id)) break
        if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) break
        range.selectNodeContents(el)
        for (const box of range.getClientRects()) {
          if (!box.width || !box.height) continue
          matched.add(id)
          if (box.left < -0.5 || box.top < -0.5 || box.right > width + 0.5 || box.bottom > height + 0.5) outside.add(id)
        }
        break
      }
    }
  }
  return { matched: [...matched], outside: [...outside], expected: active.size }
}

export async function timelineAdapter(workDir, nodeModules, prefix, captions) {
  const real = path.join(nodeModules, 'remotion/dist/esm/index.mjs')
  const file = path.join(workDir, '.fengmotion-timeline.mjs')
  await writeFile(file, `
${CANVAS_CLEAR_GUARD_SNIPPET}
import React from 'react';
import * as Real from ${JSON.stringify(real)};
export * from ${JSON.stringify(real)};
const {Internals, useCurrentFrame} = Real;
if (!Internals.SequenceRegistrationContext || !Internals.SequenceManager || !Internals.RenderAssetManager) {
  throw new Error('当前 Remotion 运行时不支持轨道采集，请更新桌面渲染运行时');
}
${captions ? 'const measureCaptions = ' + measureCaptions.toString() + '; const captionRows = ' + JSON.stringify(captions) + ';' : ''}
const wrappers = new WeakMap();
function mediaName(src) {
  try {
    const pathname = new URL(src, window.location.href).pathname;
    const segment = pathname.split('/').filter(Boolean).at(-1);
    if (segment) return decodeURIComponent(segment).slice(0, 80);
  } catch {}
  return '音频';
}
function rowsOf(registry, audioByFrame, frame, durationInFrames) {
  const sequences = [...registry.values()].map(sequence => ({
    id: sequence.id, parent: sequence.parent,
    name: sequence.displayName || sequence.singleChildComponent?.displayName || sequence.singleChildComponent?.name,
    type: sequence.type, from: sequence.from, duration: sequence.duration, trimBefore: sequence.trimBefore || 0,
    show: sequence.showInTimeline !== false, fmDeclaredDuration: sequence.fmDeclaredDuration,
    fmNativeTrack: sequence.fmNativeTrack, fmNativeKind: sequence.fmNativeKind,
  }));
  const audio = [...(audioByFrame.get(frame)?.values() || [])]
    .sort((left, right) => left.id.localeCompare(right.id))
    .map(asset => {
      const from = 0;
      return {
        id: 'render-audio-' + asset.id, parent: null, name: mediaName(asset.src), type: 'audio',
        // 循环播放时挂载 ID 会变。只采集源的确定性标识，避免逐帧写入 URL 或内嵌音频。
        audioSource: Real.random(asset.src),
        from, duration: Math.max(1, durationInFrames - from), trimBefore: 0, show: true,
      };
    });
  return [...sequences, ...audio];
}
function wrap(Component) {
  if (wrappers.has(Component)) return wrappers.get(Component);
  function TimelineCapture(props) {
    const frame = useCurrentFrame();
    const {durationInFrames} = Real.useVideoConfig();
    const renderAssets = React.useContext(Internals.RenderAssetManager);
    const registry = React.useRef(new Map());
    const audioByFrame = React.useRef(new Map());
    const [revision, setRevision] = React.useState(0);
    /* 只在「采集用到的字段」真的变化时才重渲染。
       <Img> 等媒体组件每次渲染都会先注销再注册自己；若每次注册都 setState，
       就成了「setState → 重渲染 → 再注册」的死循环（React #185，Img + staticFile 必现）。
       注册/注销只改 registry，同一轮里的多次变动合并到一个微任务里比较签名。 */
    const signature = React.useRef('[]');
    const pending = React.useRef(false);
    const currentFrame = React.useRef(frame);
    currentFrame.current = frame;
    const schedule = React.useCallback(() => {
      if (pending.current) return;
      pending.current = true;
      queueMicrotask(() => {
        pending.current = false;
        const next = JSON.stringify([currentFrame.current, rowsOf(registry.current, audioByFrame.current, currentFrame.current, durationInFrames)]);
        if (next !== signature.current) {
          signature.current = next;
          setRevision(revision => revision + 1);
        }
      });
    }, [durationInFrames]);
    const manager = React.useMemo(() => ({
      sequences: [],
      registerSequence: (sequence) => { registry.current.set(sequence.id, sequence); schedule(); },
      unregisterSequence: (id) => { if (registry.current.delete(id)) schedule(); },
    }), [schedule]);
    const registerRenderAsset = React.useCallback(asset => {
      renderAssets.registerRenderAsset(asset);
      if (asset?.type !== 'audio' || !Number.isInteger(asset.frame) || !Number.isFinite(asset.mediaFrame)
        || typeof asset.src !== 'string' || !asset.src) return;
      let assetsAtFrame = audioByFrame.current.get(asset.frame);
      if (!assetsAtFrame) {
        assetsAtFrame = new Map();
        audioByFrame.current.set(asset.frame, assetsAtFrame);
      }
      const previous = assetsAtFrame.get(asset.id);
      if (previous?.src === asset.src && previous?.mediaFrame === asset.mediaFrame) return;
      assetsAtFrame.set(asset.id, asset);
      schedule();
    }, [renderAssets.registerRenderAsset, schedule]);
    const unregisterRenderAsset = renderAssets.unregisterRenderAsset;
    const captureRenderAssets = React.useMemo(() => ({
      ...renderAssets,
      registerRenderAsset,
      unregisterRenderAsset,
    }), [renderAssets, registerRenderAsset, unregisterRenderAsset]);
    React.useLayoutEffect(() => {
      const rows = rowsOf(registry.current, audioByFrame.current, frame, durationInFrames);
      const filename = ${JSON.stringify(prefix)} + frame + '.json';
      registerRenderAsset({type: 'artifact', contentType: 'text', id: filename, filename,
        frame, content: JSON.stringify(rows), downloadBehavior: null});
      return () => unregisterRenderAsset(filename);
    }, [frame, revision, durationInFrames, registerRenderAsset, unregisterRenderAsset]);
    ${captions ? `
    const {width, height, fps} = Real.useVideoConfig();
    React.useLayoutEffect(() => {
      const handle = Real.delayRender('审片字幕边界');
      const filename = 'fm-caption-' + frame + '.json';
      let alive = true;
      const capture = () => {
        if (!alive) return;
        const data = measureCaptions(captionRows, frame, fps, width, height);
        registerRenderAsset({type: 'artifact', contentType: 'text', id: filename, filename,
          frame, content: JSON.stringify(data), downloadBehavior: null});
      };
      const observer = new MutationObserver(capture);
      observer.observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true});
      document.fonts.ready.then(() => {
        if (!alive) return;
        try { capture(); } finally { Real.continueRender(handle); }
      });
      return () => {
        alive = false;
        observer.disconnect();
        unregisterRenderAsset(filename);
        Real.continueRender(handle);
      };
    }, [frame, registerRenderAsset, unregisterRenderAsset]);
    ` : ''}
    return React.createElement(Internals.SequenceRegistrationContext.Provider, {value: true},
      React.createElement(Internals.SequenceManager.Provider, {value: manager},
        React.createElement(Internals.RenderAssetManager.Provider, {value: captureRenderAssets}, React.createElement(Component, props))));
  }
  wrappers.set(Component, TimelineCapture);
  return TimelineCapture;
}
export function Composition(props) {
  const {component, lazyComponent} = props;
  const loader = React.useMemo(() => lazyComponent && (async () => {
    const module = await lazyComponent();
    return {...module, default: wrap(module.default)};
  }), [lazyComponent]);
  return React.createElement(Real.Composition, component ? {...props, component: wrap(component)}
    : lazyComponent ? {...props, lazyComponent: loader} : props);
}
`)
  return file
}

export function createTimelineCollector() {
  const frames = new Map()
  const measurements = new Map()
  /* 固定前缀：前缀会写进打包产物，随机值会让每次打包内容都不同，打包缓存无法命中。
     前缀只用于把轨道数据和工程自己的 artifact 分开；工程伪造同名 artifact
     只影响它自己的轨道清单，且仍要通过 manifestFromFrames 的校验。 */
  const prefix = 'fengmotion-timeline-v1-'
  return {
    prefix,
    onArtifact({ filename, frame, content }) {
      if (filename === `fm-caption-${frame}.json` && Number.isInteger(frame) && typeof content === 'string') {
        try { measurements.set(frame, JSON.parse(content)) } catch { /* 未采集的帧记入覆盖缺口 */ }
      }
      if (!filename.startsWith(prefix)) return
      if (!Number.isInteger(frame) || filename !== `${prefix}${frame}.json` || typeof content !== 'string') return
      try {
        const rows = JSON.parse(content)
        if (Array.isArray(rows)) frames.set(frame, rows)
      } catch {
      }
    },
    bounds({durationInFrames}, count) {
      const spans = [], last = new Map()
      let measured = 0, incomplete = 0
      for (let frame = 0; frame < durationInFrames; frame++) {
        const row = measurements.get(frame)
        if (!Array.isArray(row?.matched) || !Array.isArray(row.outside)) continue
        measured++
        if (row.expected > row.matched.length) incomplete++
        for (const id of new Set(row.outside)) {
          if (!Number.isInteger(id) || id < 0 || id >= count || !row.matched.includes(id)) continue
          const previous = last.get(id)
          if (previous?.end === frame) previous.end++
          else if (spans.length < 20) {
            const span = {id, start: frame, end: frame + 1}
            spans.push(span)
            last.set(id, span)
          }
        }
      }
      return { measured, incomplete, spans }
    },
    manifest(composition) {
      try {
        return manifestFromFrames(frames, composition)
      } catch (error) {
        process.stderr.write(`timeline fallback: ${error.message}\n`)
        return fallbackManifest(composition, 'limited')
      }
    },
  }
}

function fallbackManifest({ durationInFrames, fps, id }, detail = 'unavailable') {
  return {schemaVersion: 2, fps, durationSeconds: durationInFrames / fps, origin: 'render-runtime', detail,
    tracks: [{id: 'composition', name: '成片', clips: [
      {id: 'composition', name: id || '成片', kind: 'video', start: 0, duration: durationInFrames / fps},
    ]}]}
}

export function manifestFromFrames(frames, { durationInFrames, fps, id }) {
  if (!Number.isInteger(durationInFrames) || durationInFrames < 1 || !Number.isFinite(fps) || fps <= 0) {
    throw new Error('视频时长或帧率无效，无法生成轨道')
  }
  const objects = new Map()
  const structuralNames = new Set(['<AbsoluteFill>', '<Loop>', '<Series>', '<TransitionSeries>', '<Freeze>'])
  for (let frame = 0; frame < durationInFrames; frame++) {
    const rows = frames.get(frame)
    if (!rows) throw new Error(`轨道采集不完整：缺少第 ${frame} 帧`)
    const visibleRows = rows.filter(row => row && row.id && !structuralNames.has(row.name))
    const byId = new Map(rows.map(row => [row.id, row]))
    const duplicates = new Map()
    function position(row, visited = new Set()) {
      if (visited.has(row.id)) throw new Error('轨道父子关系存在循环')
      visited.add(row.id)
      const parent = row.parent ? byId.get(row.parent) : null
      if (row.parent && !parent) return null
      const parentPosition = parent ? position(parent, visited) : {offset: 0, start: 0, end: durationInFrames, key: '', ancestors: [], depth: -1}
      if (!parentPosition) return null
      // Sequence 的 trimBefore 只改变内部时钟。显示窗口仍从父时钟上的 from 开始。
      const from = parentPosition.offset + row.from
      const offset = from - (row.trimBefore || 0)
      const start = Math.max(parentPosition.start, from)
      const duration = row.fmDeclaredDuration === null ? Infinity : row.fmDeclaredDuration ?? row.duration
      const end = Math.min(parentPosition.end, from + duration)
      const parentName = parent?.show && !structuralNames.has(parent.name) && clipText(parent.name, 80, '')
      const ancestors = parentName ? [...parentPosition.ancestors, parentName] : parentPosition.ancestors
      const identity = [row.name, row.type, row.from, duration, row.trimBefore, row.fmNativeTrack?.id, row.fmNativeKind]
      if (row.type === 'audio' && row.audioSource != null) identity.push(row.audioSource)
      return { offset, start, end, ancestors, depth: parentPosition.depth + (row.show && !structuralNames.has(row.name) ? 1 : 0),
        key: parentPosition.key + JSON.stringify(identity) }
    }
    for (const row of visibleRows) {
      const placement = position(row)
      if (!placement || !row.show || frame < placement.start || frame >= placement.end) continue
      const ordinal = duplicates.get(placement.key) || 0
      duplicates.set(placement.key, ordinal + 1)
      const key = placement.key + ':' + ordinal
      const kind = ['shape', 'text', 'audio', 'video', 'image'].includes(row.fmNativeKind) ? row.fmNativeKind
        : ['audio', 'video', 'image'].includes(row.type) ? row.type : 'shape'
      let entry = objects.get(key)
      if (!entry) {
        entry = {name: clipText(row.name, 80, '序列'), ancestors: placement.ancestors,
          kind, depth: placement.depth, nativeTrack: row.fmNativeTrack, ranges: []}
        objects.set(key, entry)
      }
      const last = entry.ranges.at(-1)
      if (last?.end === frame) last.end++
      else entry.ranges.push({start: frame, end: frame + 1})
    }
  }
  const clips = [...objects.entries()].flatMap(([key, value]) => value.ranges.map((range, index) => ({
    id: createHash('sha256').update(key + ':' + index).digest('hex').slice(0, 20),
    name: value.name, kind: value.kind, start: range.start / fps, duration: (range.end - range.start) / fps,
    group: value.nativeTrack ? `native:${value.nativeTrack.id}` : value.kind === 'shape' ? `场景层 ${value.depth + 1}` : {audio: '音频', video: '视频', image: '图片', text: '文字'}[value.kind],
    trackName: value.nativeTrack?.name, ancestors: value.ancestors,
  }))).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))
  const tracks = []
  if (clips.length > 400) throw new Error('轨道数量超出支持范围（最多 60 条轨道、400 个片段）')
  for (const entry of clips) {
    const {group, trackName, ancestors, ...clip} = entry
    clip.name = qualifiedName(entry, clips)
    let track = tracks.find(t => t.group === group && (t.clips.at(-1)?.start + t.clips.at(-1)?.duration || 0) <= clip.start + 0.00001)
    if (!track) {
      track = {id: `track-${tracks.length + 1}`, name: clipText(trackName, 60, group), group, clips: []}
      tracks.push(track)
    }
    track.clips.push(clip)
  }
  if (tracks.length > 60) throw new Error('轨道数量超出支持范围（最多 60 条轨道、400 个片段）')
  // 并行的同层 Sequence 复用场景层编号时，单片段轨用作者的真实名称区分。
  for (const track of tracks) {
    if (track.group.startsWith('场景层 ') && track.clips.length === 1
        && tracks.some(other => other !== track && other.group === track.group)) {
      track.name = clipText(track.clips[0].name, 60, track.name)
    }
  }
  if (!tracks.length) tracks.push({id: 'composition', name: '成片（无独立序列）', clips: [
    {id: 'composition', name: id || '成片', kind: 'video', start: 0, duration: durationInFrames / fps},
  ]})
  return {schemaVersion: 2, fps, durationSeconds: durationInFrames / fps, origin: [...objects.values()].some(value => value.nativeTrack) ? 'native-runtime' : 'render-runtime',
    detail: clips.length ? 'sequences' : 'composition', tracks: tracks.map(({group, ...track}) => track)}
}
