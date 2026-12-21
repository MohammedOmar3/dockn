import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, PenTool, Plus, Trash2 } from 'lucide-react'
import type { Task } from '@/types'
import { uploadsApi } from '@/api/client'
import { addDays, todayString } from '@/lib/dates'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/kit'
import type { PhotoEntry } from './entries'

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
export const countWord = (n: number) => WORDS[n] ?? String(n)
const lower = (n: number) => (n === 1 ? 'a' : countWord(n).toLowerCase())
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** "Monday 21 December" from YYYY-MM-DD, in local time. */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
}

/** "One photo, three tasks, a journal entry and a note so far." Only counts, never guesses. */
export function summarize(c: { photos: number; tasks: number; entries: number; notes: number; boards: number }, isToday: boolean): string {
  const parts = [
    c.photos && `${lower(c.photos)} ${plural(c.photos, 'photo', 'photos')}`,
    c.tasks && `${lower(c.tasks)} ${plural(c.tasks, 'task', 'tasks')}`,
    c.entries && `${lower(c.entries)} journal ${plural(c.entries, 'entry', 'entries')}`,
    c.notes && `${lower(c.notes)} ${plural(c.notes, 'note', 'notes')}`,
    c.boards && `${lower(c.boards)} ${plural(c.boards, 'board', 'boards')}`,
  ].filter(Boolean) as string[]
  if (parts.length === 0) return isToday ? 'Nothing here yet.' : 'Nothing was written down this day.'
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  const sentence = list.charAt(0).toUpperCase() + list.slice(1)
  return `${sentence}${isToday ? ' so far' : ''}.`
}

export function dayHref(date: string): string {
  return date === todayString() ? '/today' : `/day/${date}`
}

export function WeekStrip({ date }: { date: string }) {
  const [y, m, d] = date.split('-').map(Number)
  const weekday = (new Date(y, m - 1, d).getDay() + 6) % 7
  const monday = addDays(date, -weekday)
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
  return (
    <nav aria-label="This week" className="mt-4 flex gap-1">
      {days.map((dd) => {
        const [yy, mm, ddd] = dd.split('-').map(Number)
        const dt = new Date(yy, mm - 1, ddd)
        const current = dd === date
        return (
          <Link
            key={dd}
            to={dayHref(dd)}
            aria-current={current ? 'date' : undefined}
            className={
              current
                ? 'min-w-11 rounded-input bg-accent py-2 text-center text-xs leading-tight text-accent-ink'
                : 'min-w-11 rounded-input py-2 text-center text-xs leading-tight text-muted hover:bg-[color-mix(in_oklab,var(--color-paper-3)_70%,transparent)]'
            }
          >
            {dt.toLocaleDateString('en-GB', { weekday: 'short' })}
            <b className={current ? 'block text-base font-medium' : 'block text-base font-medium text-ink-2'}>{ddd}</b>
          </Link>
        )
      })}
    </nav>
  )
}

const PALETTE = ['blue', 'amber', 'rose', 'green', 'violet', 'slate']
export const tagColor = (c: string | undefined) => (c && PALETTE.includes(c) ? c : 'blue')

export function PlanEntry({
  tasks,
  leftovers,
  isToday,
  onToggle,
  onAdd,
  onCarry,
}: {
  tasks: Task[]
  leftovers: Task[]
  isToday: boolean
  onToggle: (t: Task) => void
  onAdd: (title: string) => Promise<void>
  onCarry: (action: 'bring_in' | 'let_go') => void
}) {
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const heading = tasks.length ? `${countWord(tasks.length)} for ${isToday ? 'today' : 'the day'}` : isToday ? 'Nothing planned yet' : 'Planned'
  return (
    <div>
      <h2 className="mb-2 font-sans text-lg font-semibold">{heading}</h2>
      {tasks.length > 0 && (
        <ul className="m-0 list-none p-0">
          {tasks.map((t) => {
            const done = t.status === 'done'
            return (
              <li key={t.id} className="flex min-h-[42px] items-center gap-3 border-b border-rule">
                <input
                  id={`t-${t.id}`}
                  type="checkbox"
                  checked={done}
                  onChange={() => onToggle(t)}
                  className="grid h-[18px] w-[18px] shrink-0 cursor-pointer appearance-none place-items-center rounded-[5px] border-[1.5px] border-muted bg-paper checked:border-accent checked:bg-accent checked:after:h-[5px] checked:after:w-[9px] checked:after:-translate-y-px checked:after:-rotate-45 checked:after:border-b-2 checked:after:border-l-2 checked:after:border-accent-ink checked:after:content-['']"
                />
                <label htmlFor={`t-${t.id}`} className={done ? 'min-w-0 flex-1 cursor-pointer text-muted line-through' : 'min-w-0 flex-1 cursor-pointer'}>
                  {t.title}
                </label>
                {(t.priority === 'high' || t.priority === 'urgent') && !done && <span className="text-xs font-medium text-accent-text">{t.priority === 'urgent' ? 'Urgent' : 'High'}</span>}
                {t.tags?.map((tag) => <Chip key={tag.id} color={tagColor(tag.color)}>{tag.name}</Chip>)}
              </li>
            )
          })}
        </ul>
      )}
      <form
        className="mt-2 flex max-w-md items-center gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!title.trim()) return
          setBusy(true)
          try {
            await onAdd(title.trim())
            setTitle('')
          } finally {
            setBusy(false)
          }
        }}
      >
        <Plus className="h-4 w-4 text-muted" aria-hidden="true" />
        <input
          aria-label="Add a task"
          placeholder="Add a task"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="min-h-9 flex-1 border-0 bg-transparent text-sm text-ink placeholder:text-muted focus-visible:outline-none"
        />
        {title && <Button type="submit" size="sm" busy={busy}>Add</Button>}
      </form>
      {isToday && leftovers.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-card bg-[color-mix(in_oklab,var(--color-paper-3)_75%,transparent)] px-4 py-3">
          <p className="min-w-[240px] flex-1 text-sm text-ink-2">
            <b className="font-medium text-ink">{countWord(leftovers.length)} left over from earlier:</b>{' '}
            {leftovers.slice(0, 3).map((t) => t.title).join(', ')}
            {leftovers.length > 3 ? ` and ${leftovers.length - 3} more` : ''}.
          </p>
          <Button onClick={() => onCarry('bring_in')}>{leftovers.length === 1 ? 'Bring it in' : 'Bring them in'}</Button>
          <Button variant="text" onClick={() => onCarry('let_go')}>{leftovers.length === 1 ? 'Let it go' : 'Let them go'}</Button>
        </div>
      )}
    </div>
  )
}

export function PhotoEntryView({ entry, onCaption, onRemove }: { entry: PhotoEntry; onCaption: (caption: string) => void; onRemove: () => void }) {
  const [caption, setCaption] = useState(entry.caption)
  return (
    <figure className="group m-0 max-w-[440px]">
      <img
        src={uploadsApi.url(entry.uploadId, 'full')}
        alt={entry.caption || 'Photo'}
        loading="lazy"
        className="aspect-[16/10] w-full rounded-card object-cover outline outline-1 -outline-offset-1 outline-[color-mix(in_oklab,var(--color-ink)_8%,transparent)]"
        onError={(e) => ((e.currentTarget as HTMLImageElement).alt = 'Photo removed')}
      />
      <figcaption className="mt-2 flex items-center gap-2">
        <input
          aria-label="Caption"
          placeholder="Add a caption"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          onBlur={() => caption !== entry.caption && onCaption(caption)}
          className="min-h-8 flex-1 border-0 bg-transparent text-sm text-ink-2 placeholder:text-muted focus-visible:outline-none"
        />
        <button type="button" aria-label="Remove photo" onClick={onRemove} className="grid h-8 w-8 place-items-center rounded-input text-muted opacity-0 hover:bg-paper-2 hover:text-error focus-visible:opacity-100 group-hover:opacity-100">
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </figcaption>
    </figure>
  )
}

export function ActivityCard({ kind, title, created }: { kind: 'note' | 'board'; title: string; created: boolean }) {
  const Icon = kind === 'note' ? FileText : PenTool
  return (
    <Link
      to={kind === 'note' ? '/notes' : '/whiteboards'}
      className="flex max-w-[560px] items-center gap-4 rounded-card border border-rule bg-[color-mix(in_oklab,var(--color-paper)_60%,transparent)] p-3 text-ink no-underline transition-colors hover:border-muted hover:bg-paper"
    >
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-input" style={{ background: `color-mix(in oklab, var(--tag-${kind === 'note' ? 'green' : 'blue'}) 24%, transparent)` }} aria-hidden="true">
        <Icon className="h-4 w-4" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <b className="truncate font-medium">{title}</b>
        <small className="text-xs text-muted">{kind === 'note' ? (created ? 'New note' : 'Note you edited') : created ? 'New whiteboard' : 'Whiteboard you edited'}</small>
      </span>
      <span className="ml-auto text-xs text-muted">Open</span>
    </Link>
  )
}
