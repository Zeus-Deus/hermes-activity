import test from 'node:test'
import assert from 'node:assert/strict'
import { collect } from '../src/sources.mjs'
import { merge } from '../src/queue.mjs'

const routes = [
  { profile: 'default', connectionId: 'desk', connectionKind: 'remote' },
  { profile: 'studio', targetProfile: 'design', connectionId: 'desk', connectionKind: 'remote' },
  { profile: 'studio', connectionId: 'local', connectionKind: 'local' },
]
const ids = ['render', 'references', 'stream', 'confirm']
const stored = ids.map(id => ({ id, message_count: 5, last_active: 100 }))

// A shared dashboard socket serves its launch profile unless the RPC itself
// names the owner. The persisted page is already scoped by the REST request.
function shared() {
  let working = true
  const requests = []
  const host = {
    agents: async () => ({ agents: routes }),
    listPersistedSessions: async () => ({ sessions: stored }),
    requestProfile: async (route, method, params) => {
      if (method === 'profiles.list') return { profiles: [] }
      if (method === 'session.list') return { sessions: [] }
      requests.push([route.connectionId, route.targetProfile, method, params.profile])
      if (!working || route.connectionId !== 'desk' || params.profile !== 'design') return { sessions: [] }
      if (method === 'session.active_list') return { sessions: [
        { session_key: 'stream', status: 'working' },
        { session_key: 'confirm', status: 'waiting' },
      ] }
      if (method === 'subagent.roster') return { sessions: [
        { session_id: 'render', background: 1 },
        { session_id: 'references', subagents: 1 },
      ] }
      throw Error(method)
    },
  }
  return { scan: () => collect(host, [], () => false), requests, finish: () => { working = false } }
}

test('live RPCs carry the actual owner profile, including aliases on a secondary gateway', async () => {
  const { scan, requests } = shared()
  await scan()
  assert.equal(requests.length, 6)
  for (const [, target, method, actual] of requests) assert.equal(actual, target, method)
})

test('a ready row returns to Working only on its owner; completion still produces review rows', async () => {
  const { scan, finish } = shared()
  const state = {}
  merge(state, routes.map(agent => ({ agent, rows: stored.map(r => ({ ...r, message_count: 4 })) })), 99)
  merge(state, routes.map(agent => ({ agent, rows: stored })), 100)
  const { items } = merge(state, (await scan()).pages, 101)
  const onOwner = item => item.agent.targetProfile === 'design'
  assert.deepEqual(items.filter(onOwner).map(r => [r.id, r.group, r.background, r.children]), [
    ['render','work',1,0], ['references','work',0,1], ['stream','work',0,0], ['confirm','need',0,0],
  ])
  assert.ok(items.filter(r => !onOwner(r)).every(r => r.group === 'ready'))
  finish()
  assert.ok(merge(state, (await scan()).pages, 102).items.every(r => r.group === 'ready'))
})
