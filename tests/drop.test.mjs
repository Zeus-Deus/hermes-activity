import test from 'node:test'
import assert from 'node:assert/strict'
import * as order from '../src/order.mjs'

const keys = ['a', 'loose', 'b', 'x', 'y', 'end']
const groups = [
  { name: 'A', keys: ['a', 'b', 'other-status'], closed: ['work'], glyph: 'Star' },
  { name: 'B', keys: ['x', 'y'], closed: ['ready'] },
]
const a = { key: 'a', folder: 'A' }, b = { key: 'b', folder: 'A' }
const loose = { key: 'loose' }, A = { folder: 'A' }, B = { folder: 'B' }
function drop(source, target, position, list = keys, folders = groups) {
  assert.equal(typeof order.applyDrop, 'function')
  return order.applyDrop(list, folders, source, target, position)
}

test('drag a whole group over a loose chat or a folded group, preserving member order and metadata', () => {
  const moved = drop(A, loose, 'after')
  assert.deepEqual(moved.order, ['loose','a','b','x','y','end'])
  assert.equal(moved.folders, groups)
  assert.deepEqual(drop(A, B, 'after').order, ['loose','x','y','a','b','end'])
  assert.deepEqual(drop(B, A, 'before').order, ['x','y','a','b','loose','end'])
  assert.equal(drop(A, B, 'inside'), null)
})

test('drop a loose row on a header or between members without shifting its destination group', () => {
  const next = drop(loose, B, 'inside')
  assert.deepEqual(next.order, ['a','b','x','y','loose','end'])
  assert.deepEqual(next.folders[1].keys, ['x','y','loose'])
  assert.deepEqual(next.folders[1].closed, ['ready'])
  assert.deepEqual(drop(loose, b, 'before').order, ['a','loose','b','x','y','end'])
  assert.deepEqual(groups[1].keys, ['x','y'])
})

test('pull a chat out anywhere, including before or after its own group with no loose rows', () => {
  assert.deepEqual(drop(a, A, 'after', ['a','b']).order, ['b','a'])
  assert.deepEqual(drop(b, A, 'before', ['a','b']).order, ['b','a'])
  const next = drop(a, loose, 'after')
  assert.deepEqual(next.order, ['b','loose','a','x','y','end'])
  assert.deepEqual(next.folders[0], { ...groups[0], keys: ['b','other-status'] })
  assert.deepEqual(drop(b, {}, 'after').order, ['a','loose','x','y','end','b'])
})

test('transfer between groups, prune only empty groups, never act on stale sources or targets', () => {
  const moved = drop(a, { key: 'x', folder: 'B' }, 'after')
  assert.deepEqual(moved.order, ['b','loose','x','a','y','end'])
  assert.deepEqual(moved.folders[1].keys, ['x','y','a'])
  const single = [{ name: 'A', keys: ['a'] }, groups[1]]
  assert.deepEqual(drop(a, B, 'inside', keys, single).folders.map(f => f.name), ['B'])
  assert.equal(drop(a, B, 'inside', ['x']), null)
  assert.equal(drop(a, B, 'inside', ['a','b']), null)
  assert.equal(drop(a, { key: 'gone' }, 'after'), null)
  assert.equal(drop(a, { key: 'x' }, 'after'), null)
  assert.equal(drop({ key: 'a', folder: 'B' }, loose, 'before'), null)
})
