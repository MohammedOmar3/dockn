import { X } from 'lucide-react'

const SAMPLE = [
  ['Find the old passport', '27 Dec', 'Low'],
  ['Take passport photos', '28 Dec', 'Medium'],
  ['Renew passport', '29 Dec', 'High'],
]

/** What people without Pro see. The sample is a picture: nothing in it can be used. */
export function FreePreview() {
  return (
    <section className="grid gap-10 pb-10 pt-[clamp(16px,7vh,72px)]">
      <div>
        <h1 className="text-balance font-display text-[length:var(--text-display-s)] font-semibold leading-[1.05] tracking-[var(--tracking-display)]">Ask your dockn anything.</h1>
        <p className="mt-4 max-w-[52ch] leading-relaxed text-ink-2">docknAI reads your tasks, notes and journal, answers questions about them, and drafts new ones for you to approve.</p>
        <p className="mt-4">
          <strong className="font-medium">Comes with Pro.</strong> <span className="text-muted">£2.50 a month, coming soon.</span>
        </p>
      </div>
      <div aria-hidden="true" className="pointer-events-none select-none [mask-image:linear-gradient(180deg,var(--mask-full)_55%,transparent_100%)]">
        <p className="mb-6 ml-auto w-fit max-w-[90%] rounded-card bg-paper-3 px-4 py-2.5 sm:max-w-[82%]">I need to renew my passport next week</p>
        <div className="overflow-hidden rounded-card border border-[color-mix(in_oklab,var(--color-accent)_60%,var(--color-rule))] bg-paper">
          <p className="px-4 pb-2 pt-4 font-display text-base font-semibold tracking-[-0.01em]">Does this capture what you need?</p>
          {SAMPLE.map(([title, due, priority]) => (
            <div key={title} className="flex min-h-11 items-center gap-4 border-t border-rule px-4 text-sm">
              <span className="min-w-0 flex-1 truncate">{title}</span>
              <span className="whitespace-nowrap text-ink-2">{due}</span>
              <span className="w-14 text-ink-2">{priority}</span>
              <X className="h-4 w-4 text-muted" />
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
