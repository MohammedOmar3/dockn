const pad = (n: number) => String(n).padStart(2, '0')

/** Local calendar date as YYYY-MM-DD. Never use toISOString() for this: it is UTC. */
export function toDateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function todayString(now: Date = new Date()): string {
  return toDateString(now)
}

/** Pure calendar arithmetic on YYYY-MM-DD strings. Timezone independent. */
export function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const shifted = new Date(Date.UTC(y, m - 1, d + delta))
  return shifted.toISOString().slice(0, 10)
}

/** "Monday 21 December" from YYYY-MM-DD, in local time. Other years are named. */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const sameYear = y === new Date().getFullYear()
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** "1 January" from YYYY-MM-DD, in local time. */
export function dayAndMonth(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })
}

/** The browser's timezone, such as Asia/Dubai. */
export function timezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/** "Today", "Yesterday", "Sunday" for the last week, then "14 Dec". */
export function whenLabel(iso: string, now: Date = new Date()): string {
  const then = new Date(iso)
  const day = toDateString(then)
  const today = todayString(now)
  if (day >= today) return 'Today'
  if (day === addDays(today, -1)) return 'Yesterday'
  if (day > addDays(today, -7)) return then.toLocaleDateString('en-GB', { weekday: 'long' })
  const sameYear = then.getFullYear() === now.getFullYear()
  return then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
}

export function dayHref(date: string): string {
  return date === todayString() ? '/today' : `/day/${date}`
}
