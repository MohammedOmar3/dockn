import type { AiHome, ChatView } from './types'

/** What the server sends, for tests. */
export const aHome = (over: Partial<AiHome> = {}): AiHome => ({
  is_pro: true,
  percent_used: 12,
  limit_reached: false,
  resets_on: '2027-01-01',
  settings: { read_tasks: true, read_notes: true, read_journal: true, read_boards: true, web_search: true, model: 'fast' },
  counts: { finished_today: 3, left_over: 2, finished_this_week: 4 },
  recent: [{ id: 'c1', title: 'Passport renewal', updated_at: new Date().toISOString() }],
  ...over,
})

export const aChat = (over: Partial<ChatView> = {}): ChatView => ({
  id: 'c1',
  title: 'Passport renewal',
  messages: [
    { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'What did I finish?' }], status: 'done', created_at: '2026-12-21T10:00:00Z' },
    { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'Four tasks.' }], status: 'done', created_at: '2026-12-21T10:00:05Z' },
  ],
  drafts: {},
  items: {},
  ...over,
})
