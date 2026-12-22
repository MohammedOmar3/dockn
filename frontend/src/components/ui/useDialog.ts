import { useEffect, useRef } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

/** Open dialogs, oldest first. Only the top one answers the keyboard. */
const stack: symbol[] = []

/**
 * Keyboard behaviour every dialog shares: focus moves in when it opens, Tab stays inside,
 * Escape closes the top one, and focus returns to where it was.
 */
export function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    const id = Symbol('dialog')
    stack.push(id)
    const before = document.activeElement as HTMLElement | null
    const panel = ref.current
    // An autofocused field has focus already; otherwise the panel itself takes it.
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })

    const onKey = (e: KeyboardEvent) => {
      if (stack.at(-1) !== id) return
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        closeRef.current()
        return
      }
      if (e.key !== 'Tab' || !panel) return
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0)
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === panel || !panel.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      stack.splice(stack.indexOf(id), 1)
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [open])

  return ref
}
