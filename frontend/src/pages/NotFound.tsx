import { Link } from 'react-router-dom'

export default function NotFound() {
  return (
    <div className="grid min-h-dvh place-items-center bg-paper p-8 text-ink">
      <div className="max-w-md">
        <p className="font-mono text-sm text-muted">404</p>
        <h1 className="mt-2 font-display text-4xl font-semibold tracking-[-0.03em]">That page isn’t here.</h1>
        <p className="mt-3 text-ink-2">The link may be old, or the page was moved.</p>
        <Link to="/" className="mt-6 inline-flex min-h-11 items-center rounded-full border border-[color-mix(in_oklab,var(--color-accent)_70%,var(--color-ink))] bg-accent px-6 font-medium text-accent-ink">
          Go to dockn
        </Link>
      </div>
    </div>
  )
}
