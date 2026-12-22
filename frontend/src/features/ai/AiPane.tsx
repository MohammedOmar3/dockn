import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import { aiApi } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { ErrorState, Skeleton } from '@/components/ui/kit'
import { ConfirmModal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { Block, PaneHead } from '@/features/settings/parts'
import { dayAndMonth, timezone } from '@/lib/dates'
import { apiErrorMessage } from '@/lib/errors'
import { stopAllRuns } from './runs'
import type { AiHome, AiModel, AiSettings } from './types'

const READS: { key: keyof AiSettings; label: string; hint: string }[] = [
  { key: 'read_tasks', label: 'Tasks', hint: 'Titles, details and dates' },
  { key: 'read_notes', label: 'Notes', hint: 'Notebooks and everything in them' },
  { key: 'read_journal', label: 'Journal', hint: 'What you write on your day pages' },
  { key: 'read_boards', label: 'Whiteboards', hint: 'Names only' },
]

const MODELS: { value: AiModel; label: string; hint: string }[] = [
  { value: 'fast', label: 'Fast', hint: 'Claude Haiku 5.5. Right for almost everything.' },
  { value: 'thorough', label: 'Thorough', hint: 'Claude Sonnet 5.6. Uses your allowance about 20 times faster.' },
]

const ROW = 'flex min-h-12 cursor-pointer items-center gap-4 border-b border-rule text-sm'

function Words({ label, hint }: { label: string; hint: string }) {
  return (
    <span className="mr-auto py-2">
      {label}
      <small className="block text-xs text-muted">{hint}</small>
    </span>
  )
}

function Switch({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={ROW}>
      <Words label={label} hint={hint} />
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="relative h-[22px] w-[38px] shrink-0 cursor-pointer appearance-none rounded-full bg-muted transition-colors after:absolute after:left-[3px] after:top-[3px] after:h-4 after:w-4 after:rounded-full after:bg-paper after:transition-transform after:content-[''] checked:bg-accent checked:after:translate-x-4"
      />
    </label>
  )
}

function Controls({ home }: { home: AiHome }) {
  const qc = useQueryClient()
  const toast = useToast()
  /** What was changed here. It shows at once, before the server has answered. */
  const [mine, setMine] = useState<Partial<AiSettings>>({})
  const settings = { ...home.settings, ...mine }
  // One after the other, so the last click is also the last to be saved.
  const queue = useRef(Promise.resolve())

  const save = <K extends keyof AiSettings>(key: K, value: AiSettings[K]) => {
    setMine((m) => ({ ...m, [key]: value }))
    queue.current = queue.current.then(async () => {
      try {
        await aiApi.saveSettings({ [key]: value })
        qc.setQueryData<AiHome>(['ai', 'home'], (h) => h && { ...h, settings: { ...h.settings, [key]: value } })
        // How much a message can cost depends on the model.
        if (key === 'model') void qc.invalidateQueries({ queryKey: ['ai', 'home'] })
      } catch (err) {
        // Back to what is saved, unless it was changed again since.
        setMine((m) => {
          const { [key]: now, ...rest } = m
          return now === value ? (rest as Partial<AiSettings>) : m
        })
        toast.error(apiErrorMessage(err))
      }
    })
  }

  const { percent_used } = home
  return (
    <>
      <Block label="This month">
        <div role="meter" aria-label="AI allowance" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent_used} className="mb-2 mt-3 h-2 overflow-hidden rounded-full bg-paper-3">
          <div className="h-full bg-accent" style={{ width: `${percent_used}%` }} />
        </div>
        <p className="text-sm text-ink-2">
          {percent_used}% used. Starts again on {dayAndMonth(home.resets_on)}.
        </p>
      </Block>
      <Block label="What it can read" hint="Off means docknAI never sees it, not even to answer a question.">
        {READS.map(({ key, label, hint }) => (
          <Switch key={key} label={label} hint={hint} checked={settings[key] as boolean} onChange={(on) => save(key, on)} />
        ))}
      </Block>
      <Block label="Web search">
        <Switch label="Look things up online" hint="Your search words go to a search company" checked={settings.web_search} onChange={(on) => save('web_search', on)} />
      </Block>
      <Block label="Model">
        <div role="radiogroup" aria-label="Model">
          {MODELS.map(({ value, label, hint }) => (
            <label key={value} className={ROW}>
              <Words label={label} hint={hint} />
              <input type="radio" name="ai-model" checked={settings.model === value} onChange={() => save('model', value)} className="h-[18px] w-[18px] shrink-0 cursor-pointer accent-[var(--color-accent)]" />
            </label>
          ))}
        </div>
      </Block>
    </>
  )
}

function SavedChats() {
  const qc = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)

  const removeAll = async () => {
    setBusy(true)
    try {
      await aiApi.deleteAllChats()
      stopAllRuns()
      if (pathname.startsWith('/ai/')) navigate({ pathname: '/ai', search }, { replace: true })
      qc.removeQueries({ queryKey: ['ai', 'chat'] })
      qc.removeQueries({ queryKey: ['ai', 'chats'] })
      void qc.invalidateQueries({ queryKey: ['ai', 'home'] })
      toast.success('Chats deleted.')
      setAsking(false)
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Block label="Saved chats" hint="Only you can see them.">
      <Button onClick={() => setAsking(true)}>Delete all chats</Button>
      <ConfirmModal
        open={asking}
        onClose={() => setAsking(false)}
        title="Delete all chats?"
        body="Every chat with docknAI is deleted for good. Tasks and notes you added from them stay."
        action="Delete chats"
        busy={busy}
        onConfirm={() => void removeAll()}
      />
    </Block>
  )
}

export function AiPane({ onClose }: { onClose: () => void }) {
  const home = useQuery({ queryKey: ['ai', 'home'], queryFn: () => aiApi.home(timezone()) })
  return (
    <>
      <PaneHead title="AI" onClose={onClose} />
      {home.isPending && (
        <div role="status" aria-label="Loading" className="mb-10 grid gap-4">
          <Skeleton className="h-10" />
          <Skeleton className="h-48" />
        </div>
      )}
      {home.isError && (
        <div className="mb-10">
          <ErrorState message={apiErrorMessage(home.error)} onRetry={() => void home.refetch()} />
        </div>
      )}
      {home.data?.is_pro && <Controls home={home.data} />}
      {home.data && !home.data.is_pro && (
        <p className="mb-10 rounded-input bg-paper-2 px-3 py-2 text-sm">
          <strong className="font-medium">Comes with Pro.</strong> <span className="text-ink-2">£2.50 a month, coming soon.</span>
        </p>
      )}
      <Block
        label="Privacy"
        hint="Your text is sent to the AI company to write each answer. We require that it isn’t kept afterwards or used for training. The law can require an exception for child abuse material."
      />
      <SavedChats />
    </>
  )
}
