import { routeFor, sourceKey } from './queue.mjs'

export const agentName = (a) =>
  a.profileMetadata?.display_name || (a.profile === 'default' ? 'Hermes' : a.profile)
export const device = (a) =>
  a.connectionLabel || (a.connectionKind === 'local' ? 'This device' : a.connectionKind)
export const matches = (query, ...fields) =>
  query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => fields.join(' ').toLowerCase().includes(word))

export function orderedAgents(pages) {
  return pages.filter((p) => !p.offline).map((p) => p.agent).sort((a, b) =>
    Number(b.connectionKind === 'local') - Number(a.connectionKind === 'local') ||
    device(a).localeCompare(device(b)) || agentName(a).localeCompare(agentName(b)) ||
    sourceKey(a).localeCompare(sourceKey(b)),
  )
}

// A refresh completes in network order. Keep the rows where the user first
// saw them and let a lost route disable its own slot rather than moving others.
export function pickerChoices(snapshot, pages, query) {
  const available = new Set(pages.filter((p) => !p.offline).map((p) => sourceKey(p.agent)))
  return snapshot
    .filter((a) => matches(query, agentName(a), a.profile, device(a)))
    .map((agent) => ({ agent, available: available.has(sourceKey(agent)) }))
}

export function enterChoice(options) {
  return options.length === 1 && options[0].available ? options[0].agent : null
}

export function ownsDraft(agent, owner, stored, runtime) {
  return !stored && !runtime && owner?.connectionId === agent.connectionId && owner.profile === agent.profile
}

const array = (value) => (Array.isArray(value) ? value : [])
const clean = (value) => (typeof value === 'string' ? value.trim() : '')
const target = (a) => a.targetProfile || a.profile

function currentChat(row, rows) {
  return rows.find(r => r.key === row.key && r.id === row.id &&
    (r.resolved_id || r.id) === (row.resolved_id || row.id) &&
    !r.offline && !r.pending && r.agent.installId === row.agent.installId)
}

// Native pins are global, not route-qualified. Never let the SDK's first
// matching alias pick between two owners of the same stored ID.
export function pinTarget(row, rows) {
  const current = currentChat(row, rows)
  if (!current) return null
  const aliases = r => [r.id, r.resolved_id, r._lineage_root_id].filter(Boolean)
  const ids = new Set(aliases(current))
  if (rows.some(r => r.key !== row.key && aliases(r).some(id => ids.has(id)))) return null
  return current._lineage_root_id || current.id
}

export async function renameChat(host, row, rows, value, valid = () => true) {
  const current = currentChat(row, rows)
  const title = value.trim()
  if (!title || !current || current.bot || current.title !== row.title) throw new Error('Chat changed')
  const route = routeFor(current.agent)
  const session_id = current.resolved_id || current.id
  // The canonical client can only fence a rename after hydration. Let
  // Desktop acquire that revision; never attach a second subscription here.
  const focused = () => {
    const owner = host.state.focusedSessionOwner.get()
    return owner?.connectionId === route.connectionId && owner.profile === route.profile &&
      host.state.focusedStoredSessionId.get() === session_id
  }
  if (!focused()) {
    await host.openSession(session_id, {
      route, profile: route.profile, intent: 'tab', keepAllProfilesScope: true,
      awaitHydration: true, expectHistory: current.message_count > 0,
    })
  }
  if (!focused() || !valid()) throw new Error('Chat changed')
  return host.requestProfile(route, 'session.title', {
    profile: route.targetProfile, session_id, title,
  }, 12000, { spawnPriority: 'foreground' })
}

const botFor = (list, a) => array(list?.profiles).find((p) => p.name === target(a))?.canonical_session

async function registry(host, agent, foreground = false) {
  const route = routeFor(agent)
  const result = await host
    .requestProfile(
      route,
      'session.list',
      {
        profile: route.targetProfile,
        title: 'Bot Chat',
        limit: 200,
        include_hidden: true,
      },
      10000,
      foreground ? { spawnPriority: 'foreground' } : undefined,
    )
    .catch(() => null)
  if (!Array.isArray(result?.sessions)) return undefined
  const matches = result.sessions.filter(
    (s) => s.id && (clean(s.root_title) || clean(s.title)) === 'Bot Chat',
  )
  return matches.length === 1 ? matches[0] : null
}

export async function openBot(host, agent, expectedId, current = () => true) {
  const route = routeFor(agent)
  const found = await registry(host, agent, true)
  const bot =
    found === undefined
      ? botFor(await host.requestProfile(route, 'profiles.list', { include_sessions: true }, 12000), agent)
      : found
  if (!bot?.id || (expectedId && bot.id !== expectedId)) throw new Error('No matching permanent chat')
  if (!current()) return
  await host.openSession(bot.resolved_id || bot.id, {
    profile: route.profile,
    route,
    intent: 'in-place',
    keepAllProfilesScope: true,
    workspaceMode: 'bots',
    workspaceOwnerKey: `bot:${route.connectionId}::${route.profile}`,
    awaitHydration: true,
    forceResume: true,
    retryHydrationTimeoutOnce: true,
    expectHistory: (bot.live_message_count ?? bot.message_count ?? 0) > 0,
    tabTitle: 'Bot Chat',
  })
  return bot
}

// The compact listing includes a model ID, not its route. A catalog prefix
// can name a different service. Read the owner only while its card is open;
// never cache the rest of session.info (which can include prompt data).
export async function hoverProvider(host, row) {
  if (row.pending || row.offline || !row.id || !row.model) return ''
  const route = routeFor(row.agent)
  try {
    const info = await host.requestProfile(route, 'session.info', {
      session_id: row.resolved_id || row.id,
      profile: route.targetProfile,
    }, 3500)
    if (info?.lazy !== false || info.model !== row.model || info.profile_name !== route.targetProfile) return ''
    const provider = clean(info.provider)
    return /^(?!auto$|custom$)[\p{L}\p{N}][\p{L}\p{N} ._:-]{0,79}$/iu.test(provider) ? provider : ''
  } catch {
    // History and older gateways may have no live session to inspect.
    return ''
  }
}

// Keep display fields only. An unnamed chat gets a single line of its preview in memory.
function summary(row, projects, bot = false) {
  const repo = clean(row.git_repo_root).split(/[\\/]/).filter(Boolean).pop()
  return {
    id: row.id,
    resolved_id: row.resolved_id,
    _lineage_root_id: row._lineage_root_id,
    title: bot
      ? 'Bot Chat'
      : clean(row.title) || clean(row.preview).split('\n')[0].slice(0, 100) || 'Untitled chat',
    bot,
    message_count: row.message_count,
    pinned: typeof row.pinned === 'boolean' ? row.pinned : undefined,
    unread: row.unread === true,
    last_active: row.last_active || row.last_activity_at,
    started_at: row.started_at,
    model: clean(row.model),
    branch: clean(row.git_branch),
    project: projects.get(row.project_id) || repo,
  }
}

// Match Chats before summary() strips source metadata. Keep excluded IDs in
// the known set so live aliases cannot bring these rows back as pending chats.
// A parent_session_id alone may just be a user-created branch.
function isInternalRun(row) {
  const source = clean(row.source).toLowerCase()
  return source === 'cron' || source === 'subagent' || row.is_internal_child === true
}

function combine(rows, bot, projects, active, roster, canShowPending) {
  const runtime = new Map(),
    jobs = new Map()
  for (const s of array(active?.sessions)) {
    if (!s.session_key || !['working', 'starting', 'waiting', 'streaming'].includes(s.status)) continue
    if (runtime.get(s.session_key) !== 'need')
      runtime.set(s.session_key, s.status === 'waiting' ? 'need' : 'work')
  }
  for (const j of array(roster?.sessions)) jobs.set(j.session_id, j)
  const output = []
  for (const r of rows) {
    if (!r.id || r.hidden || r.archived || isInternalRun(r)) continue
    if ([bot?.id, bot?.resolved_id].includes(r.id)) continue
    if (r.message_count || runtime.has(r.id) || jobs.has(r.id)) output.push(summary(r, projects))
  }
  if (bot?.id) {
    const stored = rows.find(r => r.id === bot.id)
    output.push(summary({ ...bot, pinned: stored?.pinned ?? bot.pinned }, projects, true))
  }
  // A just-started session may not have its first committed message yet.
  // Never navigate to an unconfirmed live key (it could be a runtime id).
  const known = new Set([...rows, ...output].flatMap((r) => [r.id, r.resolved_id, r._lineage_root_id]))
  for (const s of array(active?.sessions)) {
    if (!runtime.has(s.session_key) || known.has(s.session_key) || isInternalRun(s)) continue
    if (!canShowPending(s.session_key)) continue
    known.add(s.session_key)
    output.push({ ...summary({ ...s, id: s.session_key }, projects), pending: true })
  }
  for (const item of output) {
    const ids = [item.resolved_id, item.id, item._lineage_root_id].filter(Boolean)
    const job = ids.map((id) => jobs.get(id)).find(Boolean)
    item.children = Number(job?.subagents || 0)
    item.background = Number(job?.background || 0)
    item.live =
      ids.map((id) => runtime.get(id)).find(Boolean) || (item.children || item.background ? 'work' : null)
    item.unknown = !Array.isArray(active?.sessions) || !Array.isArray(roster?.sessions)
  }
  return output
}

// A connection can expose several profiles. Share the canonical roster read, never
// a session result or a project map. Failed pages keep only the previous snapshot.
export async function collect(host, previous, cancelled) {
  const fleet = await host.agents()
  if (!Array.isArray(fleet?.agents)) throw new Error('No agent registry')
  const sources = new Map(array(fleet.sources).map((s) => [s.connectionId, s]))
  const agents = new Map(
    fleet.agents.filter((a) => a.profile && a.connectionId).map((a) => [sourceKey(a), a]),
  )
  const before = new Map(previous.map((p) => [sourceKey(p.agent), p]))
  for (const [k, p] of before) {
    if (sources.get(p.agent.connectionId)?.reachable === false && !agents.has(k)) agents.set(k, p.agent)
  }
  // session.active_list may describe the whole gateway, not the requested
  // profile. A missing stored row is not evidence that this agent owns it.
  const profileCounts = new Map()
  for (const { connectionId } of agents.values())
    profileCounts.set(connectionId, (profileCounts.get(connectionId) || 0) + 1)
  const focused = host.state?.focusedSessionOwner?.get()
  const selected = host.state?.focusedStoredSessionId?.get()
  const rosterByDevice = new Map(),
    pages = []
  const pending = [...agents.values()]
  async function worker() {
    while (pending.length && !cancelled()) {
      const a = pending.shift(),
        old = before.get(sourceKey(a)),
        route = routeFor(a)
      const offline = () => pages.push({ agent: old ? { ...a, installId: old.agent.installId } : a, offline: true, rows: old?.rows || [] })
      if (a.reachable === false || sources.get(a.connectionId)?.reachable === false) {
        offline()
        continue
      }
      try {
        const page = await host.listPersistedSessions(route, { profile: target(a), limit: 500 })
        if (cancelled()) return
        if (!Array.isArray(page.sessions) || Object.keys(page.errors || {}).length) {
          offline()
          continue
        }
        const rpc = (method, params = {}) =>
          Promise.resolve()
            .then(() => host.requestProfile(route, method, params, 8000))
            .catch(() => null)
        if (!rosterByDevice.has(a.connectionId))
          rosterByDevice.set(a.connectionId, rpc('profiles.list', { include_sessions: true }))
        // A shared secondary socket can be bound to the launch profile. Neither
        // live read has a session_id for Desktop to infer the owner from.
        const [bots, active, roster, projects] = await Promise.all([
          rosterByDevice.get(a.connectionId),
          rpc('session.active_list', { profile: route.targetProfile }),
          rpc('subagent.roster', { profile: route.targetProfile }),
          page.sessions.some((s) => s.project_id) ? rpc('projects.list') : null,
        ])
        const names = new Map(array(projects?.projects).map((p) => [p.id, clean(p.name)]))
        const bot = botFor(bots, a) || (await registry(host, a))
        const rows = combine(page.sessions, bot, names, active, roster, (key) =>
          profileCounts.get(a.connectionId) === 1 ||
          (focused?.connectionId === a.connectionId && focused.profile === a.profile && selected === key),
        )
        if (bot === undefined) {
          for (const r of old?.rows || []) {
            if (r.bot && !rows.some((x) => x.id === r.id)) rows.push({ ...r, offline: true })
          }
        }
        pages.push({
          agent: { ...a, installId: clean(bots?.install_id) },
          rows,
          partial: !Array.isArray(active?.sessions) || !Array.isArray(roster?.sessions) || (bot === undefined && !bots?.profiles),
          limited: page.total > page.sessions.length,
        })
      } catch {
        offline()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, pending.length) }, worker))
  const unavailable = [...sources.values()]
    .filter((s) => !s.reachable)
    .map((s) => s.label)
    .filter(Boolean)
  return { pages, unavailable }
}
