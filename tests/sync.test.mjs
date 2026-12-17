import test from 'node:test'
import assert from 'node:assert/strict'
import { createSync, reviewKeys, applyReview, syncOrder } from '../src/sync.mjs'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const hub = { connectionId: 'desk', profile: 'default', connectionKind: 'remote' }
const agent = { ...hub, installId: '1'.repeat(32) }
const item = { agent, id: 'one', key: 'local-row', rev: '["one",5]', group: 'ready' }
const key = 'f'.repeat(64)
const storage = () => {
  const map = new Map()
  return { get: k => structuredClone(map.get(k)), set: (k,v) => map.set(k,structuredClone(v)) }
}
function lab(t) {
  const dir = mkdtempSync(join(tmpdir(), 'activity-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  return async (route, method, params) => {
    assert.equal(method,'plugin.hermes-activity.sync')
    const result = spawnSync('python3',['-B','-c',`from __init__ import sync;import sys,json,pathlib;print(json.dumps(sync(pathlib.Path(sys.argv[1]),json.load(sys.stdin))))`,join(dir,'sync.db')],{input:JSON.stringify(params),encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
    return JSON.parse(result.stdout)
  }
}
const start = (rpc,store=storage()) => createSync(store,rpc,()=>{},false)

test('route aliases share a review only within the same installation, profile and revision',async()=>{
  const ids = await reviewKeys(item)
  assert.deepEqual(ids, await reviewKeys({...item,agent:{...agent,connectionId:'local',connectionKind:'local'}}))
  for(const other of [{installId:'2'.repeat(32)},{profile:'other'}]) assert.notEqual(ids.review,(await reviewKeys({...item,agent:{...agent,...other}})).review)
  assert.notEqual(ids.review,(await reviewKeys({...item,rev:'["one",6]'})).review)
  assert.equal(await reviewKeys({...item,agent:hub}),null)
})

test('real backend: offline queue survives restart, conflict preserves newer decision, different keys merge', async t=>{
  const rpc=lab(t),store=storage(),a=start(rpc,store),b=start(rpc)
  await a.connect(hub);await b.connect(hub)
  a.write(key,'past');a.write('a'.repeat(64),'ready');a.stop()
  b.write(key,'ready');await b.tick()
  const reboot=start(rpc,store);await reboot.tick();await b.tick()
  assert.equal(reboot.read(key),'ready');assert.equal(b.read('a'.repeat(64)),'ready')
  assert.equal(reboot.info().pending,0);assert.ok(reboot.info().conflict)
  reboot.write(key,'past');await reboot.tick();await b.tick();assert.equal(b.read(key),'past')
})

test('lost acknowledgement with a newer local undo converges, including restart',async t=>{
  const rpc=lab(t),store=storage();let fail=false
  const a=start(async(...args)=>{const r=await rpc(...args);if(fail)throw Error('offline');return r},store)
  await a.connect(hub);a.write(key,'past');fail=true;await a.tick();assert.equal(a.info().pending,1)
  a.write(key,'ready');a.stop();const b=start(rpc,store);await b.tick();await b.tick()
  const c=start(rpc);await c.connect(hub);assert.equal(c.read(key),'ready');assert.equal(b.info().pending,0)
})

test('server replacement never receives queued data',async t=>{
  const rpc=lab(t),other=lab(t),store=storage(),a=start(rpc,store);await a.connect(hub);a.write(key,'past');a.stop()
  const b=start(other,store);await b.tick();assert.equal(b.info().pending,1);assert.equal(b.info().error,'server_changed')
  const c=start(other);await c.connect(hub);assert.equal(c.read(key),undefined)
})

test('manual order only affects shared rows and active work cannot be settled',()=>{
  const ids=new Map([['A',{worker:'a'}],['B',{worker:'b'}]])
  assert.deepEqual(syncOrder(['A','local','B'],ids,['b','a']),['B','local','A'])
  const entries = { [item.key]: {rev:item.rev,group:'ready'} }
  assert.equal(applyReview(entries,{...item,group:'work'},'past'),false)
  assert.equal(applyReview(entries,{...item,rev:'new'},'past'),false)
  assert.ok(applyReview(entries,item,'past'));assert.equal(entries[item.key].group,'past')
})
test('paged changes and independent reconnects converge without duplicate or empty writes',async t=>{
  const rpc=lab(t), a=start(rpc), b=start(rpc), c=start(rpc)
  await a.connect(hub);await b.connect(hub)
  for(let i=0;i<121;i++) (i%2?a:b).write(i.toString(16).padStart(64,'0'),i%2?'ready':'past')
  while(a.info().pending||b.info().pending) await Promise.all([a.tick(),b.tick()])
  await c.connect(hub);await a.tick();await b.tick()
  for(let i=0;i<121;i++) for(const app of [a,b,c]) assert.equal(app.read(i.toString(16).padStart(64,'0')),i%2?'ready':'past')
})

test('stopping an old client prevents its delayed reply replacing the new client outbox',async t=>{
  const rpc=lab(t),store=storage();let release,delay=false
  const a=start(async(...args)=>{if(delay)await new Promise(r=>{release=r});return rpc(...args)},store)
  await a.connect(hub);delay=true;a.write(key,'past');const late=a.tick();a.stop()
  const b=start(rpc,store);b.write(key,'ready');release();await late;await b.tick();await b.tick()
  assert.equal(b.read(key),'ready');assert.equal(b.info().pending,0)
})

test('storage exhaustion is visible, and queued decisions remain recoverable in memory', async t=>{
  const rpc=lab(t),store=storage(),app=start(rpc,store);await app.connect(hub)
  const save=store.set;store.set=()=>false;app.write(key,'past');assert.equal(app.info().error,'storage')
  assert.equal(app.info().pending,1);store.set=save;await app.tick();assert.equal(app.info().error,'')
  assert.equal(app.info().pending,0)
})
test('a manual order is a one-time event, including while its write is in flight',async t=>{
  const rpc=lab(t),a=start(rpc),b=start(rpc);await a.connect(hub);await b.connect(hub)
  assert.equal(a.orderOp(),undefined);a.write('order',[key]);const first=a.orderOp();assert.ok(first)
  await a.tick();await b.tick();assert.equal(b.orderOp(),first);assert.equal(a.orderOp(),first)
  b.write('order',['a'.repeat(64),key]);await b.tick();await a.tick();assert.notEqual(a.orderOp(),first)
})

test('same revision settled on two laptops is not a conflict',async t=>{
  const rpc=lab(t),a=start(rpc),b=start(rpc);await a.connect(hub);await b.connect(hub)
  a.write(key,'past');b.write(key,'past');await a.tick();await b.tick()
  assert.equal(b.info().conflict,false);assert.equal(b.info().pending,0)
})
test('the chosen default has a persistent display label even before the fleet reconnects', async t => {
  const rpc = lab(t), store = storage(), a = start(rpc, store)
  const selected = {...hub, connectionLabel:'Study',profileMetadata:{ display_name:'Writer' }}
  await a.connect(selected)
  assert.equal(a.info().label, 'Study · Writer')
  a.stop()
  const b = start(async route => { assert.equal(route.connectionId,'desk'); throw Error('offline') }, store)
  assert.equal(b.info().label, 'Study · Writer')
  await b.tick()
  assert.equal(b.info().error,'offline')
  assert.equal(b.info().label, 'Study · Writer')
  b.disconnect()
  assert.equal(start(rpc,store).info().label, undefined)
})

test('manual checks report success even with no remote changes, never after failure', async t => {
  const rpc = lab(t), store = storage()
  let offline = false
  const a = start(async (...args) => {if (offline) throw Error('offline');return rpc(...args)},store)
  await a.connect(hub)
  assert.equal(await a.checkNow(), true)
  offline = true
  assert.equal(await a.checkNow(), false)
  assert.equal(a.info().error, 'offline')
  offline = false
  assert.equal(await a.checkNow(), true)
})
