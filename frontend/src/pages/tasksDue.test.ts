import { describe, expect, it } from 'vitest'
import type { Task } from '@/types'
import { addDays, todayString } from '@/lib/dates'
import { formatDue, isOverdue } from './tasksDue'

const t = (due_date: string | null, status: Task['status'] = 'todo') => ({ due_date, status }) as Task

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
    expect(formatDue('2026-12-21')).toBe('21 Dec')
  })
})
