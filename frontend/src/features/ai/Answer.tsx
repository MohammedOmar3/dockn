import { Fragment, memo, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import { ChevronRight } from 'lucide-react'
import { ItemLink, ItemRows, itemTitle, type Items } from './items'
import { remarkDockn, settled } from './markdown'
import type { Message, Part, WebSource } from './types'

const PLUGINS = [remarkDockn]

/** A web address in one spelling, or null for anything that isn't one. */
function webAddress(url: string | undefined): string | null {
  try {
    const parsed = new URL(url ?? '')
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch {
    return null
  }
}

const heading = ({ children }: { children?: ReactNode }) => <h2 className="mb-1 mt-6 font-display text-lg font-semibold leading-snug tracking-[-0.02em] first:mt-0">{children}</h2>
const subheading = ({ children }: { children?: ReactNode }) => <h3 className="mb-1 mt-4 font-semibold first:mt-0">{children}</h3>

/** Where a link leads, as far as a saved note would keep it. */
const noteAddress = (href: string | undefined) => webAddress(href) ?? (/^mailto:/i.test(href ?? '') ? href : null)

/** The words of a link, for comparing them with its address. */
const words = (children: ReactNode) => (Array.isArray(children) ? children.join('') : String(children ?? ''))

function components(items: Items, sources: WebSource[], showAddresses: boolean): Components {
  const known = new Set(sources.map((s) => webAddress(s.url)))
  return {
    span: ({ children, ...props }) => {
      const name = (props as Record<string, unknown>)['data-item']
      return typeof name === 'string' ? <ItemLink name={name} items={items} /> : <span>{children}</span>
    },
    sup: (props) => {
      const n = (props as Record<string, unknown>)['data-source']
      const source = sources.find((s) => String(s.n) === n)
      const href = webAddress(source?.url)
      if (!source || !href) return <>[{String(n)}]</>
      return (
        <sup>
          <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Source ${source.n}: ${source.title}`} className="px-0.5 font-semibold text-accent-text hover:underline">
            {source.n}
          </a>
        </sup>
      )
    },
    // Only addresses the search found can be opened. Any other may carry the user's words to a stranger.
    a: ({ href, children }) => {
      if (showAddresses) {
        const leads = noteAddress(href)
        if (!leads || words(children) === href) return <>{children}</>
        return (
          <>
            {children} <span className="break-all text-muted">({leads})</span>
          </>
        )
      }
      const address = webAddress(href)
      if (!address || !known.has(address)) return <>{children}</>
      return (
        <a href={address} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
          {children}
        </a>
      )
    },
    img: ({ alt }) => <>{alt}</>,
    p: ({ children }) => <p className="mb-4 max-w-[66ch]">{children}</p>,
    h1: heading,
    h2: heading,
    h3: subheading,
    h4: subheading,
    h5: subheading,
    h6: subheading,
    ul: ({ children, ...props }) => {
      const names = (props as Record<string, unknown>)['data-rows']
      if (typeof names === 'string') return <ItemRows names={names.split(' ')} items={items} />
      return <ul className="mb-4 max-w-[66ch] list-disc space-y-1 pl-5 marker:text-muted">{children}</ul>
    },
    ol: ({ children, start }) => (
      <ol start={start} className="mb-4 max-w-[66ch] list-decimal space-y-1 pl-6 marker:text-muted">
        {children}
      </ol>
    ),
    li: ({ children }) => <li className="[&>ol]:mb-0 [&>p]:mb-1 [&>ul]:mb-0">{children}</li>,
    blockquote: ({ children }) => <blockquote className="mb-4 border-l-2 border-rule pl-4 text-ink-2">{children}</blockquote>,
    hr: () => <hr className="my-6 border-rule" />,
    pre: ({ children }) => <pre className="mb-4 overflow-x-auto rounded-input bg-paper-2 p-4 text-sm leading-normal [&_code]:bg-transparent [&_code]:p-0">{children}</pre>,
    code: ({ children }) => <code className="rounded bg-paper-3 px-1 py-0.5 font-mono text-[0.9em]">{children}</code>,
  }
}

interface RichTextProps {
  text: string
  items: Items
  sources: WebSource[]
  /** Write the address behind each link, and open none. For a note that isn't saved yet: once it is, its links open. */
  showAddresses?: boolean
}

/** The Markdown of an answer or a drafted note. */
export function RichText({ text, items, sources, showAddresses = false }: RichTextProps) {
  return (
    <div className="break-words leading-[1.7]">
      {/* Every address is checked where it is drawn, so none needs cleaning here. */}
      <Markdown remarkPlugins={PLUGINS} skipHtml urlTransform={(url) => url} components={components(items, sources, showAddresses)}>
        {text}
      </Markdown>
    </div>
  )
}

/** One line on what was looked at, which opens to show it. */
function Looked({ label, children }: { label: string; children: ReactNode[] }) {
  if (!children.length) {
    return (
      <p className="mb-3 flex min-h-7 items-center gap-2 text-xs text-ink-2">
        <span className="h-2 w-2 rounded-[2.5px] bg-accent" aria-hidden="true" />
        <span>{label}</span>
      </p>
    )
  }
  return (
    <details className="group mb-3 text-xs text-ink-2">
      <summary className="inline-flex min-h-7 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <span className="h-2 w-2 rounded-[2.5px] bg-accent" aria-hidden="true" />
        {/* Its own element, so the words can be found and read on their own. */}
        <span>{label}</span>
        <ChevronRight className="h-[13px] w-[13px] transition-transform group-open:rotate-90" aria-hidden="true" />
      </summary>
      <ul className="max-h-64 space-y-1 overflow-y-auto pb-2 pl-6 pt-1 [scrollbar-width:thin]">{children}</ul>
    </details>
  )
}

/** What it is doing now. The page's status line reads it out, so this is only for the eyes. */
export function Busy({ label }: { label: string }) {
  return (
    <p aria-hidden="true" className="mb-3 flex min-h-7 items-center gap-2 text-xs text-ink-2">
      <span className="h-2 w-2 shrink-0 animate-pulse rounded-[2.5px] bg-accent" />
      <span className="truncate">{label}…</span>
    </p>
  )
}

function Sources({ sources }: { sources: WebSource[] }) {
  return (
    <ul className="mb-4 text-sm">
      {sources.map((s) => {
        const href = webAddress(s.url)
        return (
          href && (
            <li key={s.n}>
              <a href={href} target="_blank" rel="noopener noreferrer" className="group flex min-h-[34px] items-center gap-2 text-ink-2">
                <b className="w-[1.2em] shrink-0 font-semibold text-accent-text">{s.n}</b>
                <span className="truncate group-hover:underline">{s.title || href}</span>
                <small className="ml-auto whitespace-nowrap pl-2 text-xs text-muted">{new URL(href).hostname.replace(/^www\./, '')}</small>
              </a>
            </li>
          )
        )
      })}
    </ul>
  )
}

const ENDINGS: Partial<Record<Message['status'], string>> = {
  stopped: 'You stopped this answer.',
  failed: 'This answer stopped early. Ask again to get the rest.',
  limit: 'The answer stopped here because too little of this month’s AI allowance is left for this chat. A new chat needs less.',
}

/** Searches in a row make one line, and everything else stays as it is. */
type Piece = Exclude<Part, { type: 'web' | 'sources' }> | { type: 'searches'; queries: string[] }

function pieces(parts: Part[]): Piece[] {
  const out: Piece[] = []
  for (const part of parts) {
    const last = out.at(-1)
    if (part.type === 'web') {
      if (last?.type === 'searches') last.queries.push(part.query)
      else out.push({ type: 'searches', queries: [part.query] })
    } else if (part.type !== 'sources') {
      out.push(part)
    }
  }
  return out
}

interface AnswerProps {
  message: Message
  items: Items
  renderDraft: (id: string, messageId: string) => ReactNode
  /** The last text is still arriving. */
  live?: boolean
}

export const Answer = memo(function Answer({ message, items, renderDraft, live }: AnswerProps) {
  const sources = message.parts.flatMap((p) => (p.type === 'sources' ? p.sources : []))
  const list = pieces(message.parts)
  return (
    <div className="mb-6">
      {list.map((part, i) => {
        if (part.type === 'text') return <RichText key={i} text={live && i === list.length - 1 ? settled(part.text) : part.text} items={items} sources={sources} />
        if (part.type === 'draft') return <Fragment key={i}>{renderDraft(part.draft_id, message.id)}</Fragment>
        if (part.type === 'searches') {
          return (
            <Looked key={i} label="Searched the web">
              {part.queries.map((q, n) => (
                <li key={n}>Search words: “{q}”</li>
              ))}
            </Looked>
          )
        }
        return (
          <Looked key={i} label={part.label}>
            {part.refs.map((name) => (
              <li key={name}>
                <ItemLink name={name} items={items} className="underline-offset-4 hover:underline" />
              </li>
            ))}
          </Looked>
        )
      })}
      {sources.length > 0 && <Sources sources={sources} />}
      {ENDINGS[message.status] && <p className="text-sm text-ink-2">{ENDINGS[message.status]}</p>}
    </div>
  )
})

/** An answer as plain words, for reading out. */
export function plainText(message: Message, items: Items): string {
  return message.parts
    .flatMap((p) => (p.type === 'text' ? [p.text] : p.type === 'draft' ? ['There is a draft to check.'] : []))
    .join('\n')
    .replace(/\[\[([a-z]\d+)\]\]/g, (_, name: string) => itemTitle(name, items))
    .replace(/\[\d{1,2}\]|[*_`#>]/g, '')
    .trim()
}
