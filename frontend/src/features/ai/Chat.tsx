import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '@/api/client'
import { ErrorState, Skeleton } from '@/components/ui/kit'
import { apiErrorMessage } from '@/lib/errors'
import { Answer, Busy, plainText } from './Answer'
import { Composer } from './Composer'
import { DraftCard } from './DraftCard'
import type { ChatView, Message } from './types'
import { useChat } from './useChat'

/** The column everything on the page sits in. */
export const COLUMN = 'mx-auto w-full max-w-[744px] px-4 sm:px-6'

const NOTHING: Message = { id: 'live', role: 'assistant', parts: [], status: 'running', created_at: '' }

/** Keeps the end in view while text arrives, unless the reader has scrolled up. */
function useFollow(...changes: unknown[]) {
  const box = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  useLayoutEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, changes)
  return {
    box,
    onScroll: () => {
      const el = box.current
      if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    },
    toEnd: () => void (atEnd.current = true),
  }
}

/** What a screen reader hears: the current step, then the finished answer once. */
function useSpoken(chat: ChatView | undefined, busy: string | null, working: boolean) {
  const wasWorking = useRef(false)
  const [spoken, setSpoken] = useState('')
  useEffect(() => {
    if (working) {
      wasWorking.current = true
      if (busy) setSpoken(busy)
    } else if (wasWorking.current) {
      wasWorking.current = false
      const last = chat?.messages.at(-1)
      setSpoken(last?.role === 'assistant' ? plainText(last, chat!.items) : '')
    }
  }, [chat, busy, working])
  return spoken
}

interface ChatProps {
  id: string
  /** Shown in place of the field when the user can't write here now. */
  notice?: ReactNode
  onSend: (text: string) => Promise<boolean>
}

export function Chat({ id, notice, onSend }: ChatProps) {
  const { chat, loadError, reload, streaming, waiting, error, stop } = useChat(id)
  const { box, onScroll, toEnd } = useFollow(chat, streaming)

  // A draft that was rewritten belongs to several messages. Its card is where it was last written.
  const cardAt = useMemo(() => {
    const at: Record<string, string> = {}
    for (const m of chat?.messages ?? []) for (const p of m.parts) if (p.type === 'draft') at[p.draft_id] = m.id
    return at
  }, [chat])
  const drafts = chat?.drafts
  const renderDraft = useCallback(
    (draftId: string, messageId: string) => {
      const draft = drafts?.[draftId]
      if (!draft) return null
      return cardAt[draftId] === messageId ? <DraftCard draft={draft} chatId={id} /> : <p className="mb-4 text-sm text-muted">Updated below</p>
    },
    [drafts, cardAt, id],
  )

  const messages = chat?.messages ?? []
  const last = messages.at(-1)
  const unfinished = last?.role === 'assistant' && last.status === 'running'
  // The saved answer can arrive a moment before this tab stops listening. It is complete, so nothing is added to it.
  const live = streaming && (unfinished || last?.role === 'user') ? streaming : null
  const working = !!live || waiting
  const busy = live ? live.status : waiting ? 'Working on it' : null
  const spoken = useSpoken(chat, busy, working)

  if (loadError) {
    const missing = loadError instanceof ApiError && (loadError.status === 404 || loadError.status === 400)
    return (
      <div className={`${COLUMN} pt-10`}>
        {missing ? (
          <>
            <p className="font-display text-xl font-semibold">This chat isn’t here any more.</p>
            <Link to="/ai" className="mt-2 inline-block text-sm text-ink-2 underline underline-offset-4 hover:text-ink">
              Start a new one
            </Link>
          </>
        ) : (
          <ErrorState message={apiErrorMessage(loadError)} onRetry={() => void reload()} />
        )}
      </div>
    )
  }

  const answer = (message: Message, isLive = false) => <Answer message={message} items={chat?.items ?? {}} renderDraft={renderDraft} live={isLive} />
  const growing = unfinished ? last : NOTHING

  return (
    <>
      <h1 className="visually-hidden">{chat?.title ?? 'Chat'}</h1>
      <div ref={box} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges] [scrollbar-width:thin]">
        <div className={COLUMN}>
          {!chat && (
            <div role="status" aria-label="Loading" className="grid gap-6 pt-6">
              <Skeleton className="ml-auto h-11 w-3/5" />
              <Skeleton className="h-32" />
            </div>
          )}
          {/* Messages are only ever added at the end, so their place identifies them. An answer keeps its place when it is saved. */}
          {(working && !unfinished ? [...messages, growing] : messages).map((m, i, all) =>
            m.role === 'user' ? (
              <p key={i} className="my-6 ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-card bg-paper-3 px-4 py-2.5 sm:max-w-[82%]">
                {m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')}
              </p>
            ) : working && i === all.length - 1 ? (
              <div key={i}>
                {answer(live?.text ? { ...growing, parts: [...growing.parts, { type: 'text', text: live.text }] } : growing, true)}
                {busy && <Busy label={busy} />}
              </div>
            ) : (
              <div key={i}>{answer(m)}</div>
            ),
          )}
        </div>
      </div>
      {chat && (
        <div role="status" className="visually-hidden">
          {spoken}
        </div>
      )}
      <div className={`${COLUMN} shrink-0 pb-4 pt-2`}>
        {error && (
          <p role="alert" className="mb-2 text-sm text-error">
            {error}
          </p>
        )}
        {/* An answer that is being written can always be stopped. */}
        {notice && !working ? (
          notice
        ) : (
          <>
            <Composer
              disabled={!chat}
              running={working}
              onStop={() => void stop()}
              onSend={(text) => {
                toEnd()
                return onSend(text)
              }}
            />
            <p className="mt-2 text-center text-xs text-muted">Can be wrong. Check anything important.</p>
          </>
        )}
      </div>
    </>
  )
}
