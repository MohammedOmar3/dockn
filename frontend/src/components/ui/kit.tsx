import type { ReactNode } from 'react'
import clsx from 'clsx'
import { Check } from 'lucide-react'
import { Button } from './Button'

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-rule px-1 py-0.5 font-mono text-[0.75rem] leading-none text-muted">{children}</kbd>
}

export function Chip({ color = 'slate', children }: { color?: string; children: ReactNode }) {
  return (
    <span
      className="whitespace-nowrap rounded-full px-2 py-0.5 text-xs text-ink"
      style={{ background: `color-mix(in oklab, var(--tag-${color}, var(--tag-slate)) 26%, transparent)` }}
    >
      {children}
    </span>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={clsx('animate-pulse rounded-input bg-paper-3', className)} />
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 py-10">
      <p className="font-display text-xl font-semibold text-ink">{title}</p>
      {body && <p className="max-w-[48ch] text-sm text-ink-2">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-card bg-error-wash p-4 text-sm text-ink">
      <p>{message}</p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </div>
  )
}

interface SegOption<T extends string> {
  value: T
  label: string
  icon?: ReactNode
}

export function SegmentedControl<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: SegOption<T>[]; onChange: (v: T) => void }) {
  const name = `seg-${label.toLowerCase().replace(/\s+/g, '-')}`
  return (
    <fieldset className="inline-flex rounded-input border border-rule bg-paper-2 p-0.5">
      <legend className="visually-hidden">{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="relative">
          <input type="radio" className="peer absolute h-px w-px opacity-0" name={name} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} />
          <span className="inline-flex min-h-[34px] cursor-pointer items-center gap-2 rounded-md px-4 text-sm text-ink-2 peer-checked:bg-paper peer-checked:font-medium peer-checked:text-ink peer-checked:shadow-[0_1px_2px_color-mix(in_oklab,var(--color-scrim)_18%,transparent)] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-focus">
            {o.icon}
            {o.label}
          </span>
        </label>
      ))}
    </fieldset>
  )
}

/** A theme or cover tile: the picture with its name, as a radio. */
export function ThemeSwatch({ group, themeKey, name, tier, checked, onSelect, className }: { group: string; themeKey: string; name: string; tier?: string; checked: boolean; onSelect: () => void; className?: string }) {
  return (
    <label className={clsx('relative block cursor-pointer', className)}>
      <input type="radio" className="peer absolute h-px w-px opacity-0" name={group} value={themeKey} checked={checked} onChange={onSelect} />
      <span
        className={clsx(
          `wp-${themeKey}`,
          'relative isolate flex aspect-video items-end justify-between gap-2 overflow-hidden rounded-card px-3 py-2 text-sm font-medium text-on-photo outline outline-2 outline-offset-2 outline-transparent peer-checked:outline-accent peer-focus-visible:outline-focus',
          'before:absolute before:inset-0 before:-z-20 before:bg-[image:var(--wp)] before:bg-cover before:bg-[position:var(--wp-pos)] before:content-[""]',
          'after:absolute after:inset-0 after:-z-10 after:bg-gradient-to-t after:from-[color-mix(in_oklab,var(--color-scrim)_65%,transparent)] after:to-transparent after:to-60% after:content-[""]',
        )}
      >
        {name}
        {tier && <small className="rounded-full bg-[color-mix(in_oklab,var(--color-on-photo)_20%,transparent)] px-2 py-0.5 text-[0.7rem] backdrop-blur">{tier}</small>}
        {checked && (
          <span className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-accent text-accent-ink" aria-hidden="true">
            <Check className="h-3 w-3" strokeWidth={3} />
          </span>
        )}
      </span>
    </label>
  )
}
