import type React from 'react'
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react'
import clsx from 'clsx'

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  hint?: string
  /** Shown on the right of the label row, e.g. a Show/Hide toggle. */
  labelAside?: ReactNode
}

export const Input = forwardRef<HTMLInputElement, InputProps>(({ label, error, hint, labelAside, className, id, ...rest }, ref) => {
  const auto = useId()
  const inputId = id ?? auto
  const helpId = `${inputId}-help`
  return (
    <div className="flex flex-col gap-2">
      {(label || labelAside) && (
        <div className="flex items-baseline justify-between">
          {label && (
            <label htmlFor={inputId} className="text-sm font-medium text-ink">
              {label}
            </label>
          )}
          {labelAside}
        </div>
      )}
      <input
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? helpId : undefined}
        className={clsx(
          'min-h-11 w-full rounded-input border bg-paper-2 px-3 text-base text-ink placeholder:text-muted transition-colors hover:border-ink-2 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-55',
          error ? 'border-error' : 'border-muted',
          className,
        )}
        {...rest}
      />
      {(error || hint) && (
        <p id={helpId} className={clsx('min-h-[1lh] text-xs', error ? 'text-error' : 'text-muted')}>
          {error ?? hint}
        </p>
      )}
    </div>
  )
})
Input.displayName = 'Input'

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  error?: string
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(({ label, error, className, id, ...rest }, ref) => {
  const auto = useId()
  const inputId = id ?? auto
  return (
    <div className="flex flex-col gap-2">
      {label && (
        <label htmlFor={inputId} className="text-sm font-medium text-ink">
          {label}
        </label>
      )}
      <textarea
        ref={ref}
        id={inputId}
        aria-invalid={error ? true : undefined}
        className={clsx(
          'w-full resize-none rounded-input border bg-paper-2 px-3 py-2 text-base text-ink placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus',
          error ? 'border-error' : 'border-muted',
          className,
        )}
        {...rest}
      />
      {error && <p className="text-xs text-error">{error}</p>}
    </div>
  )
})
Textarea.displayName = 'Textarea'

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label: string
  hideLabel?: boolean
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(({ label, hideLabel, className, id, children, ...rest }, ref) => {
  const auto = useId()
  const selectId = id ?? auto
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={selectId} className={hideLabel ? 'visually-hidden' : 'text-sm font-medium text-ink'}>
        {label}
      </label>
      <select
        ref={ref}
        id={selectId}
        className={clsx(
          'min-h-11 w-full rounded-input border border-muted bg-paper-2 px-3 text-base text-ink transition-colors hover:border-ink-2 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus',
          className,
        )}
        {...rest}
      >
        {children}
      </select>
    </div>
  )
})
Select.displayName = 'Select'
