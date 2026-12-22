import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Image as ImageIcon } from 'lucide-react'
import { logsApi } from '@/api/client'
import type { JSONContent } from '@tiptap/react'
import { PageHeader } from '@/components/layout/PageHeader'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/kit'
import { Button } from '@/components/ui/Button'
import { toDayDoc } from '@/features/day/entries'
import { dayHref, dayLabel } from '@/lib/dates'

function plainText(doc: JSONContent | undefined): string {
  if (!doc) return ''
  if (doc.type === 'text') return doc.text ?? ''
  if (doc.type === 'hardBreak') return ' '
  return (doc.content ?? []).map(plainText).join(['doc', 'bulletList', 'orderedList', 'listItem', 'blockquote'].includes(doc.type ?? '') ? ' ' : '')
}

/** Every day with something written, newest first. */
export default function Journal() {
  const navigate = useNavigate()
  const { data: logs, isLoading, isError, refetch } = useQuery({ queryKey: ['logs'], queryFn: logsApi.list, refetchOnMount: 'always' })
  const days = (logs ?? [])
    .map((l) => ({ log: l, doc: toDayDoc(l.content, l.created_at) }))
    .filter((d) => d.doc.entries.length > 0)

  return (
    <div className="pb-16">
      <PageHeader title="Journal" actions={<Button variant="primary" onClick={() => navigate('/today')}>Write today</Button>} />
      <div className="mx-auto w-full max-w-[860px] px-4 sm:px-6 lg:px-10">
        {isLoading && <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />)}</div>}
        {isError && <ErrorState message="Couldn’t load your journal. Check your connection and try again." onRetry={() => void refetch()} />}
        {!isLoading && !isError && days.length === 0 && (
          <EmptyState title="No journal entries yet." body="Everything you write on a day page shows up here, newest first." action={<Button variant="primary" onClick={() => navigate('/today')}>Start today’s page</Button>} />
        )}
        <ul className="m-0 list-none divide-y divide-rule p-0">
          {days.map(({ log, doc }) => {
            const text = doc.entries.filter((e) => e.type === 'text').map((e) => (e.type === 'text' ? plainText(e.doc) : '')).join(' ').trim()
            const photos = doc.entries.filter((e) => e.type === 'photo').length
            return (
              <li key={log.id}>
                <Link to={dayHref(log.log_date)} className="block rounded-card px-3 py-4 no-underline transition-colors hover:bg-paper-2">
                  <p className="font-display text-lg font-semibold tracking-[-0.02em] text-ink">{dayLabel(log.log_date)}</p>
                  {text && <p className="mt-1 line-clamp-2 break-words text-sm text-ink-2">{text}</p>}
                  {photos > 0 && (
                    <p className="mt-2 inline-flex items-center gap-1 text-xs text-muted">
                      <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" /> {photos === 1 ? 'One photo' : `${photos} photos`}
                    </p>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
