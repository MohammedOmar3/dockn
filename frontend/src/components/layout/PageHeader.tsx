import type { ReactNode } from 'react'

/** Title row for pages other than the day page. */
export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 px-4 pb-4 pt-4 sm:px-6 sm:pt-6 lg:px-10 lg:pt-8">
      <h1 className="font-display text-3xl font-semibold tracking-[-0.03em] text-ink">{title}</h1>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  )
}
