import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { FileText, ListChecks, MessageSquare, NotebookPen, PenTool, Search, SquareCheck, Sun, type LucideIcon } from 'lucide-react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { searchApi } from '@/api/client'
import { useUIStore } from '@/store/uiStore'
import { dayHref, dayLabel } from '@/lib/dates'
import { Kbd } from '@/components/ui/kit'
import { Overlay } from '@/components/ui/Modal'
import type { SearchResults } from '@/types'

const PAGES: { label: string; to: string; icon: LucideIcon; also?: string[] }[] = [
  { label: 'Today', to: '/today', icon: Sun },
  { label: 'Tasks', to: '/tasks', icon: ListChecks },
  { label: 'Journal', to: '/journal', icon: NotebookPen },
  { label: 'Notes', to: '/notes', icon: FileText },
  { label: 'Whiteboards', to: '/whiteboards', icon: PenTool },
  { label: 'docknAI', to: '/ai', icon: MessageSquare, also: ['ai', 'ask', 'chat'] },
]

interface Hit {
  key: string
  group: string
  title: string
  detail?: string
  icon: typeof Sun
  open: () => void
}

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

/** The text with every match of the query marked. */
function Marked({ text, query }: { text: string; query: string }) {
  const parts: ReactNode[] = []
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  let from = 0
  for (let at = q ? lower.indexOf(q) : -1; at !== -1; at = lower.indexOf(q, from)) {
    parts.push(text.slice(from, at), <mark key={at} className="bg-transparent font-semibold text-accent-text">{text.slice(at, at + q.length)}</mark>)
    from = at + q.length
  }
  return <>{parts}{text.slice(from)}</>
}

export function SearchModal() {
  const { searchOpen, setSearchOpen, selectNote, setSelectedBoard } = useUIStore()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const navigate = useNavigate()
  const typed = query.trim()
  const debounced = useDebounce(typed, 200)
  const searching = typed.length >= 2

  const { data, isError, isFetching } = useQuery<SearchResults>({
    queryKey: ['search', debounced],
    queryFn: () => searchApi.search(debounced),
    enabled: searchOpen && debounced.length >= 2,
    staleTime: 0,
    placeholderData: keepPreviousData,
  })
  const settled = !isFetching && debounced === typed

  useEffect(() => {
    if (!searchOpen) setQuery('')
  }, [searchOpen])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen(!searchOpen)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [searchOpen, setSearchOpen])

  const hits = useMemo<Hit[]>(() => {
    const pages = PAGES.filter((p) => !typed || [p.label, ...(p.also ?? [])].some((name) => name.toLowerCase().startsWith(typed.toLowerCase()))).map((p) => ({ key: p.to, group: 'Go to', title: p.label, icon: p.icon, open: () => navigate(p.to) }))
    if (!searching || !data) return pages
    return [
      ...pages,
      ...(data.tasks ?? []).map((t) => ({ key: t.id, group: 'Tasks', title: t.title, detail: t.status === 'done' ? 'Done' : undefined, icon: SquareCheck, open: () => navigate(`/tasks?task=${t.id}`) })),
      ...(data.notes ?? []).map((n) => ({
        key: n.id,
        group: 'Notes',
        title: n.title,
        detail: n.content_snippet,
        icon: FileText,
        open: () => {
          selectNote(n.notebook_id, n.id)
          navigate('/notes')
        },
      })),
      ...(data.logs ?? []).map((l) => ({ key: l.id, group: 'Journal', title: dayLabel(l.log_date), detail: l.content_snippet, icon: NotebookPen, open: () => navigate(dayHref(l.log_date)) })),
      ...(data.boards ?? []).map((b) => ({
        key: b.id,
        group: 'Whiteboards',
        title: b.title,
        icon: PenTool,
        open: () => {
          setSelectedBoard(b.id)
          navigate('/whiteboards')
        },
      })),
    ]
  }, [data, typed, searching, navigate, selectNote, setSelectedBoard])

  useEffect(() => setIndex(0), [typed])
  const current = Math.min(index, Math.max(hits.length - 1, 0))
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [current])

  const choose = (hit: Hit | undefined) => {
    if (!hit) return
    setSearchOpen(false)
    hit.open()
  }

  return (
    <Overlay open={searchOpen} onClose={() => setSearchOpen(false)} label="Search" align="top" className="max-w-xl">
      <div className="flex shrink-0 items-center gap-3 border-b border-rule px-4">
        <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="search-results"
          aria-activedescendant={hits[current] ? `hit-${hits[current].key}` : undefined}
          aria-label="Search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (hits.length) setIndex((current + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length)
            } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              choose(hits[current])
            }
          }}
          placeholder="Search tasks, notes, journal and boards"
          className="min-h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
        />
        <span className="hidden text-muted sm:block"><Kbd>Esc</Kbd></span>
      </div>
      <ul ref={listRef} id="search-results" role="listbox" aria-label="Results" className="m-0 min-h-0 max-h-[min(420px,60dvh)] list-none overflow-y-auto overscroll-contain p-2">
        {hits.map((hit, i) => (
          <li key={hit.key} role="presentation">
            {hit.group !== hits[i - 1]?.group && <p className="px-3 pb-1 pt-3 text-xs text-muted">{hit.group}</p>}
            <button
              type="button"
              role="option"
              id={`hit-${hit.key}`}
              aria-selected={i === current}
              tabIndex={-1}
              onMouseMove={() => i !== current && setIndex(i)}
              onClick={() => choose(hit)}
              className={clsx('flex min-h-10 w-full items-center gap-3 rounded-input px-3 py-2 text-left text-sm', i === current && 'bg-paper-3')}
            >
              <hit.icon className="h-4 w-4 shrink-0 text-ink-2" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block truncate"><Marked text={hit.title} query={typed} /></span>
                {hit.detail && <span className="block truncate text-xs text-muted"><Marked text={hit.detail} query={typed} /></span>}
              </span>
            </button>
          </li>
        ))}
        {searching && hits.length === 0 && (
          <li className="px-3 py-8 text-center text-sm text-ink-2" role="status">
            {isError ? 'Couldn’t search just now. Try again in a moment.' : settled ? `Nothing matches “${typed}”.` : 'Searching…'}
          </li>
        )}
      </ul>
    </Overlay>
  )
}
