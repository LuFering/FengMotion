import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { DIAGNOSTIC_LABEL } from '@/features/chat/model/conversationFormat'
import { SystemDivider } from '@/features/chat/components/conversation/SystemDivider'
import type { ChatMessage } from '@/features/chat/hooks/useChat'

/**
 * 一条回复的过程诊断：压缩 / token 上限 / 重试 / 中断。
 *
 * <p>挂在所属回复下面，而不是只看最后一条：以前只取最后一条 AI 回复的诊断，
 * 前面各轮发生过的压缩、截断一翻回去就看不到了，而它正是在解释「那一轮为什么不对劲」。</p>
 *
 * <p>只在真发生过时出现；压缩、重试不算失败，只有 token 上限会截断，整条换警示色。</p>
 */
export function DiagnosticsDivider({ diagnostics }: { diagnostics: ChatMessage['diagnostics'] }) {
  if (!diagnostics || diagnostics.length === 0) return null
  return (
    <SystemDivider tone={diagnostics.some((d) => d.kind === 'max-tokens') ? 'warn' : 'neutral'}>
      <span className="cv3-diagnostic">
        {diagnostics.map((d, i) => (
          <span key={`${d.kind}-${i}`} data-kind={d.kind}>
            {d.kind === 'max-tokens' ? <UiIcon icon={SemIcons.warning} size="xs" />
              : d.kind === 'compaction' ? <UiIcon icon={SemIcons.minimize} size="xs" />
              : d.kind === 'selection' ? <UiIcon icon={SemIcons.check} size="xs" />
              : d.kind === 'retry' || d.kind === 'session_reset' ? <UiIcon icon={SemIcons.refresh} size="xs" />
              : <UiIcon icon={SemIcons.cancel} size="xs" />}
            {d.detail ?? DIAGNOSTIC_LABEL[d.kind]}
          </span>
        ))}
      </span>
    </SystemDivider>
  )
}
