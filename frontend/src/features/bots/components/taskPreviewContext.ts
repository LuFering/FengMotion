import { createContext, useContext, useEffect, useId, type Dispatch, type SetStateAction } from 'react'

type Target = { owner: string; projectId: string; taskId: string }
export type Sources = { pointer?: Target; keyboard?: Target }
export const Preview = createContext<Target | undefined>(undefined)
export const Publish = createContext<Dispatch<SetStateAction<Sources>>>(() => {})

export function usePreviewTaskId(projectId?: string) {
  const preview = useContext(Preview)
  return preview?.projectId === projectId ? preview?.taskId : undefined
}

export function useTaskPreview(projectId?: string | null, taskId?: string) {
  const publish = useContext(Publish)
  const owner = useId()
  useEffect(() => () => {
    publish(s => s.pointer?.owner === owner || s.keyboard?.owner === owner
      ? { pointer: s.pointer?.owner === owner ? undefined : s.pointer, keyboard: s.keyboard?.owner === owner ? undefined : s.keyboard }
      : s)
  }, [owner, projectId, taskId, publish])
  if (!projectId || !taskId) return {}
  const set = (source: keyof Sources, active: boolean) => {
    publish(s => !active && s[source]?.owner !== owner ? s
      : { ...s, [source]: active ? { owner, projectId, taskId } : undefined })
  }
  return {
    onPointerEnter: () => set('pointer', true),
    onPointerLeave: () => set('pointer', false),
    onPointerCancel: () => set('pointer', false),
    onFocus: (event: React.FocusEvent<HTMLElement>) => set('keyboard', event.target.matches(':focus-visible')),
    onBlur: () => set('keyboard', false),
  }
}
