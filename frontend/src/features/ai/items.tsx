import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Book, Check, FileText, NotebookPen, PenTool, type LucideIcon } from 'lucide-react'
import { dayHref, whenLabel } from '@/lib/dates'
import { formatDue, isOverdue } from '@/pages/tasksDue'
import { useUIStore } from '@/store/uiStore'
import type { ItemView } from './types'

export type Items = Record<string, ItemView>

const KINDS: Record<ItemView['kind'], { gone: string; icon: LucideIcon | null }> = {
  task: { gone: 'Deleted task', icon: null },
  note: { gone: 'Deleted note', icon: FileText },
  notebook: { gone: 'Deleted notebook', icon: Book },
  board: { gone: 'Deleted whiteboard', icon: PenTool },
  day: { gone: 'Deleted day', icon: NotebookPen },
}

export function itemTitle(name: string, items: Items): string {
  // Drafts have a name too, but are shown as a card.
  if (name.startsWith('d')) return 'the draft'
  const item = items[name]
  if (!item) return 'unknown item'
  return item.deleted ? KINDS[item.kind].gone : item.title || 'Untitled'
}

export function ItemLink({ name, items, className }: { name: string; items: Items; className?: string }) {
  const { selectNote, setSelectedBoard } = useUIStore.getState()
  const item = items[name]
  const title = itemTitle(name, items)
  if (!item || item.deleted) return <span className={clsx('text-muted', className)}>{title}</span>
  // Notes and whiteboards open what is selected.
  const [to, select] = {
    task: [`/tasks?task=${item.id}`, undefined],
    day: [dayHref(item.id), undefined],
    note: ['/notes', () => item.notebook_id && selectNote(item.notebook_id, item.id)],
    notebook: ['/notes', () => selectNote(item.id, null)],
    board: ['/whiteboards', () => setSelectedBoard(item.id)],
  }[item.kind] as [string, (() => void) | undefined]
  return (
    <Link to={to} onClick={select} className={className ?? 'font-medium underline decoration-[color-mix(in_oklab,var(--color-ink)_30%,transparent)] underline-offset-4 hover:decoration-current'}>
      {title}
    </Link>
  )
}

function Tick({ done }: { done: boolean }) {
  return (
    <span
      role="img"
      aria-label={done ? 'Done' : 'Not done'}
      data-done={done}
      className={clsx('grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border-[1.5px]', done ? 'border-accent bg-accent text-accent-ink' : 'border-muted')}
    >
      {done && <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />}
    </span>
  )
}

function when(item: ItemView): { text: string; late?: boolean } | null {
  if (item.deleted) return null
  if (item.status === 'done') return item.completed_at ? { text: whenLabel(item.completed_at) } : null
  if (item.status === 'cancelled') return { text: 'Cancelled' }
  if (!item.due_date) return null
  return { text: formatDue(item.due_date), late: isOverdue({ due_date: item.due_date, status: item.status ?? 'todo' }) }
}

export function ItemRows({ names, items }: { names: string[]; items: Items }) {
  return (
    <ul className="mb-4">
      {names.map((name, i) => {
        const item = items[name]
        const Icon = item && KINDS[item.kind].icon
        const date = item && when(item)
        return (
          <li key={i} className="flex min-h-[42px] items-center gap-3 border-b border-rule">
            {item && !Icon && <Tick done={item.status === 'done'} />}
            {Icon && <Icon className="h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />}
            <ItemLink name={name} items={items} className="min-w-0 truncate underline-offset-4 hover:underline" />
            {date && <small className={clsx('ml-auto whitespace-nowrap text-xs', date.late ? 'font-medium text-error' : 'text-muted')}>{date.text}</small>}
          </li>
        )
      })}
    </ul>
  )
}
