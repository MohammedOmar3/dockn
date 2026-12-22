import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { aiApi } from '@/api/client'
import { ErrorState, Skeleton } from '@/components/ui/kit'
import { timezone } from '@/lib/dates'
import { apiErrorMessage } from '@/lib/errors'
import { AiMark } from './AiMark'
import { Chat, COLUMN } from './Chat'
import { Composer } from './Composer'
import { FreePreview } from './FreePreview'
import { chatKey, sendMessage, useRuns } from './runs'
import { StartScreen } from './StartScreen'

const headerButton =
  'inline-flex min-h-9 items-center gap-2 rounded-input border border-[color-mix(in_oklab,var(--color-ink)_22%,transparent)] bg-paper px-3 text-sm font-medium hover:bg-paper-2'

function ProNotice() {
  return (
    <p className="rounded-card border border-rule bg-paper p-4 text-sm">
      <strong className="font-medium">Comes with Pro.</strong> <span className="text-ink-2">£2.50 a month, coming soon. Your saved chats stay readable.</span>
    </p>
  )
}

export default function AiPage() {
  const { chatId } = useParams()
  const navigate = useNavigate()
  const home = useQuery({ queryKey: ['ai', 'home'], queryFn: () => aiApi.home(timezone()) })

  const qc = useQueryClient()
  /** A first message that could not be sent: its chat never came to be, so it goes back to the start page. */
  const [returned, setReturned] = useState<{ text: string; reason: string } | null>(null)
  const shown = useRef<string>()
  useEffect(() => {
    shown.current = chatId
    return () => void (shown.current = undefined)
  }, [chatId])

  const send = async (text: string) => {
    const id = chatId ?? crypto.randomUUID()
    setReturned(null)
    const sent = sendMessage(qc, id, text)
    if (!chatId) navigate(`/ai/${id}`)
    if (await sent) return true
    if (!qc.getQueryData(chatKey(id)) && shown.current === id) {
      setReturned({ text, reason: useRuns.getState().errors[id] ?? 'That could not be sent.' })
      navigate('/ai', { replace: true })
    }
    return false
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 py-4 sm:px-6">
        <span className="mr-auto"><AiMark size="title" /></span>
        {chatId && (
          <Link to="/ai" className={headerButton}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New
          </Link>
        )}
      </div>
      {chatId ? (
        <Chat key={chatId} id={chatId} onSend={send} notice={home.data && !home.data.is_pro ? <ProNotice /> : undefined} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges] [scrollbar-width:thin]">
          <div className={COLUMN}>
            {home.isPending && (
              <div role="status" aria-label="Loading" className="grid gap-4 pt-[clamp(24px,13vh,136px)]">
                <Skeleton className="h-14 w-4/5" />
                <Skeleton className="h-24" />
                <Skeleton className="h-44" />
              </div>
            )}
            {home.isError && <ErrorState message={apiErrorMessage(home.error)} onRetry={() => void home.refetch()} />}
            {home.data && !home.data.is_pro && <FreePreview />}
            {home.data?.is_pro && (
              <StartScreen
                home={home.data}
                onSend={(text) => void send(text)}
                composer={
                  <>
                    <Composer large placeholder="Ask about your day, or say what you need done" onSend={send} initialText={returned?.text} />
                    {returned && (
                      <p role="alert" className="mt-2 text-sm text-error">
                        {returned.reason}
                      </p>
                    )}
                  </>
                }
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
