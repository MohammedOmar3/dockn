import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Image as ImageIcon, Plus, Trash2 } from 'lucide-react'
import type { JSONContent } from '@tiptap/react'
import { ApiError, MAX_UPLOAD_BYTES, notebooksApi, notesApi, tasksApi, uploadsApi, whiteboardsApi } from '@/api/client'
import type { DayResponse, Notebook, Task } from '@/types'
import { addDays, dayHref, dayLabel, todayString } from '@/lib/dates'
import { apiErrorMessage } from '@/lib/errors'
import { prepareImage } from '@/lib/images'
import { useToast } from '@/components/ui/Toast'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/Modal'
import { ErrorState, Kbd, Skeleton } from '@/components/ui/kit'
import { useUIStore } from '@/store/uiStore'
import { getTheme } from '@/themes/registry'
import { useAppearance } from '@/themes/ThemeProvider'
import { isEmptyDoc, newId, trimDoc, type Entry } from './entries'
import { buildTimeline } from './timeline'
import { useDay } from './useDay'
import { ActivityCard, PhotoEntryView, PlanEntry, WeekStrip, summarize } from './DayParts'
import { TextEntryEditor, type SlashKind } from './TextEntryEditor'

const ACCEPT = 'image/jpeg,image/png,image/webp'
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const isEditable = (el: EventTarget | null) => {
  const n = el as HTMLElement | null
  return !!n && (n.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(n.tagName))
}

/** When a new entry happens: now on today, noon on other days. */
function entryTime(date: string): string {
  if (date === todayString()) return new Date().toISOString()
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d, 12).toISOString()
}

function Row({ time, accent, children }: { time: string | null; accent?: boolean; children: React.ReactNode }) {
  return (
    <section className="relative grid grid-cols-[56px_minmax(0,1fr)] pb-6 before:absolute before:bottom-0 before:left-[42px] before:top-2 before:w-px before:bg-rule last:before:hidden lg:grid-cols-[80px_minmax(0,1fr)] lg:before:left-[62px]">
      {time ? (
        <time className={accent ? 'font-mono text-[0.8125rem] leading-[1.9] text-accent-text' : 'font-mono text-[0.8125rem] leading-[1.9] text-muted'}>{time}</time>
      ) : (
        <span />
      )}
      <div className="min-w-0">{children}</div>
    </section>
  )
}

export function DayPage() {
  const params = useParams()
  // Left open past midnight, Today moves on to the new day.
  const [today, setToday] = useState(() => todayString())
  useEffect(() => {
    const check = () => setToday(todayString())
    const t = window.setInterval(check, 30_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  const date = params.date ?? today
  if (params.date === today) return <Navigate to="/today" replace />
  if (params.date && !/^\d{4}-\d{2}-\d{2}$/.test(params.date)) return <Navigate to="/today" replace />
  return <Day key={date} date={date} />
}

function Day({ date }: { date: string }) {
  const isToday = date === todayString()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const { theme, cover } = useAppearance()
  const { setCaptureOpen, selectNote, setSelectedBoard } = useUIStore()
  const [, setParams] = useSearchParams()
  const { query, day, doc, version, ready, status, change, saveNow, retry, refresh } = useDay(date)
  const fileInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return
      if (e.key === 'ArrowLeft') navigate(dayHref(addDays(date, -1)))
      if (e.key === 'ArrowRight') navigate(dayHref(addDays(date, 1)))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [date, navigate])

  const items = useMemo(
    () => (doc && day ? buildTimeline({ doc, plan: day.plan, activity: day.activity, isToday }) : []),
    [doc, day, isToday],
  )

  // The entry being written at the end of the page. It is saved as it is typed; finishing it (Enter)
  // hands it to the timeline and empties the writer for the next one.
  const [draftId, setDraftId] = useState<string | null>(null)
  const draftRef = useRef<string | null>(null)
  const draft = doc?.entries.find((e) => e.id === draftId)
  const setDraft = (id: string | null) => {
    draftRef.current = id
    setDraftId(id)
  }

  const setEntry = (id: string, patch: Partial<Entry>) =>
    change((d) => ({ v: 2, entries: d.entries.map((e) => (e.id === id ? ({ ...e, ...patch } as Entry) : e)) }))
  const dropEntry = (id: string) => change((d) => ({ v: 2, entries: d.entries.filter((e) => e.id !== id) }))

  const onDraft = (json: JSONContent) => {
    const id = draftRef.current
    if (isEmptyDoc(json)) {
      if (id) {
        setDraft(null)
        dropEntry(id)
      }
      return
    }
    if (id) return setEntry(id, { doc: json })
    const next = newId()
    setDraft(next)
    change((d) => ({ v: 2, entries: [...d.entries, { id: next, at: entryTime(date), type: 'text', doc: json }] }))
  }

  const finishDraft = (json: JSONContent) => {
    if (isEmptyDoc(json)) return
    onDraft(trimDoc(json))
    setDraft(null)
  }

  const removeEntry = (entry: Entry) => {
    const at = doc?.entries.findIndex((e) => e.id === entry.id) ?? -1
    dropEntry(entry.id)
    toast.success('Entry deleted.', {
      label: 'Undo',
      onClick: () => change((d) => ({ v: 2, entries: [...d.entries.slice(0, at), entry, ...d.entries.slice(at)] })),
    })
  }

  const afterChange = () => {
    void refresh()
    void qc.invalidateQueries({ queryKey: ['tasks'] })
  }

  const addTask = async (title: string) => {
    try {
      await tasksApi.create({ title, due_date: date })
      afterChange()
      toast.success(`Added to ${isToday ? 'today' : dayLabel(date)}.`)
    } catch (err) {
      toast.error(apiErrorMessage(err))
      throw err
    }
  }

  const toggle = async (t: Task) => {
    const next = t.status === 'done' ? 'todo' : 'done'
    // Tick it at once; the reload afterwards settles any difference.
    qc.setQueryData<DayResponse>(['day', date], (d) => d && { ...d, plan: d.plan.map((x) => (x.id === t.id ? { ...x, status: next } : x)) })
    try {
      await tasksApi.update(t.id, { status: next })
      afterChange()
      toast.success(next === 'done' ? 'Marked done.' : 'Marked not done.', {
        label: 'Undo',
        onClick: () => void tasksApi.update(t.id, { status: t.status }).then(afterChange, (err) => toast.error(apiErrorMessage(err))),
      })
    } catch (err) {
      void refresh()
      toast.error(apiErrorMessage(err))
    }
  }

  const carry = async (action: 'bring_in' | 'let_go') => {
    const tasks = day?.leftovers ?? []
    try {
      await tasksApi.carryOver({ task_ids: tasks.map((t) => t.id), action, date })
      afterChange()
      const n = tasks.length
      toast.success(action === 'bring_in' ? `Brought ${n === 1 ? 'it' : `${n} tasks`} into today.` : `Let ${n === 1 ? 'it' : `${n} tasks`} go. ${n === 1 ? 'It’s' : 'They’re'} still in Tasks.`, {
        label: 'Undo',
        onClick: () =>
          void Promise.all(tasks.map((t) => tasksApi.update(t.id, t.due_date ? { due_date: t.due_date } : { clear_due_date: true }))).then(afterChange, (err) => toast.error(apiErrorMessage(err))),
      })
    } catch (err) {
      toast.error(apiErrorMessage(err))
    }
  }

  const command = async (kind: Exclude<SlashKind, 'photo'>, title: string) => {
    try {
      if (kind === 'task') return await addTask(title)
      if (kind === 'note') {
        const books = await qc.fetchQuery({ queryKey: ['notebooks'], queryFn: notebooksApi.list })
        const book: Notebook =
          [...books].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0] ?? (await notebooksApi.create({ name: 'Notes' }))
        const note = await notesApi.create({ notebook_id: book.id, title })
        afterChange()
        void qc.invalidateQueries({ queryKey: ['notebooks'] })
        void qc.invalidateQueries({ queryKey: ['notes', book.id] })
        toast.success(`Note created in ${book.name}.`, {
          label: 'Open',
          onClick: () => {
            selectNote(book.id, note.id)
            navigate('/notes')
          },
        })
      }
      if (kind === 'board') {
        const board = await whiteboardsApi.create({ title })
        afterChange()
        void qc.invalidateQueries({ queryKey: ['whiteboards'] })
        toast.success('Whiteboard created.', {
          label: 'Open',
          onClick: () => {
            setSelectedBoard(board.id)
            navigate('/whiteboards')
          },
        })
      }
    } catch (err) {
      toast.error(apiErrorMessage(err))
    }
  }

  const addPhoto = async (file: File | undefined) => {
    if (!file || !doc) return
    if (!ACCEPT.split(',').includes(file.type)) return toast.error('That file isn’t a JPEG, PNG or WebP image.')
    setUploading(true)
    try {
      const ready = await prepareImage(file)
      if (ready.size > MAX_UPLOAD_BYTES) return toast.error('That photo is over 15 MB.')
      const up = await uploadsApi.upload(ready, 'journal')
      await saveNow((d) => ({ v: 2, entries: [...d.entries, { id: newId(), at: entryTime(date), type: 'photo', uploadId: up.id, caption: '' }] }))
      void refresh()
      toast.success('Photo added.')
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setUploading(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const [photoToRemove, setPhotoToRemove] = useState<Extract<Entry, { type: 'photo' }> | null>(null)
  const [removing, setRemoving] = useState(false)
  const removePhoto = async () => {
    if (!photoToRemove) return
    const { id, uploadId } = photoToRemove
    setRemoving(true)
    try {
      // A photo already gone from storage can still leave the page.
      await uploadsApi.delete(uploadId).catch((err) => {
        if (!(err instanceof ApiError && err.status === 404)) throw err
      })
      await saveNow((d) => ({ v: 2, entries: d.entries.filter((e) => e.id !== id) }))
      setPhotoToRemove(null)
      toast.success('Photo removed.')
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setRemoving(false)
    }
  }

  const openActivity = async (kind: 'note' | 'board', id: string) => {
    if (kind === 'board') {
      setSelectedBoard(id)
      navigate('/whiteboards')
      return
    }
    try {
      const note = await notesApi.get(id)
      selectNote(note.notebook_id, note.id)
      navigate('/notes')
    } catch (err) {
      toast.error(apiErrorMessage(err))
    }
  }

  const counts = {
    photos: doc?.entries.filter((e) => e.type === 'photo').length ?? 0,
    tasks: day?.plan.length ?? 0,
    entries: doc?.entries.filter((e) => e.type === 'text').length ?? 0,
    notes: items.filter((i) => i.kind === 'note').length,
    boards: items.filter((i) => i.kind === 'board').length,
  }
  const coverName = cover?.startsWith('upload:') ? 'Your photo' : getTheme(cover ?? theme).place
  const saved = { idle: null, saving: 'Saving…', saved: 'Saved', error: null }[status]

  return (
    <div className="relative">
      <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" onChange={(e) => void addPhoto(e.target.files?.[0])} />

      <div className="pointer-events-none sticky top-0 z-30 -mb-[60px] flex items-center gap-2 px-4 py-3 lg:px-6 [&>button]:pointer-events-auto">
        <Button variant="glass" size="icon" aria-label="Previous day" onClick={() => navigate(dayHref(addDays(date, -1)))}>
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button variant="glass" size="icon" aria-label="Next day" onClick={() => navigate(dayHref(addDays(date, 1)))}>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
        {!isToday && (
          <Button variant="glass" onClick={() => navigate('/today')}>
            Today
          </Button>
        )}
        <span className="flex-1" />
        {saved && (
          <span role="status" className="rounded-full bg-[color-mix(in_oklab,var(--color-scrim)_60%,transparent)] px-2 py-1 text-xs text-on-photo">
            {saved}
          </span>
        )}
        {status === 'error' && (
          <Button variant="glass" onClick={retry}>
            Couldn’t save. Retry
          </Button>
        )}
        <Button variant="glass" className="hidden sm:inline-flex" onClick={() => setParams((p) => { p.set('settings', 'cover'); return p })}>
          <ImageIcon className="h-4 w-4" aria-hidden="true" />
          Change cover
        </Button>
        <Button variant="primary" className="hidden lg:inline-flex" onClick={() => setCaptureOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Capture <Kbd>C</Kbd>
        </Button>
      </div>

      <figure className="relative m-0 -mb-[140px] h-[260px] bg-[image:var(--cover)] bg-cover bg-[position:var(--cover-pos)] sm:h-[300px] [mask-image:linear-gradient(180deg,var(--mask-full)_0%,var(--mask-full)_42%,var(--mask-45)_70%,var(--mask-16)_90%,transparent_100%)]">
        <figcaption className="hidden sm:block absolute right-4 top-16 rounded-full bg-[color-mix(in_oklab,var(--color-scrim)_40%,transparent)] px-2 py-1 text-xs text-on-photo lg:right-6">{coverName}</figcaption>
      </figure>

      <article className="relative z-10 mx-auto w-full max-w-[860px] px-4 pb-36 lg:px-10" aria-labelledby="day-title">
        <header className="mb-8 grid grid-cols-[56px_minmax(0,1fr)] lg:grid-cols-[80px_minmax(0,1fr)]">
          <div className="col-start-2">
            <h1 id="day-title" className="font-display text-3xl font-semibold sm:text-4xl leading-[1.05] tracking-[-0.03em]">
              {dayLabel(date)}
            </h1>
            <p className="mt-2 text-sm text-ink-2">{ready ? summarize(counts, isToday) : '\u00a0'}</p>
            <WeekStrip date={date} />
          </div>
        </header>

        {query.isError && <ErrorState message={`Couldn’t load ${dayLabel(date)}. Check your connection and try again.`} onRetry={() => void query.refetch()} />}

        {!ready && !query.isError && (
          <div aria-label="Loading" className="space-y-6">
            {[0, 1, 2].map((i) => (
              <div key={i} className="grid grid-cols-[56px_minmax(0,1fr)] gap-0 lg:grid-cols-[80px_minmax(0,1fr)]">
                <Skeleton className="h-4 w-10" />
                <Skeleton className="h-16" />
              </div>
            ))}
          </div>
        )}

        {ready && doc && day && (
          <>
            {items.map((item) => {
              if (item.key === draftId) return null
              switch (item.kind) {
                case 'plan':
                  return (
                    <Row key={item.key} time={item.at ? clock(item.at) : null}>
                      <PlanEntry tasks={day.plan} leftovers={day.leftovers} isToday={isToday} onToggle={(t) => void toggle(t)} onAdd={addTask} onCarry={(a) => void carry(a)} />
                    </Row>
                  )
                case 'text':
                  return (
                    <Row key={`${item.key}-${version}`} time={clock(item.at)}>
                      <div
                        className="group flex items-start gap-1"
                        onBlur={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget) && isEmptyDoc(item.entry.doc)) dropEntry(item.entry.id)
                        }}
                      >
                        <TextEntryEditor
                          content={item.entry.doc}
                          onChange={(json) => setEntry(item.entry.id, { doc: json })}
                          onCommand={(k, t) => void command(k, t)}
                          onPhoto={() => fileInput.current?.click()}
                          onSubmit={() => (document.activeElement as HTMLElement | null)?.blur()}
                        />
                        <button type="button" aria-label="Delete entry" onClick={() => removeEntry(item.entry)} className="reveal -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-input text-muted hover:bg-paper-2 hover:text-error">
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </Row>
                  )
                case 'photo':
                  return (
                    <Row key={item.key} time={clock(item.at)}>
                      <PhotoEntryView entry={item.entry} onCaption={(caption) => setEntry(item.entry.id, { caption })} onRemove={() => setPhotoToRemove(item.entry)} />
                    </Row>
                  )
                case 'note':
                case 'board':
                  return (
                    <Row key={item.key} time={clock(item.at)}>
                      <ActivityCard kind={item.kind} title={item.title} created={item.created} onOpen={() => void openActivity(item.kind, item.entityId)} />
                    </Row>
                  )
                case 'now':
                  return null
              }
            })}

            <Row time={isToday ? clock(draft?.at ?? new Date(now).toISOString()) : null} accent>
              <div className="border-l-2 border-accent pl-3">
                <TextEntryEditor
                  content={null}
                  placeholder={isToday ? 'Write something, or type / for a task, note, board or photo.' : 'Write about this day, or type / for more.'}
                  writer
                  onSubmit={finishDraft}
                  onChange={onDraft}
                  onCommand={(k, t) => void command(k, t)}
                  onPhoto={() => fileInput.current?.click()}
                />
                {uploading && <p className="mt-2 text-sm text-muted" role="status">Uploading photo…</p>}
              </div>
            </Row>
          </>
        )}
      </article>

      <ConfirmModal
        open={!!photoToRemove}
        onClose={() => setPhotoToRemove(null)}
        title="Remove this photo?"
        body="It will be deleted from dockn for good."
        action="Remove photo"
        busy={removing}
        onConfirm={() => void removePhoto()}
      />
    </div>
  )
}
