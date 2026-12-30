import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { PROJECT_SUBVIEWS, STAGE_LABEL, type ProjectSummary } from '@/features/project/model/projects'
import { useHarnesses, availabilityOf, AVAILABILITY_LABEL } from '@/features/harness/hooks/useHarnesses'
import { useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { Button } from '@/shared/ui/button'
import { UiIcon, resolveSpriteIcon } from '@/shared/icons/UiIcon'

/** 历史雪碧图名 → 统一 UiIcon */
function Icon({ name, className = 'ui-icon' }: { name: string; className?: string }) {
  const resolved = resolveSpriteIcon(name)
  return (
    <UiIcon
      icon={resolved.icon}
      size="sm"
      fill={resolved.filled ? 'currentColor' : undefined}
      className={className}
    />
  )
}

export function ProjectBar({ project: p, view, onNav, onBack, onOpenWorkbench }: {
  project: ProjectSummary
  view: string
  onNav: (id: string) => void
  onBack: () => void
  onOpenWorkbench: () => void
}) {
  /* 按当前选中引擎的真实探测显示状态，不再硬编码 deepseek。 */
  const navRef = useSlidingIndicator({ activeKey: view })
  const probe = useHarnesses()
  const selection = useHarnessSelection()
  const agentState = availabilityOf(probe, selection.harness).state
  const agentReady = agentState === 'available'
  const agentLabel = AVAILABILITY_LABEL[agentState]

  return (
    <div className="pj-bar">
      <Button variant="ghost" className="pj-bar-back" type="button" onClick={onBack} title="回我的创作">
        <Icon name="arrow-left" />我的创作
      </Button>
      <span className="pj-bar-name" title={p.name}>{p.name}</span>
      {view !== 'render' && <span className="pj-stage" data-s={p.stage}>{STAGE_LABEL[p.stage]}</span>}
      <span className="spacer" />
      <nav ref={navRef} className="pj-tabs fm-slide fm-slide-track" aria-label="项目子视图">
        <span className="fm-slide-thumb" aria-hidden="true" />
        {PROJECT_SUBVIEWS.map((v) => (
          <button key={v.id} type="button" aria-pressed={view === v.id}
                  onClick={() => onNav(v.id)}>
            {v.label}{v.state === 'todo' && <i title="未实现">·</i>}
          </button>
        ))}
      </nav>
      {/* Agent 状态读真实探测。原先固定「离线」，在 DSH 已接入后会误导用户。 */}
      {view !== 'render' && <span className="chip" title={agentReady ? 'Agent 已接入' : `Agent ${agentLabel}`}>
        <span className={agentReady ? 'dot ok' : 'dot off'} />{agentReady ? '已接入' : agentLabel}
      </span>}
      <Button variant="outline" className="mini" type="button" onClick={onOpenWorkbench} disabled={!!p.planned}>
        <Icon name="clapperboard" />返回工作台
      </Button>
    </div>
  )
}

/** 没有项目时的兜底：项目管理组里的子视图都要"当前项目" */
export function PickProject({ onBack }: { onBack: () => void }) {
  return (
    <div className="pj-pick">
      <Icon name="folder-open" />
      <h2>还没选项目</h2>
      <p>素材和交付都挂在具体项目上。</p>
      <button className="mini mini-strong" type="button" onClick={onBack}>去项目列表</button>
    </div>
  )
}
