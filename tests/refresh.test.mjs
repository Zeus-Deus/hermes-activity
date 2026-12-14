import test from 'node:test'
import assert from 'node:assert/strict'
import { merge, act } from '../src/queue.mjs'
import { collect } from '../src/sources.mjs'
const a = { profile: 'writer', connectionId: 'west', connectionKind: 'remote' }
const row = { id: 'one', message_count: 3, unread: true, last_active: 100 }
const page = (rows) => [{ agent: a, rows }]
test('no successful refresh can be inferred from a failed live snapshot', () => {
  const s = merge({}, page([{ ...row, live: 'work' }]), 100)
  assert.equal(merge(s.state, page([{ ...row, unknown: true }]), 102).items[0].group, 'stale')
  assert.equal(merge(s.state, page([row]), 103).items[0].group, 'ready')
})
test('a missing bot roster retains an already tracked permanent chat as stale', async () => {
  const old = { agent: a, rows: [{ ...row, bot: true }] }
  const host = {
    agents: async () => ({ agents: [a] }),
    listPersistedSessions: async () => ({ sessions: [] }),
    requestProfile: async () => {
      throw Error()
    },
  }
  const result = await collect(host, [old], () => false)
  assert.equal(result.pages[0].rows[0]?.bot, true)
  assert.equal(result.pages[0].rows[0]?.offline, true)
})
test('a new message after read wakes the item, but a second click on an old receipt is ignored', () => {
  const { state, items } = merge({}, page([row]), 101)
  act(state, items[0], 'read')
  const update = merge(state, page([{ ...row, message_count: 4 }]), 103)
  assert.equal(update.items[0].fresh, true)
  assert.equal(act(state, items[0], 'settle'), false)
})
test('a live response must not be reduced to ready when its stored page has not caught up', async () => {
  const host = {
    agents: async () => ({ agents: [a] }),
    listPersistedSessions: async () => ({ sessions: [] }),
    requestProfile: async (r, m) =>
      m === 'session.active_list'
        ? { sessions: [{ session_key: 'late', status: 'working', title: 'Late chat' }] }
        : { sessions: [], profiles: [] },
  }
  const result = await collect(host, [], () => false)
  assert.equal(result.pages[0].rows[0]?.live, 'work')
})
