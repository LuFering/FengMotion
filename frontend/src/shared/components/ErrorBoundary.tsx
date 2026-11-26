import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * 渲染异常兜底。React 没有错误边界时，任何一处渲染异常（包括按需加载的分包 404）
 * 都会卸载整棵树，页面只剩黑屏、没有任何出口。
 *
 * fallback 拿到错误与 reset：reset 清掉错误态重新渲染子树（分包类失败配合重新 import 才有意义）。
 */
export class ErrorBoundary extends Component<
  { children: ReactNode; fallback: (error: Error, reset: () => void) => ReactNode; onError?: (error: Error, info: ErrorInfo) => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.props.onError?.(error, info)
  }

  reset = () => this.setState({ error: null })

  render() {
    return this.state.error ? this.props.fallback(this.state.error, this.reset) : this.props.children
  }
}
