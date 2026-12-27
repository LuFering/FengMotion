import type * as React from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip, Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import type { SceneDocument, LayerKind, EditorLayer, ElementPatch, EditorManifest, HtmlElementInfo } from '@/features/scene-editor/model/types'
import { SceneInspector } from '@/features/scene-editor/components/SceneInspector'
import { exportProject, download } from '@/features/scene-editor/services/sceneEditorService'
import { parseSceneJsonDraft } from '@/features/scene-editor/services/documentStore'

export interface SceneConsolePanelProps {
  abort: React.RefObject<AbortController | null>
  add: (kind: LayerKind) => void
  busy: boolean
  change: (fn: (doc: SceneDocument) => SceneDocument, history?: boolean) => void
  changeLayer: (patch: Partial<EditorLayer>) => void
  changePatch: (patch: ElementPatch) => void
  /** 已不再渲染：编辑态只留工作台外层那一份控制台头部（R2）。保留字段以免改动调用方。 */
  consoleHeader?: React.ReactNode
  current: React.RefObject<SceneDocument | null>
  document: SceneDocument
  exportMedia: (kind: 'still' | 'video') => Promise<void>
  historyMove: (back: boolean) => void
  historySizes: { undo: number; redo: number }
  jsonDraft: string
  jsonError: string
  jsonOpen: boolean
  manifest: EditorManifest
  openAssets: () => Promise<void>
  persist: (doc: SceneDocument | null) => boolean
  progress: number
  savedAt: string
  /** 保存状态：本机写失败、同步失败、未保存都不能显示成「已保存」 */
  saveState?: 'saved' | 'pending' | 'unsaved' | 'local-failed' | 'sync-failed' | 'idle'
  saveError?: string
  selected: string | null
  selectedElement: HtmlElementInfo | undefined
  selectedLayer: EditorLayer | undefined
  setJsonDraft: React.Dispatch<React.SetStateAction<string>>
  setJsonError: React.Dispatch<React.SetStateAction<string>>
  setJsonOpen: React.Dispatch<React.SetStateAction<boolean>>
  setMessage: React.Dispatch<React.SetStateAction<string>>
  setSelected: React.Dispatch<React.SetStateAction<string | null>>
  setTime: React.Dispatch<React.SetStateAction<number>>
  time: number
}

/**
 * 场景编辑器右侧的参数面板：保存状态与 JSON 直改、撤销重做、添加图层，
 * 选中对象的属性检查器，以及工程包、参数和画面/视频导出与渲染进度。
 */
export function SceneConsolePanel({ abort, add, busy, change, changeLayer, changePatch, current, document, exportMedia, historyMove, historySizes, jsonDraft, jsonError, jsonOpen, manifest, openAssets, persist, progress, savedAt, saveState = 'idle', saveError = '', selected, selectedElement, selectedLayer, setJsonDraft, setJsonError, setJsonOpen, setMessage, setSelected, setTime, time }: SceneConsolePanelProps) {
  return (
    <aside className="se-console" aria-label="场景参数面板">
      <div className="se-save-status" data-state={saveState}>
                      <span role={saveState === 'local-failed' || saveState === 'sync-failed' ? 'alert' : 'status'}
                            title={saveState === 'sync-failed' ? saveError : undefined}
                            style={saveState === 'local-failed' || saveState === 'sync-failed' ? { color: 'var(--warn)' } : undefined}>
                        {saveState === 'local-failed' ? '本机保存失败 · 修改只在画布中'
                          : saveState === 'sync-failed' ? '未同步到本机服务 · 浏览器副本已保留'
                          : saveState === 'unsaved' ? '有未保存的修改'
                          : saveState === 'pending' ? '正在保存…'
                          : savedAt ? (
                          <>
                            <UiIcon icon={SemIcons.check} size="xs" />
                            本机已保存 {savedAt}
                          </>
                        ) : (
                          '编辑副本 · 修改后自动保存在本机'
                        )}
                      </span>
                      <HintTooltip label="立即保存场景" side="bottom">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          aria-label="立即保存场景"
                          onClick={() => persist(current.current)}
                          disabled={busy}
                        >
                          <UiIcon icon={SemIcons.save} size="sm" />
                        </Button>
                      </HintTooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="outline"
                            type="button"
                            className="se-json-toggle"
                            aria-expanded={jsonOpen}
                            aria-label="直接编辑场景 JSON"
                            onClick={() => {
                              if (!jsonOpen && document) {
                                setJsonDraft(JSON.stringify(document, null, 2))
                                setJsonError('')
                              }
                              setJsonOpen((v) => !v)
                            }}
                          >
                            <UiIcon icon={SemIcons.code} size="xs" />
                            编辑 JSON
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom">按 JSON 直接修改整个场景，解析成功后才会写回</TooltipContent>
                      </Tooltip>
                    </div>
                    {jsonOpen && (
                      <div className="se-json-editor">
                        <textarea
                          aria-label="场景 JSON"
                          spellCheck={false}
                          value={jsonDraft}
                          onChange={(e) => setJsonDraft(e.target.value)}
                        />
                        {jsonError && <p className="se-json-error">{jsonError}</p>}
                        <div className="se-json-actions">
                          <button
                            type="button"
                            onClick={() => {
                              setJsonOpen(false)
                              setJsonError('')
                            }}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="se-primary"
                            onClick={() => {
                              const currentDoc = current.current ?? document
                              const result = parseSceneJsonDraft(jsonDraft, currentDoc)
                              if (!result.ok) {
                                setJsonError(result.error)
                                return
                              }
                              change(() => ({ ...result.document, updatedAt: new Date().toISOString() }))
                              setJsonOpen(false)
                              setJsonError('')
                            }}
                          >
                            应用
                          </button>
                        </div>
                      </div>
                    )}
      <div className="se-tools">
                      <div className="se-history">
                        {/* 撤销 / 重做：图标加文字，悬停给快捷键；禁用时说明原因。 */}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>
                              <Button variant="ghost"
                                type="button"
                                className="se-history-btn"
                                aria-label="撤销编辑"
                                disabled={!historySizes.undo || busy}
                                onClick={() => historyMove(true)}
                              >
                                <UiIcon icon={SemIcons.undo} size="sm" />
                                撤销
                              </Button>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="bottom">{historySizes.undo ? '撤销上一步（Ctrl+Z）' : '还没有可撤销的编辑'}</TooltipContent>
                        </Tooltip>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>
                              <Button variant="ghost"
                                type="button"
                                className="se-history-btn"
                                aria-label="重做编辑"
                                disabled={!historySizes.redo || busy}
                                onClick={() => historyMove(false)}
                              >
                                <UiIcon icon={SemIcons.redo} size="sm" />
                                重做
                              </Button>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="bottom">{historySizes.redo ? '重做（Ctrl+Y 或 Ctrl+Shift+Z）' : '没有可重做的编辑'}</TooltipContent>
                        </Tooltip>
                      </div>
                      {document.engine === 'remotion' ? (
                        <div className="se-add-tools">
                          {(
                            [
                              ['text', '文字', SemIcons.text],
                              ['image', '图片', SemIcons.imagePlus],
                              ['video', '视频', SemIcons.film],
                              ['audio', '声音', SemIcons.audio],
                              ['shape', '形状', SemIcons.square],
                            ] as const
                          ).map(([kind, label, icon]) => (
                            <Button variant="ghost" type="button" key={kind} disabled={busy} onClick={() => add(kind)}>
                              <UiIcon icon={icon} size="sm" />
                              {label}
                            </Button>
                          ))}
                        </div>
                      ) : (
                        <span className="se-caption">保留原始动画 · 点击画面选择真实元素</span>
                      )}
                      <Button variant="ghost"
                        type="button"
                        size="icon"
                        className="se-icon"
                        title="场景设置"
                        aria-label="场景设置"
                        onClick={() => setSelected(null)}
                      >
                        <UiIcon icon={SemIcons.settings} size="sm" />
                      </Button>
                    </div>
      <fieldset className="se-properties" disabled={busy}>
                      <SceneInspector
                        document={document}
                        layer={selectedLayer}
                        element={selectedElement}
                        selected={selected}
                        onDocument={(patch) => {
                          if (patch.durationSeconds !== undefined)
                            setTime((value) => Math.min(value, patch.durationSeconds!))
                          change((doc) => ({ ...doc, ...patch }))
                        }}
                        onLayer={changeLayer}
                        onPatch={changePatch}
                        onChooseAsset={() => void openAssets()}
                        onDelete={() => {
                          change((doc) => ({ ...doc, layers: doc.layers.filter((l) => l.id !== selected) }))
                          setSelected(null)
                        }}
                        onDuplicate={() => {
                          if (!selectedLayer) return
                          const copy = {
                            ...structuredClone(selectedLayer),
                            id: crypto.randomUUID(),
                            name: `${selectedLayer.name} 副本`,
                            x: selectedLayer.x + 30,
                            y: selectedLayer.y + 30,
                          }
                          change((doc) => ({ ...doc, layers: [...doc.layers, copy] }))
                          setSelected(copy.id)
                        }}
                        playhead={time}
                        onReorder={(direction) =>
                          change((doc) => {
                            const i = doc.layers.findIndex((l) => l.id === selected),
                              next = i + direction
                            if (next >= 0 && next < doc.layers.length)
                              [doc.layers[i], doc.layers[next]] = [doc.layers[next], doc.layers[i]]
                            return doc
                          })
                        }
                      />
                    </fieldset>
      <div className="se-export">
                      <button
                        type="button"
                        disabled={busy}
                        className="se-action"
                        onClick={() => {
                          void exportProject(structuredClone(document), manifest).catch((e) =>
                            setMessage(`工程导出失败：${e.message}`),
                          )
                        }}
                      >
                        <UiIcon icon={SemIcons.download} size="xs" />
                        导出工程包
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="se-action"
                        onClick={() =>
                          download(
                            new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }),
                            `${document.name}.json`,
                          )
                        }
                      >
                        导出参数 JSON
                      </button>
                      {document.engine === 'remotion' ? (
                        <>
                          <button
                            type="button"
                            className="se-action"
                            disabled={busy}
                            onClick={() => void exportMedia('still')}
                          >
                            <UiIcon icon={SemIcons.image} size="xs" />
                            导出当前帧
                          </button>
                          <button
                            type="button"
                            className="se-primary"
                            disabled={busy}
                            onClick={() => void exportMedia('video')}
                          >
                            <UiIcon icon={SemIcons.film} size="xs" />
                            生成试片视频
                          </button>
                        </>
                      ) : (
                        <p className="se-caption">此 HTML 引擎支持源工程包导出；视频编码器尚未连接。</p>
                      )}
                      {busy && (
                        <div className="se-render-progress" role="status">
                          <UiIcon icon={SemIcons.loading} size="xs" className="animate-spin" />
                          <span>实际渲染中 {Math.round(progress * 100)}%</span>
                          <button type="button" onClick={() => abort.current?.abort()}>
                            取消
                          </button>
                        </div>
                      )}
                    </div>
    </aside>
  )
}
