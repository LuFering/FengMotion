/**
 * 项目条 —— 项目下的子视图（素材 / 交付）共用的一行导航。
 *
 * 原先这里还有「项目指挥中心」（callour-studio v2 复刻页整包 iframe 挂载），
 * 作者看过之后判定没用，已删除；项目列表也移进了创作对话的左栏。
 * 现在项目条只保留：回我的创作 / 当前项目名与阶段 / 子视图切换 / Agent 状态 / 进工作台。
 */
import { PROJECT_SUBVIEWS, STAGE_LABEL, type ProjectSummary } from '@/features/project/model/projects'
import { useHarnesses, availabilityOf, AVAILABILITY_LABEL } from '@/features/harness/hooks/useHarnesses'
import { useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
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
  const probe = useHarnesses()
  const selection = useHarnessSelection()
  const agentState = availabilityOf(probe, selection.harness).state
  const agentReady = agentState === 'available'
  const agentLabel = AVAILABILITY_LABEL[agentState]

  return (
    <div className="pj-bar">
      <Button variant="ghost" size="sm" className="pj-bar-back" type="button" onClick={onBack}>
        <Icon name="arrow-left" />返回我的创作
      </Button>
      <HintTooltip label={p.name} side="bottom">
        <span className="pj-bar-name">{p.name}</span>
      </HintTooltip>
      {view !== 'render' && <span className="pj-stage" data-s={p.stage}>{STAGE_LABEL[p.stage]}</span>}
      <nav className="pj-tabs" aria-label="项目子视图">
        {PROJECT_SUBVIEWS.map((v) => (
          <Button key={v.id} variant="ghost" size="sm" type="button"
            aria-current={view === v.id ? 'page' : undefined} disabled={v.state === 'todo'}
            onClick={() => { if (view !== v.id) onNav(v.id) }}>
            <Icon name={v.icon} />{v.label}
          </Button>
        ))}
      </nav>
      {/* Agent 状态读真实探测。原先固定「离线」，在 DSH 已接入后会误导用户。 */}
      {view !== 'render' && <span className="chip" title={agentReady ? 'Agent 已接入' : `Agent ${agentLabel}`}>
        <span className={agentReady ? 'dot ok' : 'dot off'} />{agentReady ? '已接入' : agentLabel}
      </span>}
      <Button variant="outline" size="sm" className="pj-bar-workbench" type="button" onClick={onOpenWorkbench} disabled={!!p.planned}>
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
