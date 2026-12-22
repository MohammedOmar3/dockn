import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Book, Globe, ListChecks, Sun, type LucideIcon } from 'lucide-react'
import { useAuth } from '@/context/AuthContext'
import { whenLabel } from '@/lib/dates'
import type { AiHome } from './types'

interface Starter {
  icon: LucideIcon
  text: string
  hint: string
}

/** Questions that fit the user's own day. One with nothing behind it is left out. */
function starters({ counts, settings }: AiHome): Starter[] {
  const list: Starter[] = []
  if (settings.read_tasks) {
    list.push({ icon: Sun, text: 'What did I get done today?', hint: `${counts.finished_today} finished` })
    if (counts.left_over > 0) list.push({ icon: ListChecks, text: 'Plan the tasks left over from yesterday', hint: `${counts.left_over} left over` })
    if (counts.finished_this_week > 0) list.push({ icon: Book, text: 'Summarise this week in a notebook', hint: `${counts.finished_this_week} finished` })
  }
  if (settings.web_search) list.push({ icon: Globe, text: `Recent security vulnerabilities of ${new Date().getFullYear()}`, hint: 'Web' })
  return list
}

export function StartScreen({ home, composer, onSend }: { home: AiHome; composer: ReactNode; onSend: (text: string) => void }) {
  const { user } = useAuth()
  return (
    <section className="pb-10 pt-[clamp(24px,13vh,136px)]">
      <h1 className="mb-6 text-balance font-display text-[length:var(--text-display-s)] font-semibold leading-[1.05] tracking-[var(--tracking-display)]">
        What can I take off your mind{user?.first_name ? `, ${user.first_name}` : ''}?
      </h1>
      {composer}
      {!home.limit_reached && (
        <ul className="mt-4">
          {starters(home).map(({ icon: Icon, text, hint }) => (
            <li key={text}>
              <button
                type="button"
                onClick={() => onSend(text)}
                className="flex min-h-11 w-full items-center gap-3 border-b border-rule p-2 text-left text-sm hover:bg-[color-mix(in_oklab,var(--color-ink)_5%,transparent)]"
              >
                <Icon className="h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />
                <span className="truncate">{text}</span>
                <small className="ml-auto hidden whitespace-nowrap text-xs text-muted sm:block">{hint}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {home.recent.length > 0 && (
        <div className="mt-10">
          <h2 className="px-2 pb-1 text-xs font-medium text-muted">Recent chats</h2>
          <ul>
            {home.recent.map((chat) => (
              <li key={chat.id}>
                <Link to={`/ai/${chat.id}`} className="flex min-h-[38px] items-center gap-3 rounded-input p-2 text-sm text-ink-2 hover:bg-[color-mix(in_oklab,var(--color-ink)_5%,transparent)]">
                  <span className="truncate">{chat.title}</span>
                  <small className="ml-auto whitespace-nowrap text-xs text-muted">{whenLabel(chat.updated_at)}</small>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
