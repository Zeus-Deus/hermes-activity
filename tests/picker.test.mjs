import test from 'node:test'
import assert from 'node:assert/strict'
import * as api from '../src/sources.mjs'

const local = { connectionId: 'local', connectionKind: 'local', profile: 'writer' }
const desk = { connectionId: 'desk', connectionKind: 'remote', connectionLabel: 'Desk', profile: 'default' }
const twin = { ...desk, profile: 'writer', targetProfile: 'secondary' }
const pages = (...agents) => agents.map((agent) => ({ agent }))

test('refresh completion order cannot move another device under the pointer', () => {
  const initial = [local, desk]
  const options = api.pickerChoices(initial, pages(desk, local, twin), '')
  assert.deepEqual(options.map((choice) => choice.agent), initial)
  assert.equal(options[0].available, true)
})

test('an offline, retargeted or missing agent cannot be replaced by a namesake', () => {
  for (const list of [pages(local), pages(local, { ...twin, targetProfile: 'other' }),
    [...pages(local), { agent: twin, offline: true }]]) {
    const options = api.pickerChoices([twin, local], list, 'writer')
    assert.equal(options[0].available, false)
    assert.equal(api.enterChoice(options), null)
  }
})

test('Enter requires a single matching machine; Shift+Enter uses the same decision', () => {
  const initial = [local, twin]
  const choices = (q) => api.pickerChoices(initial, pages(twin, local), q)
  assert.equal(api.enterChoice(choices('writer')), null)
  assert.equal(api.enterChoice(choices('writer desk')), twin)
  assert.equal(api.enterChoice(choices('writer This device')), local)
  assert.equal(api.enterChoice(choices('no matches')), null)
})

test('confirm an ordinary draft only when the exact machine and profile own an empty composer', () => {
  assert.equal(api.ownsDraft(local, local, null, null), true)
  assert.equal(api.ownsDraft(local, twin, null, null), false)
  assert.equal(api.ownsDraft(local, { ...local, profile: 'default' }, null, null), false)
  assert.equal(api.ownsDraft(local, null, null, null), false)
  assert.equal(api.ownsDraft(local, local, 'previous', null), false)
  assert.equal(api.ownsDraft(local, local, null, 'previous'), false)
})

test('agent choices keep a predictable order between opens, independent of gateway speed', () => {
  const expected = [local, desk, twin]
  assert.deepEqual(api.orderedAgents(pages(twin, local, desk)), expected)
  assert.deepEqual(api.orderedAgents(pages(desk, twin, local)), expected)
  assert.deepEqual(api.orderedAgents([...pages(local), { agent: desk, offline: true }]), [local])
})
