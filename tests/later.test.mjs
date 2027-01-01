import assert from 'node:assert/strict'
import test from 'node:test'
import { laterChoices, toFields, fromFields, applyLater, endedLater, laterTurn, wakeOrder, wakeLabel } from '../src/later.mjs'

process.env.TZ = 'Europe/Brussels' // a zone with daylight saving time
const at = (...parts) => new Date(...parts).getTime() / 1000
const now = at(2027, 0, 1, 16, 0) // a Friday
const rev = (count, id = 'a') => JSON.stringify([id, count])
const row = (key, extra = {}) => ({ key, rev: rev(3), group: 'ready', at: now - 60, ...extra })
const saved = (until = now + 99) => ({ rev: rev(3), at: now - 60, until })

test('choices use local calendar times and leave out an evening that has passed', () => {
  const until = Object.fromEntries(laterChoices(now).map((c) => [c.id, c.until]))
  assert.deepEqual(until, { evening: at(2027, 0, 1, 18), hours: now + 10800, tomorrow: at(2027, 0, 2, 9), week: at(2027, 0, 4, 9) })
  // Always soonest first: late afternoon puts this evening before three hours.
  assert.deepEqual(laterChoices(now).map((c) => c.id), ['evening', 'hours', 'tomorrow', 'week'])
  assert.equal(laterChoices(at(2027, 0, 1, 9))[0].id, 'hours')
  assert.ok(!laterChoices(at(2027, 0, 1, 19)).some((c) => c.id === 'evening'))
  // On a Monday, next week is seven days away. On a Sunday it would repeat tomorrow.
  assert.equal(laterChoices(at(2027, 0, 4, 8)).find((c) => c.id === 'week').until, at(2027, 0, 11, 9))
  assert.ok(!laterChoices(at(2027, 0, 3, 8)).some((c) => c.id === 'week'))
})

test('a custom time survives the date and time fields, and one that does not exist is refused', () => {
  const picked = at(2027, 1, 9, 14, 5)
  assert.deepEqual(toFields(picked), { date: '2027-02-09', time: '14:05' })
  assert.equal(fromFields('2027-02-09', '14:05'), picked)
  // 28 March 2027 skips from 02:00 to 03:00.
  for (const [date, time] of [['', '14:05'], ['2027-02-09', ''], ['2027-02-31', '09:00'], ['2027-03-28', '02:30']])
    assert.equal(fromFields(date, time), null)
  assert.equal(fromFields('2027-03-28', '03:30'), at(2027, 2, 28, 3, 30))
})

test('an hour that occurs twice means the occurrence still to come', () => {
  // 31 October 2027 goes back from 03:00 to 02:00.
  const first = at(2027, 9, 31, 2, 30)
  assert.equal(fromFields('2027-10-31', '02:30', first - 9), first)
  assert.equal(fromFields('2027-10-31', '02:30', first + 900), first + 3600)
  assert.ok(fromFields('2027-10-31', '02:30', first + 9000) < first + 9000)
  assert.equal(fromFields('2027-10-30', '02:30', first), at(2027, 9, 30, 2, 30))
})

test('turns are ordered by time, then by messages in the same session', () => {
  const turn = (at, ...args) => ({ at, rev: rev(...args) })
  assert.ok(laterTurn(turn(2, 1), turn(1, 9)))
  assert.ok(laterTurn(turn(1, 5), turn(1, 3)))
  assert.ok(!laterTurn(turn(1, 3), turn(1, 3)))
  assert.ok(!laterTurn(turn(1, 9, 'b'), turn(1, 3)))
})

test('a chat waits in Later, then returns to Ready marked as back', () => {
  const rows = (time) => { const list = [row('a'), row('b'), row('c')]; applyLater(list, { a: saved(now + 10), b: saved() }, time); return list }
  assert.deepEqual(rows(now).map((r) => [r.group, r.was]), [['later', 'ready'], ['later', 'ready'], ['ready', undefined]])
  assert.deepEqual(rows(now + 10).map((r) => [r.group, !!r.back]), [['ready', true], ['later', false], ['ready', false]])
})

test('a new turn, live work or a confirmed bot always wins over Later', () => {
  for (const change of [{ rev: rev(5), at: now }, { rev: rev(5) }, { group: 'need' }, { group: 'work' }, { bot: true }]) {
    const r = row('a', change)
    applyLater([r], { a: saved() }, now)
    assert.equal(r.group, change.group || 'ready')
    assert.deepEqual(endedLater({ a: saved() }, [r], now), ['a'])
  }
})

test('an offline, unknown or missing chat, or an older look at it, ends nothing', () => {
  const ended = (...rows) => endedLater({ a: saved() }, rows, now)
  assert.deepEqual(ended(row('a', { group: 'stale', offline: true })), [])
  assert.deepEqual(ended(row('a', { group: 'stale' })), [])
  assert.deepEqual(ended(), [])
  assert.deepEqual(ended(row('a', { group: 'later' })), [])
  assert.deepEqual(ended(row('a', { rev: rev(1), at: now - 999 })), [])
  assert.deepEqual(ended(row('a', { rev: rev(1) })), [])
  // Another window may not know yet that the chat was added or settled here.
  for (const group of ['history', 'past']) assert.deepEqual(ended(row('a', { group })), [])
  // A limited list can leave out a chat that is due, so keep its record a while.
  assert.deepEqual(endedLater({ a: saved(now - 1) }, [], now), [])
  const old = { a: saved(now - 8 * 86400) }
  assert.deepEqual(endedLater(old, [], now), ['a'])
  assert.deepEqual(endedLater(old, [row('a', { group: 'past' })], now), ['a'])
  // Still waiting for the user, so it stays marked as back.
  for (const group of ['ready', 'stale']) assert.deepEqual(endedLater(old, [row('a', { group })], now), [])
})

test('Later lists the soonest first and names the day', () => {
  const rows = [row('week', { until: now + 9e5 }), row('soon', { until: now + 9 })]
  assert.deepEqual(rows.sort(wakeOrder).map((r) => r.key), ['soon', 'week'])
  const label = (until, full) => wakeLabel(until, now, 'en-GB', full)
  assert.equal(label(at(2027, 0, 1, 18)), '18:00')
  assert.equal(label(at(2027, 0, 2, 9)), 'Tomorrow')
  assert.equal(label(at(2027, 0, 2, 14, 30), true), 'tomorrow 14:30')
  assert.equal(wakeLabel(at(2027, 0, 2, 9), now, 'fr-BE'), 'Demain')
  assert.equal(label(at(2027, 0, 4, 9)), 'Mon')
  assert.equal(label(at(2027, 0, 12, 9)), '12 Jan')
})
