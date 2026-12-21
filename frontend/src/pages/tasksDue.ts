import type { Task } from '@/types'
import { todayString } from '@/lib/dates'

/** Overdue means due before today's local date. A task due today is never overdue. */
export function isOverdue(task: Pick<Task, 'due_date' | 'status'>): boolean {
  if (!task.due_date || task.status === 'done' || task.status === 'cancelled') return false
  return task.due_date < todayString()
}

/** "21 Dec" from YYYY-MM-DD, read as a local calendar date (never through UTC). */
export function formatDue(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
