// Times in this module are Unix seconds. Only identifiers and receipts go on disk.
export function routeFor(a) {
  if (!a.connectionId || !a.profile) throw new Error('Missing agent route')
  return {
    connectionId: a.connectionId,
    profile: a.profile,
    targetProfile: a.targetProfile || a.profile,
    mode: a.connectionKind === 'local' ? 'local' : 'remote',
  }
}

export const sourceKey = (a) => JSON.stringify([a.connectionId, a.profile, a.targetProfile || a.profile])
export const recentFirst = (a, b) => b.at - a.at

export function merge(state, pages, now) {
  state.sources ??= {}
  state.entries ??= {}
  const items = [],
    candidates = [],
    seen = new Set()
  for (const { agent, rows, offline } of pages) {
    const source = sourceKey(agent)
    const since = state.sources[source]
    if (!offline && !since) state.sources[source] = now
    for (const row of rows) {
      if (!row.id || row.archived || (row.hidden && !row.bot)) continue
      const root = row._lineage_root_id || row.id
      const key = JSON.stringify([source, root])
      if (seen.has(key)) continue
      seen.add(key)
      const at = Number(row.last_active || row.last_activity_at || row.started_at || 0)
      const count = Number(row.message_count || 0)
      const rev = JSON.stringify([row.resolved_id || row.id, count])
      const prev = state.entries[key]
      const changed = prev ? prev.rev !== rev : since && at >= since && count > 0
      let group = prev?.group || 'history'
      let fresh = prev?.fresh ?? Boolean(row.unread)
      const unconfirmed =
        offline || row.offline || (row.unknown && ['need', 'work'].includes(group) && !row.live)
      if (!unconfirmed) {
        if (row.live) {
          group = row.live
          fresh = false
        } else if (changed || group === 'work' || group === 'need') {
          group = 'ready'
          fresh = true
        }
        state.entries[key] = { rev, group, fresh }
      }
      const item = {
        ...row,
        agent,
        key,
        rev,
        at,
        group: unconfirmed && group !== 'history' && group !== 'past' ? 'stale' : group,
        fresh,
        offline: !!(offline || row.offline),
      }
      items.push(item)
      if (!since && !unconfirmed && !row.live && row.unread && at >= now - 86400) candidates.push(item)
    }
  }
  // Only a complete, successful listing is evidence that a session went away.
  const complete = new Set(
    pages.filter((p) => !p.offline && !p.limited && !p.partial).map((p) => sourceKey(p.agent)),
  )
  for (const key of Object.keys(state.entries)) {
    if (!seen.has(key) && complete.has(JSON.parse(key)[0])) delete state.entries[key]
  }
  if (!state.started && pages.some((p) => !p.offline)) {
    for (const item of candidates.sort(recentFirst).slice(0, 5)) {
      item.group = state.entries[item.key].group = 'ready'
    }
    state.started = true
  }
  return { state, items: items.sort(recentFirst) }
}

export function act(state, item, action) {
  const entry = state.entries[item.key]
  if (item.offline || !entry || entry.rev !== item.rev || entry.group !== item.group) return false
  if (action === 'read') entry.fresh = false
  else if (action === 'settle' && entry.group === 'ready') entry.group = 'past'
  else if (action === 'restore' && ['history', 'past'].includes(entry.group)) entry.group = 'ready'
  else return false
  return true
}
