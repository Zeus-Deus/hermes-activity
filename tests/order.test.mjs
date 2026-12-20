import test from 'node:test'
import assert from 'node:assert/strict'
import * as order from '../src/order.mjs'

const work = (key, group = 'work') => ({ key, group })
const rows = (...keys) => keys.map(k => work(k))

test('new replies lead Ready without disturbing manual order, even after a restart', () => {
  const ready = key => work(key, 'ready')
  const saved = JSON.parse(JSON.stringify(['b', 'a', 'offline', 'settled', 'resumed']))
  const items = [ready('new'), ready('a'), ready('b'), work('offline', 'stale'),
    work('settled', 'past'), work('resumed')]
  const next = order.alignWork(saved, items, 'ready')
  assert.deepEqual(next, ['new','b','a','offline'])
  assert.deepEqual(order.alignWork(next, [ready('a'), ready('offline'), ready('new'), ready('b')], 'ready'), next)
  assert.deepEqual(order.alignWork([], items), ['resumed'])
})

test('updates, background work and a new arrival do not displace a worker', () => {
  const initial = order.alignWork([], rows('a', 'b'))
  const refresh = [{...work('b'), background: 1}, work('c'), work('a')]
  assert.deepEqual(order.alignWork(initial, refresh), ['a','b','c'])
  assert.deepEqual(order.alignWork(initial, [work('a', 'ready'), work('b')]), ['b'])
})

test('manual moves survive refresh, transient unavailability and reload', () => {
  let value = order.moveWork(['a','b','c'], 'c', 'a', false)
  assert.deepEqual(value, ['c','a','b'])
  value = order.alignWork(JSON.parse(JSON.stringify(value)), [work('a'), work('b'), work('c','stale')])
  assert.deepEqual(order.alignWork(value, rows('a','c','b')), ['c','a','b'])
  assert.deepEqual(order.moveWork(value, 'c','b',true), ['a','b','c'])
})

test('never move a different row or resurrect one when a drop target vanishes', () => {
  const list = ['a','b','c']
  assert.equal(order.moveWork(list, 'gone', 'b', true), list)
  assert.equal(order.moveWork(list, 'a', 'gone', false), list)
  assert.equal(order.moveWork(list, 'b', 'b', false), list)
  assert.deepEqual(order.moveWork(list, 'a','c',true), ['b','c','a'])
  assert.deepEqual(list,['a','b','c'])
})
