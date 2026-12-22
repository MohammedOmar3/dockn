import { dayAndMonth } from '@/lib/dates'

/** In place of the field, once the month's allowance is used. */
export function LimitNotice({ resetsOn }: { resetsOn: string }) {
  return (
    <div className="rounded-card border border-rule bg-paper p-4">
      <p className="font-semibold">You’ve used this month’s AI allowance.</p>
      <p className="mt-0.5 text-sm text-ink-2">It starts again on {dayAndMonth(resetsOn)}. Your chats stay here to read, and drafts can still be added.</p>
    </div>
  )
}

/** In place of the field, for people whose Pro ended. */
export function ProNotice() {
  return (
    <p className="rounded-card border border-rule bg-paper p-4 text-sm">
      <strong className="font-medium">Comes with Pro.</strong> <span className="text-ink-2">£2.50 a month, coming soon. Your saved chats stay readable.</span>
    </p>
  )
}
