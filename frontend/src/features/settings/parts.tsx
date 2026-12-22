import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/Button'

export function PaneHead({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="mb-6 flex items-center justify-between">
      <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">{title}</h3>
      <Button size="icon" aria-label="Close settings" onClick={onClose}>
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  )
}

export function Block({ label, hint, children }: { label: string; hint?: string; children?: ReactNode }) {
  return (
    <section className="mb-10">
      <p className="text-sm font-medium">{label}</p>
      {hint && <p className="mb-3 mt-0.5 text-sm text-ink-2">{hint}</p>}
      {children}
    </section>
  )
}
