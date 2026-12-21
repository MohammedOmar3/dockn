import type { Activity, Task } from '@/types'
import type { DayDoc, PhotoEntry, TextEntry } from './entries'

export type TimelineItem =
  | { kind: 'plan'; at: string | null; key: string }
  | { kind: 'text'; at: string; key: string; entry: TextEntry }
  | { kind: 'photo'; at: string; key: string; entry: PhotoEntry }
  | { kind: 'note' | 'board'; at: string; key: string; entityId: string; title: string; created: boolean }
  | { kind: 'now'; at: null; key: string }

const PLAN_EVENTS = new Set(['task_created', 'tasks_carried'])
const ENTITY_KIND: Record<string, 'note' | 'board'> = {
  note_created: 'note',
  note_updated: 'note',
  whiteboard_created: 'board',
  whiteboard_updated: 'board',
}

/** "Created note: Onboarding thoughts" → "Onboarding thoughts". */
function titleOf(description: string): string {
  const i = description.indexOf(': ')
  return i >= 0 ? description.slice(i + 2) : description
}

/** Orders a day's journal entries, plan and activity on one time rail. */
export function buildTimeline({ doc, plan, activity, isToday }: { doc: DayDoc; plan: Task[]; activity: Activity[]; isToday: boolean }): TimelineItem[] {
  const timed: TimelineItem[] = doc.entries.map((entry) =>
    entry.type === 'text' ? { kind: 'text', at: entry.at, key: entry.id, entry } : { kind: 'photo', at: entry.at, key: entry.id, entry },
  )

  const seen = new Map<string, Extract<TimelineItem, { kind: 'note' | 'board' }>>()
  for (const a of activity) {
    const kind = ENTITY_KIND[a.activity_type]
    if (!kind || !a.entity_id) continue
    const existing = seen.get(a.entity_id)
    if (existing) {
      if (a.activity_type.endsWith('_created')) existing.created = true
      continue
    }
    const item = { kind, at: a.timestamp, key: `${kind}-${a.entity_id}`, entityId: a.entity_id, title: titleOf(a.description), created: a.activity_type.endsWith('_created') }
    seen.set(a.entity_id, item)
    timed.push(item)
  }

  let planItem: TimelineItem | null = null
  if (plan.length > 0 || isToday) {
    const first = activity.find((a) => PLAN_EVENTS.has(a.activity_type))
    planItem = { kind: 'plan', at: first?.timestamp ?? null, key: 'plan' }
    if (planItem.at) timed.push(planItem)
  }

  timed.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
  const items: TimelineItem[] = planItem && !planItem.at ? [planItem, ...timed] : timed
  if (isToday) items.push({ kind: 'now', at: null, key: 'now' })
  return items
}
