import assert from 'node:assert/strict'
import test from 'node:test'
import { applyBots, botKey, botSummary, reopen } from '../src/bots.mjs'

const now = 1e9, day = 86400
const bot = (key, extra) => ({ key, id: key, source: key, bot: true, rev: 'r1', group: 'ready', at: now - 60, ...extra })
const shown = (rows, opened = {}) => applyBots(rows, Object.fromEntries(Object.entries(opened).map(([k, at]) => [botKey(k, k), at])), ['a', 'b', 'c', 'd', 'e'], now).map((r) => r.key)

test('a bot shows while live or unread, and three days after its last activity', () => {
  const chat = { key: 'chat', group: 'ready', at: now }
  assert.deepEqual(shown([
    bot('a', { at: now - 2 * day }), bot('b', { at: now - 4 * day }), bot('c', { fresh: true, at: now - 9 * day }),
    bot('d', { group: 'work', at: 0 }), bot('e', { group: 'need', at: 0 }), chat,
  ]), ['e', 'd', 'c', 'a'])
  assert.deepEqual(chat, { key: 'chat', group: 'ready', at: now })
})

test('a quiet bot goes to Settled in view only, keeping its real status for receipts', () => {
  const quiet = bot('a', { at: now - 9 * day })
  assert.deepEqual(shown([quiet]), [])
  assert.deepEqual([quiet.group, quiet.was], ['past', 'ready'])
  const older = bot('a', { group: 'history', at: now - 9 * day })
  assert.deepEqual(shown([older]), [])
  assert.equal(older.group, 'history')
})

test('a settled bot stays away until its next turn; reopening brings a quiet one back', () => {
  assert.deepEqual(shown([bot('a', { group: 'past' })], { a: now }), [])
  assert.deepEqual(shown([bot('a', { fresh: true })]), ['a'])
  assert.deepEqual(shown([bot('a', { at: now - 30 * day })], { a: now - 60 }), ['a'])
})

test('an unavailable bot keeps saying so instead of looking finished', () => {
  for (const extra of [{ last: 'work' }, { last: 'need' }, { last: 'ready', fresh: true }]) {
    const lost = bot('a', { group: 'stale', at: now - 9 * day, ...extra })
    assert.deepEqual(shown([lost]), ['a'])
    assert.equal(lost.group, 'stale')
  }
})

test('busy bots keep the agents order, quiet ones the latest first', () => {
  const rows = [bot('b', { group: 'work', at: now }), bot('a', { group: 'work', at: 0 }), bot('c', { at: now - 90 }), bot('d')]
  assert.deepEqual(shown(rows), ['a', 'b', 'd', 'c'])
})

test('the folded button pictures exactly the bots it counts', () => {
  const work = (k) => bot(k, { group: 'work' }), fresh = (k) => bot(k, { fresh: true })
  const sum = (...rows) => { const r = botSummary(rows); return [r.text, r.bots.map((b) => b.key)] }
  assert.deepEqual(sum(work('a'), bot('b')), ['1 working', ['a']])
  assert.deepEqual(sum(fresh('c'), work('a'), work('b')), ['2 working · 1 new', ['a', 'b', 'c']])
  assert.deepEqual(sum(bot('e', { group: 'need' }), work('a'), fresh('c')), ['1 needs you', ['e']])
  assert.deepEqual(sum(bot('a')), ['', []])
})

test('a reopening belongs to one conversation and is forgotten after three days', () => {
  const quiet = (id) => ({ ...bot('a', { at: now - 9 * day }), id })
  const opened = reopen({ old: now - 4 * day }, botKey('a', 'first'), now)
  assert.deepEqual(Object.keys(opened), [botKey('a', 'first')])
  assert.equal(applyBots([quiet('first')], opened, [], now).length, 1)
  assert.equal(applyBots([quiet('second')], opened, [], now).length, 0)
  assert.equal(applyBots([quiet('first')], opened, [], now + 3 * day).length, 0)
})

test('an unread reply from before Activity stays until it is read or settled', () => {
  const old = (extra) => bot('a', { group: 'history', at: now - 9 * day, ...extra })
  const row = old({ fresh: true })
  assert.equal(applyBots([row], {}, [], now).length, 1)
  assert.deepEqual([row.group, row.was], ['ready', 'history'])
  assert.equal(applyBots([old({ fresh: false })], {}, [], now).length, 0)
  assert.equal(applyBots([old({ fresh: true, group: 'past' })], {}, [], now).length, 0)
})
