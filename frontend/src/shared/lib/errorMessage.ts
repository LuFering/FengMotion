/** 部分旧服务或网关仅返回错误状态。失败提示始终有文字，不能被当作空闲或加载中。 */
export function errorMessage(error: unknown, fallback: string): string {
  return (error instanceof Error && error.message.trim()) || fallback
}
