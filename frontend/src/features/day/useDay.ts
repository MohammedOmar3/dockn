import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, daysApi, logsApi } from '@/api/client'
import type { DayResponse } from '@/types'
import { useDebouncedNoteSave } from '@/pages/notes/useDebouncedNoteSave'
import { toDayDoc, type DayDoc } from './entries'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export function timezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/**
 * Loads one day and saves its journal. Saves are serialized per hook (one in flight at a time,
 * the latest content wins) and always target the date they were made on.
 */
export function useDay(date: string) {
  const qc = useQueryClient()
  const query = useQuery<DayResponse>({ queryKey: ['day', date], queryFn: () => daysApi.get(date, timezone()) })
  const [doc, setDoc] = useState<DayDoc | null>(null)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const logIds = useRef(new Map<string, string>())
  const loadedFor = useRef<string | null>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const lastAttempt = useRef<{ date: string; doc: DayDoc } | null>(null)

  // Take the stored content once per date; later refetches must not overwrite what is being typed.
  useEffect(() => {
    if (!query.data || loadedFor.current === date) return
    loadedFor.current = date
    if (query.data.log) logIds.current.set(date, query.data.log.id)
    setDoc(toDayDoc(query.data.log?.content, query.data.log?.created_at ?? new Date().toISOString()))
    setStatus('idle')
  }, [query.data, date])

  const write = useCallback(
    (forDate: string, next: DayDoc): Promise<void> => {
      lastAttempt.current = { date: forDate, doc: next }
      const run = async () => {
        setStatus('saving')
        try {
          const id = logIds.current.get(forDate)
          if (id) {
            await logsApi.update(id, { content: next })
          } else {
            try {
              const created = await logsApi.create({ log_date: forDate, content: next })
              logIds.current.set(forDate, created.id)
            } catch (err) {
              // Another tab made the row first: find it and update instead.
              if (!(err instanceof ApiError) || err.status !== 409) throw err
              const existing = await logsApi.getByDate(forDate)
              logIds.current.set(forDate, existing.id)
              await logsApi.update(existing.id, { content: next })
            }
          }
          setStatus('saved')
        } catch {
          setStatus('error')
        }
      }
      const p = chain.current.then(run, run)
      chain.current = p
      return p
    },
    [],
  )

  const { schedule, flush } = useDebouncedNoteSave((d, content) => void write(d, content as unknown as DayDoc), 1000)

  useEffect(() => () => flush(), [date, flush])

  /** Update the day locally and save it shortly. */
  const change = useCallback(
    (next: DayDoc) => {
      setDoc(next)
      setStatus('saving')
      schedule(date, next as unknown as Record<string, unknown>)
    },
    [date, schedule],
  )

  /** Update and save immediately (photos, structural changes). */
  const saveNow = useCallback(
    async (next: DayDoc) => {
      setDoc(next)
      await write(date, next)
    },
    [date, write],
  )

  const retry = useCallback(() => {
    if (lastAttempt.current) void write(lastAttempt.current.date, lastAttempt.current.doc)
  }, [write])

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['day', date] }), [qc, date])

  return {
    query,
    day: query.data,
    doc,
    ready: doc !== null && loadedFor.current === date,
    status,
    change,
    saveNow,
    retry,
    refresh,
  }
}
