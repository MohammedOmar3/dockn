import type { ReactNode } from 'react'
import { useWide } from '@/hooks/useMediaQuery'

/**
 * A list beside what is open in it. Below 1024px only one shows: the list, or the open item
 * (whose header carries a way back).
 */
export function SplitPane({ label, list, detail, showDetail }: { label: string; list: ReactNode; detail: ReactNode; showDetail: boolean }) {
  const wide = useWide()
  return (
    <div className="flex h-full min-h-0">
      {(wide || !showDetail) && (
        <section aria-label={label} className={wide ? 'flex w-64 shrink-0 flex-col border-r border-rule' : 'flex min-w-0 flex-1 flex-col'}>
          {list}
        </section>
      )}
      {(wide || showDetail) && <div className="flex min-w-0 flex-1 flex-col">{detail}</div>}
    </div>
  )
}

/** Title and actions at the top of a list pane. */
export function PaneHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="flex shrink-0 items-center gap-1 px-4 pb-2 pt-4 lg:pt-5">
      <h1 className="mr-auto font-display text-2xl font-semibold tracking-[-0.03em] text-ink lg:text-xl">{title}</h1>
      {children}
    </header>
  )
}

/** A small square button for list rows and toolbars. Finger-sized where there is no mouse. */
export const rowButton =
  'grid h-8 w-8 shrink-0 place-items-center rounded-input text-ink-2 hover:bg-paper-3 hover:text-ink [@media(hover:none)]:h-10 [@media(hover:none)]:w-10'
