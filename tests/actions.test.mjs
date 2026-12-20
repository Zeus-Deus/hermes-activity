import test from 'node:test'
import assert from 'node:assert/strict'
import * as actions from '../src/sources.mjs'

const agent = { profile: 'alias', targetProfile: 'owner', connectionId: 'other', connectionKind: 'remote' }
const row = { agent, id: 'old', resolved_id: 'tip', _lineage_root_id: 'root', key: 'other:root', title: 'Before' }

test('rename targets the owning profile and resolved tip, not the current chat', async () => {
  const calls = []
  const host = {
    state: { focusedSessionOwner: { get: () => agent }, focusedStoredSessionId: { get: () => 'tip' } },
    openSession: async (...args) => calls.push(args),
    requestProfile: async (...args) => { calls.push(args); return { title: 'After' } },
  }
  assert.ok(actions.renameChat)
  await actions.renameChat(host, row, [row], ' After ')
  assert.deepEqual(calls[0].slice(0, 3), [
    { connectionId: 'other', profile: 'alias', targetProfile: 'owner', mode: 'remote' },
    'session.title', { profile: 'owner', session_id: 'tip', title: 'After' },
  ])
  for (const change of [{ offline: true }, { bot: true }, { pending: true }, { title: 'Changed' },
    { resolved_id: 'replaced' }, { key: 'alt' }]) {
    await assert.rejects(actions.renameChat(host, row, [{ ...row, ...change }], 'After'))
  }
  await assert.rejects(actions.renameChat(host, row, [row], ' '))
  assert.equal(calls.length, 1)
  host.state.focusedSessionOwner.get = () => ({ ...agent, connectionId: 'wrong' })
  await assert.rejects(actions.renameChat(host, row, [row], 'After'))
  assert.equal(calls[1][0], 'tip')
  assert.deepEqual(calls[1][1].route, calls[0][0])
  assert.equal(calls.length, 2)
})

test('native pins are durable and refused when any session alias collides', () => {
  assert.ok(actions.pinTarget)
  assert.equal(actions.pinTarget(row, [row]), 'root')
  for (const id of ['old', 'root', 'tip']) {
    assert.equal(actions.pinTarget(row, [row, { id, key: 'another' }]), null)
  }
  assert.equal(actions.pinTarget(row, []), null)
})
