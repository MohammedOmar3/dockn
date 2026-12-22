import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '@/types'
import { addDays, todayString } from '@/lib/dates'
import { closedTasks, formatDue, groupOpen, isOverdue } from './tasksDue'

const t = (due_date: string | null, status: Task['status'] = 'todo') => ({ due_date, status }) as Task

afterEach(() => void vi.useRealTimers())

describe('task due dates', () => {
  it('a task due today is not overdue', () => {
    expect(isOverdue(t(todayString()))).toBe(false)
  })
  it('a task due yesterday is overdue', () => {
    expect(isOverdue(t(addDays(todayString(), -1)))).toBe(true)
  })
  it('done and cancelled tasks are never overdue', () => {
    expect(isOverdue(t(addDays(todayString(), -3), 'done'))).toBe(false)
    expect(isOverdue(t(addDays(todayString(), -3), 'cancelled'))).toBe(false)
  })
  it('formats the due date as the local calendar day', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 10, 12) })
    expect(formatDue('2026-12-21')).toBe('21 Dec')
    expect(formatDue('2027-01-02')).toBe('2 Jan 2027')
    expect(formatDue('2026-12-10')).toBe('Today')
    expect(formatDue('2026-12-11')).toBe('Tomorrow')
    expect(formatDue('2026-12-09')).toBe('Yesterday')
  })
})

describe('task lists', () => {
  const task = (id: string, over: Partial<Task>) => ({ id, status: 'todo', priority: 'medium', due_date: null, created_at: id, updated_at: id, ...over }) as Task
  it('groups open tasks by when they are due, most important first', () => {
    const today = todayString()
    const groups = groupOpen([
      task('a', {}),
      task('b', { due_date: today }),
      task('c', { due_date: today, priority: 'urgent' }),
      task('d', { due_date: addDays(today, -2), status: 'in_progress' }),
      task('e', { due_date: addDays(today, 5) }),
      task('f', { due_date: today, status: 'done' }),
    ])
    expect(groups.map((g) => [g.key, g.tasks.map((x) => x.id)])).toEqual([['overdue', ['d']], ['today', ['c', 'b']], ['upcoming', ['e']], ['someday', ['a']]])
  })
  it('lists finished and cancelled tasks, latest first', () => {
    expect(closedTasks([task('1', { status: 'done' }), task('2', {}), task('3', { status: 'cancelled' })]).map((x) => x.id)).toEqual(['3', '1'])
  })
})
