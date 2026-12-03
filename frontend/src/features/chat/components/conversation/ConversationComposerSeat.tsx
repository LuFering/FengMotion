import { useState, type ChangeEvent, type Dispatch, type JSX, type ReactNode, type RefObject, type SetStateAction } from 'react'
import { ChecklistDrawer } from '@/features/chat/components/bencho/Checklist'
import { TargetSummaryPill } from '@/features/chat/components/TargetSummaryPill'
import { ComposerAttachments } from '@/features/chat/components/ComposerAttachments'
import { PURPOSE_LABEL, type AssetPurpose } from '@/features/assets/hooks/usePendingAssets'
import { FILM_UPLOAD_MIME } from '@/features/chat/model/sendRequest'
import type { UploadPurpose } from '@/features/chat/model/uploadPurpose'
import { LeiBoxComposer, type ContextUsageSnapshot } from '@/features/chat/components/LeiBoxComposer'
import { composerPlaceholderFor, describeSendPlan, resolveSendPlan, selectedComposeMode } from '@/features/chat/model/sendPlan'
import { noteDraftInput, type SessionDraft } from '@/features/chat/hooks/useDraftStore'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { Session } from '@/features/chat/hooks/useSessions'
import type { ComposerAttachment } from '@/features/chat/model/composerAttachment'
import type { HarnessModel, HarnessDescriptor } from '@/api/harnesses'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import type { ConversationProps } from '@/features/chat/Conversation'
import { SkillPicker } from '@/features/skills/components/SkillPicker'
import { WorkflowConfirmBar } from '@/features/chat/components/conversation/WorkflowConfirmBar'

export interface ConversationComposerSeatProps {
  activeIsServer: boolean
  activeThread: Session | null
  addFiles: (files: File[], forced?: 'file' | 'image' | 'video', done?: () => void) => void
  attachments: ComposerAttachment[]
  backendModels: HarnessModel[]
  composerContextUsage: ContextUsageSnapshot | null
  /** 引擎清单还在探测（模型按钮显示骨架） */
  harnessLoading: boolean
  /** 当前引擎不可用的状态（AVAILABILITY_LABEL 用词）；可用或检测中为 null */
  engineStatus?: { state: string; label: string; name: string; note: string | null } | null
  composerHarnesses: { id: string; name: string; iconUrl: string; available: boolean; models: { id: string; name: string; reasoningEfforts: string[] | undefined }[] }[]
  composerMeterPanel: JSX.Element | null
  composerPromptTokens: number | null
  effectiveModel: string
  fileRef: RefObject<HTMLInputElement | null>
  imageRef: RefObject<HTMLInputElement | null>
  messages: ChatMessage[]
  onPickFiles: (e: ChangeEvent<HTMLInputElement>) => void
  pending: boolean
  projectPending: boolean
  props: ConversationProps
  selectedHarness: HarnessDescriptor | undefined
  sendError: string | null
  sessionDraft: { draft: SessionDraft; updateDraft: (updater: Partial<SessionDraft> | ((prev: SessionDraft) => Partial<SessionDraft>)) => SessionDraft; flushText: (text: string) => void; clearDraft: () => void; key: string }
  setAttachments: Dispatch<SetStateAction<ComposerAttachment[]>>
  setHarnessId: (harness: string) => void
  setModel: (model: string) => void
  setSendError: Dispatch<SetStateAction<string | null>>
  setThinking: (reasoningEffort: string) => void
  stageLeadVersion: number | null
  stopping: boolean
  streamStopRef: RefObject<(() => void) | null>
  submit: (text?: string) => void
  submitting: boolean
  /** 本会话有创作任务在跑：发送键换成停止，停止接创作任务的取消 */
  creationRun?: { stop: () => void; stopping: boolean } | null
  /** 浮在输入席上缘的内容（「回到最新」圆钮）：跟着输入席的实际高度走，不会压到目标条 */
  overlay?: ReactNode
}

/** 对话页底部的输入区：任务清单抽屉、发送目标胶囊、附件条、输入框与发送失败提示。 */
export function ConversationComposerSeat({ activeIsServer, activeThread, addFiles, attachments, backendModels, composerContextUsage, composerHarnesses, engineStatus = null, harnessLoading, composerMeterPanel, composerPromptTokens, effectiveModel, fileRef, imageRef, messages, onPickFiles, pending, projectPending, props, selectedHarness, sendError, sessionDraft, setAttachments, setHarnessId, setModel, setSendError, setThinking, stageLeadVersion, stopping, streamStopRef, submit, submitting, overlay, creationRun = null }: ConversationComposerSeatProps) {
  const needsSession = Boolean(props.openProject && !activeThread)
  const canAttach = !(pending || submitting || Boolean(creationRun) || needsSession)
  const [dragging, setDragging] = useState(false)
  const entryCopy = describeSendPlan(resolveSendPlan({ targetSnapshot: null, hasProject: Boolean(props.openProject), hasSession: false }))
  return (
    <div className="cv3-seat">
      {overlay}
      {/* 输入框：几何取自 BoardUI 免费聊天模板（52px 胶囊 / 36px 圆钮 /
          10px 间距），加载态是环绕光带。
          引擎与模型选择器沿用对话界面原来那一套（composerModelPicker），
          不换实现 —— 第 10 项要的就是「用对话界面的」。
          ⚠️ 必须包在 .cv3-compose 里：那个类带着左右 32px 内边距与
          「与消息列同宽并居中」的约束。原先是 .cv3-card 提供宽度，
          换成新组件后如果直接挂到 .cv3-seat 上，输入框会横跨整个主区
          （实测 1044px vs 消息列 680px），跟上面的对话完全不对齐。 */}
      {/* 任务清单抽屉：停靠在输入框上方，与输入框同宽。
          数据取「最后一条有 todos 的 AI 消息」—— todo_write 是整表替换，
          最后一份就是当前状态。 */}
      {(() => {
        const lastTodos = [...messages].reverse().find((m) => m.todos && m.todos.length > 0)?.todos
        if (!lastTodos) return null
        return (
          <div className="cv3-todo-dock">
            <ChecklistDrawer items={lastTodos} defaultOpen={!pending} />
          </div>
        )
      })()}
      <div className="cv3-compose">
      {/* 居中盒：宽度约束与正文列 .cv3-col 同源（见 conversation.css 的 --cv-compose-w），
          否则输入框会比正文宽出一截，看上去被「拉长」且左右对不齐。 */}
      <div
        className="lbx-compose-box"
        data-drag={dragging || undefined}
        onDragOver={(e) => {
          if (!canAttach || !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
          setDragging(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (!canAttach) return
          const files = Array.from(e.dataTransfer.files ?? [])
          if (!files.length) return
          addFiles(files)
        }}
        onPaste={(e) => {
          if (!canAttach) return
          const files = Array.from(e.clipboardData?.files ?? [])
          if (!files.length) return
          e.preventDefault()
          addFiles(files)
        }}
      >
      {dragging && (
        <div className="cv3-dropmask" aria-hidden="true">
          松手添加附件（音频 / 歌词 .lrc·.srt / 图片 / 视频 / 文档）
        </div>
      )}
      {/* 始终显示：用户在看到输入框时就该知道这句话发出去会走哪条路。
          显示内容由 resolveSendPlan 决定，与真实发送是同一个判定 ——
          不再「有目标才显示」，也不再让组件默认值把普通对话画成修改工程。 */}
      {activeThread ? (
        <TargetSummaryPill
          layoutMode="normal"
          targetSnapshot={sessionDraft.draft.targetSnapshot}
          draftIntent={sessionDraft.draft.intentAction}
          continuationScopeMode={sessionDraft.draft.continuationScopeMode}
          hasProject={Boolean(activeThread?.projectId)}
          isServerSession={Boolean(activeIsServer)}
          /* 目标版本来源：胶囊据此决定是否可与工程版本比较 */
          /* 没有目标快照时，目标就是「当前工程」：用权威的当前场景版本，出片后胶囊才不再写「尚无版本」 */
          version={sessionDraft.draft.targetSnapshot ? undefined : stageLeadVersion}
          versionSeries={
            (sessionDraft.draft.targetSnapshot?.version !== undefined
              && sessionDraft.draft.targetSnapshot?.version !== null)
              || (!sessionDraft.draft.targetSnapshot && stageLeadVersion !== null)
              ? 'scene'
              : null
          }
          /* 工程版本读不到时传 null + unconfirmed，让胶囊降级措辞 */
          stageLeadVersion={stageLeadVersion}
          versionUnconfirmed={stageLeadVersion === null}
          onIntentChange={(intent) => {
            /* 与工作台同一套写入：意图既进目标快照，也独立存一份，
               免得某天这里的目标被清空后意图跟着丢失。 */
            sessionDraft.updateDraft({
              intentAction: intent,
              ...(sessionDraft.draft.targetSnapshot
                ? { targetSnapshot: { ...sessionDraft.draft.targetSnapshot, intentAction: intent } }
                : {}),
            })
          }}
          onRemoveTarget={() => sessionDraft.updateDraft({ targetSnapshot: null })}
          onViewLead={() => {
            if (activeThread?.projectId) {
              props.onOpenWorkbench(props.activeSessionId)
            }
          }}
        />
      ) : <p className="cv3-compose-note" role="status">{projectPending ? '正在准备当前项目的对话…' : entryCopy.label}</p>}
      {activeThread ? (
        <WorkflowConfirmBar
          projectId={activeThread.projectId}
          busy={pending || stopping || submitting || projectPending || Boolean(creationRun)}
          refreshKey={messages.length}
          onConfirmAdvance={(instruction) => {
            setSendError(null)
            submit(instruction)
          }}
          onOpenWorkbench={activeThread.projectId ? () => props.onOpenWorkbench(props.activeSessionId) : undefined}
          onError={(msg) => setSendError(msg)}
        />
      ) : null}
      {/* 继续调整却没选目标：同一套提示条，两个出路并排 —— 去工作台圈定，或确认整片改 */}
      {sessionDraft.draft.continuationScopeMode === 'target_required' && !sessionDraft.draft.targetSnapshot && (
        <div className="cv3-notice cv3-scope-note" data-tone="warn" role="status">
          <UiIcon icon={SemIcons.warning} size="sm" className="cv3-notice-icon" />
          <span className="cv3-notice-text">还没选要改的画面或时间段</span>
          {activeThread?.projectId && (
            <button type="button" className="cv3-notice-btn" onClick={() => props.onOpenWorkbench(props.activeSessionId)}>
              去工作台选
            </button>
          )}
          <button type="button" className="cv3-notice-btn"
                  onClick={() => { sessionDraft.updateDraft({ continuationScopeMode: 'whole_confirmed' }); setSendError(null) }}>
            整片修改
          </button>
        </div>
      )}
      {/* 输入框整体使用 LeiBox 官方「Agent 对话输入框」原版实现：
          内部是官方打包产物（自带 React / GSAP / 图标与全部动效），
          不再保留任何自研元素。
          contextUsage 是官方圆圈（以及它自带的「上下文组成」面板）的数据源：
          传进去圆圈才显示真实百分比，而不是恒定的 0%。 */}
      <ComposerAttachments
        items={attachments.map((item) => ({
          name: item.name,
          kind: item.kind === 'image' ? 'image' : 'file',
          src: item.previewUrl,
          progress: item.progress,
          error: item.uploadError,
          note: item.note,
          caption: item.purpose && item.purpose !== 'unspecified' && item.purpose in PURPOSE_LABEL ? PURPOSE_LABEL[item.purpose as AssetPurpose]
            : item.name.toLowerCase().endsWith('.lrc') ? '歌词'
            : item.name.toLowerCase().endsWith('.srt') ? '字幕'
            : item.kind === 'video' ? '视频' : (item.mimeType ?? '').startsWith('audio/') ? '音频' : undefined,
          /* 真实上传文件（非素材库 / 参考片 / 技法）才有用途切换：缺省 ⇄ 仅参考（J1-5） */
          purpose: !item.assetId && (item.source ?? 'asset') === 'asset' && FILM_UPLOAD_MIME.has(item.mimeType ?? '')
            ? { mimeType: item.mimeType, value: item.purpose, onChange: (p: UploadPurpose) => setAttachments((old) => old.map((a) => (
                a.uploadId && a.uploadId === item.uploadId ? { ...a, purpose: p === 'reference' ? 'reference' : undefined } : a))) }
            : undefined,
        }))}
        /* 预览 URL 不在这里回收：移除会写回草稿库，由 setSessionDraft 统一回收
           （仍被其他草稿引用的不回收，见 draftStore 的 releaseDroppedPreviews）。 */
        onRemove={(index) => setAttachments((old) => old.filter((_, i) => i !== index))}
      />
      {/* 技能选择：与首页、工作台同一控件；没有已启用的技能时整行不出现 */}
      <div className="fm-skill-row"><SkillPicker choiceKey={props.activeSessionId} projectId={activeThread?.projectId} disabled={pending || submitting || Boolean(creationRun)} /></div>
      <LeiBoxComposer
        /* 接管输入框左下「+」按钮：官方 Shadow DOM 里的「+」只弹系统框不回传文件，
           必须通过 addMenu 接到本页的 fileRef/imageRef → useComposerFiles 真实上传（/api/uploads）。
           允许在大音频上传期间继续点选 .lrc 歌词等并发上传（useComposerFiles 按 uploadId 独立回写）。 */
        addMenu={[
          {
            id: 'upload-file',
            label: '上传音频 / 歌词(.lrc·.srt) / 视频 / 图片 / 文档',
            disabled: !canAttach,
            onSelect: () => fileRef.current?.click(),
          },
          {
            id: 'upload-image',
            label: '上传图片',
            disabled: !canAttach,
            onSelect: () => imageRef.current?.click(),
          },
          ...(attachments.length > 0 ? [{
            id: 'clear-attachments',
            label: '清空附件',
            disabled: pending || submitting || Boolean(creationRun),
            onSelect: () => setAttachments([]),
          }] : []),
        ]}
        /* 占位词随模式，与胶囊高亮同一判定（契约 §12.1） */
        placeholder={needsSession ? '先创建或选择对话，再写下制作需求…' : composerPlaceholderFor(selectedComposeMode(sessionDraft.draft.targetSnapshot, sessionDraft.draft.intentAction))}
        harnesses={composerHarnesses}
        harnessLoading={harnessLoading}
        engineStatusLabel={engineStatus?.label ?? null}
        harness={selectedHarness?.id}
        onHarnessChange={setHarnessId}
        selectedModel={backendModels.length ? effectiveModel : undefined}
        onModelChange={setModel}
        onThinkingChange={setThinking}
        busy={pending || stopping || submitting || projectPending || needsSession || Boolean(creationRun)}
        /* 回复流与创作任务都能停：两者在跑时发送键都换成停止，与流式一致。
           停止结果未回时仍保留停止键：用户可以再点一次重试。 */
        canStop={pending || Boolean(creationRun)}
        stopping={stopping || Boolean(creationRun?.stopping)}
        onStop={() => { if (creationRun) creationRun.stop(); else streamStopRef.current?.() }}
        contextUsage={composerContextUsage}
        contextUsageFallbackTokens={composerPromptTokens ?? undefined}
        contextPanel={composerMeterPanel}
        draft={sessionDraft.draft.text}
        onDraftChange={(text) => sessionDraft.updateDraft({ text })}
        onFlush={(text) => sessionDraft.flushText(text)}
        /* 用户真实输入时作废「刚发送」标记：
           否则他主动重新输入同一句话会被当成迟来回调而存不进草稿。 */
        onUserInput={() => noteDraftInput(activeThread?.projectId, props.activeSessionId)}
        onSubmit={(payload) => {
          if (payload.text.trim()) submit(payload.text)
        }}
      />
      {/* 引擎不可用：胶囊已写状态词，这里补一句原因和去处（壳层接了 onOpenSettings 才给按钮）。
          服务端会话仍可发送（消息会保存），所以只说明，不禁用输入。 */}
      {engineStatus && !sendError ? (
        <p className="cv3-compose-note" data-engine-status="" role="status">
          <UiIcon icon={SemIcons.warning} size="sm" />
          <span>{engineStatus.name} {engineStatus.label}{engineStatus.note ? `：${engineStatus.note.replace(/[。.]$/, '')}` : ''}，暂时收不到回复</span>
          {props.onOpenSettings ? (
            <button type="button" className="cv3-notice-btn" onClick={props.onOpenSettings}>去设置</button>
          ) : null}
        </p>
      ) : null}
      {/* 发送失败提示：官方组件只负责输入与提交，
          发送结果（网络/校验失败）仍由本页判断并显示。 */}
      {sendError ? (
        <p className="cv3-compose-note" role="alert" data-error="">
          <UiIcon icon={SemIcons.error} size="sm" />
          <span>{sendError}</span>
          <button type="button" className="cv3-compose-note-x" aria-label="关闭" onClick={() => setSendError(null)}>
            <UiIcon icon={SemIcons.close} size="xs" />
          </button>
        </p>
      ) : null}
      </div>
      </div>
      {/* 隐藏的文件选择器（对齐 dsh 的 file input：多选） */}
      <input ref={fileRef} type="file" multiple hidden onChange={onPickFiles} />
      <input ref={imageRef} type="file" accept="image/*" multiple hidden
             onChange={(e) => addFiles(Array.from(e.target.files ?? []), 'image', () => { if (imageRef.current) imageRef.current.value = '' })} />
    </div>
  )
}
