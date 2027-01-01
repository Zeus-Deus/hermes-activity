import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export const agent = { connectionId: 'desk', profile: 'writer', installId: 'one' }
export const linkKey = ['hermes-linked-work', 'session-links', 'v1']

let loads = 0
// Render the shipped pane without Electron. Keep SDK elements opaque and
// expand the plugin's own components to inspect their real event handlers.
export async function pane(t, { chats, live = {}, bot, stored = {}, saved = structuredClone(stored), open = () => {} }) {
  let cursor, state, render, query, data, pending, published
  // Like React, each component instance keeps its own hooks, and an effect
  // runs again only when its dependencies changed.
  const states = new Map(), writes = [], effects = [], queries = [], opens = [], acks = []
  const menus = new Set(), broken = new Map()
  // A closed menu has no mounted content, so what is inside starts over on every
  // render until a test opens it. Its items can still be found and selected.
  function expand(node, at, mounted) {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map((n, i) => expand(n, `${at}/${n?.key ?? i}`, mounted))
    const { type, props } = node
    if (typeof type === 'function') {
      const own = `${at}/${type.name}:${props.key ?? ''}`
      state = (mounted && states.get(own)) || []
      if (mounted) states.set(own, state)
      else states.delete(own)
      cursor = 0
      return expand(type(props), own, mounted)
    }
    const menu = type === 'menu' ? at : undefined
    const inside = mounted && (!menu || menus.has(menu))
    const children = node.children.map((n, i) => expand(n, `${at}/${n?.key ?? i}`, type === 'menu' && i ? inside : mounted))
    return { ...node, menu, children: children.flat(Infinity).filter(c => c || c === 0) }
  }
  const slot = make => { const i = cursor++; return state[i] ??= make() }
  const React = {
    createElement: (type, props, ...children) => ({ type, ...props, props: props || {}, children }),
    useState(initial) {
      const cell = slot(() => ({ value: typeof initial === 'function' ? initial() : initial }))
      return [cell.value, value => { cell.value = typeof value === 'function' ? value(cell.value) : value }]
    },
    useMemo: fn => fn(),
    useRef: current => slot(() => ({ current })),
    useEffect(fn, deps) {
      const cell = slot(() => ({}))
      if (cell.deps && deps?.every((d, i) => Object.is(d, cell.deps[i]))) return
      cell.deps = deps
      effects.push(() => { cell.stop?.(); cell.stop = fn() })
    },
  }
  const atom = value => ({ value, get() { return this.value } })
  const focus = { busy: atom(false), focusedStoredSessionId: atom(), focusedSessionOwner: atom(), focusedSessionId: atom(), busyBySession: atom() }
  const host = {
    state: focus, settings: { get() {}, subscribe() {} }, sessions: { pin() {} }, notify() {},
    agents: async () => ({ agents: [agent] }),
    listPersistedSessions: async () => ({ sessions: chats }),
    openSession: async id => { opens.push(id); await open(id) },
    requestProfile: async (_, method) => {
      if (method === 'profiles.list') return { install_id: agent.installId,
        profiles: bot ? [{ name: agent.profile, canonical_session: bot }] : [] }
      if (method === 'session.active_list') return { sessions: Object.entries(live).map(([id, status]) => ({ session_key: id, status })) }
      if (method === 'session.list' && bot) return { sessions: [{ ...bot, title: 'Bot Chat' }] }
      return { sessions: [] }
    },
  }
  const SDK = {
    host, DropdownMenu: 'menu', ContextMenu: 'menu', ContextMenuSub: 'menu', icons: {}, PROFILE_SWATCHES: [], useValue: a => a?.value, ackStoredSessionId(...args) { acks.push(args) },
    useI18n: () => ({ t: { common: { save: 'Save', cancel: 'Cancel' }, sidebar: { row: { rename: 'Rename', pin: 'Pin',
      markRead: 'Mark read', statusNeedsInput: 'Needs input', statusWorking: 'Working' } } } }),
    queryClient: {
      prefetchQuery(q) { query = q; pending = q.queryFn({ signal: new AbortController().signal }) },
      getQueryData(key) { assert.deepEqual(key, linkKey); return published },
      removeQueries({ queryKey }) { assert.deepEqual(queryKey, ['hermes-activity', 'fleet']) },
      invalidateQueries() {},
    },
    useQuery(q) {
      if (q.queryKey[0] === 'hermes-activity') return { data }
      queries.push(q)
      return { data: SDK.queryClient.getQueryData(q.queryKey) }
    },
  }
  globalThis.fixture = { SDK, React }
  t.after(() => { delete globalThis.fixture })
  const code = readFileSync(new URL('../plugin.js', import.meta.url), 'utf8')
    .replace("import * as SDK from '@hermes/plugin-sdk'",
      'const { SDK } = globalThis.fixture; const window = new EventTarget(), document = { hasFocus: () => true }')
    .replace(/import \{ createElement as h, (.+) \} from 'react'/, 'const { createElement: h, $1 } = globalThis.fixture.React')
  const { default: plugin } = await import('data:text/javascript,' + encodeURIComponent(code) + '#' + `${encodeURIComponent(t.name)}-${++loads}`)
  plugin.register({
    register(contribution) { if (contribution.area === 'panes') render = contribution.render },
    storage: {
      get: (k, fallback) => structuredClone(saved[k]) ?? fallback,
      set: (k, v) => { if (broken.has(k)) { broken.set(k, broken.get(k) + 1); return false } saved[k] = structuredClone(v); writes.push([k, saved[k]]) },
    },
    onDispose: fn => t.after(fn),
  })
  t.after(() => { for (const cells of states.values()) for (const cell of cells) cell?.stop?.() })
  data = await pending
  return {
    queries, writes, saved, opens, acks, focus, broken,
    openMenu(node) { menus.add(node.menu); node.onOpenChange?.(true) },
    closeMenu(node) { menus.delete(node.menu); node.onOpenChange?.(false) },
    replaceBot(next) { bot = next },
    // Read the gateways again, as the periodic refresh does.
    async poll() { data = await query.queryFn({ signal: new AbortController().signal }) },
    show(value) {
      published = value
      const tree = expand(render(), '', true)
      for (const effect of effects.splice(0)) effect()
      return tree
    },
  }
}

export const find = (node, match) => [ ...(match(node) ? [node] : []), ...(node.children || []).flatMap(n => find(n, match)) ]
export const words = node => typeof node === 'object' ? (node.children || []).map(words).filter(Boolean).join(' ') : String(node)
