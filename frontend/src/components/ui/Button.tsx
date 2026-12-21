import { forwardRef, type ButtonHTMLAttributes } from 'react'
import clsx from 'clsx'
import { Loader2 } from 'lucide-react'

/** Four kinds from the mockups, plus danger. `ghost` is kept as an alias of `text` for older call sites. */
type Variant = 'primary' | 'secondary' | 'text' | 'glass' | 'danger' | 'ghost'
type Size = 'app' | 'marketing' | 'icon' | 'sm' | 'md' | 'lg'

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  busy?: boolean
  /** @deprecated use busy */
  loading?: boolean
}

const BASE =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium transition-[background-color,border-color,filter,transform] duration-200 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0'

const VARIANTS: Record<Variant, string> = {
  primary:
    'border border-[color-mix(in_oklab,var(--color-accent)_70%,var(--color-ink))] bg-accent text-accent-ink shadow-[0_1px_2px_color-mix(in_oklab,var(--color-scrim)_25%,transparent),inset_0_1px_0_color-mix(in_oklab,var(--color-on-photo)_25%,transparent)] hover:brightness-[1.06]',
  secondary:
    'border border-[color-mix(in_oklab,var(--color-ink)_22%,transparent)] bg-paper text-ink shadow-[0_1px_2px_color-mix(in_oklab,var(--color-scrim)_12%,transparent)] hover:border-[color-mix(in_oklab,var(--color-ink)_40%,transparent)] hover:bg-paper-2',
  text: 'border border-transparent text-ink-2 underline decoration-[color-mix(in_oklab,var(--color-ink)_25%,transparent)] underline-offset-4 hover:text-ink hover:decoration-current',
  ghost: 'border border-transparent text-ink-2 hover:bg-paper-2 hover:text-ink',
  glass:
    'border border-[color-mix(in_oklab,var(--color-on-photo)_30%,transparent)] bg-[color-mix(in_oklab,var(--color-scrim)_55%,transparent)] text-on-photo backdrop-blur-md hover:bg-[color-mix(in_oklab,var(--color-scrim)_72%,transparent)]',
  danger:
    'border border-[color-mix(in_oklab,var(--color-error)_45%,transparent)] bg-paper text-error hover:bg-error-wash',
}

const SIZES: Record<Size, string> = {
  app: 'min-h-9 rounded-input px-4 text-sm',
  md: 'min-h-9 rounded-input px-4 text-sm',
  sm: 'min-h-8 rounded-input px-3 text-xs',
  lg: 'min-h-11 rounded-input px-5 text-sm',
  marketing: 'min-h-12 rounded-full px-6 text-base',
  icon: 'h-9 w-9 rounded-input p-0',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = 'secondary', size = 'app', busy, loading, disabled, className, children, type = 'button', ...rest }, ref) => {
    const isBusy = busy || loading
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || isBusy}
        aria-busy={isBusy || undefined}
        className={clsx(BASE, VARIANTS[variant], SIZES[size], className)}
        {...rest}
      >
        {isBusy && <Loader2 className="h-4 w-4 animate-spin keep-motion" aria-hidden="true" />}
        {children}
      </button>
    )
  },
)
Button.displayName = 'Button'
