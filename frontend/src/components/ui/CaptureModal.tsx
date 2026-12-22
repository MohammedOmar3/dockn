import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { FileText, SquareCheck } from 'lucide-react'
import { captureApi, tasksApi } from '@/api/client'
import { apiErrorMessage } from '@/lib/errors'
import { todayString } from '@/lib/dates'
import { MOD_KEY } from '@/lib/platform'
import type { Note } from '@/types'
import { useUIStore } from '@/store/uiStore'
import { useToast } from '@/components/ui/Toast'
import { Button } from '@/components/ui/Button'
import { Kbd, SegmentedControl } from '@/components/ui/kit'
import { Overlay } from '@/components/ui/Modal'

type Kind = 'task' | 'note'

/** Catch a thought from any page: a task for today, or a note in the Inbox. */
export function CaptureModal() {
  const { captureOpen, setCaptureOpen, selectNote } = useUIStore()
  const [text, setText] = useState('')
  const [kind, setKind] = useState<Kind>('task')
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const qc = useQueryClient()
  const navigate = useNavigate()

  useEffect(() => {
    if (captureOpen) {
      setText('')
      setKind('task')
    }
  }, [captureOpen])

  // "@task" and "@note" at the start switch the kind, for those who prefer typing it.
  const onText = (value: string) => {
    const m = /^@(task|note)\s/.exec(value)
    if (m) setKind(m[1] as Kind)
    setText(m ? value.slice(m[0].length) : value)
  }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    const value = text.trim()
    if (!value || busy) return
    setBusy(true)
    try {
      if (kind === 'task') {
        await tasksApi.create({ title: value.replace(/\s*\n\s*/g, ' '), due_date: todayString() })
        void qc.invalidateQueries({ queryKey: ['tasks'] })
        toast.success('Added to today.')
      } else {
        const res = await captureApi.capture(`@note ${value}`)
        const note = res.entity as Note
        void qc.invalidateQueries({ queryKey: ['notes', note.notebook_id] })
        toast.success('Note saved in your Inbox.', {
          label: 'Open',
          onClick: () => {
            selectNote(note.notebook_id, note.id)
            navigate('/notes')
          },
        })
      }
      void qc.invalidateQueries({ queryKey: ['day'] })
      setCaptureOpen(false)
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Overlay open={captureOpen} onClose={() => setCaptureOpen(false)} label="Capture" align="top" className="max-w-lg">
      <form onSubmit={(e) => void submit(e)} className="flex min-h-0 flex-col">
        <div className="px-5 pt-5">
          <SegmentedControl<Kind>
            label="Capture as"
            value={kind}
            onChange={setKind}
            options={[
              { value: 'task', label: 'Task', icon: <SquareCheck className="h-4 w-4" aria-hidden="true" /> },
              { value: 'note', label: 'Note', icon: <FileText className="h-4 w-4" aria-hidden="true" /> },
            ]}
          />
        </div>
        <textarea
          autoFocus
          aria-label={kind === 'task' ? 'Task' : 'Note'}
          value={text}
          rows={kind === 'task' ? 2 : 6}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            if (e.metaKey || e.ctrlKey || (kind === 'task' && !e.shiftKey)) {
              e.preventDefault()
              void submit()
            }
          }}
          placeholder={kind === 'task' ? 'What needs doing today?' : 'First line is the title, the rest is the note.'}
          className="w-full resize-none bg-transparent px-5 py-4 text-base outline-none placeholder:text-muted"
        />
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-rule px-5 py-3">
          <span className="mr-auto text-xs text-muted">{kind === 'task' ? 'Goes on today’s page' : 'Goes in your Inbox'}</span>
          <Button variant="ghost" onClick={() => setCaptureOpen(false)}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={!text.trim()}>
            {kind === 'task' ? 'Add task' : 'Save note'}
            <span className="hidden sm:inline-flex"><Kbd>{kind === 'task' ? '↵' : `${MOD_KEY} ↵`}</Kbd></span>
          </Button>
        </div>
      </form>
    </Overlay>
  )
}
