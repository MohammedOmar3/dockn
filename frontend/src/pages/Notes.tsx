import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BookPlus, ChevronRight, FilePlus, Pencil, Trash2 } from 'lucide-react'
import clsx from 'clsx'
import { notebooksApi, notesApi } from '@/api/client'
import { EMPTY_NOTE_CONTENT } from '@/lib/tiptapContent'
import { apiErrorMessage } from '@/lib/errors'
import { useWide } from '@/hooks/useMediaQuery'
import { useUIStore } from '@/store/uiStore'
import { PaneHead, rowButton, SplitPane } from '@/components/layout/SplitPane'
import { useToast } from '@/components/ui/Toast'
import { Button } from '@/components/ui/Button'
import { ConfirmModal, Modal } from '@/components/ui/Modal'
import { Input } from '@/components/ui/Input'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/kit'
import { NoteEditor } from '@/pages/notes/NoteEditor'
import type { Notebook, Note } from '@/types'

function NotebookSection({
  notebook,
  expanded,
  selectedNoteId,
  onToggle,
  onSelect,
  onAdd,
  onRename,
  onDelete,
}: {
  notebook: Notebook
  expanded: boolean
  selectedNoteId: string | null
  onToggle: () => void
  onSelect: (note: Note) => void
  onAdd: () => void
  onRename: () => void
  onDelete: () => void
}) {
  const { data: notes, isError, refetch } = useQuery<Note[]>({
    queryKey: ['notes', notebook.id],
    queryFn: () => notesApi.list(notebook.id),
    enabled: expanded,
  })

  return (
    <li className="mb-1">
      <div className="group flex items-center rounded-input hover:bg-paper-2">
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-input px-2 text-left text-sm font-medium text-ink">
          <ChevronRight className={clsx('h-4 w-4 shrink-0 text-muted transition-transform', expanded && 'rotate-90')} aria-hidden="true" />
          <span className="truncate">{notebook.name}</span>
        </button>
        {!notebook.is_inbox && (
          <>
            <button type="button" onClick={onRename} aria-label={`Rename ${notebook.name}`} className={clsx(rowButton, 'reveal')}>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button type="button" onClick={onDelete} aria-label={`Delete ${notebook.name}`} className={clsx(rowButton, 'reveal hover:text-error')}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </>
        )}
        <button type="button" onClick={onAdd} aria-label={`New note in ${notebook.name}`} title="New note" className={rowButton}>
          <FilePlus className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {expanded && (
        <ul className="m-0 list-none p-0">
          {!notes && !isError && <li className="py-1 pl-8 pr-2"><Skeleton className="h-6" /></li>}
          {isError && !notes && (
            <li className="py-1 pl-8 text-sm text-ink-2">
              Couldn’t load. <button type="button" className="underline underline-offset-4" onClick={() => void refetch()}>Try again</button>
            </li>
          )}
          {notes?.length === 0 && <li className="py-1.5 pl-8 text-sm text-muted">No notes yet</li>}
          {notes?.map((note) => (
            <li key={note.id}>
              <button
                type="button"
                onClick={() => onSelect(note)}
                aria-current={note.id === selectedNoteId ? 'true' : undefined}
                className={clsx(
                  'flex min-h-9 w-full items-center rounded-input pl-8 pr-2 text-left text-sm [@media(hover:none)]:min-h-11',
                  note.id === selectedNoteId ? 'bg-paper-3 font-medium text-ink' : 'text-ink-2 hover:bg-paper-2 hover:text-ink',
                )}
              >
                <span className="truncate">{note.title || 'Untitled'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

export default function Notes() {
  const { selectedNotebookId, setSelectedNotebook, selectedNoteId, setSelectedNote, selectNote } = useUIStore()
  const toast = useToast()
  const qc = useQueryClient()
  const wide = useWide()

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [naming, setNaming] = useState<{ notebook: Notebook | null } | null>(null)
  const [name, setName] = useState('')
  const [deletingBook, setDeletingBook] = useState<Notebook | null>(null)
  const [deletingNote, setDeletingNote] = useState<Note | null>(null)
  const [busy, setBusy] = useState(false)

  const { data: notebooks, isError, refetch } = useQuery<Notebook[]>({ queryKey: ['notebooks'], queryFn: notebooksApi.list })
  const book = notebooks?.find((b) => b.id === selectedNotebookId) ?? null

  // Start in the first notebook, also when the selected one is gone.
  useEffect(() => {
    if (notebooks?.length && !book) setSelectedNotebook(notebooks[0].id)
  }, [notebooks, book, setSelectedNotebook])

  // A notebook opened from the sidebar shows its notes.
  useEffect(() => {
    if (selectedNotebookId) setCollapsed((all) => (all.has(selectedNotebookId) ? new Set([...all].filter((id) => id !== selectedNotebookId)) : all))
  }, [selectedNotebookId])

  const { data: notes } = useQuery<Note[]>({ queryKey: ['notes', book?.id], queryFn: () => notesApi.list(book!.id), enabled: !!book })
  const note = notes?.find((n) => n.id === selectedNoteId) ?? null

  // Side by side, something is always open. On a phone the list comes first.
  useEffect(() => {
    if (wide && notes?.length && !note) setSelectedNote(notes[0].id)
  }, [wide, notes, note, setSelectedNote])

  const act = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const addNote = (notebookId: string) =>
    act(async () => {
      const created = await notesApi.create({ title: 'Untitled', notebook_id: notebookId, content: EMPTY_NOTE_CONTENT })
      await qc.cancelQueries({ queryKey: ['notes', notebookId] })
      qc.setQueryData<Note[]>(['notes', notebookId], (all = []) => [...all, created])
      void qc.invalidateQueries({ queryKey: ['notes', notebookId] })
      void qc.invalidateQueries({ queryKey: ['day'] })
      selectNote(notebookId, created.id)
    })

  const saveNotebook = (e: FormEvent) => {
    e.preventDefault()
    const value = name.trim()
    if (!value || !naming) return
    void act(async () => {
      if (naming.notebook) await notebooksApi.update(naming.notebook.id, { name: value })
      else setSelectedNotebook((await notebooksApi.create({ name: value })).id)
      await qc.invalidateQueries({ queryKey: ['notebooks'] })
      toast.success(naming.notebook ? 'Notebook renamed.' : 'Notebook created.')
      setNaming(null)
    })
  }

  const removeNotebook = () =>
    act(async () => {
      if (!deletingBook) return
      await notebooksApi.delete(deletingBook.id)
      qc.setQueryData<Notebook[]>(['notebooks'], (all) => all?.filter((b) => b.id !== deletingBook.id))
      void qc.invalidateQueries({ queryKey: ['notebooks'] })
      void qc.invalidateQueries({ queryKey: ['day'] })
      setDeletingBook(null)
      toast.success('Notebook deleted.')
    })

  const removeNote = () =>
    act(async () => {
      if (!deletingNote) return
      const { id, notebook_id } = deletingNote
      await notesApi.delete(id)
      setSelectedNote(null)
      qc.setQueryData<Note[]>(['notes', notebook_id], (all) => all?.filter((n) => n.id !== id))
      void qc.invalidateQueries({ queryKey: ['day'] })
      setDeletingNote(null)
      toast.success('Note deleted.')
    })

  const openNaming = (notebook: Notebook | null) => {
    setName(notebook?.name ?? '')
    setNaming({ notebook })
  }

  return (
    <>
      <SplitPane
        label="Notebooks"
        showDetail={!!note}
        list={
          <>
            <PaneHead title="Notes">
              <Button variant="ghost" size="icon" aria-label="New notebook" title="New notebook" onClick={() => openNaming(null)}>
                <BookPlus className="h-4 w-4" aria-hidden="true" />
              </Button>
            </PaneHead>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
              {!notebooks && !isError && <div className="space-y-2 p-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>}
              {isError && !notebooks && <ErrorState message="Couldn’t load your notebooks. Check your connection and try again." onRetry={() => void refetch()} />}
              <ul className="m-0 list-none p-0">
                {notebooks?.map((nb) => (
                  <NotebookSection
                    key={nb.id}
                    notebook={nb}
                    expanded={!collapsed.has(nb.id)}
                    selectedNoteId={note?.id ?? null}
                    onToggle={() =>
                      setCollapsed((all) => {
                        const next = new Set(all)
                        if (!next.delete(nb.id)) next.add(nb.id)
                        return next
                      })
                    }
                    onSelect={(n) => selectNote(nb.id, n.id)}
                    onAdd={() => void addNote(nb.id)}
                    onRename={() => openNaming(nb)}
                    onDelete={() => setDeletingBook(nb)}
                  />
                ))}
              </ul>
            </div>
          </>
        }
        detail={
          note ? (
            <NoteEditor key={note.id} note={note} onBack={wide ? undefined : () => setSelectedNote(null)} onDelete={() => setDeletingNote(note)} />
          ) : (
            notes?.length === 0 &&
            book && (
              <div className="px-8 pt-10">
                <EmptyState
                  title={`Nothing in ${book.name} yet.`}
                  body="Notes save as you type and show on the day you wrote them."
                  action={<Button variant="primary" busy={busy} onClick={() => void addNote(book.id)}>Write a note</Button>}
                />
              </div>
            )
          )
        }
      />

      <Modal open={!!naming} onClose={() => setNaming(null)} title={naming?.notebook ? 'Rename notebook' : 'New notebook'} size="sm">
        <form onSubmit={saveNotebook} className="flex flex-col gap-6">
          <Input label="Name" autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Work, Recipes, Ideas" />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setNaming(null)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()}>{naming?.notebook ? 'Rename' : 'Create'}</Button>
          </div>
        </form>
      </Modal>
      <ConfirmModal open={!!deletingBook} onClose={() => setDeletingBook(null)} title="Delete this notebook?" body={<>“{deletingBook?.name}” and every note in it will be deleted for good.</>} action="Delete notebook" busy={busy} onConfirm={() => void removeNotebook()} />
      <ConfirmModal open={!!deletingNote} onClose={() => setDeletingNote(null)} title="Delete this note?" body={<>“{deletingNote?.title}” will be deleted for good.</>} action="Delete note" busy={busy} onConfirm={() => void removeNote()} />
    </>
  )
}
