import { useLayoutEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { ArrowUp } from 'lucide-react'
import { Button } from '@/components/ui/Button'

const MAX_LENGTH = 8000

interface ComposerProps {
  /** Resolves to false when the text could not be sent: it comes back into the field. */
  onSend: (text: string) => unknown
  onStop?: () => void
  running?: boolean
  disabled?: boolean
  /** The start page's version, with room for two lines. */
  large?: boolean
  placeholder?: string
  /** Text to start with, such as a message that could not be sent. */
  initialText?: string
}

export function Composer({ onSend, onStop, running, disabled, large, placeholder = 'Reply', initialText = '' }: ComposerProps) {
  const [text, setText] = useState(initialText)
  const field = useRef<HTMLTextAreaElement>(null)

  // Grows with the text, up to about nine lines.
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 224)}px`
  }, [text])

  const send = async () => {
    const value = text.trim()
    if (!value || running || disabled) return
    setText('')
    if ((await onSend(value)) === false) setText((now) => now || value)
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
      className={clsx(
        'flex items-end gap-2 rounded-card border border-muted bg-paper focus-within:border-focus focus-within:shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-focus)_22%,transparent)]',
        large ? 'p-3' : 'p-2',
      )}
    >
      <textarea
        ref={field}
        aria-label="Your message"
        rows={large ? 2 : 1}
        maxLength={MAX_LENGTH}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        // Phones would cover half the page with the keyboard.
        autoFocus={typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          void send()
        }}
        className={clsx(
          'min-w-0 flex-1 resize-none bg-transparent px-2 py-[7px] leading-normal text-ink outline-none placeholder:text-muted',
          large ? 'min-h-16 text-lg' : 'text-base',
        )}
      />
      {running ? (
        <Button variant="primary" size="icon" className="shrink-0" aria-label="Stop" onClick={onStop}>
          <span className="h-[11px] w-[11px] rounded-[2px] bg-current" aria-hidden="true" />
        </Button>
      ) : (
        <Button type="submit" variant="primary" size="icon" className="shrink-0" aria-label="Send" disabled={disabled || !text.trim()}>
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </form>
  )
}
