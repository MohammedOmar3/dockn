import { useRef, useState } from 'react'
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Link from '@tiptap/extension-link'
import clsx from 'clsx'
import { Button } from '@/components/ui/Button'
import { Kbd } from '@/components/ui/kit'
import { isEmptyDoc } from './entries'
import { FileText, Image as ImageIcon, PenTool, SquareCheck } from 'lucide-react'

export type SlashKind = 'task' | 'note' | 'photo' | 'board'

const COMMANDS: { kind: SlashKind; label: string; hint: string; icon: typeof FileText }[] = [
  { kind: 'task', label: 'Task', hint: 'on this day', icon: SquareCheck },
  { kind: 'note', label: 'Note', hint: 'in a notebook', icon: FileText },
  { kind: 'photo', label: 'Photo', hint: 'up to 15 MB', icon: ImageIcon },
  { kind: 'board', label: 'Whiteboard', hint: 'blank', icon: PenTool },
]

const PROMPTS: Record<Exclude<SlashKind, 'photo'>, string> = {
  task: 'Task title',
  note: 'Note title',
  board: 'Whiteboard name',
}

interface Props {
  content: JSONContent | null
  placeholder?: string
  onChange: (doc: JSONContent) => void
  onCommand: (kind: Exclude<SlashKind, 'photo'>, title: string) => void
  onPhoto: () => void
  /** Enter finishes the entry. Shift+Enter starts a new line. */
  onSubmit: (doc: JSONContent) => void
  /** The writer at the end of the day: has an Add button, and empties itself for the next entry. */
  writer?: boolean
  autoFocus?: boolean
}

/** One journal entry: a TipTap editor with a slash menu for tasks, notes, photos and boards. */
export function TextEntryEditor({ content, placeholder, onChange, onCommand, onPhoto, onSubmit, writer, autoFocus }: Props) {
  const [menu, setMenu] = useState<{ query: string; index: number } | null>(null)
  const [prompt, setPrompt] = useState<Exclude<SlashKind, 'photo'> | null>(null)
  const [title, setTitle] = useState('')
  const menuRef = useRef(menu)
  menuRef.current = menu
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onSubmitRef = useRef(onSubmit)
  onSubmitRef.current = onSubmit
  const [hasText, setHasText] = useState(() => !isEmptyDoc(content))

  const matches = COMMANDS.filter((c) => !menu || c.label.toLowerCase().startsWith(menu.query.toLowerCase()))
  const matchesRef = useRef(matches)
  matchesRef.current = matches

  const choose = (kind: SlashKind) => {
    if (!editor) return
    const { $from } = editor.state.selection
    editor.chain().focus().deleteRange({ from: $from.start(), to: $from.end() }).run()
    // Don't leave the emptied line behind when it isn't the only one.
    if (editor.state.doc.childCount > 1 && !editor.state.selection.$from.parent.textContent) editor.commands.deleteNode('paragraph')
    setMenu(null)
    if (kind === 'photo') onPhoto()
    else {
      setPrompt(kind)
      setTitle('')
    }
  }
  const chooseRef = useRef(choose)
  chooseRef.current = choose

  // Emptying the same editor, not mounting a new one, keeps the cursor (and a phone's keyboard) in place.
  const finish = () => {
    if (!editor) return
    onSubmit(editor.getJSON())
    if (!writer) return
    editor.chain().clearContent(false).focus().run()
    setHasText(false)
  }
  const finishRef = useRef(finish)
  finishRef.current = finish

  const editor = useEditor({
    extensions: [StarterKit, Link.configure({ openOnClick: true }), Placeholder.configure({ placeholder: placeholder ?? 'Write…' })],
    content: content ?? undefined,
    autofocus: autoFocus ? 'end' : false,
    editorProps: {
      attributes: {
        class: 'day-editor prose max-w-[64ch] break-words text-base leading-[1.7] text-ink focus:outline-none [&>:first-child]:mt-0 [&>:last-child]:mb-0',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': placeholder ?? 'Journal entry',
      },
      handleKeyDown: (view, event) => {
        const m = menuRef.current
        const list = matchesRef.current
        if (!m || list.length === 0) {
          if (event.key !== 'Enter' || event.shiftKey || event.isComposing || view.composing) return false
          // Lists, headings and code keep their own Enter; plain text is finished by it.
          const { $from } = view.state.selection
          const plain = $from.depth === 1 && $from.parent.type.name === 'paragraph'
          if (!plain && !event.metaKey && !event.ctrlKey) return false
          finishRef.current()
          return true
        }
        if (event.key === 'ArrowDown') {
          setMenu({ ...m, index: (m.index + 1) % Math.max(list.length, 1) })
          return true
        }
        if (event.key === 'ArrowUp') {
          setMenu({ ...m, index: (m.index - 1 + list.length) % Math.max(list.length, 1) })
          return true
        }
        if (event.key === 'Enter' && list[m.index]) {
          chooseRef.current(list[m.index].kind)
          return true
        }
        if (event.key === 'Escape') {
          setMenu(null)
          return true
        }
        return false
      },
    },
    onUpdate: ({ editor: e }) => {
      const text = e.state.selection.$from.parent.textContent
      const m = /^\/(\w*)$/.exec(text)
      setMenu(m ? { query: m[1], index: 0 } : null)
      setHasText(!e.isEmpty)
      onChangeRef.current(e.getJSON())
    },
  })


  const submit = () => {
    if (prompt && title.trim()) onCommand(prompt, title.trim())
    setPrompt(null)
    editor?.commands.focus('end')
  }

  return (
    <div className="relative min-w-0 flex-1">
      <EditorContent editor={editor} />
      {menu && matches.length > 0 && (
        <ul ref={(el) => el?.scrollIntoView?.({ block: 'nearest' })} role="listbox" aria-label="Insert" className="m-0 list-none scroll-mb-4 absolute left-0 top-full z-20 mt-1 w-64 rounded-card bg-paper p-1 shadow-float outline outline-1 outline-rule">
          <li className="px-3 py-1.5 text-xs text-muted" aria-hidden="true">Insert</li>
          {matches.map((c, i) => (
            <li key={c.kind} role="option" aria-selected={i === menu.index}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c.kind)}
                className={clsx('flex min-h-10 w-full items-center gap-3 rounded-input px-3 text-left text-sm', i === menu.index ? 'bg-paper-2' : 'hover:bg-paper-2')}
              >
                <c.icon className="h-4 w-4 text-ink-2" aria-hidden="true" />
                {c.label}
                <span className="ml-auto text-xs text-muted">{c.hint}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {writer && hasText && !prompt && !menu && (
        <div className="mt-2 flex items-center gap-3">
          <Button size="sm" variant="primary" onMouseDown={(e) => e.preventDefault()} onClick={finish}>Add entry</Button>
          <span className="hidden text-xs text-muted sm:inline"><Kbd>Enter</Kbd> to add, <Kbd>Shift Enter</Kbd> for a new line</span>
        </div>
      )}
      {prompt && (
        <form
          className="mt-2 flex max-w-md items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <input
            autoFocus
            aria-label={PROMPTS[prompt]}
            placeholder={PROMPTS[prompt]}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              setPrompt(null)
              editor?.commands.focus('end')
            }}
            className="min-h-9 min-w-0 flex-1 rounded-input border border-muted bg-paper-2 px-3 text-base text-ink sm:text-sm focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus"
          />
          <Button type="submit" variant="primary">Add</Button>
        </form>
      )}
    </div>
  )
}
