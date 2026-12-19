import type * as React from 'react'
import { fmtWhen, fmtAgo } from '@/features/chat/model/conversationFormat'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Pin01, Pencil01, Archive } from '@untitledui/icons'
import { sessionDisplayTitle, sessionTimeFull } from '@/features/chat/model/sessionDisplay'
import type { Session } from '@/features/chat/hooks/useSessions'
import type { ProjectSummary } from '@/features/project/model/projects'
import type { ConversationProps } from '@/features/chat/Conversation'
import { flipMenuUp } from '@/features/chat/components/conversation/flipMenuUp'
import { InlineRenameInput } from '@/features/chat/components/conversation/InlineRenameInput'
import { toast } from '@/shared/lib/toast'

export interface SessionGroupBodyProps {
  dragId: string | null
  editText: string
  editing: string | null
  flat: boolean
  g: { key: string; projectId: string; sessions: Session[]; latest: number } | { key: string; projectId: string; sessions: Session[] }
  isUng: boolean
  proj: ProjectSummary | null
  props: ConversationProps
  rowMenu: string | null
  setDragId: React.Dispatch<React.SetStateAction<string | null>>
  setDropTarget: React.Dispatch<React.SetStateAction<string | null>>
  setEditText: React.Dispatch<React.SetStateAction<string>>
  setEditing: React.Dispatch<React.SetStateAction<string | null>>
  setRowMenu: React.Dispatch<React.SetStateAction<string | null>>
  setViewMenu: React.Dispatch<React.SetStateAction<boolean>>
}

/** 左栏一个分组展开后的会话列表：每行可切换、拖动、就地重命名，并带置顶、归档、删除等行菜单。 */
export function SessionGroupBody({ dragId, editText, editing, flat, g, isUng, props, rowMenu, setDragId, setDropTarget, setEditText, setEditing, setRowMenu, setViewMenu }: SessionGroupBodyProps) {
  return (
    <div className="cv3-group-body">
      {g.sessions.length === 0 ? (
        <p className="cv3-side-hint">{flat ? '暂无会话' : isUng ? '没有未分组的对话。' : '还没有对话。'}</p>
      ) : g.sessions.map((t) => (
        <div key={t.id} className="cv3-session"
             draggable
             data-current={t.id === props.activeSessionId || undefined}
             data-dragging={dragId === t.id || undefined}
             data-archived={t.archived || undefined}
             /* 键盘可达：Tab 落到行上，Enter / 空格选中这条会话；行内的「操作」钮仍单独可聚焦 */
             tabIndex={editing === t.id ? -1 : 0}
             aria-current={t.id === props.activeSessionId ? 'true' : undefined}
             aria-label={`${sessionDisplayTitle(t)}${t.archived ? '（已归档）' : ''}`}
             onDragStart={(e) => { setDragId(t.id); e.dataTransfer.effectAllowed = 'move' }}
             onDragEnd={() => { setDragId(null); setDropTarget(null) }}
             onKeyDown={(e) => {
               if (e.target !== e.currentTarget || editing === t.id) return
               if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() }
             }}
             onClick={() => {
               if (editing === t.id) return
               props.onOverviewChange?.(false)
               props.onSelectProject(t.projectId)
               /* 选项目会同步该项目的默认会话；具体行的选择最后写，不能被默认值覆盖。 */
               props.threads.setActiveId(t.id)
             }}
             title={`${t.title} · 创建于 ${fmtWhen(t.createdAt)}`}>
          {editing === t.id ? (
            <InlineRenameInput className="cv3-session-edit" value={editText} original={t.title}
                   ariaLabel="对话名称"
                   onChange={setEditText}
                   onCommit={(name) => { setEditing(null); props.threads.rename(t.id, name) }}
                   onCancel={() => setEditing(null)} />
          ) : (
            <>
              {/* 两行：上面是标题，下面是时间或状态。一行挤标题和时间时，
                  标题常被截到只剩几个字，左栏又窄，读不出是哪一轮对话。 */}
              <span className="cv3-session-text">
                {/* 标题走共享规则：空白标题的兜底必须与侧栏一致，
                    否则同一个会话在两处可能显示成不同的名字。 */}
                <span className="cv3-session-name">{sessionDisplayTitle(t)}</span>
                <span className="cv3-session-sub">
                  {t.pinned && <UiIcon icon={Pin01} size="xs" className="cv3-session-pin" aria-label="已置顶" />}
                  {t.archived
                    ? <span className="cv3-session-flag">已归档</span>
                    : t.origin === 'local'
                      ? <span className="cv3-session-flag" title={t.localNote ?? '未保存到服务端'}>仅本页</span>
                      : (
                        /* 悬停给完整时间：列表里为紧凑用了相对时间，
                           但用户要能核对准确时刻。 */
                        <span className="cv3-session-time num" title={sessionTimeFull(t.updatedAt)}>
                          {fmtAgo(t.updatedAt)}
                        </span>
                      )}
                </span>
              </span>
            </>
          )}
          <div className="cv3-rowmenu-wrap">
            <button type="button" className="cv3-row-more" aria-label={`${t.title} 的操作`}
                    aria-expanded={rowMenu === t.id}
                    onClick={(e) => { e.stopPropagation(); setRowMenu(rowMenu === t.id ? null : t.id); setViewMenu(false) }}>
              <UiIcon icon={SemIcons.more} size="xs" />
            </button>
            {rowMenu === t.id && (
              /* 菜单整体拦掉点击冒泡：菜单项在会话行内部，而整行点击=切换会话。
                 不拦的话，点「删除对话」会先把会话切成这一条，删完再清空当前对话 ——
                 用户只是想删掉一条不相关的会话。 */
              <div className="cv3-menu cv3-rowmenu" role="menu" ref={flipMenuUp}
                   onClick={(e) => e.stopPropagation()}
                   onKeyDown={(e) => {
                     /* 拦冒泡后外层 document 的 Esc 监听收不到，菜单自己处理 Esc：关菜单、焦点回到「操作」钮，不连带关面板 */
                     e.stopPropagation()
                     if (e.key === 'Escape') {
                       e.preventDefault()
                       setRowMenu(null)
                       ;(e.currentTarget.parentElement?.querySelector('.cv3-row-more') as HTMLElement | null)?.focus()
                     }
                   }}>
                {/* 服务端会话暂无重命名端点：不提供会「只改本页却像已保存」的操作 */}
                {t.origin === 'local' ? (
                  <button type="button" role="menuitem"
                          onClick={() => { setEditing(t.id); setEditText(t.title); setRowMenu(null) }}>
                    <UiIcon icon={Pencil01} size="sm" /><span>重命名</span>
                  </button>
                ) : (
                  <button type="button" role="menuitem" disabled
                          title="服务端尚未提供会话重命名">
                    <UiIcon icon={Pencil01} size="sm" /><span>重命名（暂不可用）</span>
                  </button>
                )}
                {t.origin === 'local' && t.projectId && (
                  <button type="button" role="menuitem"
                          onClick={() => {
                            setRowMenu(null)
                            // 失败原因由 threads.createError 统一显示，这里不重复
                            void props.threads.retryCreate(t.id)
                          }}>
                    <UiIcon icon={SemIcons.check} size="sm" /><span>重试保存到服务端</span>
                  </button>
                )}
                <button type="button" role="menuitem"
                        onClick={() => {
                          const next = !t.pinned
                          props.threads.setPinned(t.id, next)
                          setRowMenu(null)
                          /* 仅本页视图偏好，真实可逆：撤销就是再调一次同一个 setter。 */
                          toast(next ? `已置顶「${t.title}」` : `已取消置顶「${t.title}」`,
                                { action: { label: '撤销', run: () => props.threads.setPinned(t.id, !next) } })
                        }}>
                  <UiIcon icon={Pin01} size="sm" />
                  <span>{t.pinned ? '取消置顶' : '置顶会话'}</span>
                </button>
                <button type="button" role="menuitem"
                        onClick={() => {
                          const next = !t.archived
                          props.threads.setArchived(t.id, next)
                          setRowMenu(null)
                          /* 仅本页视图偏好，真实可逆：撤销就是再调一次同一个 setter。 */
                          toast(next ? `已归档「${t.title}」` : `已取消归档「${t.title}」`,
                                { action: { label: '撤销', run: () => props.threads.setArchived(t.id, !next) } })
                        }}>
                  <UiIcon icon={Archive} size="sm" />
                  <span>{t.archived ? '取消归档' : '归档会话'}</span>
                </button>
                <button type="button" role="menuitem" data-danger
                        onClick={() => {
                          setRowMenu(null)
                          // 服务端会话是真的删（软删除，服务端保留审计），先确认再删：
                          // 删错了没法在本页撤销，恢复要另走接口。
                          if (t.origin === 'server'
                              && !window.confirm(`删除对话「${t.title}」？服务端将不再返回这条对话。`)) return
                          void props.threads.remove(t.id)
                        }}>
                  <UiIcon icon={SemIcons.trash} size="sm" />
                  <span>{t.origin === 'local' ? '丢弃这条草稿' : '删除对话'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
