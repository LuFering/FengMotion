import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'

const selected = [
  '[aria-selected="true"]', '[aria-current="page"]', '[aria-current="true"]',
  '[aria-checked="true"]', '[aria-pressed="true"]', '[data-active]',
].map(selector => ':scope > ' + selector).join(', ')

interface IndicatorOptions {
  selector?: string
  /** Logical selection. A direct child with matching data-key can also be the target. */
  activeKey?: string | number | boolean | null
  /** Additional layout inputs such as filtered items or collapsed state. */
  deps?: readonly unknown[]
  /** Continue a switch across separately mounted pages with the same navigation. */
  initialSelector?: string
}

interface Box { x: number; y: number; width: number; height: number }

// Both rectangles move with the viewport. Undo any scale on an opening dialog
// and account for the scrollport's border before converting to content space.
function measure(root: HTMLElement, item: HTMLElement): Box {
  const parent = root.getBoundingClientRect()
  const rect = item.getBoundingClientRect()
  if (!parent.width || !parent.height || !rect.width || !rect.height) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }
  // offsetWidth rounds to whole pixels. Use the fractional layout size so
  // even the final fraction of a dialog's scale transition is accounted for.
  const style = getComputedStyle(root)
  const borderBox = style.boxSizing === 'border-box'
  const width = borderBox ? parseFloat(style.width) : root.offsetWidth
  const height = borderBox ? parseFloat(style.height) : root.offsetHeight
  const scaleX = width && Math.abs(parent.width - width) > 0.001 ? parent.width / width : 1
  const scaleY = height && Math.abs(parent.height - height) > 0.001 ? parent.height / height : 1
  return {
    x: (rect.left - parent.left) / scaleX - root.clientLeft + root.scrollLeft,
    y: (rect.top - parent.top) / scaleY - root.clientTop + root.scrollTop,
    width: rect.width / scaleX,
    height: rect.height / scaleY,
  }
}

function translate(box: Box) {
  return `translate3d(${box.x}px, ${box.y}px, 0)`
}

function bindIndicator(root: HTMLElement, thumb: HTMLElement) {
  let current: HTMLElement | null = null
  let box: Box | undefined
  let options: IndicatorOptions | undefined
  let frame = 0

  function place(next: Box, animate: boolean) {
    const previous = box
    box = next
    thumb.removeAttribute('data-hidden')
    if (!animate || !previous) {
      thumb.setAttribute('data-instant', '')
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => thumb.removeAttribute('data-instant'))
    } else if (previous.width !== next.width || previous.height !== next.height) {
      // Invert the size change once, then interpolate only transform. When
      // interrupted, continue from the visible rectangle, not the last target.
      const from = measure(root, thumb)
      thumb.setAttribute('data-instant', '')
      thumb.style.transform = `${translate(from)} scale(${from.width / next.width}, ${from.height / next.height})`
      // Commit the inverted transform before enabling the transition.
      void getComputedStyle(thumb).transform
      thumb.removeAttribute('data-instant')
    }
    thumb.style.width = next.width + 'px'
    thumb.style.height = next.height + 'px'
    thumb.style.transform = translate(next)
  }

  function sync(next: IndicatorOptions, resize = false) {
    const active = root.querySelector<HTMLElement>(next.selector ?? selected) ??
      (!next.selector && next.activeKey != null
        ? root.querySelector<HTMLElement>(`:scope > [data-key="${CSS.escape(String(next.activeKey))}"]`)
        : null)
    const changed = active !== current || next.activeKey !== options?.activeKey
    const initial = !options && next.initialSelector
    options = next
    if (current !== active) {
      if (current) observer.unobserve(current)
      current = active
      if (active) observer.observe(active)
    }
    const target = active && measure(root, active)
    if (!target?.width || !target.height) {
      box = undefined
      thumb.setAttribute('data-hidden', '')
      return
    }

    // The first observer delivery for a newly selected item must not cancel
    // an in-flight slide. A real layout change, even mid-slide, snaps in place.
    if (box && Math.abs(box.x - target.x) < 0.01 && Math.abs(box.y - target.y) < 0.01 &&
        Math.abs(box.width - target.width) < 0.01 && Math.abs(box.height - target.height) < 0.01) return
    const origin = initial && root.querySelector<HTMLElement>(initial)
    if (origin && origin !== active) {
      const start = measure(root, origin)
      if (start.width && start.height) {
        place(start, false)
        void getComputedStyle(thumb).transform
        thumb.removeAttribute('data-instant')
      }
    }
    // Wrapping and responsive reflow must never send a pill diagonally.
    const sameAxis = box && (Math.abs(box.x - target.x) < 1 || Math.abs(box.y - target.y) < 1)
    const layout = box && Math.abs(box.y - target.y) >= 1 ? getComputedStyle(root) : null
    const wrapped = layout && (layout.flexWrap === 'wrap' ||
      (layout.display.endsWith('grid') && layout.gridTemplateColumns.includes(' ')))
    place(target, !!sameAxis && !wrapped && changed && !resize)
  }

  const observer = new ResizeObserver(() => {
    if (options) sync(options, true)
  })
  observer.observe(root)
  return {
    update(next: IndicatorOptions) {
      if (options && current && root.contains(current) &&
          next.activeKey !== undefined && options.activeKey === next.activeKey &&
          options.selector === next.selector && next.deps?.length === options.deps?.length &&
          !next.deps?.some((dep, i) => !Object.is(dep, options?.deps?.[i]))) return
      sync(next)
    },
    disconnect() {
      cancelAnimationFrame(frame)
      observer.disconnect()
    },
  }
}

/** Attach the returned ref to the track. A callback ref also covers conditional
 * mounts and portals whose DOM is attached after their owner has rendered. */
export function useSlidingIndicator<T extends HTMLElement = HTMLElement>({
  containerRef, ...options
}: IndicatorOptions & { containerRef?: RefObject<T | null> } = {}) {
  const binding = useRef<ReturnType<typeof bindIndicator> | null>(null)
  const committed = useRef<IndicatorOptions | null>(null)
  useLayoutEffect(() => {
    committed.current = options
    binding.current?.update(options)
  })
  return useCallback((root: T | null) => {
    binding.current?.disconnect()
    binding.current = null
    if (containerRef) containerRef.current = root
    const thumb = root?.querySelector<HTMLElement>(':scope > .fm-slide-thumb')
    if (root && thumb) {
      binding.current = bindIndicator(root, thumb)
      if (committed.current) binding.current.update(committed.current)
    }
  }, [containerRef])
}
