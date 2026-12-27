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

test('a linked row cannot be dragged, targeted or carried by its saved manual group', () => {
  const linked = new Set(['b', 'x'])
  const move = (source, target, position) => order.applyDrop(keys, groups, source, target, position, linked)
  assert.equal(move(b, B, 'inside'), null)
  assert.equal(move(loose, b, 'after'), null)
  assert.equal(move(a, b, 'before'), null)
  assert.equal(move({ key: 'x', folder: 'B' }, {}, 'after'), null)
  const moved = move(A, B, 'after')
  assert.deepEqual(moved.order, ['loose', 'y', 'b', 'x', 'a', 'end'])
  assert.equal(moved.folders, groups)
  const joined = move(loose, B, 'inside')
  assert.deepEqual(joined.order, ['a', 'y', 'b', 'x', 'loose', 'end'])
  assert.deepEqual(joined.folders[1].keys, ['x', 'y', 'loose'])
  assert.deepEqual(joined.folders[0], groups[0])
})

test('a pointer release over a linked group never falls through to a previous or nearby drop target', t => {
  globalThis.cancelAnimationFrame = () => {}
  t.after(() => { delete globalThis.cancelAnimationFrame })
  const commits = []
  const { events } = order.workDrag((...args) => commits.push(args))
  const list = { contains: () => true, getBoundingClientRect: () => ({ top: 0, bottom: 300 }) }
  let hit
  const section = { isConnected: true, contains: () => true, dataset: { lane: 'work' },
    ownerDocument: { elementFromPoint: () => hit }, closest: s => s === '[data-lane]' ? section : null }
  const item = (work, top) => ({
    isConnected: true, dataset: { work }, matches: s => s.includes('[data-work]'),
    closest(s) {
      if (s === '[data-lane]') return section
      if (s === '.ha-list') return list
      return this.matches(s) ? this : null
    },
    removeAttribute() {}, getBoundingClientRect: () => ({ top, height: 30 }),
  })
  const source = item('source', 10), target = item('target', 190)
  const linked = { ...item(undefined, 60), matches: s => s.includes('[data-linked-group]') }
  section.children = [source, linked, target]
  const button = { closest: () => source, setPointerCapture() {}, hasPointerCapture: () => false }
  function drag(over, release, y) {
    const e = { currentTarget: button, pointerId: 1, isPrimary: true, button: 0, clientX: 50, clientY: 10 }
    events.onPointerDown(e)
    hit = over
    events.onPointerMove({ ...e, clientY: y })
    hit = release
    events.onPointerUp({ ...e, clientY: release === linked ? 80 : y })
  }
  drag(target, linked, 215)
  drag(linked, linked, 80)
  drag(section, section, 59)
  assert.equal(commits.length, 0)
  drag(target, target, 215)
  assert.equal(commits.length, 1)
  assert.equal(commits[0][1].key, 'target')
  // Outside a linked group, release still honors the displayed drop line.
  drag(target, source, 215)
  assert.equal(commits.length, 2)
})

test('Alt+arrows skip read-only groups while keeping linked slots fixed', () => {
  const keys = ['a', 'parent', 'worker', 'b']
  const lane = { dataset: { lane: 'ready' } }
  const items = keys.map(work => ({
    dataset: { work }, closest: s => s === '[data-lane]' ? lane : null,
    matches: s => s.includes(work.length === 1 ? '[data-work]' : '[data-linked-group]'),
  }))
  items.forEach((item, i) => {
    item.nextElementSibling = items[i + 1]
    item.previousElementSibling = items[i - 1]
  })
  const commits = []
  const { events } = order.workDrag((from, to, position) => {
    commits.push(order.applyDrop(keys, [], from, to, position, new Set(['parent', 'worker'])).order)
  })
  for (const [i, key] of [[0, 'ArrowDown'], [3, 'ArrowUp'], [0, 'ArrowUp']]) {
    events.onKeyDown({ key, altKey: true, currentTarget: { closest: () => items[i] }, preventDefault() {}, stopPropagation() {} })
  }
  const swapped = ['b', 'parent', 'worker', 'a']
  assert.deepEqual(commits, [swapped, swapped])
})
