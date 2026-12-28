"use client"

import * as React from "react"
import { cn } from "cn"
import { Tooltip as TooltipPrimitive } from "radix-ui"

const TooltipProviderContext = React.createContext(false)

function TooltipProvider({
  delayDuration = 180,
  skipDelayDuration = 260,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipProviderContext.Provider value={true}>
      <TooltipPrimitive.Provider
        data-slot="tooltip-provider"
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        {...props}
      >
        {children}
      </TooltipPrimitive.Provider>
    </TooltipProviderContext.Provider>
  )
}

function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({
  className,
  sideOffset = 8,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={cn("fm-tooltip", className)}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

/**
 * 统一悬浮提示封装：
 * - `enabled === false` 时直接透传子节点，零弹窗与零原生 title 干扰（例如导航栏展开态）
 * - `enabled === true` 时以全站统一的精致微浮标签展示主文案、可选副标/计数与等宽快捷键键帽
 */
function HintTooltip({
  enabled = true,
  label,
  meta,
  kbd,
  side = "right",
  sideOffset = 10,
  children,
}: {
  enabled?: boolean
  label: React.ReactNode
  meta?: React.ReactNode
  kbd?: string | string[]
  side?: "top" | "right" | "bottom" | "left"
  sideOffset?: number
  children: React.ReactElement
}) {
  const hasProvider = React.useContext(TooltipProviderContext)
  if (!enabled) return children
  const keys = Array.isArray(kbd) ? kbd : kbd ? [kbd] : []
  const content = (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} sideOffset={sideOffset}>
        <span className="fm-tooltip-label">{label}</span>
        {meta !== undefined && meta !== null && meta !== "" && (
          <span className="fm-tooltip-meta">{meta}</span>
        )}
        {keys.length > 0 && (
          <span className="fm-tooltip-keys" aria-hidden="true">
            {keys.map((key) => (
              <kbd key={key} className="fm-tooltip-kbd">{key}</kbd>
            ))}
          </span>
        )}
      </TooltipContent>
    </Tooltip>
  )
  return hasProvider ? content : <TooltipProvider>{content}</TooltipProvider>
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, HintTooltip }
