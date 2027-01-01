// A Bot Chat never finishes, so it gets its own section instead of moving
// through Working and Ready. This is a view: the ledger keeps the review state.
const RECENT = 3 * 86400

// What a bot wants from the user. Everything else is quiet.
export function botState(r) {
  if (r.group === 'need' || r.group === 'work') return r.group
  return r.group === 'ready' && r.fresh ? 'new' : null
}

const states = ['need', 'work', 'new', null]
const rank = (r) => states.indexOf(botState(r))

// The permanent conversation itself, so a replaced one starts over.
export const botKey = (source, id) => JSON.stringify([source, id])

// A bot shows while it needs the user, works or has a new reply, and for three
// days after its last activity or reopening. Settling hides it until its next
// turn. Marks copied rows in place, keeping the ledger's own status in "was".
export function applyBots(rows, opened, order, now) {
  const index = new Map(order.map((key, i) => [key, i]))
  const shown = rows.filter((r) => {
    if (!r.bot) return false
    r.quietAt = Math.max(r.at, opened[botKey(r.source, r.id)] || 0) + RECENT
    // Losing a connection is no proof that the bot finished.
    const lost = r.group === 'stale' && (r.fresh || r.last !== 'ready')
    // An unread reply from before Activity counts as well, until it is settled.
    const unread = r.group === 'history' && r.fresh
    r.dock = botState(r) !== null || lost || unread || (r.group !== 'past' && r.quietAt > now)
    if (r.group === 'history' ? r.dock : !r.dock) {
      r.was = r.group
      r.group = r.dock ? 'ready' : 'past'
    }
    return r.dock
  })
  const place = (r) => index.get(r.source) ?? order.length
  return shown.sort((a, b) => rank(a) - rank(b) || (botState(a) ? 0 : b.at - a.at) ||
    place(a) - place(b) || a.key.localeCompare(b.key))
}

// Forget reopenings that no longer keep a bot visible.
export const reopen = (opened, key, now) =>
  ({ ...Object.fromEntries(Object.entries(opened).filter(([, at]) => at > now - RECENT)), [key]: now })

// The folded summary: who needs the user, otherwise who works and who replied.
// It pictures exactly the bots its words count.
export function botSummary(bots) {
  const of = (state) => bots.filter((r) => botState(r) === state)
  const need = of('need'), work = of('work'), fresh = of('new')
  const parts = need.length
    ? [['need', need.length === 1 ? '1 needs you' : `${need.length} need you`]]
    : [['work', `${work.length} working`], ['new', `${fresh.length} new`]].filter(([state]) => of(state).length)
  return { bots: need.length ? need : [...work, ...fresh], parts, text: parts.map(([, words]) => words).join(' · ') }
}
