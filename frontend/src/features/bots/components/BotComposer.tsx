import { useMemo } from 'react'
import { identity } from '../model/team'
import { LeiBoxComposer, type ComposerAddMenuItem } from '@/features/chat/components/LeiBoxComposer'
import { AVAILABILITY_LABEL, ensureModelOptions, matchHarness, modelsOf, type HarnessProbe } from '@/features/harness/hooks/useHarnesses'
import { toComposerHarnesses } from '@/features/harness/model/selection'
import { HarnessModelPicker } from '@/features/harness/components/HarnessModelPicker'
import { setBotDraftText } from '../model/botDrafts'
import { updateBot } from '../model/botStore'
import type { Bot } from '../model/types'
import type { BotEngineView } from './useBotEngine'

/**
 * 输入区：工作台同款 LeiBoxComposer + 共享 HarnessModelPicker（支持固定/跟随当前选择、搜索、ACP 懒加载强度与失效模型保护）。
 * 选择写回 Bot 自己的 engine（每个 Bot 可固定引擎或恢复跟随全局），不改全局选择。
 */
export function BotComposer({ bot, draftKey, text, probe, engine, running, canStop, stopping, sendDisabled, block, onSubmit, onStop, focusKey, addMenu }: {
  bot: Bot
  draftKey: string
  text: string
  probe: HarnessProbe
  engine: BotEngineView
  running: boolean
  canStop: boolean
  stopping: boolean
  sendDisabled: boolean
  block: string | null
  onSubmit: (text: string) => void
  onStop: () => void
  focusKey: number
  /**
   * 输入框左下「+」的菜单。必须传非空：LeiBox 不传 addMenu 时会露出官方「+」，
   * 它只会打开本机文件选择、包装层并不读取，等于一个没反应的按钮。
   */
  addMenu: ComposerAddMenuItem[]
}) {
  const harnesses = useMemo(() => toComposerHarnesses(probe), [probe])
  const selected = matchHarness(probe.harnesses, engine.selection.harness)
  const backendModels = modelsOf(probe, selected?.id ?? engine.selection.harness).models
  const effectiveModel = engine.resolved.modelId
  const statusLabel = engine.modelInvalid
    ? '模型已失效'
    : (engine.state !== 'available' && engine.state !== 'checking' ? AVAILABILITY_LABEL[engine.state] : null)

  return (
    <div className="bt-composer-wrap">
      <div className="bt-lbx" data-blocked={sendDisabled || undefined}>
        <LeiBoxComposer
          focusRequestKey={focusKey}
          placeholder={`继续和${identity(bot).name}聊…`}
          harnesses={harnesses}
          harnessLoading={probe.listState === 'loading'}
          engineStatusLabel={statusLabel}
          harness={selected?.id ?? engine.resolved.harnessId}
          onHarnessChange={(id) => {
            const models = modelsOf(probe, id).models
            const chosen = models.find((m) => m.default) ?? models[0]
            updateBot(bot.id, { engine: { harness: id, model: chosen?.id, reasoningEffort: undefined } })
            if (chosen?.id) void ensureModelOptions(id, chosen.id)
          }}
          selectedModel={backendModels.length && !engine.modelInvalid ? effectiveModel : undefined}
          onModelChange={(model) => {
            const target = backendModels.find((m) => m.id === model)
            const nextEffort = engine.selection.reasoningEffort && target?.reasoningEfforts?.includes(engine.selection.reasoningEffort)
              ? engine.selection.reasoningEffort
              : undefined
            updateBot(bot.id, { engine: { harness: engine.resolved.harnessId, model, reasoningEffort: nextEffort } })
            void ensureModelOptions(engine.resolved.harnessId, model)
          }}
          onThinkingChange={(level) => updateBot(bot.id, { engine: { ...(bot.engine ?? engine.selection), reasoningEffort: level || undefined } })}
          selectedEffort={engine.resolved.effectiveEffort ?? null}
          modelTrigger="pill"
          modelPicker={
            <HarnessModelPicker
              selection={engine.selection}
              followsGlobal={engine.followsGlobal}
              onFollowGlobal={() => updateBot(bot.id, { engine: null })}
              onSelect={(next) => updateBot(bot.id, { engine: next })}
              variant="pill"
              disabled={running}
            />
          }
          showContextRing={false}
          busy={running}
          canStop={canStop}
          stopping={stopping}
          onStop={onStop}
          draft={text}
          // 每次输入同步写入内存。发送/停止切换会重挂输入框，卸载时不再回写旧值。
          onDraftChange={(next) => setBotDraftText(draftKey, next, text)}
          onSubmit={(payload) => onSubmit(payload.text)}
          addMenu={addMenu}
          addMenuLabel="Bot 设置与对话操作"
        />
      </div>
      {block && !running && <p className="bt-composer-hint" role="status">{block}</p>}
      {bot.outputMode === 'draft' && <p className="bt-composer-hint" data-tone="warn">这个 Bot 会直接改项目的工作稿</p>}
    </div>
  )
}
