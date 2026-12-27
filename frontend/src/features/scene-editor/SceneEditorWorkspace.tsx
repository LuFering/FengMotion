import { useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } from 'react'
import { subscribeDocuments, documentsStatus, flushLocalDocuments } from '@/shared/local-documents/localDocuments'
import { useNavigationGuard, useUnsavedEditor } from '@/shared/navigation/navigationGuardContext'
import { parseSceneJsonDraft } from './services/documentStore'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { createNativeDocument, documentFromSource, makeLayer } from './model/document'
import { download, importDocument, loadManifest, readDocuments, saveDocument } from './services/sceneEditorService'
import { renderScene, type EditorRenderRecord } from './services/sceneRender'
import { getFileURL, initLibrary, listAssets } from '@/features/assets/services/assetApiService'
import type { MyAsset } from '@/features/assets/model/myAssets'
import type {
  EditorLayer,
  EditorManifest,
  ElementPatch,
  HtmlElementInfo,
  LayerKind,
  SceneDocument,
} from './model/types'
import './styles/scene-editor.css'
import { SceneConsolePanel } from '@/features/scene-editor/components/SceneConsolePanel'
import { SceneAssetDialog } from '@/features/scene-editor/components/SceneAssetDialog'
import { SceneMain } from '@/features/scene-editor/components/SceneMain'

function stampEdit(doc: SceneDocument): SceneDocument {
  return { ...doc, updatedAt: new Date().toISOString() }
}

export interface SceneEditorHandle {
  requestLeave: (afterClose?: () => void) => void
}

export function SceneEditorWorkspace({
  leaveRef,
  projectId,
  initialSceneId,
  initialDocumentId,
  initialNotice,
  onClose,
  onRendered,
  consoleHeader,
}: {
  leaveRef?: React.Ref<SceneEditorHandle>
  projectId: string
  initialSceneId: string
  initialDocumentId?: string | null
  /** 进入编辑前需要用户知道的前提（例如文档与画面无法确认一致）。
      它必须显示在编辑器里 —— 监看区的提示在切换后立刻消失，用户看不到。 */
  initialNotice?: string
  onClose: () => void
  onRendered: (record: EditorRenderRecord) => void
  /** 工作台的控制台标题与页签：编辑态左栏要和普通工作台长得一样。 */
  consoleHeader?: React.ReactNode
}) {
  const [manifest, setManifest] = useState<EditorManifest>({ projectId, scenes: [], assets: [] })
  const [locals, setLocals] = useState(() => readDocuments(projectId))
  // 工作台按项目挂载编辑器。原生文档无需等待可选的静态源工程。
  const [initial] = useState(() => {
    let last: string | null = null
    try { last = localStorage.getItem('fengmotion:editor-last:' + projectId) } catch { /* 存储不可读时仍允许新建 */ }
    const preferred = locals.find(doc => doc.id === (initialDocumentId ?? last))
    const local = preferred ?? (!initialDocumentId && locals.find(doc => doc.engine === 'remotion'))
    return { last, native: local && local.engine === 'remotion' ? local : null }
  })
  const [document, setDocument] = useState<SceneDocument | null>(initial.native)
  const current = useRef<SceneDocument | null>(initial.native)
  const [selected, setSelected] = useState<string | null>(null)
  const [elements, setElements] = useState<HtmlElementInfo[]>([])
  const [time, setTime] = useState(initial.native ? Math.min(1.8, initial.native.durationSeconds * 0.5) : 0)
  const [playing, setPlaying] = useState(false)
  const [message, setMessage] = useState(initialNotice ?? '')
  const [loading, setLoading] = useState(!initial.native)
  const [savedAt, setSavedAt] = useState('')
  /* 保存状态要如实：本机写失败、未同步到本机服务、尚未保存，三者都不能显示成「已保存」。 */
  const [saveFailed, setSaveFailed] = useState(false)
  const [savedDoc, setSavedDoc] = useState<SceneDocument | null>(initial.native)
  const docStatus = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  /* 同一字段连续输入合并成一个撤销点：否则打「120」要按三次撤销。 */
  const lastEdit = useRef<{ key: string; at: number } | null>(null)
  const undo = useRef<SceneDocument[]>([]),
    redo = useRef<SceneDocument[]>([])
  const [historySizes, setHistorySizes] = useState({ undo: 0, redo: 0 })
  const refreshHistory = () => setHistorySizes({ undo: undo.current.length, redo: redo.current.length })
  const [assetPicker, setAssetPicker] = useState(false)
  const [assets, setAssets] = useState<MyAsset[]>([])
  const [assetSearch, setAssetSearch] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const abort = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const importInput = useRef<HTMLInputElement>(null)
  const [rendered, setRendered] = useState<{ url: string; name: string } | null>(null)
  /* 轨道手柄拖动状态：记录正在改哪条图层的哪一端，以及轨道条的屏幕范围。 */
  /* JSON 就地编辑：官方 Studio 可以按 JSON 直接改 props，这里保留同一入口。
     编辑中的文本单独存，只有解析成功才写回文档，避免打一半字就把场景改坏。 */
  const [jsonOpen, setJsonOpen] = useState(false)
  const [jsonDraft, setJsonDraft] = useState('')
  const [jsonEdited, setJsonEdited] = useState(false)
  const [jsonError, setJsonError] = useState('')
  const handleSetJsonOpen: React.Dispatch<React.SetStateAction<boolean>> = (next) => {
    const resolved = typeof next === 'function' ? next(jsonOpen) : next
    setJsonOpen(resolved)
    setJsonEdited(false)
  }
  const update = (next: SceneDocument) => {
    current.current = next
    setDocument(next)
  }
  const persist = useCallback(
    (doc: SceneDocument | null) => {
      if (!doc) return false
      try {
        saveDocument(doc)
        setSaveFailed(false)
        setSavedDoc(doc)
        setLocals(readDocuments(projectId))
        setSavedAt(
          new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        )
        return true
      } catch {
        setSaveFailed(true)
        setMessage('本机保存失败：修改仍在画布中，但没有写入本机。请先「导出参数 JSON」备份再离开。')
        return false
      }
    },
    [projectId],
  )
  const load = (doc: SceneDocument) => {
    if (current.current && !saveCurrent()) return
    setJsonOpen(false)
    setJsonEdited(false)
    setConfirmLeave(false)
    afterClose.current = undefined
    setPlaying(false)
    undo.current = []
    redo.current = []
    refreshHistory()
    setSelected(null)
    setElements([])
    setTime(Math.min(1.8, doc.durationSeconds * 0.5))
    setSavedAt('')
    lastEdit.current = null
    const copy = structuredClone(doc)
    update(copy)
    setSavedDoc(copy)
    setMessage('')
  }
  useEffect(() => {
    let active = true
    const saved = readDocuments(projectId)
    const last = initial.last
    void loadManifest(projectId)
      .then((value) => {
        if (!active) return
        setManifest(value)
        if (current.current) return
        const matching = value.scenes.find((s) => s.id === initialSceneId) ?? value.scenes[0]
        /* 工作台带着「已确认的文档」进来时，只认这一份：
           找不到就如实说找不到，绝不回退到「上次编辑的文档」——
           否则用户看着 v3 的画面，打开的却是另一份内容。 */
        if (initialDocumentId) {
          const confirmed = saved.find((d) => d.id === initialDocumentId)
          if (confirmed) {
            current.current = confirmed
            setDocument(confirmed)
            setSavedDoc(confirmed)
            setTime(Math.min(1.8, confirmed.durationSeconds * 0.5))
            /* 需要用户知道的前提留在编辑器里，而不是监看区那条一闪就没的提示。 */
            if (initialNotice) setMessage(initialNotice)
          } else {
            setMessage('该画面对应的场景文档已不存在，未打开任何其他文档。')
          }
          return
        }

        const first =
          saved.find((d) => d.id === last) ??
          saved.find((d) => d.source?.id === matching?.id) ??
          (matching ? documentFromSource(projectId, matching) : saved[0])
        if (first) {
          current.current = first
          setDocument(first)
          setSavedDoc(first)
          setTime(Math.min(1.8, first.durationSeconds * 0.5))
        }
      })
      .catch((e) => active && setMessage(String(e)))
      .finally(() => active && setLoading(false))
    return () => {
      active = false
      abort.current?.abort()
    }
  }, [projectId, initialSceneId, initialDocumentId, initialNotice, initial.last])
  useEffect(() => {
    if (!document || jsonOpen) return
    const timer = setTimeout(() => { if (!closing.current && current.current === document) persist(document) }, 600)
    return () => clearTimeout(timer)
  }, [document, persist, jsonOpen])
  const timeRef = useRef(time)
  useEffect(() => {
    timeRef.current = time
  }, [time])
  useEffect(() => {
    if (!playing || document?.engine !== 'html-gsap') return
    const initial = timeRef.current
    let start: number | undefined, id: number
    const tick = (now: number) => {
      start ??= now
      const next = Math.min(document.durationSeconds, initial + (now - start) / 1000)
      setTime(next)
      if (next >= document.durationSeconds) setPlaying(false)
      else id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [playing, document?.id, document?.engine, document?.durationSeconds])
  useEffect(
    () => () => {
      if (rendered) URL.revokeObjectURL(rendered.url)
    },
    [rendered],
  )
  const checkpoint = () => {
    lastEdit.current = null
    const last = undo.current[undo.current.length - 1]
    /* 拖动手势开始时已记过一次：内容没变就不重复记，否则撤销一次画面没变化。 */
    if (last && current.current && JSON.stringify(last) === JSON.stringify(current.current)) return
    if (current.current) {
      undo.current = [...undo.current.slice(-49), structuredClone(current.current)]
      redo.current = []
      refreshHistory()
    }
  }
  const change = (fn: (doc: SceneDocument) => SceneDocument, history = true, coalesceKey?: string) => {
    if (!current.current || busy) return
    if (history) {
      const now = Date.now()
      const prev = lastEdit.current
      const merge = Boolean(coalesceKey && prev && prev.key === coalesceKey && now - prev.at < 1000)
      if (!merge) checkpoint()
      lastEdit.current = coalesceKey ? { key: coalesceKey, at: now } : null
    }
    update(stampEdit(fn(structuredClone(current.current))))
  }
  const changeLayer = (patch: Partial<EditorLayer>) =>
    change((doc) => ({ ...doc, layers: doc.layers.map((l) => (l.id === selected ? { ...l, ...patch } : l)) }), true, `layer:${selected}:${Object.keys(patch).sort().join(',')}`)
  const changePatch = (patch: ElementPatch) => {
    if (!selected) return
    change((doc) => ({
      ...doc,
      patches: { ...doc.patches, [selected]: { ...doc.patches[selected], ...patch } },
    }), true, `patch:${selected}:${Object.keys(patch).sort().join(',')}`)
  }
  const historyMove = (back: boolean) => {
    /* 渲染中文档已交给渲染器，撤销会让画布与正在渲染的内容不一致。 */
    if (busy) return
    lastEdit.current = null
    const from = back ? undo.current : redo.current,
      to = back ? redo.current : undo.current
    const next = from.pop()
    if (!next || !current.current) return
    to.push(structuredClone(current.current))
    update(next)
    refreshHistory()
    setPlaying(false)
    /* 撤销后被选中的图层可能已不存在：选中框、图层树与属性面板要一起清掉，不能指向空对象。 */
    if (next.engine === 'remotion' && selected && !next.layers.some((l) => l.id === selected)) setSelected(null)
  }
  const endPlayback = useCallback(() => setPlaying(false), [])
  const add = (kind: LayerKind) => {
    if (!document) return
    const layer = makeLayer(kind, document.durationSeconds, document.layers.length)
    layer.width = Math.round(document.width * (kind === 'text' ? 0.8 : 0.65))
    layer.height = Math.round(document.height * (kind === 'text' ? 0.2 : 0.65))
    layer.x = Math.round((document.width - layer.width) / 2)
    layer.y = Math.round((document.height - layer.height) / 2)
    change((doc) => ({ ...doc, layers: [...doc.layers, layer] }))
    setSelected(layer.id)
    if (['image', 'video', 'audio'].includes(kind)) void openAssets()
  }
  async function openAssets() {
    try {
      await initLibrary()
      setAssets(await listAssets())
      setAssetSearch('')
      setAssetPicker(true)
    } catch {
      setMessage('素材库加载失败。')
    }
  }
  const pickAsset = async (asset: MyAsset) => {
    if (!document || !selected) return
    try {
      const src = await getFileURL(asset.id)
      if (!src) throw Error('文件不可用')
      if (document.engine === 'remotion')
        changeLayer({
          assetId: asset.id,
          src: asset.sourceType === 'builtin' ? src : undefined,
          name: asset.name,
          ...(asset.duration
            ? {
                end: Math.min(
                  document.durationSeconds,
                  (document.layers.find((l) => l.id === selected)?.start ?? 0) + asset.duration,
                ),
              }
            : {}),
        })
      else changePatch({ assetId: asset.id, src: asset.sourceType === 'builtin' ? src : undefined })
      setAssetPicker(false)
    } catch (e) {
      setMessage(String(e))
    }
  }
  const exportMedia = async (kind: 'still' | 'video') => {
    if (!document || !saveCurrent() || !current.current) return
    const snapshot = structuredClone(current.current)
    setBusy(true)
    setProgress(0)
    setPlaying(false)
    setMessage('')
    abort.current = new AbortController()
    try {
      const result = await renderScene(
        snapshot,
        kind,
        time,
        abort.current.signal,
        setProgress,
      )
      download(result.blob, result.name)
      setMessage(kind === 'still' ? '当前帧已导出为 PNG。' : [
        result.record ? `编辑器试片 v${result.record.revision} 已保存到素材库，不计入可交付整片。` : '视频已编码，已发起下载。',
        result.directorySaved && '已保存到项目目录。',
        ...(result.warnings ?? []),
      ].filter(Boolean).join(' '))
      if (result.record) {
        onRendered(result.record)
        setRendered({ url: URL.createObjectURL(result.blob), name: result.name })
      }
    } catch (e) {
      setMessage(
        abort.current.signal.aborted
          ? '已取消导出。'
          : `导出未完成：${e instanceof Error ? e.message : String(e)}`,
      )
    } finally {
      setBusy(false)
    }
  }
  const sourceDocs = manifest.scenes.map((s) => documentFromSource(projectId, s))
  const nativeDocs = locals.filter((d) => d.engine === 'remotion')
  const selectedLayer = document?.layers.find((l) => l.id === selected)
  const selectedElement = elements.find((e) => e.id === selected)
  const expectedKind = document?.engine === 'html-gsap' ? 'image' : selectedLayer?.kind
  const filteredAssets = assets.filter(
    (a) => a.mediaType === expectedKind && a.name.toLowerCase().includes(assetSearch.toLowerCase()),
  )
  /* 未保存离开拦截：只读调用共享守卫。dirty 只在「画布内容尚未写入本机」或「本机服务同步失败」时为真。 */
  const dirty = Boolean(document && (document !== savedDoc || saveFailed)) || Boolean(docStatus.error)
  const activeJsonDraft = jsonEdited ? jsonDraft : (document ? JSON.stringify(document, null, 2) : jsonDraft)
  const jsonPending =
    jsonOpen && jsonEdited && Boolean(document) && (() => {
      try {
        return JSON.stringify(JSON.parse(jsonDraft)) !== JSON.stringify(document)
      } catch {
        /* 草稿暂时解析失败（打到一半）：只要和原文不同就算有未应用改动 */
        return jsonDraft !== JSON.stringify(document, null, 2)
      }
    })()
  const leaveDirty = dirty || jsonPending
  const jsonRevision = useRef(0)
  const closing = useRef(false)
  const afterClose = useRef<(() => void) | undefined>(undefined)
  const saveCurrent = () => {
    if (busy || !current.current) return false
    if (jsonPending) {
      const parsed = parseSceneJsonDraft(jsonDraft, current.current)
      if (!parsed.ok) {
        setJsonError(parsed.error)
        setMessage('JSON 草稿未应用，请检查后再保存。')
        return false
      }
      change(() => parsed.document)
      setJsonError('')
      setJsonOpen(false)
      setJsonEdited(false)
    }
    return persist(current.current)
  }
  useUnsavedEditor({
    name: document?.name ?? '未命名场景', subject: '场景', place: '场景编辑器',
    dirty: leaveDirty, canSave: !busy,
    save: async () => {
      if (!saveCurrent()) return false
      await flushLocalDocuments()
      return true
    },
  })
  const navigation = useNavigationGuard()
  const requestClose = () => {
    if (closing.current || busy) return
    setPlaying(false)
    if (current.current && !saveCurrent()) return
    closing.current = true
    const saving = current.current
    const revision = jsonRevision.current
    const next = afterClose.current
    void flushLocalDocuments().then(() => {
      closing.current = false
      if (current.current !== saving || revision !== jsonRevision.current) return
      onClose()
      next?.()
    }).catch(() => {
      closing.current = false
      if (!saving || next || current.current !== saving || revision !== jsonRevision.current) {
        setMessage('同步失败，请检查本机服务后重试。')
        return
      }
      setTimeout(() => navigation.request(onClose), 0)
    })
  }
  /* 关闭 / 刷新窗口（含 Electron 关窗）前的离开拦截：dirty 时浏览器弹原生确认，不让未写入本机的修改静默丢失。
     beforeunload 只在 dirty 期间注册，干净状态下关窗不多问一句。 */
  useEffect(() => {
    if (!leaveDirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      /* Chromium 需要 returnValue 才弹确认；Firefox 读取 e.returnValue */
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [leaveDirty])
  const [confirmLeave, setConfirmLeave] = useState(false)
  /* 点击「返回工作台」：有未保存修改时先在编辑器里内联确认，不静默丢弃。
     走共享守卫（navigation.request）会弹全局「保存更改？」；这里再给一条就地提示，
     说明 JSON 草稿这类守卫看不见的改动，两者都不让用户意外丢东西。 */
  const requestLeave = (next?: () => void) => {
    if (closing.current) return
    if (busy) {
      setMessage('导出完成后才能离开。')
      return
    }
    afterClose.current = next
    if (leaveDirty && !confirmLeave) {
      setConfirmLeave(true)
      return
    }
    if (confirmLeave) return
    requestClose()
  }
  useImperativeHandle(leaveRef, () => ({ requestLeave }))
  const confirmLeaveBar = confirmLeave && (
    <div className="se-notice" role="alertdialog" aria-label="离开确认">
      <span>当前有未保存的场景修改，确定离开吗？</span>
      <button type="button" className="se-primary" onClick={() => { setConfirmLeave(false); requestClose() }}>
        保存并离开
      </button>
      <button type="button" onClick={() => setConfirmLeave(false)}>继续编辑</button>
    </div>
  )
  const saveState: 'saved' | 'pending' | 'unsaved' | 'local-failed' | 'sync-failed' | 'idle' = saveFailed
    ? 'local-failed'
    : docStatus.error
      ? 'sync-failed'
      : jsonPending || (document && document !== savedDoc)
        ? 'unsaved'
        : docStatus.pending
          ? 'pending'
          : savedAt ? 'saved' : 'idle'
  return (
    <section
      className="se-workspace"
      aria-label="源工程场景编辑器"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (assetPicker || event.defaultPrevented || event.nativeEvent.isComposing) return
        if (event.key === 'Escape') {
          setSelected(null)
          return
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
          event.preventDefault()
          saveCurrent()
          return
        }
        if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]')) return
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
          event.preventDefault()
          historyMove(!event.shiftKey)
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
          event.preventDefault()
          historyMove(false)
        }
      }}
    >

      <input
        hidden
        ref={importInput}
        type="file"
        accept=".json,.zip,application/json,application/zip"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file)
            void importDocument(file, projectId, manifest)
              .then(load)
              .catch((err) => setMessage(String(err)))
          e.target.value = ''
        }}
      />
      {document ? (
        <>
          <div className="se-body">
            <SceneConsolePanel
              abort={abort}
              add={add}
              busy={busy}
              change={change}
              changeLayer={changeLayer}
              changePatch={changePatch}
              consoleHeader={consoleHeader}
              current={current}
              document={document}
              exportMedia={exportMedia}
              historyMove={historyMove}
              historySizes={historySizes}
              jsonDraft={activeJsonDraft}
              jsonError={jsonError}
              jsonOpen={jsonOpen}
              manifest={manifest}
              openAssets={openAssets}
              persist={saveCurrent}
              progress={progress}
              savedAt={savedAt}
              saveState={saveState}
              saveError={docStatus.error}
              selected={selected}
              selectedElement={selectedElement}
              selectedLayer={selectedLayer}
              setJsonDraft={next => { jsonRevision.current += 1; setJsonDraft(next); if (jsonOpen) setJsonEdited(true) }}
              setJsonError={setJsonError}
              setJsonOpen={handleSetJsonOpen}
              setMessage={setMessage}
              setSelected={setSelected}
              setTime={setTime}
              time={time}
            />
            <SceneMain
              busy={busy}
              change={change}
              changeLayer={changeLayer}
              checkpoint={checkpoint}
              current={current}
              document={document}
              elements={elements}
              endPlayback={endPlayback}
              importInput={importInput}
              load={load}
              locals={locals}
              nativeDocs={nativeDocs}
              onClose={onClose}
              onRequestClose={requestLeave}
              persist={persist}
              playing={playing}
              projectId={projectId}
              selected={selected}
              setElements={setElements}
              setPlaying={setPlaying}
              setSelected={setSelected}
              setTime={setTime}
              sourceDocs={sourceDocs}
              time={time}
            />
          </div>
          {confirmLeaveBar}
          {message && (
            <div className="se-notice" role="status">
              <span>{message}</span>
              <button type="button" aria-label="关闭编辑提示" onClick={() => setMessage('')}>
                <UiIcon icon={SemIcons.close} size="sm" />
              </button>
            </div>
          )}
          {rendered && (
            <details className="se-render-result">
              <summary>
                查看刚生成的试片 · {rendered.name}
                <UiIcon icon={SemIcons.collapse} size="xs" />
              </summary>
              <video src={rendered.url} controls playsInline />
              <a href={rendered.url} download={rendered.name}>
                下载这条试片
              </a>
            </details>
          )}
        </>
      ) : loading ? (
        /* 读取源工程期间只画舞台骨架：原先与空状态共用，「新建图层场景」按钮在读取中就露出来，
           点下去会覆盖正在读取的工程 */
        <div className="se-empty" role="status" aria-label="正在读取源工程">
          <div className="se-empty-skel" aria-hidden="true">
            <span className="fm-skeleton-media" />
            <span className="fm-skeleton-line fm-skeleton-line-wide" />
            <span className="fm-skeleton-line" />
          </div>
        </div>
      ) : (
        <div className="se-empty">
          <UiIcon icon={SemIcons.film} size="xl" />
          <h2>这个项目还没有可编辑场景</h2>
          <p>
            {message || '可以新建一个图层场景，或导入已保存的场景 JSON。已渲染的 MP4 无法还原成原始图层。'}
          </p>
          <div className="se-empty-actions">
            <Button type="button" className="se-primary" onClick={() => load(createNativeDocument(projectId))}>
              <UiIcon icon={SemIcons.plus} size="sm" />新建图层场景
            </Button>
            <Button variant="outline" onClick={() => importInput.current?.click()}>
              <UiIcon icon={SemIcons.upload} size="sm" />导入场景文档或工程包
            </Button>
          </div>
          <Button variant="ghost" onClick={() => requestLeave()}><UiIcon icon={SemIcons.back} size="sm" />返回工作台</Button>
        </div>
      )}
      {assetPicker && (
        <div className="se-modal-backdrop">
          <SceneAssetDialog
            assetSearch={assetSearch}
            expectedKind={expectedKind}
            filteredAssets={filteredAssets}
            input={input}
            pickAsset={pickAsset}
            setAssetPicker={setAssetPicker}
            setAssetSearch={setAssetSearch}
            setAssets={setAssets}
            setMessage={setMessage}
          />
        </div>
      )}
    </section>
  )
}
