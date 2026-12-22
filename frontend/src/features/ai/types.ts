import type { TaskPriority, TaskStatus } from '@/types'

export type AiModel = 'fast' | 'thorough'

export interface AiSettings {
  read_tasks: boolean
  read_notes: boolean
  read_journal: boolean
  read_boards: boolean
  web_search: boolean
  model: AiModel
}

export interface ChatEntry {
  id: string
  title: string
  updated_at: string
}

export interface AiHome {
  is_pro: boolean
  percent_used: number
  /** What is left can't cover another message. */
  limit_reached: boolean
  resets_on: string
  settings: AiSettings
  counts: { finished_today: number; left_over: number; finished_this_week: number }
  recent: ChatEntry[]
}

export interface WebSource {
  n: number
  title: string
  url: string
}

/** Items appear in text as [[t1]]; `ChatView.items` says what each name stands for. */
export type Part =
  | { type: 'text'; text: string }
  | { type: 'read'; label: string; refs: string[] }
  | { type: 'web'; query: string }
  | { type: 'sources'; sources: WebSource[] }
  | { type: 'draft'; draft_id: string }

export type MessageStatus = 'running' | 'done' | 'stopped' | 'failed' | 'limit'

export interface Message {
  id: string
  role: 'user' | 'assistant'
  parts: Part[]
  status: MessageStatus
  created_at: string
}

export interface ItemView {
  kind: 'task' | 'note' | 'notebook' | 'board' | 'day'
  /** A uuid, or the date of a day. */
  id: string
  title: string
  status: TaskStatus | null
  due_date: string | null
  completed_at: string | null
  notebook_id: string | null
  deleted: boolean
}

export interface NewTask {
  title: string
  description: string | null
  priority: TaskPriority
  due_date: string | null
}

export interface NewNote {
  title: string
  markdown: string
}

export interface TaskPatch {
  title?: string
  description?: string
  status?: TaskStatus
  priority?: TaskPriority
  /** Absent leaves the date alone; `null` clears it. */
  due_date?: string | null
}

export interface TaskChange {
  task_id: string
  action: 'update' | 'delete'
  set: TaskPatch
  base_updated_at: string
}

export type DraftContent =
  | { kind: 'tasks'; tasks: NewTask[] }
  | { kind: 'notes'; notebook: string; notes: NewNote[] }
  | { kind: 'task_changes'; changes: TaskChange[] }

export interface TaskNow {
  id: string
  title: string
  description: string | null
  status: TaskStatus | null
  priority: TaskPriority | null
  due_date: string | null
  deleted: boolean
}

export interface DraftView {
  id: string
  state: 'pending' | 'applied' | 'cancelled' | 'undone'
  content: DraftContent
  result: { tasks: string[]; notes: string[]; notebook: string | null } | null
  can_undo: boolean
  now: TaskNow[]
  notebook_exists: boolean
}

export interface ChatView {
  id: string
  title: string
  messages: Message[]
  drafts: Record<string, DraftView>
  items: Record<string, ItemView>
}

/** What arrives while an answer is written. */
export type AiEvent =
  | { type: 'start'; user_message_id: string; message_id: string }
  | { type: 'status'; label: string }
  | { type: 'text'; delta: string }
  /** The chat as saved so far. Text that follows comes on top of it. */
  | { type: 'saved'; chat: ChatView }
  | { type: 'done'; chat: ChatView }
  | { type: 'error'; code: 'limit' | 'busy' | 'setup' | 'refused' | 'broken'; message: string }
