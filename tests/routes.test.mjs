import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
const api = existsSync(new URL('../src/sources.mjs', import.meta.url))
  ? await import('../src/sources.mjs')
  : {}
const agent = { profile: 'writer', targetProfile: 'main', connectionId: 'west', connectionKind: 'remote' }
const route = { profile: 'writer', targetProfile: 'main', connectionId: 'west', mode: 'remote' }
const host = {
  agents: async () => ({ agents: [agent, { ...agent, connectionId: 'east' }], sources: [] }),
  listPersistedSessions: async (r) => {
    if (r.connectionId === 'east') throw Error('offline')
    return {
      sessions: [
        { id: 'one', message_count: 3 },
        { id: 'two', message_count: 5 },
        { id: 'three', message_count: 1 },
        { id: 'four', message_count: 3, project_id: 'x' },
      ],
    }
  },
  requestProfile: async (r, method) => {
    assert.deepEqual(r, route)
    if (method === 'session.active_list')
      return {
        sessions: [
          { id: 'runtime', session_key: 'one', status: 'working' },
          { id: 'other', session_key: 'two', status: 'waiting' },
        ],
      }
    if (method === 'profiles.list')
      return {
        profiles: [
          { name: 'main', canonical_session: { id: 'registry', resolved_id: 'tip', message_count: 1 } },
        ],
      }
    if (method === 'projects.list') return { projects: [{ id: 'x', name: 'Tools' }] }
    if (method === 'subagent.roster')
      return { sessions: [{ session_id: 'three', subagents: 2, background: 0 }] }
    throw Error(method)
  },
}
test('partial source failure preserves working and waiting by stored id, roster counts, project and canonical bot', async () => {
  assert.ok(api.collect)
  const { pages } = await api.collect(host, [], () => false)
  const p = pages.find((p) => p.agent.connectionId === 'west')
  assert.ok(pages.find((p) => p.agent.connectionId === 'east').offline)
  const rows = Object.fromEntries(p.rows.map((r) => [r.id, r]))
  assert.equal(rows.one.live, 'work')
  assert.equal(rows.two.live, 'need')
  assert.equal(rows.three.children, 2)
  assert.equal(rows.four.project, 'Tools')
  assert.equal(rows.registry.bot, true)
})
test('bot path only reopens the registry tip; no fallback to a new conversation', async () => {
  assert.ok(api.openBot)
  const opens = []
  const h = { ...host, openSession: (...a) => opens.push(a), newChat: () => assert.fail() }
  await api.openBot(h, agent)
  await api.openBot(h, agent)
  assert.deepEqual(
    opens.map((x) => x[0]),
    ['tip', 'tip'],
  )
  assert.deepEqual(opens[0][1].route, route)
  assert.equal(opens[0][1].workspaceMode, 'bots')
  assert.equal(opens[0][1].workspaceOwnerKey, 'bot:west::writer')
  await assert.rejects(api.openBot({ ...h, requestProfile: async () => ({ profiles: [] }) }, agent))
  assert.equal(opens.length, 2)
})
test('disconnected pages keep the verified installation identity for shared work order', async () => {
  const source = {profile:'default',connectionId:'test',connectionKind:'remote'}
  const previous = [{agent:{...source,installId:'a'.repeat(32)},rows:[{id:'one'}]}]
  const result = await api.collect({agents:async()=>({agents:[{...source,reachable:false}]})},previous,()=>false)
  assert.equal(result.pages[0].agent.installId,previous[0].agent.installId)
})
