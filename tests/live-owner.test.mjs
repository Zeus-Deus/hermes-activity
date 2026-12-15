import assert from 'node:assert/strict'
import test from 'node:test'
import { collect } from '../src/sources.mjs'
import { merge } from '../src/queue.mjs'

const agents = ['main', 'editor', 'writer', 'finance', 'research'].map((profile) => ({
  profile, connectionId: 'west', connectionKind: 'remote',
}))
const live = { session_key: 'shared', status: 'working', title: 'Review notes' }
const stored = { id: 'shared', title: 'Review notes', message_count: 2 }

async function scan(sessions, active = [live], fleet = agents, focus = null) {
  const host = {
    state: {
      focusedSessionOwner: { get: () => focus },
      focusedStoredSessionId: { get: () => focus?.storedId },
    },
    agents: async () => ({ agents: fleet }),
    listPersistedSessions: async (route) => ({ sessions: sessions(route) }),
    requestProfile: async (_, method) => {
      if (method === 'session.active_list') return { sessions: active }
      return { profiles: [], sessions: [] }
    },
  }
  const { pages } = await collect(host, [], () => false)
  return merge({}, pages, 200).items
}

test('one gateway-wide runtime creates just one working row on its actual profile', async () => {
  const items = await scan((route) => route.profile === 'main' ? [stored] : [])
  assert.deepEqual(items.map((r) => [r.agent.profile, r.group, !!r.pending]), [['main', 'work', false]])
})

test('a shared live response before the first stored message does not invent an owner', async () => {
  assert.deepEqual(await scan(() => []), [])
})

test('a known focused owner can show a pending turn while its profile store catches up', async () => {
  const owner = { connectionId: 'west', profile: 'research', storedId: live.session_key }
  const items = await scan(() => [], [live], agents, owner)
  assert.deepEqual(items.map((r) => [r.agent.profile, r.pending]), [['research', true]])
  const wrongKey = await scan(() => [], [live], agents, { ...owner, storedId: 'other' })
  assert.equal(wrongKey.length, 0)
})

test('neither a matching title nor a matching key on another connection collapses real chats', async () => {
  const fleet = [...agents, { ...agents[0], connectionId: 'east' }]
  const items = await scan(({ profile }) => profile === 'main' ? [stored] : [], [live], fleet)
  assert.deepEqual(items.map((r) => r.agent.connectionId).sort(), ['east', 'west'])
})

test('the correct compressed chat keeps its waiting state without any placeholder copies', async () => {
  const items = await scan(({ profile }) => profile === 'writer'
    ? [{ ...stored, id: 'root', resolved_id: 'shared' }] : [], [{ ...live, status: 'waiting' }])
  assert.deepEqual(items.map((r) => [r.agent.profile, r.id, r.group]), [['writer', 'root', 'need']])
})
