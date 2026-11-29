/**
 * 步骤画布里的引擎 / 模型选择（可见、可改，不是读隐藏默认值）。
 *
 * 数据与首页、对话输入区同一份：`useHarnesses` 探测清单 + `readHarnessSelection` 当前选择；
 * 写入也走 `setHarnessSelection`，切换后全局选择一致。只显示后端清单里真实存在的模型，
 * 未接入的引擎标注并禁用，不假装可选。
 */
import { useState } from 'react'
import { HARNESSES } from '@/features/harness/model/harnesses'
import { setHarnessSelection, useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { AVAILABILITY_LABEL, availabilityOf, matchHarness, modelsOf, useHarnesses } from '@/features/harness/hooks/useHarnesses'
import { MenuSelect } from '@/shared/components/MenuSelect'

export function SourceEnginePicker({ disabled }: { disabled?: boolean }) {
  const selection = useHarnessSelection()
  const probe = useHarnesses()
  const [open, setOpen] = useState(false)
  const matched = matchHarness(probe.harnesses, selection.harness)
  const state = availabilityOf(probe, selection.harness)
  const local = HARNESSES.find((item) => item.id === (matched?.id === 'dsh-sdk' ? 'deepseek' : matched?.id ?? selection.harness))
  const models = modelsOf(probe, selection.harness).models
  const ready = state.state === 'available'
  const modelLabel = selection.model ?? models.find((m) => m.default)?.id ?? models[0]?.id ?? '默认模型'
  const modelDisplay = models.find(m => m.id === modelLabel)?.label ?? modelLabel
  const engineName = local?.name ?? matched?.name ?? selection.harness

  return (
    <div className="ssw-engine" data-ready={ready || undefined}>
      <button
        type="button"
        className="ssw-engine-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        title={ready ? '切换执行引擎与模型' : state.note ?? '这个引擎还没接入'}
        onClick={() => setOpen((value) => !value)}
      >
        <i className="fm-dot" data-s={ready ? 'done' : 'waiting'} aria-hidden="true" />
        <b>{engineName}</b>
        <span>{ready ? modelDisplay : AVAILABILITY_LABEL[state.state]}</span>
      </button>
      {open && (
        <div className="ssw-engine-pop" role="dialog" aria-label="执行引擎与模型">
          <div className="ssw-engine-group">
            <span className="ssw-engine-label">执行引擎</span>
            <MenuSelect
              label=""
              ariaLabel="执行引擎"
              value={matched?.id ?? selection.harness}
              options={(probe.harnesses.length ? probe.harnesses : HARNESSES.map((h) => ({ id: h.id, name: h.name, status: h.ready ? 'available' : 'not_connected' }))).map((h) => {
                const availability = availabilityOf(probe, h.id)
                return { value: h.id, label: `${h.name}${availability.state === 'available' ? '' : `（${AVAILABILITY_LABEL[availability.state]}）`}`, disabled: availability.state !== 'available' }
              })}
              onChange={(id) => {
                const first = modelsOf(probe, id).models[0]?.id
                setHarnessSelection({ harness: id, model: first, reasoningEffort: undefined })
                setOpen(false)
              }}
            />
          </div>
          <div className="ssw-engine-group">
            <span className="ssw-engine-label">模型</span>
            {models.length === 0
              ? <p className="ssw-engine-note">{probe.listState === 'loading' ? '正在探测模型…' : '后端还没返回这个引擎的模型；将用后端默认模型。'}</p>
              : <MenuSelect
                label=""
                ariaLabel="模型"
                value={modelLabel}
                options={models.map((m) => ({ value: m.id, label: m.id === modelLabel && selection.model === undefined ? `${m.label}（默认）` : m.label }))}
                onChange={(id) => { setHarnessSelection({ harness: selection.harness, model: id }); setOpen(false) }}
              />}
          </div>
        </div>
      )}
    </div>
  )
}
