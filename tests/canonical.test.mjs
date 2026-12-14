import test from 'node:test'
import assert from 'node:assert/strict'
import { collect, openBot } from '../src/sources.mjs'
const agent = { profile: 'writer', targetProfile: 'main', connectionId: 'west', connectionKind: 'remote' }
const expected = { id: 'root', resolved_id: 'tip', message_count: 9, title: 'Bot Chat' }
function fixture(rows) {
  const opens = []
  return {
    opens,
    agents: async () => ({ agents: [agent] }),
    listPersistedSessions: async () => ({ sessions: [] }),
    requestProfile: async (route, method, args) => {
      assert.equal(route.connectionId, 'west')
      if (method === 'profiles.list') return { profiles: [{ name: 'main' }] }
      if (method === 'session.list') {
        assert.equal(args.profile, 'main')
        assert.equal(args.title, 'Bot Chat')
        assert.equal(args.include_hidden, true)
        return { sessions: rows }
      }
      return { sessions: [] }
    },
    openSession: (id) => opens.push(id),
  }
}
test('exact profile registry query works even if the rich roster lacks the bot', async () => {
  const host = fixture([expected])
  await openBot(host, agent)
  assert.deepEqual(host.opens, ['tip'])
  const { pages } = await collect(host, [], () => false)
  assert.equal(pages[0].rows[0].bot, true)
})
test('missing, ambiguous or stale bot identity never falls back to an ordinary chat', async () => {
  for (const rows of [[], [{ ...expected, title: 'Other' }], [expected, { ...expected, id: 'two' }]]) {
    const host = fixture(rows)
    await assert.rejects(openBot(host, agent))
    assert.equal(host.opens.length, 0)
  }
  await assert.rejects(openBot(fixture([expected]), agent, 'old'))
})
