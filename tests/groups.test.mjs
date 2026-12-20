import test from 'node:test'
import assert from 'node:assert/strict'
import * as order from '../src/order.mjs'

const rows = ['local:a', 'remote:a', 'local:b', 'local:c'].map(key => ({ key }))

test('moving siblings does not move the folder past a loose chat', () => {
  const keys = rows.map(r => r.key)
  const folders = [{ name: 'Desktop', keys: ['local:a', 'local:b'] }]
  assert.deepEqual(order.moveWork(keys, 'local:a', 'local:b', true, folders),
    ['local:b', 'remote:a', 'local:a', 'local:c'])
  assert.equal(order.moveWork(keys, 'local:a', 'remote:a', false, folders), keys)
})

test('folders collect matching rows at their first slot, within the current status only', () => {
  const groups = [{ name: 'Desktop', keys: ['local:a', 'local:b', 'busy'] }]
  assert.ok(order.groupRows)
  const result = order.groupRows(rows, groups)
  assert.deepEqual(result.map(x => x.rows.map(r => r.key)), [['local:a','local:b'], ['remote:a'], ['local:c']])
  assert.equal(result[0].folder.name, 'Desktop')
  assert.equal(result[1].folder, undefined)
  assert.deepEqual(order.groupRows([{ key: 'busy' }], groups)[0].rows, [{ key: 'busy' }])
  assert.deepEqual(order.groupRows(rows, []).flatMap(x => x.rows), rows)
})

test('moving one chat preserves hidden members, removes empty folders and survives reload', () => {
  assert.ok(order.assignFolder)
  const folders = [{ name: 'Desktop', keys: ['local:a', 'busy'], closed: ['past'] }]
  const next = order.assignFolder(folders, 'local:a', 'Release')
  assert.deepEqual(next[0], { name: 'Desktop', keys: ['busy'], closed: ['past'] })
  assert.deepEqual(folders[0].keys, ['local:a', 'busy'])
  const reloaded = JSON.parse(JSON.stringify(next))
  assert.deepEqual(order.assignFolder(reloaded, 'local:a', null), [next[0]])
  assert.deepEqual(order.assignFolder(reloaded, 'local:a', 'Desktop')[0].keys, ['busy', 'local:a'])
})
