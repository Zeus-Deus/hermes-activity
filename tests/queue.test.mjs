import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
const q = existsSync(new URL('../src/queue.mjs', import.meta.url)) ? await import('../src/queue.mjs') : {}
const now = 900000
const agent = { connectionId: 'west', profile: 'writer', targetProfile: 'writer', connectionKind: 'local' }
const sample = (id, fields = {}) => ({
  id: String(id),
  message_count: 2,
  last_active: now - 10,
  started_at: 1,
  ...fields,
})
const page = (rows, owner = agent) => ({ agent: owner, rows })
function scan(state, ...pages) {
  assert.equal(typeof q.merge, 'function', 'the queue reducer must exist')
  return q.merge(state, pages, now)
}
test('500 old chats stay searchable, recent unread cap is global; activity heuristics are not live status', () => {
  const history = Array.from({ length: 500 }, (_, i) =>
    sample(i, { is_active: true, unread: true, last_active: 1 }),
  )
  const recent = Array.from({ length: 12 }, (_, i) =>
    sample(i + 501, { unread: true, last_active: now - i }),
  )
  const other = { ...agent, connectionId: 'east' }
  const s = scan(
    {},
    page(history),
    page([...recent, sample('need', { live: 'need' }), sample('live', { live: 'work' })], other),
  )
  assert.equal(s.items.filter((x) => x.group === 'history').length, 507)
  assert.deepEqual(
    s.items.filter((x) => x.group === 'ready').map((x) => x.id),
    ['501', '502', '503', '504', '505'],
  )
  assert.equal(s.items.filter((x) => x.group === 'work' || x.group === 'need').length, 2)
})
test('opening, settling, restart, new work, completion and restoring are distinct', () => {
  const a = sample('same', { unread: true }),
    b = { ...agent, connectionId: 'east' }
  const s = scan({}, page([a]), page([a], b))
  const row = s.items[0]
  q.act(s.state, row, 'read')
  let x = scan(s.state, page([a]), page([a], b))
  assert.equal(x.items[0].group, 'ready')
  assert.equal(x.items[0].fresh, false)
  q.act(s.state, row, 'settle')
  x = scan(JSON.parse(JSON.stringify(s.state)), page([a]), page([a], b))
  assert.deepEqual(
    x.items.map((y) => y.group),
    ['past', 'ready'],
  )
  q.act(x.state, x.items[0], 'restore')
  assert.equal(scan(x.state, page([a])).items[0].group, 'ready')
  q.act(x.state, x.items[0], 'settle')
  const y = scan(x.state, page([{ ...a, live: 'work' }]))
  assert.equal(y.items[0].group, 'work')
  assert.equal(scan(y.state, page([{ ...a, message_count: 4 }])).items[0].group, 'ready')
})
test('later messages in untracked and compressed chats revive the same work; a rename does not', () => {
  const s = scan({}, page([sample('old')]))
  assert.equal(scan(s.state, page([sample('old', { title: 'Renamed' })])).items[0].group, 'history')
  let x = scan(s.state, page([sample('old', { message_count: 4 })]))
  assert.equal(x.items[0].group, 'ready')
  q.act(x.state, x.items[0], 'settle')
  x = scan(x.state, page([sample('new', { _lineage_root_id: 'old', message_count: 1 })]))
  assert.equal(x.items[0].group, 'ready')
})
test('an offline snapshot, a stale click and a read marker cannot lose work', () => {
  const s = scan({}, page([sample('a', { live: 'work' })]))
  scan(s.state)
  const x = scan(s.state, page([sample('a', { message_count: 3 })]))
  assert.equal(x.items[0].group, 'ready')
  q.act(x.state, s.items[0], 'settle')
  assert.equal(
    scan(x.state, page([sample('a', { message_count: 3, unread: false })])).items[0].group,
    'ready',
  )
})
test('never serialize chat text or client routing details in the ledger', () => {
  const s = scan(
    {},
    page([sample('abc', { preview: 'sensitive', title: 'sensitive', cwd: 'sensitive', unread: true })]),
  )
  assert.doesNotMatch(JSON.stringify(s.state), /sensitive/)
})

test('an action from before work started cannot settle its result, even on the same message count', () => {
  const agent = { connectionId: 'a', profile: 'b' }
  const look = (state, live) => q.merge(state, [{ agent, rows: [{ id: 'x', message_count: 3, last_active: 9, live }] }], 10).items[0]
  const state = { started: true, sources: { [q.sourceKey(agent)]: 1 } }
  const before = { ...look(state) }
  look(state, 'work')
  look(state, 'need') // still the same work
  const after = look(state)
  assert.deepEqual([before.group, after.group, before.rev === after.rev, after.runs], ['ready', 'ready', true, 1])
  assert.equal(q.act(state, before, 'settle'), false)
  assert.equal(q.act(state, before, 'read'), false)
  assert.equal(q.act(state, after, 'settle'), true)
})
