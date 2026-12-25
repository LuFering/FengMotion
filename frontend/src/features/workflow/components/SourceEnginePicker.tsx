/**
 * 步骤画布里的引擎 / 模型选择（可见、可改，复用共享 HarnessModelPicker）。
 *
 * 与首页、工作台、Bot 共用同一份 `useHarnesses` 探测清单与 `useHarnessSelection` 选择状态：
 * - 支持 dsh-sdk / codex / claude / opencode / agy 及未知品牌；
 * - 支持按模型切换真实思考强度与 ACP 懒加载选项；
 * - 显式模型失效时保留原值并要求重选，不静默替换；
 * - 支持单项重新检测。
 */
import { setHarnessSelection, useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { HarnessModelPicker } from '@/features/harness/components/HarnessModelPicker'

export function SourceEnginePicker({ disabled }: { disabled?: boolean }) {
  const selection = useHarnessSelection()

  return (
    <div className="ssw-engine">
      <HarnessModelPicker
        selection={selection}
        onSelect={(next) => setHarnessSelection(next)}
        variant="compact"
        disabled={disabled}
        side="bottom"
        align="end"
      />
    </div>
  )
}
