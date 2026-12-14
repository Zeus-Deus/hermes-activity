import test from 'node:test'
import assert from 'node:assert/strict'
import { merge, act } from '../src/queue.mjs'
const a = { profile: 'writer', connectionId: 'west', connectionKind: 'remote' }
const row = { id: 'one', message_count: 3, unread: true, last_active: 100 }
const page = (rows) => [{ agent: a, rows }]
test('filtering by a duplicate durable ID never borrows a different agent’s approval', () => {
  const s = merge(
    {},
    [...page([{ ...row, live: 'need' }]), { agent: { ...a, profile: 'editor' }, rows: [row] }],
    103,
  )
  assert.deepEqual(
    s.items.map((x) => x.group),
    ['need', 'ready'],
  )
  assert.equal(act(s.state, s.items[0], 'settle'), false)
})
test('first snapshot after reconnect does not reimport hundreds of old messages', () => {
  const s = merge({}, page([row]), 103)
  const other = { ...a, connectionId: 'east' }
  const after = merge(s.state, [{ agent: other, rows: [row] }], 105)
  assert.equal(after.items[0].group, 'history')
})
test('retired chats do not leave unbounded private IDs behind', () => {
  const s = merge({}, page([row]), 103)
  merge(s.state, page([]), 200)
  assert.equal(Object.keys(s.state.entries).length, 0)
})
test('a partial listing cannot erase existing settlement', () => {
  const s = merge({}, page([row]), 103)
  act(s.state, s.items[0], 'settle')
  merge(s.state, [{ agent: a, rows: [], limited: true }], 200)
  assert.equal(merge(s.state, page([row]), 210).items[0].group, 'past')
})
test('an acknowledged turn does not light up on a delayed final history snapshot', () => {
  const s = merge({}, page([{ ...row, live: 'work' }]), 103)
  const x = merge(s.state, page([row]), 105)
  act(s.state, x.items[0], 'settle')
  assert.equal(merge(s.state, page([row]), 110).items[0].group, 'past')
})
