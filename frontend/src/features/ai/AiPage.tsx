import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { aiApi } from '@/api/client'
import { ErrorState, Skeleton } from '@/components/ui/kit'
import { timezone } from '@/lib/dates'
import { apiErrorMessage } from '@/lib/errors'
import { AiMark } from './AiMark'
import { Composer } from './Composer'
import { FreePreview } from './FreePreview'
import { StartScreen } from './StartScreen'

const headerButton =
  'inline-flex min-h-9 items-center gap-2 rounded-input border border-[color-mix(in_oklab,var(--color-ink)_22%,transparent)] bg-paper px-3 text-sm font-medium hover:bg-paper-2'

/** The column everything on the page sits in. */
export const column = 'mx-auto w-full max-w-[744px] px-4 sm:px-6'

export default function AiPage() {
  const { chatId } = useParams()
  const navigate = useNavigate()
  const home = useQuery({ queryKey: ['ai', 'home'], queryFn: () => aiApi.home(timezone()) })

  const begin = (text: string) => navigate(`/ai/${crypto.randomUUID()}`, { state: { send: text } })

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
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges] [scrollbar-width:thin]">
        <div className={column}>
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
            <StartScreen home={home.data} onSend={begin} composer={<Composer large placeholder="Ask about your day, or say what you need done" onSend={begin} />} />
          )}
        </div>
      </div>
    </div>
  )
}
