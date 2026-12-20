import test from 'node:test'
import assert from 'node:assert/strict'
import { collect } from '../src/sources.mjs'
import { merge } from '../src/queue.mjs'
const agent = { profile: 'writer', connectionId: 'west', connectionKind: 'remote' }
async function read(rows, sessionRows = []) {
  const host = {
    agents: async () => ({ agents: [agent] }),
    listPersistedSessions: async () => ({ sessions: rows }),
    requestProfile: async (_, m) =>
      m === 'session.active_list'
        ? { sessions: sessionRows }
        : m === 'profiles.list'
          ? { profiles: [] }
          : { sessions: [] },
  }
  return (await collect(host, [], () => false)).pages
}
test('keep native pin status on the matching chat, not in the review ledger', async () => {
  const pages = await read([true, false, undefined].map((pinned, i) =>
    ({ id: `chat-${i}`, message_count: 1, pinned })))
  assert.deepEqual(pages[0].rows.map(r => r.pinned), [true, false, undefined])
  assert.doesNotMatch(JSON.stringify(merge({}, pages, 200).state), /pinned/)
})
test('use a short first-line preview for otherwise indistinguishable unnamed chats, never persist it', async () => {
  const pages = await read([{ id: 'one', message_count: 1, preview: 'Review proposed release\nDetails' }])
  assert.equal(pages[0].rows[0].title, 'Review proposed release')
  assert.doesNotMatch(JSON.stringify(merge({}, pages, 200).state), /proposed/)
})
test('do not revive or show a hidden or archived row through its runtime id', async () => {
  const pages = await read(
    [
      { id: 'one', archived: true },
      { id: 'two', hidden: true },
    ],
    [
      { session_key: 'one', status: 'working' },
      { session_key: 'two', status: 'working' },
    ],
  )
  assert.equal(pages[0].rows.length, 0)
})
test('scheduled runs cannot become review items or reappear through live aliases', async () => {
  const state = merge({}, await read([]), 100).state
  const pages = await read(
    [
      { id: 'run', source: 'cron', message_count: 7, last_active: 200, unread: true },
      { id: 'older', source: ' CRON ', resolved_id: 'tip', message_count: 2 },
      { id: 'chat', source: 'local', title: 'cron', message_count: 2, last_active: 200 },
    ],
    [
      { session_key: 'tip', status: 'working' },
      { session_key: 'pending', source: 'cron', status: 'starting' },
    ],
  )
  assert.deepEqual(merge(state, pages, 201).items.map((x) => [x.id, x.group]), [['chat', 'ready']])
})
test('delegated sessions stay off the list without hiding parent activity or user branches', async () => {
  const host = {
    agents: async () => ({ agents: [agent] }),
    listPersistedSessions: async () => ({ sessions: [
      { id: 'parent', message_count: 1 },
      { id: 'child', source: 'subagent', message_count: 2 },
      { id: 'internal', source: 'local', is_internal_child: true, message_count: 1 },
      { id: 'branch', source: 'local', parent_session_id: 'parent', message_count: 2 },
    ] }),
    requestProfile: async (_, method) => {
      if (method === 'subagent.roster') return { sessions: [{ session_id: 'parent', subagents: 1 }] }
      if (method === 'session.active_list') return { sessions: [
        { session_key: 'child', status: 'working' },
        { session_key: 'delegated', is_internal_child: true, status: 'working' },
      ] }
      return { profiles: [], sessions: [] }
    },
  }
  const { pages } = await collect(host, [], () => false)
  const { items } = merge({}, pages, 200)
  assert.deepEqual(items.map((x) => [x.id, x.group, x.children]), [
    ['parent', 'work', 1],
    ['branch', 'history', 0],
  ])
})
test('canonical registry identity excludes the resolved bot from the regular list', async () => {
  const a = { profile: 'x', connectionId: 'local', connectionKind: 'local' }
  const host = {
    agents: async () => ({ agents: [a] }),
    listPersistedSessions: async () => ({ sessions: [{ id: 'tip', message_count: 2 }] }),
    requestProfile: async (_, m) =>
      m === 'profiles.list'
        ? { profiles: [{ name: 'x', canonical_session: { id: 'root', resolved_id: 'tip' } }] }
        : { sessions: [] },
  }
  const { pages } = await collect(host, [], () => false)
  assert.equal(pages[0].rows.length, 1)
  assert.equal(pages[0].rows[0].bot, true)
})
