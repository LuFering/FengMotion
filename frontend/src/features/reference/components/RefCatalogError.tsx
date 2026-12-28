import { ErrorState } from '@/shared/components/fm/ErrorState'

export interface RefCatalogErrorProps {
  catalogError: string
  onRetry?: () => void
}

/** 参考片库读取失败时的整页提示，显示错误信息并提供重试。 */
export function RefCatalogError({ catalogError, onRetry }: RefCatalogErrorProps) {
  return (
    <div className="rfc rfc-empty-state">
      <ErrorState title="参考片库读取失败" body={catalogError} onRetry={onRetry ?? (() => window.location.reload())} />
    </div>
  )
}
