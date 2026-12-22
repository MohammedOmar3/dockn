import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Plus, Trash2 } from 'lucide-react'
import clsx from 'clsx'
import { tasksApi } from '@/api/client'
import { todayString } from '@/lib/dates'
import { apiErrorMessage } from '@/lib/errors'
import { PageHeader } from '@/components/layout/PageHeader'
import { useToast } from '@/components/ui/Toast'
import { Button } from '@/components/ui/Button'
import { Input, Select, Textarea } from '@/components/ui/Input'
import { ConfirmModal, Modal } from '@/components/ui/Modal'
import { Checkbox, Chip, EmptyState, ErrorState, SegmentedControl, Skeleton } from '@/components/ui/kit'
import { tagColor } from '@/features/day/DayParts'
import type { Task, TaskPriority, TaskStatus } from '@/types'
import { closedTasks, formatDue, groupOpen, isOverdue } from './tasksDue'

type View = 'open' | 'done'

function TaskRow({ task, onToggle, onEdit, onDelete }: { task: Task; onToggle: () => void; onEdit: () => void; onDelete: () => void }) {
  const done = task.status === 'done'
  const closed = done || task.status === 'cancelled'
  const overdue = isOverdue(task)
  return (
    <li className="group flex items-start gap-1 border-b border-rule">
      <Checkbox checked={done} onChange={onToggle} label={done ? `Mark “${task.title}” not done` : `Mark “${task.title}” done`} />
      <button type="button" onClick={onEdit} aria-label={`Edit “${task.title}”`} className="flex min-h-11 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-input py-2 text-left">
        <span className={clsx('w-full break-words', closed && 'text-muted line-through')}>{task.title}</span>
        {task.description && !closed && <span className="line-clamp-1 w-full break-all text-sm text-ink-2">{task.description}</span>}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2 empty:hidden">
          {task.due_date && !closed && (
            <span className={clsx('inline-flex items-center gap-1', overdue && 'font-medium text-error')}>
              <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
              {formatDue(task.due_date)}
            </span>
          )}
          {!closed && (task.priority === 'urgent' || task.priority === 'high') && <span className="font-medium text-accent-text">{task.priority === 'urgent' ? 'Urgent' : 'High'}</span>}
          {task.status === 'in_progress' && <span>In progress</span>}
          {task.status === 'cancelled' && <span>Cancelled</span>}
          {task.tags?.map((tag) => <Chip key={tag.id} color={tagColor(tag.color)}>{tag.name}</Chip>)}
        </span>
      </button>
      <button type="button" onClick={onDelete} aria-label={`Delete “${task.title}”`} className="reveal mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-input text-muted hover:bg-paper-3 hover:text-error">
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </li>
  )
}

/** Creates a task, or edits the one given. */
function TaskForm({ task, onDone, onDelete }: { task: Task | null; onDone: () => void; onDelete: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [form, setForm] = useState({
    title: task?.title ?? '',
    description: task?.description ?? '',
    status: task?.status ?? ('todo' as TaskStatus),
    priority: task?.priority ?? ('medium' as TaskPriority),
    due_date: task ? task.due_date ?? '' : todayString(),
  })
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const title = form.title.trim()
    if (!title) return
    setBusy(true)
    try {
      const { status, priority, due_date } = form
      const description = form.description.trim()
      if (task) await tasksApi.update(task.id, { title, description, status, priority, ...(due_date ? { due_date } : { clear_due_date: true }) })
      else await tasksApi.create({ title, description: description || undefined, status, priority, due_date: due_date || undefined })
      await qc.invalidateQueries({ queryKey: ['tasks'] })
      void qc.invalidateQueries({ queryKey: ['day'] })
      toast.success(task ? 'Task saved.' : 'Task added.')
      onDone()
    } catch (err) {
      toast.error(apiErrorMessage(err))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      <Input label="Title" autoFocus required maxLength={500} value={form.title} onChange={(e) => set({ title: e.target.value })} placeholder="What needs doing?" />
      <Textarea label="Details" rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="Optional" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Due" type="date" value={form.due_date} onChange={(e) => set({ due_date: e.target.value })} />
        <Select label="Priority" value={form.priority} onChange={(e) => set({ priority: e.target.value as TaskPriority })}>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
          <option value="urgent">Urgent</option>
        </Select>
        <Select label="Status" value={form.status} onChange={(e) => set({ status: e.target.value as TaskStatus })}>
          <option value="todo">To do</option>
          <option value="in_progress">In progress</option>
          <option value="done">Done</option>
          <option value="cancelled">Cancelled</option>
        </Select>
      </div>
      <div className="mt-2 flex items-center gap-2">
        {task && <Button variant="danger" onClick={onDelete}>Delete</Button>}
        <Button variant="ghost" className="ml-auto" onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" busy={busy} disabled={!form.title.trim()}>{task ? 'Save' : 'Add task'}</Button>
      </div>
    </form>
  )
}

export default function Tasks() {
  const toast = useToast()
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useState<View>('open')
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<Task | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [quick, setQuick] = useState('')
  const [quickBusy, setQuickBusy] = useState(false)

  const { data: tasks, isLoading, isError, refetch } = useQuery<Task[]>({ queryKey: ['tasks'], queryFn: tasksApi.list, refetchOnMount: 'always' })
  const groups = groupOpen(tasks ?? [])
  const closed = closedTasks(tasks ?? [])
  const openCount = groups.reduce((n, g) => n + g.tasks.length, 0)

  // The task being edited lives in the URL, so search can open one and Back closes it.
  const editing = tasks?.find((t) => t.id === params.get('task')) ?? null
  const edit = (id: string | null) =>
    setParams((p) => {
      if (id) p.set('task', id)
      else p.delete('task')
      return p
    }, { replace: !id })

  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['tasks'] })
    void qc.invalidateQueries({ queryKey: ['day'] })
  }

  const setStatus = async (task: Task, status: TaskStatus) => {
    await qc.cancelQueries({ queryKey: ['tasks'] })
    qc.setQueryData<Task[]>(['tasks'], (all) => all?.map((t) => (t.id === task.id ? { ...t, status, updated_at: new Date().toISOString() } : t)))
    try {
      await tasksApi.update(task.id, { status })
    } catch (err) {
      toast.error(apiErrorMessage(err))
      throw err
    } finally {
      reload()
    }
  }

  const toggle = async (task: Task) => {
    const next = task.status === 'done' ? 'todo' : 'done'
    try {
      await setStatus(task, next)
      toast.success(next === 'done' ? 'Marked done.' : 'Marked not done.', { label: 'Undo', onClick: () => void setStatus(task, task.status).catch(() => undefined) })
    } catch {
      /* setStatus already said so */
    }
  }

  const addQuick = async (e: FormEvent) => {
    e.preventDefault()
    const title = quick.trim()
    if (!title || quickBusy) return
    setQuickBusy(true)
    try {
      await tasksApi.create({ title, due_date: todayString() })
      setQuick('')
      setView('open')
      reload()
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setQuickBusy(false)
    }
  }

  const remove = async () => {
    if (!deleting) return
    setDeleteBusy(true)
    try {
      await tasksApi.delete(deleting.id)
      qc.setQueryData<Task[]>(['tasks'], (all) => all?.filter((t) => t.id !== deleting.id))
      if (params.get('task')) edit(null)
      setDeleting(null)
      reload()
      toast.success('Task deleted.')
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  const row = (task: Task) => <TaskRow key={task.id} task={task} onToggle={() => void toggle(task)} onEdit={() => edit(task.id)} onDelete={() => setDeleting(task)} />

  return (
    <div className="mx-auto w-full max-w-[860px] pb-24">
      <PageHeader
        title="Tasks"
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> New task
          </Button>
        }
      />
      <div className="px-4 sm:px-6 lg:px-10">
        <SegmentedControl<View>
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: 'open', label: tasks ? `Open ${openCount}` : 'Open' },
            { value: 'done', label: tasks ? `Done ${closed.length}` : 'Done' },
          ]}
        />

        {view === 'open' && (
          <form onSubmit={(e) => void addQuick(e)} className="mt-6 flex items-center gap-2 rounded-input border border-rule bg-paper-2 pl-3 pr-1.5 focus-within:border-focus">
            <Plus className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            <input
              aria-label="Add a task for today"
              placeholder="Add a task for today"
              value={quick}
              maxLength={500}
              onChange={(e) => setQuick(e.target.value)}
              className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
            />
            {quick.trim() && <Button type="submit" size="sm" variant="primary" busy={quickBusy}>Add</Button>}
          </form>
        )}

        <div className="mt-6">
          {isLoading && <div className="space-y-3" role="status" aria-label="Loading">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11" />)}</div>}
          {isError && !tasks && <ErrorState message="Couldn’t load your tasks. Check your connection and try again." onRetry={() => void refetch()} />}
          {tasks && view === 'open' && groups.length === 0 && (
            <EmptyState title={closed.length ? 'All done.' : 'No tasks yet.'} body="Type one above and press Enter. Tasks due today also show on today’s page." />
          )}
          {tasks && view === 'done' && closed.length === 0 && <EmptyState title="Nothing finished yet." body="Tasks you tick off are kept here." />}
          {view === 'open' &&
            groups.map((g) => (
              <section key={g.key} aria-labelledby={`g-${g.key}`} className="mb-8">
                <h2 id={`g-${g.key}`} className={clsx('mb-1 flex items-baseline gap-2 font-sans text-base font-semibold', g.key === 'overdue' && 'text-error')}>
                  {g.label} <span className="num text-sm font-normal text-muted">{g.tasks.length}</span>
                </h2>
                <ul className="m-0 list-none p-0">{g.tasks.map(row)}</ul>
              </section>
            ))}
          {view === 'done' && <ul className="m-0 list-none p-0">{closed.map(row)}</ul>}
        </div>
      </div>

      <Modal open={creating || !!editing} onClose={() => (editing ? edit(null) : setCreating(false))} title={editing ? 'Edit task' : 'New task'}>
        <TaskForm key={editing?.id ?? 'new'} task={editing} onDone={() => (editing ? edit(null) : setCreating(false))} onDelete={() => editing && setDeleting(editing)} />
      </Modal>
      <ConfirmModal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete this task?"
        body={<>“{deleting?.title}” will be deleted for good.</>}
        action="Delete task"
        busy={deleteBusy}
        onConfirm={() => void remove()}
      />
    </div>
  )
}
