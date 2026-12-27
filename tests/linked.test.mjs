import assert from 'node:assert/strict'
import test from 'node:test'
import * as order from '../src/order.mjs'

const local = { connectionId: 'desk', profile: 'writer', targetProfile: 'main', installId: 'one' }
const remote = { connectionId: 'studio', profile: 'reader', targetProfile: 'default', installId: 'two' }
const parent = { key: 'p', agent: local, id: 'old', resolved_id: 'tip', title: 'Release' }
const child = { key: 'c', agent: remote, id: 'tip', _lineage_root_id: 'root' }
const other = { key: 'o', agent: local, id: 'root' }
const pair = { parent: { ...local, sessionId: 'tip' }, child: { ...remote, sessionId: 'root' } }
const rows = [child, other, parent]

test('links take precedence over manual groups without changing filtered rows or saved membership', () => {
  const folders = [{ name: 'Manual', keys: ['p', 'c', 'o'] }]
  assert.equal(typeof order.linkedWork, 'function')
  const linked = order.linkedWork(rows, [pair, pair])
  const blocks = order.groupRows(rows, folders, linked)
  assert.deepEqual(blocks.map(b => b.rows), [[parent, child], [other]])
  assert.equal(blocks[0].coordinator, parent)
  assert.equal(blocks[0].folder, undefined)
  assert.equal(blocks[1].folder, folders[0])
  const filtered = order.groupRows([child], [], linked)
  assert.deepEqual(filtered[0].rows, [child])
  assert.equal(filtered[0].coordinator, parent)
  assert.deepEqual(order.groupRows(rows, folders)[0].rows, rows)
  assert.deepEqual(folders[0].keys, ['p', 'c', 'o'])
})

test('only unambiguous stored rows with complete, matching routes can participate', () => {
  for (const invalid of [undefined, null, {}, { links: [pair] }, [null, {}, 1, pair.parent]])
    assert.equal(order.linkedWork(rows, invalid).size, 0)
  for (const field of Object.keys(pair.child)) {
    for (const value of [undefined, '', '  ', 1, 'different']) {
      const child = { ...pair.child, [field]: value }
      assert.equal(order.linkedWork(rows, [{ ...pair, child }]).size, 0)
    }
  }
  for (const invalid of [[parent], [parent, { ...child, pending: true }],
    [...rows, { key: 'conflict', agent: remote, id: 'root' }]])
    assert.equal(order.linkedWork(invalid, [pair]).size, 0)
  assert.equal(order.linkedWork(rows, [{ ...pair, child: { ...local, sessionId: 'old' } }]).size, 0)
  const second = { ...pair, parent: { ...local, sessionId: 'root' } }
  assert.equal(order.linkedWork(rows, [pair, second, pair]).size, 0)
})

test('a chat coordinating its own work is shown once, with its own children, regardless of link order', () => {
  const next = { parent: pair.child, child: { ...local, sessionId: 'root' } }
  for (const edges of [[pair, next], [next, pair]]) {
    const blocks = order.groupRows(rows, [], order.linkedWork(rows, edges))
    assert.deepEqual(blocks.map(b => b.rows), [[child, other], [parent]])
    assert.deepEqual(blocks.map(b => b.coordinator), [child, parent])
  }
})

test('equal titles and stored IDs on different profiles form separate groups', () => {
  const second = { ...local, profile: 'editor', targetProfile: 'edit' }
  const peer = { ...parent, key: 'q', agent: second }
  const next = { parent: { ...second, sessionId: 'old' }, child: { ...local, sessionId: 'root' } }
  const all = [...rows, peer]
  const linked = order.linkedWork(all, [pair, next])
  assert.deepEqual(order.groupRows(all, [], linked).map(b => b.rows), [[parent, child], [peer, other]])
})