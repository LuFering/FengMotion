import { Icon } from '@/features/reference/components/RefIcon'
import { Button } from '@/shared/ui/button'

export interface RefCatalogErrorProps {
  catalogError: string
  onRetry?: () => void
}

/** 参考片库读取失败时的整页提示，显示错误信息并提供重试。 */
export function RefCatalogError({ catalogError, onRetry }: RefCatalogErrorProps) {
  return (
    <div className="rfc rfc-empty-state">
      <div className="rfc-empty-card">
        <div className="rfc-empty-icon" aria-hidden="true"><Icon name="film" /></div>
        <h2 className="rfc-empty-title">参考片库读取失败</h2>
        <p className="rfc-empty-desc">{catalogError}</p>
        <Button type="button" className="rfc-empty-btn" onClick={onRetry ?? (() => window.location.reload())}>
          重试
        </Button>
      </div>
    </div>
  )
}
