import { describe, expect, it } from 'vitest'
import type { Activity, Task } from '@/types'
import { buildTimeline } from './timeline'
import type { DayDoc } from './entries'

const act = (activity_type: string, timestamp: string, description: string, entity_id: string | null = 'e1'): Activity => ({
  id: Math.random().toString(36), user_id: 'u', activity_type, entity_id, entity_type: 'x', description, timestamp,
})
const task = { id: 't1', title: 'Sketch', status: 'todo', priority: 'medium', due_date: '2026-12-21' } as Task
const doc: DayDoc = { v: 2, entries: [{ id: 'a', at: '2026-12-21T09:05:00.000Z', type: 'text', doc: { type: 'doc', content: [] } }] }

describe('timeline', () => {
  it('timeline dedups note edits to first time', () => {
    const items = buildTimeline({
      doc, plan: [], isToday: false,
      activity: [
        act('note_created', '2026-12-21T11:15:00.000Z', 'Created note: Onboarding thoughts', 'n1'),
        act('note_updated', '2026-12-21T12:00:00.000Z', 'Updated note: Onboarding thoughts', 'n1'),
      ],
    })
    const notes = items.filter((i) => i.kind === 'note')
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ at: '2026-12-21T11:15:00.000Z', title: 'Onboarding thoughts', created: true })
  })

  it('plan without activity comes first', () => {
    const items = buildTimeline({ doc, plan: [task], activity: [], isToday: false })
    expect(items[0]).toMatchObject({ kind: 'plan', at: null })
    expect(items[1].kind).toBe('text')
  })

  it('plan sits at the first planning activity', () => {
    const items = buildTimeline({ doc, plan: [task], activity: [act('task_created', '2026-12-21T10:00:00.000Z', 'Created task: Sketch')], isToday: false })
    expect(items.map((i) => i.kind)).toEqual(['text', 'plan'])
  })

  it('now is last only on today', () => {
    expect(buildTimeline({ doc, plan: [], activity: [], isToday: true }).at(-1)?.kind).toBe('now')
    expect(buildTimeline({ doc, plan: [], activity: [], isToday: false }).some((i) => i.kind === 'now')).toBe(false)
  })

  it('boards come from whiteboard activity', () => {
    const items = buildTimeline({ doc, plan: [], isToday: false, activity: [act('whiteboard_updated', '2026-12-21T14:02:00.000Z', 'Edited whiteboard: Today screen flow', 'b1')] })
    expect(items.find((i) => i.kind === 'board')).toMatchObject({ title: 'Today screen flow', created: false, entityId: 'b1' })
  })
})
