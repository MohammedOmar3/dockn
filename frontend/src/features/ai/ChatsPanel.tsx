import { useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { Trash2, X } from 'lucide-react'
import { aiApi } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { ErrorState, Skeleton } from '@/components/ui/kit'
import { Overlay } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { useDebounce } from '@/hooks/useDebounce'
import { whenLabel } from '@/lib/dates'
import { apiErrorMessage } from '@/lib/errors'
import { chatKey, stopRun } from './runs'
import type { ChatEntry } from './types'

/** Newest first under Today, Yesterday, This month, and then the months. */
export function groupChats(chats: ChatEntry[], now: Date = new Date()): { label: string; chats: ChatEntry[] }[] {
  const groups: { label: string; chats: ChatEntry[] }[] = []
  for (const chat of chats) {
    const at = new Date(chat.updated_at)
    const recent = whenLabel(chat.updated_at, now)
    const thisYear = at.getFullYear() === now.getFullYear()
    const label =
      recent === 'Today' || recent === 'Yesterday'
        ? recent
        : thisYear && at.getMonth() === now.getMonth()
          ? 'This month'
          : at.toLocaleDateString('en-GB', { month: 'long', ...(thisYear ? {} : { year: 'numeric' }) })
    const last = groups.at(-1)
    if (last?.label === label) last.chats.push(chat)
    else groups.push({ label, chats: [chat] })
  }
  return groups
}

function ChatRow({ chat, current, onOpen, onDelete }: { chat: ChatEntry; current: boolean; onOpen: () => void; onDelete: () => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  if (asking) {
    return (
      <li className="flex min-h-10 items-center gap-1 rounded-input bg-paper-2 pl-2 text-sm">
        <span className="mr-auto truncate text-ink-2">Delete this chat?</span>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setAsking(false)}>
          Keep
        </Button>
        <Button
          variant="danger"
          size="sm"
          autoFocus
          busy={busy}
          onClick={() => {
            setBusy(true)
            void onDelete().finally(() => {
              setBusy(false)
              setAsking(false)
            })
          }}
        >
          Delete
        </Button>
      </li>
    )
  }
  return (
    <li className={clsx('flex items-center rounded-input hover:bg-paper-2', current && 'bg-paper-2')}>
      <Link to={`/ai/${chat.id}`} aria-current={current ? 'page' : undefined} onClick={onOpen} className={clsx('flex min-h-10 min-w-0 flex-1 items-center rounded-input px-2 text-sm', current && 'font-medium')}>
        <span className="truncate">{chat.title}</span>
      </Link>
      <button type="button" aria-label={`Delete “${chat.title}”`} onClick={() => setAsking(true)} className="grid h-10 w-10 shrink-0 place-items-center rounded-input text-muted hover:bg-paper-3 hover:text-error">
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </li>
  )
}

export function ChatsPanel({ open, onClose, chatId }: { open: boolean; onClose: () => void; chatId?: string }) {
  const [text, setText] = useState('')
  const query = useDebounce(text.trim(), 200)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const toast = useToast()
  const chats = useQuery({ queryKey: ['ai', 'chats', query], queryFn: () => aiApi.chats(query), enabled: open, placeholderData: keepPreviousData, staleTime: 0 })

  const remove = async (id: string) => {
    try {
      await aiApi.deleteChat(id)
    } catch (err) {
      toast.error(apiErrorMessage(err))
      return
    }
    stopRun(id)
    if (id === chatId) navigate('/ai', { replace: true })
    qc.removeQueries({ queryKey: chatKey(id) })
    void qc.invalidateQueries({ queryKey: ['ai', 'home'] })
    await qc.invalidateQueries({ queryKey: ['ai', 'chats'] })
  }

  return (
    <Overlay open={open} onClose={onClose} label="Chats" align="right" className="max-w-[360px]">
      <div className="flex shrink-0 items-center p-4 pb-0">
        <h2 className="mr-auto font-display text-xl font-semibold tracking-[-0.02em]">Chats</h2>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="shrink-0 px-4 pt-4">
        <input
          type="search"
          aria-label="Search chats"
          placeholder="Search chats"
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-10 w-full rounded-input border border-muted bg-transparent px-3 text-base text-ink placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus sm:text-sm"
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6 [scrollbar-width:thin]">
        {chats.isPending && (
          <div role="status" aria-label="Loading" className="grid gap-2 pt-6">
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
        )}
        {chats.isError && (
          <div className="pt-6">
            <ErrorState message={apiErrorMessage(chats.error)} onRetry={() => void chats.refetch()} />
          </div>
        )}
        {chats.data?.length === 0 && <p className="px-2 pt-6 text-sm text-muted">{query ? `No chats with “${query}”.` : 'No chats yet.'}</p>}
        {groupChats(chats.data ?? []).map((group) => (
          <section key={group.label}>
            <h3 className="px-2 pb-1 pt-4 text-xs font-medium text-muted">{group.label}</h3>
            <ul>
              {group.chats.map((c) => (
                <ChatRow key={c.id} chat={c} current={c.id === chatId} onOpen={onClose} onDelete={() => remove(c.id)} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Overlay>
  )
}
