import { useState } from 'react'
import { AssistantChatTransport, useChatRuntime } from '@assistant-ui/react-ai-sdk'
import { AssistantRuntimeProvider, ComposerPrimitive, MessagePrimitive, ThreadPrimitive, useAssistantRuntime } from '@assistant-ui/react'
import { ArrowDown, ArrowUp, Globe, Plus, Square } from 'lucide-react'
import ReactMarkdown from 'react-markdown'
import clsx from 'clsx'
import { sessionFetch } from '@/api/client'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Input'
import { MODELS } from '@/lib/chatModels'

function UserMessage() {
  return (
    <MessagePrimitive.Root className="flex justify-end py-3">
      <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-card bg-paper-3 px-4 py-2.5 text-ink">
        <MessagePrimitive.Content />
      </div>
    </MessagePrimitive.Root>
  )
}

function MarkdownText({ text }: { text: string }) {
  return (
    <div className="prose max-w-none break-words text-base leading-[1.7]">
      <ReactMarkdown components={{ a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{text}</ReactMarkdown>
    </div>
  )
}

function Thinking({ status }: { status: { type: string } }) {
  if (status.type !== 'running') return null
  return (
    <span role="status" aria-label="Writing an answer" className="inline-flex h-7 items-center gap-1">
      {[0, 1, 2].map((i) => (
        <span key={i} className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </span>
  )
}

function AssistantMessage() {
  return (
    <MessagePrimitive.Root className="py-3">
      <MessagePrimitive.Content components={{ Text: MarkdownText, Empty: Thinking }} />
    </MessagePrimitive.Root>
  )
}

function NewChat({ onNew }: { onNew: () => void }) {
  const runtime = useAssistantRuntime()
  return (
    <ThreadPrimitive.If empty={false}>
      <Button
        onClick={() => {
          onNew()
          void runtime.threads.switchToNewThread()
        }}
      >
        <Plus className="h-4 w-4" aria-hidden="true" /> New chat
      </Button>
    </ThreadPrimitive.If>
  )
}

export default function Chat() {
  const [model, setModel] = useState<string>(MODELS[0].id)
  const [webSearch, setWebSearch] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)

  const runtime = useChatRuntime({
    transport: new AssistantChatTransport({ api: '/api/chat', fetch: sessionFetch, body: { model, webSearch } }),
    onError: () => setChatError('That didn’t go through. Try sending it again, or pick another model.'),
    onFinish: ({ isError }) => {
      if (!isError) setChatError(null)
    },
  })

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="flex h-full min-h-0 flex-col">
        <header className="mx-auto flex min-h-14 w-full max-w-[760px] shrink-0 items-center gap-2 px-4 pt-3 sm:px-6">
          <h1 className="mr-auto font-display text-2xl font-semibold tracking-[-0.03em]">Ask</h1>
          <NewChat onNew={() => setChatError(null)} />
        </header>

        <ThreadPrimitive.Viewport className="relative min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[760px] px-4 pb-6 pt-2 sm:px-6">
            <ThreadPrimitive.Empty>
              <div className="py-10">
                <p className="font-display text-xl font-semibold">What do you want to know?</p>
                <p className="mt-2 max-w-[48ch] text-sm text-ink-2">Ask can’t see your tasks, notes or journal, so paste in anything it should work from. Chats aren’t kept once you leave this page.</p>
              </div>
            </ThreadPrimitive.Empty>
            <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
          </div>
          <ThreadPrimitive.ScrollToBottom className="sticky bottom-3 left-1/2 grid h-9 w-9 -translate-x-1/2 place-items-center rounded-full border border-rule bg-paper text-ink shadow-float disabled:hidden" aria-label="Go to the latest message">
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </ThreadPrimitive.ScrollToBottom>
        </ThreadPrimitive.Viewport>

        <div className="mx-auto w-full max-w-[760px] shrink-0 px-4 pb-4 pt-2 sm:px-6">
          {chatError && (
            <p role="alert" className="mb-2 rounded-input bg-error-wash px-3 py-2 text-sm text-ink">{chatError}</p>
          )}
          <ComposerPrimitive.Root className="flex flex-col rounded-card border border-muted bg-paper-2 focus-within:border-focus">
            <ComposerPrimitive.Input
              autoFocus
              aria-label="Your question"
              rows={1}
              placeholder="Ask anything"
              className="max-h-[200px] min-h-12 w-full resize-none bg-transparent px-4 pt-3 text-base text-ink outline-none placeholder:text-muted"
            />
            <div className="flex items-center gap-2 p-2">
              <Select label="Model" hideLabel value={model} onChange={(e) => setModel(e.target.value)} className="!min-h-9 !border-transparent !bg-transparent !px-2 !text-sm hover:!bg-paper-3">
                {MODELS.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </Select>
              <button
                type="button"
                aria-pressed={webSearch}
                onClick={() => setWebSearch((v) => !v)}
                className={clsx('inline-flex min-h-9 items-center gap-2 whitespace-nowrap rounded-input px-2 text-sm', webSearch ? 'bg-paper-3 font-medium text-accent-text' : 'text-ink-2 hover:bg-paper-3 hover:text-ink')}
              >
                <Globe className="h-4 w-4" aria-hidden="true" />
                <span>Web<span className="hidden sm:inline"> search</span></span>
              </button>
              <span className="flex-1" />
              <ThreadPrimitive.If running={false}>
                <ComposerPrimitive.Send aria-label="Send" className="grid h-9 w-9 shrink-0 place-items-center rounded-input bg-accent text-accent-ink disabled:cursor-not-allowed disabled:opacity-40">
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </ComposerPrimitive.Send>
              </ThreadPrimitive.If>
              <ThreadPrimitive.If running>
                <ComposerPrimitive.Cancel aria-label="Stop" className="grid h-9 w-9 shrink-0 place-items-center rounded-input bg-ink text-paper">
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                </ComposerPrimitive.Cancel>
              </ThreadPrimitive.If>
            </div>
          </ComposerPrimitive.Root>
          <p className="mt-2 text-center text-xs text-muted">Answers can be wrong. Check anything important.</p>
        </div>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  )
}
