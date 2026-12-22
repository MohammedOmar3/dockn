import type { Task } from '@/types'
import { addDays, todayString } from '@/lib/dates'

/** Overdue means due before today's local date. A task due today is never overdue. */
export function isOverdue(task: Pick<Task, 'due_date' | 'status'>): boolean {
  if (!task.due_date || task.status === 'done' || task.status === 'cancelled') return false
  return task.due_date < todayString()
}

/** "Today", "Tomorrow", "Yesterday", else "21 Dec" (with the year when it isn't this one). */
export function formatDue(date: string): string {
  const today = todayString()
  if (date === today) return 'Today'
  if (date === addDays(today, 1)) return 'Tomorrow'
  if (date === addDays(today, -1)) return 'Yesterday'
  // Read as a local calendar date, never through UTC.
  const [y, m, d] = date.split('-').map(Number)
  const year = date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric'
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year })
}

const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 }
export type GroupedTask = Pick<Task, 'id' | 'due_date' | 'status' | 'priority' | 'created_at' | 'updated_at'>

/** Open tasks by when they are due: soonest first, then most important, then newest. */
export function groupOpen<T extends GroupedTask>(tasks: T[]): { key: string; label: string; tasks: T[] }[] {
  const today = todayString()
  const open = tasks
    .filter((t) => t.status === 'todo' || t.status === 'in_progress')
    .sort((a, b) => (a.due_date ?? '9').localeCompare(b.due_date ?? '9') || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || b.created_at.localeCompare(a.created_at))
  return [
    { key: 'overdue', label: 'Overdue', tasks: open.filter((t) => t.due_date && t.due_date < today) },
    { key: 'today', label: 'Today', tasks: open.filter((t) => t.due_date === today) },
    { key: 'upcoming', label: 'Coming up', tasks: open.filter((t) => t.due_date && t.due_date > today) },
    { key: 'someday', label: 'No date', tasks: open.filter((t) => !t.due_date) },
  ].filter((g) => g.tasks.length > 0)
}

/** Finished and cancelled tasks, most recent first. */
export function closedTasks<T extends GroupedTask>(tasks: T[]): T[] {
  return tasks.filter((t) => t.status === 'done' || t.status === 'cancelled').sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}
