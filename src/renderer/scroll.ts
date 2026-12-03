import { useEffect, useRef, type RefObject } from 'react'
import { view } from './store'

type Scroll = { id: string; group: string; fraction: number }
const listeners = new Set<(event: Scroll) => void>()
export function trackScroll(element: HTMLElement, id: string, group: string | null, initial: number) {
  let frame = 0
  let remote = false
  element.scrollTop = initial
  const sync = (event: Scroll) => {
    if (!group || event.group !== group || event.id === id || !element.getClientRects().length) return
    const target = event.fraction * (element.scrollHeight - element.clientHeight)
    if (Math.abs(element.scrollTop - target) < 2) return
    remote = true
    element.scrollTop = target
  }
  const onScroll = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!element.getClientRects().length) { remote = false; return }
      view(id, { scroll: Math.round(element.scrollTop) })
      const range = element.scrollHeight - element.clientHeight
      if (!remote && group && range > 0) for (const listener of listeners) {
        listener({ id, group, fraction: element.scrollTop / range })
      }
      remote = false
    })
  }
  listeners.add(sync)
  element.addEventListener('scroll', onScroll, { passive: true })
  return () => {
    cancelAnimationFrame(frame)
    listeners.delete(sync)
    element.removeEventListener('scroll', onScroll)
  }
}
export function useScroll(ref: RefObject<HTMLDivElement | null>, id: string, group: string | null, initial: number) {
  const saved = useRef(initial)
  useEffect(() => trackScroll(ref.current!, id, group, saved.current), [ref, id, group])
}

export const mermaidInsertEvent = 'egomemo:insert-mermaid'
export const selectionEvent = 'egomemo:copy-selection'
export const findEvent = 'egomemo:find-in-pane'
export const keyIsComposing = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229
