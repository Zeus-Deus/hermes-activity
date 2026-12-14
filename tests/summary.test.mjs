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
