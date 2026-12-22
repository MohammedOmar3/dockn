import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Link from '@tiptap/extension-link'
import { ArrowLeft, Bold, Code, Heading1, Heading2, Italic, List, ListOrdered, Quote, SquareCode, Strikethrough, Trash2 } from 'lucide-react'
import clsx from 'clsx'
import { notesApi } from '@/api/client'
import { toEditorContent } from '@/lib/tiptapContent'
import { SaveState, type SaveStatus } from '@/components/ui/SaveState'
import { rowButton } from '@/components/layout/SplitPane'
import type { Note } from '@/types'
import { useDebouncedNoteSave } from './useDebouncedNoteSave'

const TOOLS: { label: string; icon: typeof Bold; active: (e: Editor) => boolean; run: (e: Editor) => void }[] = [
  { label: 'Bold', icon: Bold, active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { label: 'Italic', icon: Italic, active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { label: 'Strikethrough', icon: Strikethrough, active: (e) => e.isActive('strike'), run: (e) => e.chain().focus().toggleStrike().run() },
  { label: 'Large heading', icon: Heading1, active: (e) => e.isActive('heading', { level: 1 }), run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run() },
  { label: 'Small heading', icon: Heading2, active: (e) => e.isActive('heading', { level: 2 }), run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run() },
  { label: 'Bulleted list', icon: List, active: (e) => e.isActive('bulletList'), run: (e) => e.chain().focus().toggleBulletList().run() },
  { label: 'Numbered list', icon: ListOrdered, active: (e) => e.isActive('orderedList'), run: (e) => e.chain().focus().toggleOrderedList().run() },
  { label: 'Quote', icon: Quote, active: (e) => e.isActive('blockquote'), run: (e) => e.chain().focus().toggleBlockquote().run() },
  { label: 'Inline code', icon: Code, active: (e) => e.isActive('code'), run: (e) => e.chain().focus().toggleCode().run() },
  { label: 'Code block', icon: SquareCode, active: (e) => e.isActive('codeBlock'), run: (e) => e.chain().focus().toggleCodeBlock().run() },
]

type Patch = { title?: string; content?: Record<string, unknown> }

/**
 * One note. Render it with `key={note.id}`: a fresh editor per note keeps undo history and pending
 * saves from ever crossing into another note.
 */
export function NoteEditor({ note, onBack, onDelete }: { note: Note; onBack?: () => void; onDelete: () => void }) {
  const qc = useQueryClient()
  const [title, setTitle] = useState(note.title)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const pending = useRef<Patch>({})
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const titleRef = useRef<HTMLTextAreaElement>(null)

  /** Sends everything not saved yet, one request at a time. What fails stays pending for a retry. */
  const save = () => {
    const patch = pending.current
    if (Object.keys(patch).length === 0) return
    pending.current = {}
    // The cache is what this page shows on return, so it must have the newest words at once.
    qc.setQueryData<Note[]>(['notes', note.notebook_id], (all) => all?.map((n) => (n.id === note.id ? { ...n, ...patch } : n)))
    const run = async () => {
      setStatus('saving')
      try {
        const saved = await notesApi.update(note.id, patch)
        await qc.cancelQueries({ queryKey: ['notes', note.notebook_id] })
        qc.setQueryData<Note[]>(['notes', note.notebook_id], (all) => all?.map((n) => (n.id === note.id ? { ...n, updated_at: saved.updated_at } : n)))
        void qc.invalidateQueries({ queryKey: ['day'] })
        if (Object.keys(pending.current).length === 0) setStatus('saved')
      } catch {
        pending.current = { ...patch, ...pending.current }
        setStatus('error')
      }
    }
    chain.current = chain.current.then(run, run)
  }
  const { schedule, flush } = useDebouncedNoteSave(save, 700)
  useEffect(() => flush, [flush])

  const queue = (patch: Patch) => {
    pending.current = { ...pending.current, ...patch }
    setStatus('saving')
    schedule(note.id, {})
  }

  const editor = useEditor({
    extensions: [StarterKit, Link.configure({ openOnClick: true }), Placeholder.configure({ placeholder: 'Start writing…' })],
    content: toEditorContent(note.content),
    editorProps: { attributes: { class: 'prose max-w-none break-words pb-[30vh] text-base leading-[1.7] outline-none', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Note' } },
    onUpdate: ({ editor: e }) => queue({ content: e.getJSON() as Record<string, unknown> }),
  })

  // The title wraps instead of scrolling sideways.
  useEffect(() => {
    const el = titleRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [title])

  // A brand new note is ready for its name.
  useEffect(() => {
    if (note.title === 'Untitled' && Date.now() - Date.parse(note.created_at) < 10_000) titleRef.current?.select()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <div className="flex min-h-12 shrink-0 items-center gap-1 border-b border-rule px-2 sm:px-4">
        {onBack && (
          <button type="button" onClick={onBack} aria-label="Back to notes" className={rowButton}>
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
        <div role="toolbar" aria-label="Formatting" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
          {editor &&
            TOOLS.map(({ label, icon: Icon, active, run }) => (
              <button
                key={label}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={active(editor)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run(editor)}
                className={clsx(rowButton, active(editor) && 'bg-paper-3 text-accent-text')}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </button>
            ))}
        </div>
        <SaveState status={status} onRetry={save} />
        <button type="button" onClick={onDelete} aria-label="Delete note" className={clsx(rowButton, 'hover:text-error')}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[760px] px-4 pt-6 sm:px-8 sm:pt-10">
          <textarea
            ref={titleRef}
            rows={1}
            aria-label="Title"
            placeholder="Untitled"
            maxLength={500}
            value={title}
            onChange={(e) => {
              const next = e.target.value.replace(/\n/g, ' ')
              setTitle(next)
              queue({ title: next.trim() || 'Untitled' })
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.preventDefault()
              // Tiptap's own focus() waits a frame: fast typing would land in the title, and iOS would not open the keyboard.
              editor?.commands.setTextSelection(1)
              editor?.view.focus()
            }}
            className="block w-full resize-none overflow-hidden bg-transparent font-display text-3xl font-semibold leading-tight tracking-[-0.03em] text-ink outline-none placeholder:text-muted"
          />
          <p className="mb-6 mt-2 text-xs text-muted">
            Edited {new Date(note.updated_at).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}
          </p>
          <EditorContent editor={editor} />
        </div>
      </div>
    </>
  )
}
