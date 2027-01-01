// Later is a view over Ready for review, never a second review state. The
// ledger keeps saying "ready", so switching this off brings every chat back.
// Times are Unix seconds. A record is bound to one turn: a new one ends it.
const DAY = 86400

export function laterChoices(now) {
  const at = (days, hour) => {
    const d = new Date(now * 1000)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour).getTime() / 1000
  }
  const monday = (8 - new Date(now * 1000).getDay()) % 7 || 7
  return [
    { id: 'hours', label: 'In 3 hours', until: now + 3 * 3600 },
    { id: 'evening', label: 'This evening', until: at(0, 18) },
    { id: 'tomorrow', label: 'Tomorrow', until: at(1, 9) },
    // On a Sunday, tomorrow already is next week.
    { id: 'week', label: 'Next week', until: monday > 1 ? at(monday, 9) : 0 },
  ].filter((c) => c.until > now).sort((a, b) => a.until - b.until)
}

// Local calendar parts for the date and time fields, and back. Date moves
// 31 February or a time skipped by daylight saving, so refuse what changed.
export function toFields(at) {
  const d = new Date(at * 1000), two = (n) => String(n).padStart(2, '0')
  return { date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, time: `${two(d.getHours())}:${two(d.getMinutes())}` }
}

export function fromFields(date, time, now = 0) {
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date), clock = /^(\d\d):(\d\d)/.exec(time)
  if (!day || !clock) return null
  const at = new Date(+day[1], day[2] - 1, +day[3], +clock[1], +clock[2])
  const same = (t) => { const back = toFields(t); return back.date === date && back.time === clock[0] }
  const first = at.getTime() / 1000
  if (!same(first)) return null
  // In autumn an hour occurs twice. Once the first has passed, mean the second.
  return first <= now && same(first + 3600) ? first + 3600 : first
}

// Mark copied rows in place, keeping the ledger's own status in "was" so a
// receipt still matches. "back": its time came and it was not opened since.
export function applyLater(rows, later, now) {
  for (const row of rows) {
    const saved = later[row.key]
    if (!saved || row.bot || row.group !== 'ready' || saved.rev !== row.rev) continue
    row.until = saved.until
    if (saved.until > now) {
      row.was = row.group
      row.group = 'later'
    } else row.back = true
  }
}

// Whether a is a later turn than b. A revision holds a session ID and its
// message count; counts of different sessions say nothing about order.
export function laterTurn(a, b) {
  if (a.at !== b.at) return a.at > b.at
  const [id, count] = JSON.parse(a.rev), [other, than] = JSON.parse(b.rev)
  return id === other && count > than
}

// Records a confirmed row contradicts: a later turn, live work or a chat that
// turned out to be a bot. Another window can be ahead of this one, so an older
// row proves nothing, and neither does a missing or offline chat. A settlement
// removes its own record. What no longer matches a chat goes a week after its time.
export function endedLater(later, rows, now) {
  const index = new Map(rows.map((r) => [r.key, r]))
  return Object.keys(later).filter((key) => {
    const saved = later[key], row = index.get(key)
    if (row && !row.offline && row.group !== 'stale') {
      if (row.bot) return true
      if (saved.rev === row.rev ? ['work', 'need'].includes(row.group) : laterTurn(row, saved)) return true
    }
    const waits = row?.rev === saved.rev && !['past', 'history'].includes(row.group)
    return !waits && saved.until < now - 7 * DAY
  })
}

// Soonest first.
export const wakeOrder = (a, b) => a.until - b.until || b.at - a.at

// Rows have room for the day only. "full" adds the time, for use in a sentence.
export function wakeLabel(until, now, locale, full) {
  const day = (t) => { const d = new Date(t * 1000); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
  const days = Math.round((day(until) - day(now)) / (DAY * 1000))
  const date = new Date(until * 1000)
  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (days <= 0) return time
  const tomorrow = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(1, 'day')
  const name = days === 1 ? (full ? tomorrow : tomorrow[0].toLocaleUpperCase(locale) + tomorrow.slice(1))
    : date.toLocaleDateString(locale, days < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' })
  return full ? `${name} ${time}` : name
}
