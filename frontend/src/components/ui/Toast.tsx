import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, Info, X } from 'lucide-react'

type ToastKind = 'success' | 'error' | 'info'

export interface ToastAction {
  label: string
  onClick: () => void
}

interface ToastItem {
  id: number
  message: string
  kind: ToastKind
  action?: ToastAction
}

interface ToastApi {
  show: (opts: { message: string; kind?: ToastKind; action?: ToastAction }) => void
  success: (message: string, action?: ToastAction) => void
  error: (message: string) => void
  info: (message: string, action?: ToastAction) => void
}

const ToastContext = createContext<ToastApi | null>(null)
const LIFETIME_MS = 5000
let nextId = 1

function ToastView({ item, onClose }: { item: ToastItem; onClose: (id: number) => void }) {
  const timer = useRef<number>()
  const start = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => onClose(item.id), LIFETIME_MS)
  }, [item.id, onClose])
  const stop = useCallback(() => window.clearTimeout(timer.current), [])
  useEffect(() => {
    start()
    return stop
  }, [start, stop])

  const Icon = item.kind === 'error' ? AlertCircle : item.kind === 'info' ? Info : Check
  return (
    <div
      role={item.kind === 'error' ? 'alert' : 'status'}
      onMouseEnter={stop}
      onMouseLeave={start}
      onFocus={stop}
      onBlur={start}
      className="pointer-events-auto flex items-center gap-4 rounded-card bg-ink py-3 pl-4 pr-2 text-sm text-paper shadow-float animate-slide-up"
    >
      <Icon className={item.kind === 'error' ? 'h-4 w-4 shrink-0 text-error' : 'h-4 w-4 shrink-0'} aria-hidden="true" />
      <span className="min-w-0 flex-1">{item.message}</span>
      {item.action && (
        <button
          type="button"
          className="min-h-8 rounded px-2 font-semibold underline underline-offset-4 hover:bg-paper/15"
          onClick={() => {
            item.action?.onClick()
            onClose(item.id)
          }}
        >
          {item.action.label}
        </button>
      )}
      <button type="button" aria-label="Dismiss" className="grid h-8 w-8 place-items-center rounded opacity-70 hover:opacity-100" onClick={() => onClose(item.id)}>
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const close = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), [])
  const show = useCallback<ToastApi['show']>(({ message, kind = 'success', action }) => {
    setItems((all) => [...all.slice(-3), { id: nextId++, message, kind, action }])
  }, [])
  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (message, action) => show({ message, kind: 'success', action }),
      error: (message) => show({ message, kind: 'error' }),
      info: (message, action) => show({ message, kind: 'info', action }),
    }),
    [show],
  )
  return (
    <ToastContext.Provider value={api}>
      {children}
      {createPortal(
        <div className="pointer-events-none fixed bottom-6 right-6 z-[500] flex w-[min(420px,calc(100vw-2rem))] flex-col gap-2">
          {items.map((t) => (
            <ToastView key={t.id} item={t} onClose={close} />
          ))}
        </div>,
        document.body,
      )}
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside ToastProvider')
  return ctx
}
