import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Book, Check, FileText, Trash2, X } from 'lucide-react'
import { aiApi, ApiError } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { apiErrorMessage } from '@/lib/errors'
import { formatDue } from '@/pages/tasksDue'
import { useUIStore } from '@/store/uiStore'
import type { TaskPriority, TaskStatus } from '@/types'
import { RichText } from './Answer'
import { chatKey } from './runs'
import type { ChatView, DraftContent, DraftView, NewNote, NewTask, TaskChange, TaskNow } from './types'

const PRIORITIES: Record<TaskPriority, string> = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' }
const STATUSES: Record<TaskStatus, string> = { todo: 'To do', in_progress: 'In progress', done: 'Done', cancelled: 'Cancelled' }

/** 16px on phones, where smaller fields make Safari zoom in. */
const FIELD =
  'min-h-10 min-w-0 rounded-input border border-transparent bg-transparent px-1.5 text-base text-ink outline-none placeholder:text-muted hover:bg-paper-2 focus:border-focus sm:min-h-9 sm:text-sm'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className="grid h-10 w-10 place-items-center rounded-input text-muted hover:bg-paper-3 hover:text-ink sm:h-9 sm:w-9">
      <X className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

function TaskLine({ task, onChange, onRemove }: { task: NewTask; onChange: (t: NewTask) => void; onRemove: () => void }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-t border-rule py-1 pl-3 pr-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
      <input aria-label="Task" maxLength={500} value={task.title} onChange={(e) => onChange({ ...task, title: e.target.value })} className={FIELD} />
      <input
        type="date"
        aria-label="Due"
        value={task.due_date ?? ''}
        onChange={(e) => onChange({ ...task, due_date: e.target.value || null })}
        className={clsx(FIELD, 'col-start-1 row-start-2 w-full sm:col-auto sm:row-auto sm:w-auto', !task.due_date && 'text-muted')}
      />
      <select
        aria-label="Priority"
        value={task.priority}
        onChange={(e) => onChange({ ...task, priority: e.target.value as TaskPriority })}
        className={clsx(FIELD, 'col-start-2 row-start-2 justify-self-end text-ink-2 [&>option]:bg-paper sm:col-auto sm:row-auto')}
      >
        {Object.entries(PRIORITIES).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <span className="col-start-2 row-start-1 justify-self-end sm:col-auto sm:row-auto">
        <RemoveButton label={`Remove “${task.title}”`} onClick={onRemove} />
      </span>
      {task.description !== null && (
        <textarea
          aria-label="Details"
          rows={2}
          maxLength={2000}
          value={task.description}
          placeholder="Details"
          onChange={(e) => onChange({ ...task, description: e.target.value })}
          className={clsx(FIELD, 'col-span-full resize-none py-1.5 leading-normal text-ink-2 [field-sizing:content]')}
        />
      )}
    </li>
  )
}

function NoteFields({ note, onChange, onRemove }: { note: NewNote; onChange: (n: NewNote) => void; onRemove?: () => void }) {
  return (
    <li className="mt-1">
      <div className="flex items-center gap-2 text-muted">
        <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
        <input aria-label="Note title" maxLength={500} value={note.title} onChange={(e) => onChange({ ...note, title: e.target.value })} className={clsx(FIELD, 'flex-1 font-medium')} />
        {onRemove && <RemoveButton label={`Remove “${note.title}”`} onClick={onRemove} />}
      </div>
      <div className="mt-2 max-h-80 overflow-y-auto rounded-input bg-paper-2 p-4 pb-0 text-sm [scrollbar-width:thin]">
        <RichText text={note.markdown} items={{}} sources={[]} showAddresses />
      </div>
    </li>
  )
}

/** The fields a change sets, as [name, value now, new value]. */
function differences({ set }: TaskChange, now: TaskNow): [string, string, string][] {
  const date = (d: string | null | undefined) => (d ? formatDue(d) : 'No date')
  const out: [string, string, string][] = []
  if (set.title !== undefined) out.push(['Title', now.title, set.title])
  if (set.status !== undefined) out.push(['Status', now.status ? STATUSES[now.status] : '', STATUSES[set.status]])
  if (set.priority !== undefined) out.push(['Priority', now.priority ? PRIORITIES[now.priority] : '', PRIORITIES[set.priority]])
  if (set.due_date !== undefined) out.push(['Due', date(now.due_date), date(set.due_date)])
  if (set.description !== undefined) out.push(['Details', now.description || 'None', set.description || 'None'])
  return out
}

function ChangeLine({ change, now, onRemove }: { change: TaskChange; now: TaskNow | undefined; onRemove: () => void }) {
  const gone = !now || now.deleted
  const title = now?.title || 'Deleted task'
  return (
    <li className="flex items-start gap-3 border-t border-rule py-2 pl-4 pr-2 text-sm">
      <div className="min-w-0 flex-1 py-1.5">
        <p className="break-words font-medium">{title}</p>
        {gone ? (
          <p className="mt-0.5 text-ink-2">Already deleted</p>
        ) : change.action === 'delete' ? (
          <p className="mt-0.5 flex items-center gap-1.5 text-error">
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Will be deleted
          </p>
        ) : (
          <dl className="mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-ink-2">
            {differences(change, now).map(([name, before, after]) => (
              <div key={name} className="contents">
                <dt className="text-muted">{name}</dt>
                <dd className="break-words">
                  <del className="text-muted">{before}</del> <span className="visually-hidden">becomes</span> <ins className="ml-1 font-medium text-ink no-underline">{after}</ins>
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {!gone && <RemoveButton label={`Leave “${title}” as it is`} onClick={onRemove} />}
    </li>
  )
}

function countChanges(changes: TaskChange[], past = false): string {
  const deletes = changes.filter((c) => c.action === 'delete').length
  const updates = changes.length - deletes
  if (!updates) return `${past ? 'Deleted' : 'Delete'} ${plural(deletes, 'task')}`
  return `${past ? 'Changed' : 'Change'} ${plural(updates, 'task')}${deletes ? ` and ${past ? 'deleted' : 'delete'} ${deletes}` : ''}`
}

/** The one line that is left of a draft after it was added. */
function Added({ draft, children }: { draft: DraftView; children: ReactNode }) {
  const { content, result } = draft
  let text: string
  let link = (
    <Link to="/tasks" className="font-medium underline underline-offset-4">
      Open Tasks
    </Link>
  )
  if (content.kind === 'tasks') text = `Added ${plural(content.tasks.length, 'task')}`
  else if (content.kind === 'task_changes') text = countChanges(content.changes, true)
  else {
    text = `Saved in “${content.notebook}”`
    const one = result?.notes.length === 1 ? result.notes[0] : null
    link = (
      <Link to="/notes" onClick={() => result?.notebook && useUIStore.getState().selectNote(result.notebook, one)} className="font-medium underline underline-offset-4">
        {one ? 'Open note' : 'Open notebook'}
      </Link>
    )
  }
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-sm">
      <Check className="h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />
      <span className="mr-auto min-w-0 break-words">{text}</span>
      {link}
      {children}
    </div>
  )
}

/** What the AI suggests. Nothing in it is saved until the user presses the button. */
export function DraftCard({ draft, chatId }: { draft: DraftView; chatId: string }) {
  const qc = useQueryClient()
  // Edits belong to one version of the draft. When the AI writes a new one, they no longer fit.
  const version = JSON.stringify(draft.content)
  const [edit, setEdit] = useState<{ version: string; content: DraftContent; fresh?: TaskNow[] }>({ version, content: draft.content })
  const { content, fresh } = edit.version === version ? edit : { content: draft.content, fresh: undefined }
  const setContent = (next: DraftContent) => setEdit({ version, content: next, fresh })

  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const [problem, setProblem] = useState<{ text: string; state: DraftView['state'] } | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const pressed = useRef(false)
  // The button that was pressed is gone now, so the focus goes to what took its place.
  useEffect(() => {
    if (pressed.current) card.current?.focus({ preventScroll: true })
    pressed.current = false
  }, [draft.state])

  const act = async (what: () => Promise<DraftView>) => {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setProblem(null)
    try {
      const view = await what()
      pressed.current = true
      qc.setQueryData<ChatView>(chatKey(chatId), (chat) => chat && { ...chat, drafts: { ...chat.drafts, [draft.id]: view } })
      if (view.state !== 'cancelled') {
        for (const queryKey of [['tasks'], ['notebooks'], ['notes'], ['day'], ['ai', 'home']]) void qc.invalidateQueries({ queryKey })
      }
    } catch (err) {
      const changed = err instanceof ApiError && err.status === 409 ? (err.body as { changed?: TaskNow[] } | undefined)?.changed : undefined
      if (changed) {
        setEdit({ version, content, fresh: changed })
        setProblem({ text: 'Something here changed since this was written. These are the values of now. Is it still right?', state: draft.state })
      } else {
        setProblem({ text: apiErrorMessage(err), state: draft.state })
        // Perhaps it was added or cancelled in another tab.
        if (err instanceof ApiError && err.status === 409) void qc.invalidateQueries({ queryKey: chatKey(chatId) })
      }
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  const cancel = () => void act(() => aiApi.cancelDraft(draft.id))

  const alert = problem?.state === draft.state && (
    <p role="alert" className="border-t border-rule bg-error-wash px-4 py-2.5 text-sm">
      {problem.text}
    </p>
  )

  if (draft.state === 'cancelled') return <p className="mb-4 text-sm text-muted">Draft cancelled</p>
  if (draft.state === 'applied') {
    return (
      <div ref={card} tabIndex={-1} className="mb-4 overflow-hidden rounded-card border border-rule outline-none">
        <Added draft={draft}>
          {draft.can_undo && (
            <Button variant="text" className="px-1" busy={busy} onClick={() => void act(() => aiApi.undoDraft(draft.id))}>
              Undo
            </Button>
          )}
        </Added>
        {alert}
      </div>
    )
  }

  const now = new Map((fresh ?? draft.now).map((t) => [t.id, t]))
  let body: ReactNode
  let action: string
  let ready: boolean
  let send = content
  if (content.kind === 'tasks') {
    const { tasks } = content
    const set = (next: NewTask[]) => (next.length ? setContent({ kind: 'tasks', tasks: next }) : cancel())
    body = (
      <ul>
        {tasks.map((t, i) => (
          <TaskLine key={i} task={t} onChange={(to) => set(tasks.map((x, n) => (n === i ? to : x)))} onRemove={() => set(tasks.filter((_, n) => n !== i))} />
        ))}
      </ul>
    )
    action = `Add ${plural(tasks.length, 'task')}`
    ready = tasks.every((t) => t.title.trim())
    send = { kind: 'tasks', tasks: tasks.map((t) => ({ ...t, title: t.title.trim(), description: t.description?.trim() || null })) }
  } else if (content.kind === 'notes') {
    const { notebook, notes } = content
    body = (
      <div className="px-4 pb-4">
        <label className="flex items-center gap-2 text-muted">
          <Book className="h-4 w-4 shrink-0" aria-hidden="true" />
          <input aria-label="Notebook name" maxLength={100} value={notebook} onChange={(e) => setContent({ ...content, notebook: e.target.value })} className={clsx(FIELD, 'flex-1 font-medium')} />
        </label>
        <ul>
          {notes.map((n, i) => (
            <NoteFields
              key={i}
              note={n}
              onChange={(to) => setContent({ ...content, notes: notes.map((x, k) => (k === i ? to : x)) })}
              onRemove={notes.length > 1 ? () => setContent({ ...content, notes: notes.filter((_, k) => k !== i) }) : undefined}
            />
          ))}
        </ul>
      </div>
    )
    const renamed = draft.content.kind === 'notes' && notebook !== draft.content.notebook
    // Whether another name exists already is only known once it is saved.
    action = renamed ? (notes.length === 1 ? 'Save note' : `Save ${notes.length} notes`) : draft.notebook_exists ? `Add to “${notebook}”` : 'Create notebook'
    ready = !!notebook.trim() && notes.every((n) => n.title.trim())
    send = { kind: 'notes', notebook: notebook.trim(), notes: notes.map((n) => ({ ...n, title: n.title.trim() })) }
  } else {
    const { changes } = content
    const possible = changes.filter((c) => now.get(c.task_id)?.deleted === false)
    body = (
      <ul>
        {changes.map((c) => (
          <ChangeLine
            key={c.task_id}
            change={c}
            now={now.get(c.task_id)}
            onRemove={() => (changes.length > 1 ? setContent({ kind: 'task_changes', changes: changes.filter((x) => x !== c) }) : cancel())}
          />
        ))}
      </ul>
    )
    action = possible.length ? countChanges(possible) : 'Nothing left to change'
    ready = possible.length > 0
    send = { kind: 'task_changes', changes: possible }
  }
  const onlyDeletes = send.kind === 'task_changes' && send.changes.length > 0 && send.changes.every((c) => c.action === 'delete')

  return (
    <div ref={card} tabIndex={-1} className="mb-4 overflow-hidden rounded-card border border-[color-mix(in_oklab,var(--color-accent)_60%,var(--color-rule))] bg-paper outline-none">
      <h2 className="px-4 pb-2 pt-4 font-display text-base font-semibold leading-snug tracking-[-0.01em]">Does this capture what you need?</h2>
      {/* A fieldset keeps every field as it is while the draft is being saved. */}
      <fieldset disabled={busy} className="min-w-0">
        {body}
      </fieldset>
      {alert}
      <div className="flex items-center gap-2 border-t border-rule px-4 py-3">
        <Button variant={onlyDeletes ? 'danger' : 'primary'} busy={busy} disabled={!ready} className="min-w-0 shrink" onClick={() => void act(() => aiApi.applyDraft(draft.id, send, !!fresh))}>
          <span className="truncate">{action}</span>
        </Button>
        <Button variant="text" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
        <span className="ml-auto hidden whitespace-nowrap text-xs text-muted sm:block">Nothing is saved until you add it</span>
      </div>
    </div>
  )
}
