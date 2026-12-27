import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const agent = { connectionId: 'desk', profile: 'writer', installId: 'one' }
const endpoint = sessionId => ({ ...agent, targetProfile: 'writer', sessionId })
const links = ['draft', 'review', 'approval'].map(id => ({ parent: endpoint('plan'), child: endpoint(id) }))
const sessions = ['draft', 'loose', 'review', 'approval', 'plan'].map(id => ({ id, title: id, message_count: 1, pinned: false }))
const linkKey = ['hermes-linked-work', 'session-links', 'v1']

// Render the shipped pane without Electron. Keep SDK elements opaque and
// expand the plugin's own components to inspect their real event handlers.
async function pane(t, chats = sessions) {
  let cursor, render, data, pending, published
  const state = [], writes = [], effects = [], queries = []
  const React = {
    createElement(type, props, ...children) {
      return typeof type === 'function' ? type(props) : { type, ...props, children: children.flat(Infinity).filter(Boolean) }
    },
    useState(initial) {
      const i = cursor++
      if (!(i in state)) state[i] = typeof initial === 'function' ? initial() : initial
      return [state[i], value => { state[i] = typeof value === 'function' ? value(state[i]) : value }]
    },
    useMemo: fn => fn(), useRef: current => ({ current }), useEffect: fn => effects.push(fn),
  }
  const host = {
    state: {}, settings: { get() {}, subscribe() {} }, sessions: { pin() {} },
    agents: async () => ({ agents: [agent] }),
    listPersistedSessions: async () => ({ sessions: chats }),
    requestProfile: async (_, method) => {
      if (method === 'profiles.list') return { install_id: agent.installId, profiles: [] }
      if (method === 'session.active_list') return { sessions: chats.map(({ id }) =>
        ({ session_key: id, status: id === 'approval' ? 'waiting' : 'working' })) }
      return { sessions: [] }
    },
  }
  const SDK = {
    host, icons: { Link: 'link' }, PROFILE_SWATCHES: [], useValue() {},
    useI18n: () => ({ t: { common: { save: 'Save' }, sidebar: { row: { rename: 'Rename', pin: 'Pin', statusNeedsInput: 'Needs input' } } } }),
    queryClient: {
      prefetchQuery(query) { pending = query.queryFn({ signal: new AbortController().signal }) },
      getQueryData(key) { assert.deepEqual(key, linkKey); return published },
      removeQueries({ queryKey }) { assert.deepEqual(queryKey, ['hermes-activity', 'fleet']) },
    },
    useQuery(query) {
      if (query.queryKey[0] === 'hermes-activity') return { data }
      queries.push(query)
      return { data: SDK.queryClient.getQueryData(query.queryKey) }
    },
  }
  globalThis.fixture = { SDK, React }
  t.after(() => { delete globalThis.fixture })
  const code = readFileSync(new URL('../plugin.js', import.meta.url), 'utf8')
    .replace("import * as SDK from '@hermes/plugin-sdk'", 'const { SDK } = globalThis.fixture; const window = new EventTarget()')
    .replace(/import \{ createElement as h, (.+) \} from 'react'/, 'const { createElement: h, $1 } = globalThis.fixture.React')
  const { default: plugin } = await import('data:text/javascript,' + encodeURIComponent(code) + '#' + encodeURIComponent(t.name))
  plugin.register({
    register(contribution) { if (contribution.area === 'panes') render = contribution.render },
    storage: { get: (_, fallback) => fallback, set: (k, v) => writes.push([k, structuredClone(v)]) },
    onDispose: fn => t.after(fn),
  })
  data = await pending
  return { queries, writes, show(value) {
    published = value
    cursor = 0
    const tree = render()
    for (const effect of effects.splice(0)) {
      const cleanup = effect()
      if (cleanup) t.after(cleanup)
    }
    return tree
  } }
}

const find = (node, match) => [ ...(match(node) ? [node] : []), ...(node.children || []).flatMap(n => find(n, match)) ]
const linked = tree => find(tree, node => node['data-linked-group'] !== undefined)
const roles = tree => find(tree, node => node['data-linked-role']).map(node => node['data-linked-role'])
const button = tree => find(tree, node => node.className === 'ha-fold')[0]
const action = (tree, label) => find(tree, node => node.onSelect && node.children.includes(label))[0].onSelect

test('a passive subscription groups existing chats in their lanes, independently of Chat groups', async t => {
  const ui = await pane(t)
  const normal = ui.show(undefined)
  assert.equal(linked(normal).length, 0)
  assert.equal(find(normal, n => n['data-work']).length, 4)
  const saved = structuredClone(ui.writes)
  const tree = ui.show(links)
  assert.equal(linked(tree).length, 2)
  const [need, work] = linked(tree)
  assert.deepEqual(roles(need), ['child'])
  assert.equal(find(need, n => n.className === 'ha-live ha-warn')[0].children[0], 'Needs input')
  assert.equal(button(need).disabled, true)
  assert.deepEqual(roles(work), ['parent', 'child', 'child'])
  assert.equal(find(tree, n => n['data-group']).length, sessions.length)
  assert.equal(find(tree, n => n['data-work']).length, 1)
  assert.equal(find(work, n => n.type === 'link' || n.name === 'link').length, 1)
  assert.equal(find(work, n => n === 'Rename' || n === 'Pin').length, 6)
  button(work).onClick()
  const folded = ui.show(links)
  assert.deepEqual(roles(folded), ['child'])
  assert.equal(button(linked(folded)[1])['aria-expanded'], false)
  assert.equal(linked(ui.show({ links })).length, 0)
  assert.equal(find(ui.show([]), n => n['data-work']).length, 4)
  assert.deepEqual(ui.writes, saved)
  assert.ok(ui.queries.length)
  ui.show()
  for (const query of ui.queries) {
    assert.equal(query.enabled, false)
    assert.ok(!('initialData' in query) && !('placeholderData' in query))
    assert.deepEqual(query.queryFn(), [])
  }
})

test('linked groups use the regular folder header and tree for every chat, without a section label', async t => {
  const ui = await pane(t)
  const [, work] = linked(ui.show(links))
  assert.equal(work.className, 'ha-folder')
  const [head, ...rows] = work.children
  assert.equal(head.className, 'ha-folder-head')
  assert.equal(find(head, n => n.className === 'ha-fold').length, 1)
  assert.equal(find(head, n => n.type === 'span')[0].children[0], 'plan')
  assert.equal(find(head, n => n.type === 'small')[0].children[0], 3)
  assert.equal(find(head, n => n.className === 'ha-action' || n.onPointerDown).length, 0)
  assert.equal(rows.length, 3)
  for (const row of rows) assert.equal(find(row, n => n.className === 'ha-row').length, 1)
  assert.deepEqual(roles(work), ['parent', 'child', 'child'])
})

test('links suppress pointer, keyboard and folder moves even when the original handler survives', async t => {
  const ui = await pane(t)
  action(ui.show(), 'Chat groups')()
  const flat = ui.show()
  const drag = find(flat, n => n.onPointerDown)[0]
  const [draft, loose] = find(flat, n => n['data-work']).map(n => n['data-work'])
  const lane = { dataset: { lane: 'work' } }
  const target = { matches: () => true, dataset: { work: loose }, closest() {} }
  const source = { nextElementSibling: target, dataset: { work: draft }, closest: s => s === '[data-lane]' ? lane : null }
  const move = () => drag.onKeyDown({ key: 'ArrowDown', altKey: true, preventDefault() {}, stopPropagation() {}, currentTarget: { closest: () => source } })
  const saved = structuredClone(ui.writes)
  const tree = ui.show(links)
  for (const block of linked(tree)) {
    assert.equal(find(block, n => n.onPointerDown || n.onKeyDown || n['data-folder']).length, 0)
    assert.equal(find(block, n => n === 'Add to group' || n === 'Move to group' || n === 'Edit group…').length, 0)
  }
  assert.equal(find(tree, n => n === 'Add to group').length, 1)
  move()
  assert.deepEqual(ui.writes, saved)
  ui.show([])
  move()
  assert.equal(ui.writes.at(-1)[1][0], loose)
})

test('a stale menu and an open new-group dialog cannot move a newly linked chat', async t => {
  const ui = await pane(t)
  action(ui.show(), 'Chat groups')()
  const create = action(ui.show(), 'New group…')
  create()
  find(ui.show(), n => n['aria-label'] === 'New group')[0].onChange({ target: { value: 'Notes' } })
  const save = find(ui.show(), n => n.onClick && n.children.includes('Save'))[0]
  assert.equal(save.disabled, false)
  ui.show(links)
  await save.onClick()
  assert.equal(ui.writes.some(([key]) => key === 'groups-v1'), false)
  create()
  assert.equal(find(ui.show(links), n => n['aria-label'] === 'New group').length, 0)
})

test('a saved folder returns unchanged after unlinking; a status filter never imports the coordinator', async t => {
  const ui = await pane(t)
  action(ui.show(), 'Chat groups')()
  action(ui.show(), 'New group…')()
  find(ui.show(), n => n['aria-label'] === 'New group')[0].onChange({ target: { value: 'Notes' } })
  await find(ui.show(), n => n.onClick && n.children.includes('Save'))[0].onClick()
  const manual = tree => find(tree, n => n.className === 'ha-folder' && n['data-linked-group'] === undefined)
  assert.equal(manual(ui.show()).length, 1)
  const saved = structuredClone(ui.writes)
  assert.equal(manual(ui.show(links)).length, 0)
  action(ui.show(links), 'Needs you')()
  const filtered = ui.show(links)
  assert.deepEqual(roles(filtered), ['child'])
  assert.equal(find(filtered, n => n['data-group']).length, 1)
  action(filtered, 'All activity')()
  assert.equal(manual(ui.show([])).length, 1)
  assert.deepEqual(ui.writes, saved)
})

test('a coordinator beyond the first page still leads its visible group, without duplicating any chat', async t => {
  const extra = Array.from({ length: 42 }, (_, i) => ({ id: `row-${i}`, message_count: 1 }))
  const ui = await pane(t, [sessions[0], ...extra, sessions.at(-1)])
  const tree = ui.show(links)
  assert.deepEqual(roles(tree), ['parent', 'child'])
  find(tree, n => n.onClick && n.children.includes('Show more'))[0].onClick()
  const more = ui.show(links)
  assert.deepEqual(roles(more), ['parent', 'child'])
  assert.equal(find(more, n => n['data-work']).length, extra.length)
})