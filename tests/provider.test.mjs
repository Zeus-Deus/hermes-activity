import test from 'node:test'
import assert from 'node:assert/strict'
import * as sources from '../src/sources.mjs'

const agent = { connectionId: 'desk', connectionKind: 'remote', profile: 'art', targetProfile: 'studio' }
const row = { agent, id: 'a', resolved_id: 'tip', model: 'catalog/model-x' }
const info = { model: row.model, provider: 'relay', profile_name: 'studio', lazy: false }

test('provider comes from the hovered owner, never the first segment of the model ID', async () => {
  const host = { requestProfile: async (route, method, params) => {
    assert.deepEqual(route, {connectionId:'desk', profile:'art', targetProfile:'studio', mode:'remote'})
    assert.equal(method,'session.info')
    assert.deepEqual(params, {session_id:'tip', profile:'studio'})
    return {...info, system_prompt:'not display data'}
  } }
  assert.equal(await sources.hoverProvider(host,row),'relay')
})

test('missing or inconsistent session data cannot supply a provider', async () => {
  for (const mismatch of [{profile_name:'other'}, {model:'other'}, {lazy:true}, {provider:'custom'},
    {provider:'auto'}, {provider:'https://example.invalid'}, {provider:null}]) {
    assert.equal(await sources.hoverProvider({requestProfile:async()=>({...info,...mismatch})},row),'')
  }
  assert.equal(await sources.hoverProvider({requestProfile:async()=>{throw Error('not found')}},row),'')
})

test('pending and offline rows never trigger a lookup', async () => {
  let calls=0
  const host={requestProfile:async()=>{calls++;return info}}
  for (const flags of [{offline:true},{pending:true}]) assert.equal(await sources.hoverProvider(host,{...row,...flags}),'')
  assert.equal(calls,0)
})
