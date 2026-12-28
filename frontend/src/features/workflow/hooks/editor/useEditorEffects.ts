import type * as React from 'react'
import { useEffect, useRef } from 'react'
import { evaluateGate, type GateEval, type WorkflowDef } from '@/features/workflow/services/workflowService'
import { GATE_DEFS } from '@/features/workflow/model/workflowTemplates'
import type { Edge, ReactFlowInstance, Node } from '@xyflow/react'
import type { FmNode } from '@/features/workflow/model/editorNodes'
import { canvasSafeArea, fitCanvas, layoutNodes, reframeCanvas } from '@/features/workflow/hooks/editor/canvasFrame'

export interface UseEditorEffectsArgs {
  flow: ReactFlowInstance<Node, Edge>
  initial: WorkflowDef | null
  nodesInitialized: boolean
  setNodes: React.Dispatch<React.SetStateAction<FmNode[]>>
  setPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  snapshot: () => WorkflowDef | null
  wrapRef: React.RefObject<HTMLDivElement | null>
}

/** 工作流编辑器的画布副作用：把门禁评估与泳道摘要注入节点，首次载入与窗口变化时适配视图，窄屏时收起侧栏。 */
export function useEditorEffects({ flow, initial, nodesInitialized, setNodes, setPanelOpen, snapshot, wrapRef }: UseEditorEffectsArgs) {
  const initialFramed = useRef(false)
  /* Gate 评估与泳道摘要注入节点数据（Gate 口径与首页一致，来自服务层 evaluateGate） */
  useEffect(() => {
    const snap = snapshot()
    if (!snap) return
    const gateEvalById = new Map<string, GateEval>()
    for (const gn of snap.nodes.filter((x) => x.type === 'gate')) {
      gateEvalById.set(gn.id, evaluateGate(snap, gn))
    }
    const gateIdByStage = new Map<number, string>()
    for (const [letter, gdef] of Object.entries(GATE_DEFS)) {
      const gn = snap.nodes.find((x) => x.type === 'gate' && String(x.params.gate ?? '') === letter)
      if (gn) gateIdByStage.set(gdef.afterStage, gn.id)
    }
    const DECISION_TXT: Record<string, string> = { confirmed: '已确认', pending: '待确认', 'not-started': '未开始' }
    setNodes((prev) => {
      let changed = false
      const next = prev.map((n) => {
        if (n.data.defType === 'gate') {
          const ev = gateEvalById.get(n.id)
          if (!ev) return n
          const prevKey = n.data.gateEval ? JSON.stringify(n.data.gateEval) : ''
          if (prevKey === JSON.stringify(ev)) return n
          changed = true
          return { ...n, data: { ...n.data, gateEval: ev } }
        }
        if (n.type === 'lane') {
          const kids = snap.nodes.filter((x) => x.parentId === n.id && x.type === 'artifact')
          const present = kids.filter((k) => String(k.params.status ?? 'missing') !== 'missing').length
          let sum = `${kids.length} 项产物 · 有 ${present} · 缺 ${kids.length - present}`
          const gid = gateIdByStage.get(Number(n.data.params.stage))
          const ev = gid ? gateEvalById.get(gid) : undefined
          if (ev) sum += ` · ${ev.label.replace(' · ', ' ')} ${ev.stale ? '已确认·已失效' : DECISION_TXT[ev.decision]}`
          if (n.data.laneSummary === sum) return n
          changed = true
          return { ...n, data: { ...n.data, laneSummary: sum } }
        }
        return n
      })
      return changed ? next : prev
    })
  }, [setNodes, snapshot])

  useEffect(() => {
    if (!nodesInitialized || initialFramed.current) return
    initialFramed.current = true
    const shown = flow.getNodes().filter((n) => n.type !== 'lane' && (!initial || initial.path !== 'structured' || n.parentId === 'lane-0'))
    /* 适应完成前画布内容是隐藏的（workflow-editor.css `data-framed`），打开时不再先闪一帧 100% */
    /* 按安全区取景：底部工具条下面不放节点 */
    void fitCanvas(flow, wrapRef.current, { nodes: shown.map((node) => ({ id: node.id })) })
      .finally(() => wrapRef.current?.setAttribute('data-framed', ''))
  }, [nodesInitialized, flow, initial, wrapRef])

  useEffect(() => {
    const host = wrapRef.current
    if (!nodesInitialized || !host) return
    let frame = 0
    let viewport = `${window.innerWidth}:${window.innerHeight}`
    let size = { width: host.clientWidth, height: host.clientHeight }
    const observer = new ResizeObserver(() => {
      const wrap = wrapRef.current
      if (!wrap) return
      const next = `${window.innerWidth}:${window.innerHeight}`
      const nextSize = { width: wrap.clientWidth, height: wrap.clientHeight }
      // 侧栏在窗口跨断点后还会继续收缩。每次尺寸变化都按选中节点定位，
      // 避免最后一次回调重新缩放整图，把选中节点推出可见区域。
      const picked = nextSize.width < 760 && layoutNodes(flow).find(n => n.selected)
      if (wrap.closest('.wfe[data-log]') && (size.width !== nextSize.width || size.height !== nextSize.height)) {
        // 运行记录替代详情后按整图取景，避免沿用刚才聚焦的单个节点。
        cancelAnimationFrame(frame)
        viewport = next
        size = nextSize
        frame = requestAnimationFrame(() => { void fitCanvas(flow, wrap, { nodes: layoutNodes(flow).map(n => ({ id: n.id })) }) })
        return
      }
      if (picked && (size.width !== nextSize.width || size.height !== nextSize.height)) {
        cancelAnimationFrame(frame)
        viewport = next
        size = nextSize
        frame = requestAnimationFrame(() => {
          const pair = new Set([picked.id])
          for (const edge of flow.getEdges()) {
            if (edge.sourceHandle !== 'notes') continue
            if (edge.source === picked.id) pair.add(edge.target)
            if (edge.target === picked.id) pair.add(edge.source)
          }
          const bounds = flow.getNodesBounds([...pair])
          const safe = canvasSafeArea(wrap)
          const available = wrap.clientWidth - safe.left - safe.right
          const zoom = Math.min(1, Math.max(0.55, available / Math.max(1, bounds.width)))
          void flow.setViewport({
            x: safe.left + available / 2 - (bounds.x + bounds.width / 2) * zoom,
            y: wrap.clientHeight / 2 - (bounds.y + bounds.height / 2) * zoom,
            zoom,
          })
        })
        return
      }
      if (size.width < 760 && nextSize.width >= 760) {
        cancelAnimationFrame(frame)
        viewport = next
        size = nextSize
        frame = requestAnimationFrame(() => { void fitCanvas(flow, wrap) })
        return
      }
      if (next === viewport) {
        /* 窗口没变、画布尺寸变了（左栏 / 检查器 / 运行记录开合）：原来整张图都看得见，就按新区域重新适配，
           两侧节点不会被截或被盖；正放大看局部时只平移半个宽度差，画面中心不跟着跑 */
        if (nextSize.width !== size.width || nextSize.height !== size.height) {
          if (!reframeCanvas(flow, wrap, size, nextSize) && nextSize.width !== size.width) {
            const { x, y, zoom } = flow.getViewport()
            void flow.setViewport({ x: x + (nextSize.width - size.width) / 2, y, zoom })
          }
          size = nextSize
        }
        return
      }
      viewport = next
      size = nextSize
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        void fitCanvas(flow, wrapRef.current, { nodes: layoutNodes(flow).map(n => ({ id: n.id })) })
      })
    })
    observer.observe(host)
    return () => { cancelAnimationFrame(frame); observer.disconnect() }
  }, [nodesInitialized, flow, wrapRef])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 760px)')
    const adapt = () => { if (query.matches) setPanelOpen(false) }
    query.addEventListener('change', adapt)
    return () => query.removeEventListener('change', adapt)
  }, [setPanelOpen])
}
