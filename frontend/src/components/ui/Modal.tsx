import { useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import clsx from 'clsx'
import { Button } from './Button'
import { useDialog } from './useDialog'

interface OverlayProps {
  open: boolean
  onClose: () => void
  label?: string
  labelledBy?: string
  /** Where the panel sits: in the middle, near the top for search and capture, or along the right side. */
  align?: 'center' | 'top' | 'right'
  className?: string
  children: ReactNode
}

/** The backdrop and panel every dialog uses. The panel never outgrows the screen. */
export function Overlay({ open, onClose, label, labelledBy, align = 'center', className, children }: OverlayProps) {
  const ref = useDialog(open, onClose)
  if (!open) return null
  return createPortal(
    <div className={clsx('fixed inset-0 z-[400] flex', { center: 'items-center justify-center p-4', top: 'items-start justify-center p-4 sm:pt-[14vh]', right: 'justify-end' }[align])}>
      <div className="absolute inset-0 animate-fade-in bg-[color-mix(in_oklab,var(--color-scrim)_55%,transparent)]" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={clsx('relative flex max-h-full w-full flex-col overflow-hidden bg-paper text-ink shadow-float outline-none', align === 'right' ? 'h-full animate-slide-left' : 'animate-slide-up rounded-window', className)}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  size?: 'sm' | 'md'
}

export function Modal({ open, onClose, title, children, size = 'md' }: ModalProps) {
  const titleId = useId()
  return (
    <Overlay open={open} onClose={onClose} labelledBy={titleId} className={size === 'sm' ? 'max-w-sm' : 'max-w-md'}>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-rule py-3 pl-6 pr-3">
        <h2 id={titleId} className="font-display text-lg font-semibold tracking-tight">{title}</h2>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="min-h-0 overflow-y-auto p-6">{children}</div>
    </Overlay>
  )
}

/** Asks before something that can't be undone. */
export function ConfirmModal({ open, onClose, title, body, action = 'Delete', busy, onConfirm }: { open: boolean; onClose: () => void; title: string; body: ReactNode; action?: string; busy?: boolean; onConfirm: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm">
      <p className="mb-6 text-sm text-ink-2">{body}</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="danger" busy={busy} onClick={onConfirm}>{action}</Button>
      </div>
    </Modal>
  )
}
