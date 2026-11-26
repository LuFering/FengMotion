import { MenuSelect } from '@/shared/components/MenuSelect'
import { Group, NumberField } from '@/features/scene-editor/components/inspector/InspectorFields'
/* 只读复用 S2 的取色控件与样式（.lve-color 作用域 #pane-flow，编辑器就挂在其中）；不改对方文件。 */
import { ColorField } from '@/features/workbench/components/stage/live-edit/fields'
import '@/features/workbench/styles/workbench/live-edit.css'
import type { SceneDocument } from '@/features/scene-editor/model/types'

export interface SceneSpecGroupProps {
  document: SceneDocument
  native: boolean
  onDocument: (patch: Partial<SceneDocument>) => void
}

/**
 * 检查器的「场景规格」分组：编辑场景名称和时长（改时长会把图层时间收进新时长内）。
 * 原生场景可改画布尺寸、帧率和背景色；源工程场景只展示沿用的规格。
 */
export function SceneSpecGroup({ document, native, onDocument }: SceneSpecGroupProps) {
  return (
    <Group title="场景规格">
      <label className="se-field">
        <span>场景名称</span>
        <input
          aria-label="场景名称"
          value={document.name}
          onChange={(e) => onDocument({ name: e.target.value })}
        />
      </label>
      <NumberField
        label="场景时长（秒）"
        value={document.durationSeconds}
        min={0.5}
        max={600}
        step={0.1}
        onChange={(durationSeconds) =>
          onDocument({
            durationSeconds,
            layers: document.layers.map((l) => ({
              ...l,
              start: Math.min(l.start, durationSeconds - 0.01),
              end: Math.min(l.end, durationSeconds),
            })),
          })
        }
      />
      {native ? (
        <>
          <div className="se-field-row">
            <NumberField
              label="画布宽度"
              value={document.width}
              min={64}
              max={4096}
              step={2}
              onChange={(width) => onDocument({ width: Math.round(width / 2) * 2 })}
            />
            <NumberField
              label="画布高度"
              value={document.height}
              min={64}
              max={4096}
              step={2}
              onChange={(height) => onDocument({ height: Math.round(height / 2) * 2 })}
            />
          </div>
          <label className="se-field">
            <span>帧率</span>
            <MenuSelect label="" className="se-menu" ariaLabel="帧率" value={String(document.fps)}
              options={[24, 25, 30, 60].map((v) => ({ value: String(v), label: `${v} fps` }))}
              onChange={(v) => onDocument({ fps: Number(v) })} />
          </label>
          {/* 色块 + 十六进制：原生取色框在深色主题里只剩一圈白边空框，看不出当前是什么颜色。
              复用工作台实时编辑的 ColorField（只读引用）。只在取色器关闭或回车时写回：
              拖动中逐次写入会让每一帧都成为一个撤销点。 */}
          <div className="se-field se-color-field">
            <span>背景颜色</span>
            <ColorField
              label="背景颜色"
              value={document.background}
              onInput={() => {}}
              onCommit={(background) => onDocument({ background })}
            />
          </div>
        </>
      ) : (
        <p className="se-caption">
          {document.width} × {document.height} · {document.fps} fps
          <br />
          尺寸沿用源工程。时长调整会按比例重映射原动画时间轴。
        </p>
      )}
    </Group>
  )
}
