import type { JSONContent } from '@tiptap/react'

export interface TextEntry {
  id: string
  at: string
  type: 'text'
  doc: JSONContent
}

export interface PhotoEntry {
  id: string
  at: string
  type: 'photo'
  uploadId: string
  caption: string
}

export type Entry = TextEntry | PhotoEntry

/** What `daily_logs.content` holds from now on. v1 was a bare TipTap document. */
export interface DayDoc {
  v: 2
  entries: Entry[]
}

/** Writing again within this long continues the last text entry. */
export const APPEND_WINDOW_MS = 15 * 60 * 1000

export const EMPTY_TEXT: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }

export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)
}

/** True when a TipTap document has no visible content. */
export function isEmptyDoc(doc: JSONContent | null | undefined): boolean {
  if (!doc) return true
  if (doc.type === 'text') return !doc.text?.trim()
  if (['image', 'horizontalRule', 'taskItem'].includes(doc.type ?? '')) return false
  return !(doc.content ?? []).some((c) => !isEmptyDoc(c))
}

function isDayDoc(value: unknown): value is DayDoc {
  return !!value && typeof value === 'object' && (value as DayDoc).v === 2 && Array.isArray((value as DayDoc).entries)
}

/** Reads any stored content as a v2 day document. */
export function toDayDoc(content: unknown, fallbackAt: string): DayDoc {
  if (isDayDoc(content)) return content
  if (typeof content === 'string') {
    // Very old logs stored plain text: keep it as one paragraph per line.
    const lines = content.split('\n').filter((l) => l.trim())
    if (lines.length === 0) return { v: 2, entries: [] }
    const doc: JSONContent = { type: 'doc', content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) }
    return { v: 2, entries: [{ id: newId(), at: fallbackAt, type: 'text', doc }] }
  }
  const doc = content as JSONContent | null
  if (!doc || doc.type !== 'doc' || isEmptyDoc(doc)) return { v: 2, entries: [] }
  return { v: 2, entries: [{ id: newId(), at: fallbackAt, type: 'text', doc }] }
}

/** The text entry to write into now: the last one if it is recent enough, else a new one. */
export function appendText(day: DayDoc, now: Date): { doc: DayDoc; entryId: string } {
  const last = day.entries.at(-1)
  if (last && last.type === 'text' && now.getTime() - new Date(last.at).getTime() <= APPEND_WINDOW_MS) {
    return { doc: day, entryId: last.id }
  }
  const entry: TextEntry = { id: newId(), at: now.toISOString(), type: 'text', doc: EMPTY_TEXT }
  return { doc: { v: 2, entries: [...day.entries, entry] }, entryId: entry.id }
}
