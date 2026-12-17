import { routeFor } from './queue.mjs'
import { agentName, device } from './sources.mjs'

const syncSlot = 'activity-sync-v1'
const opaqueId = s => typeof s === 'string' && /^[a-f0-9]{32}$/.test(s)
const opaqueKey = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const bytesHex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const nonce = () => bytesHex(crypto.getRandomValues(new Uint8Array(16)))
async function fingerprint(parts) {
  const data = new TextEncoder().encode(JSON.stringify(parts))
  return bytesHex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
}

// Connection IDs and labels are client-local. profiles.list gives all profiles
// of an installation the same persistent install_id, including local access.
export async function reviewKeys(r) {
  const a = r.agent
  if (!opaqueId(a.installId) || !r.id || r.pending) return null
  const route = [a.installId, a.targetProfile || a.profile, r._lineage_root_id || r.id]
  const [worker, review] = await Promise.all([fingerprint(route),fingerprint([...route,r.rev])])
  return { worker, review }
}

export function applyReview(entries, item, value) {
  const entry = entries[item.key]
  if (!entry || entry.rev !== item.rev || item.offline || item.live || item.unknown ||
      !['history','ready','past'].includes(item.group) || !['history','ready','past'].includes(entry.group) ||
      !['ready','past'].includes(value) || entry.group === value) return false
  entry.group = value
  return true
}

export function syncOrder(order, identities, ranks) {
  if (!Array.isArray(ranks)) return order
  const index = new Map(ranks.map((v,i) => [v,i]))
  const rank = k => index.get(identities.get(k)?.worker)
  const shared = order.filter(k => rank(k) !== undefined).sort((a,b) => rank(a) - rank(b))
  let i = 0
  return order.map(k => rank(k) === undefined ? k : shared[i++])
}

function validRecord(r) {
  return r && Number.isSafeInteger(r.seq) && r.seq > 0 && opaqueId(r.op) &&
    (r.key === 'order' ? Array.isArray(r.value) && r.value.length > 0 && r.value.length <= 128 &&
      r.value.every(opaqueKey) && new Set(r.value).size === r.value.length :
      opaqueKey(r.key) && ['past','ready'].includes(r.value))
}

// Persist the cursor, latest receipts and outbox together. A lost response
// retries the original id/base, even across a renderer or server restart.
export function createSync(storage, request, changed, automatic = true) {
  let state = storage.get(syncSlot, null) || null
  let timer, running, stopped = false, failures = 0, error = '', connecting = false, epoch = 0
  let storageFailed = false, verified = false
  const info = () => ({ route: state?.route, label: state?.label, verified, pending: state?.outbox.length || 0,
    conflict: !!state?.conflict, connecting, error: storageFailed ? 'storage' : error })
  const persist = () => {
    try { storageFailed = storage.set(syncSlot, state) === false }
    catch { storageFailed = true }
    changed()
  }
  const call = (route, server, since, ops) => request(route, 'plugin.hermes-activity.sync',
    { protocol: 1, server, since, ops }, 7000)
  const schedule = delay => {
    clearTimeout(timer)
    if (automatic && state && !stopped) timer = setTimeout(tick, delay)
  }
  function orderOp() {
    return state?.outbox.findLast(op => op.key === 'order')?.id ?? state?.records.order?.op
  }
  function read(key) {
    if (!state) return
    return state.outbox.findLast(op => op.key === key)?.value ?? state.records[key]?.value
  }
  function enqueue(key, value) {
    if (!state || stopped) return false
    const pending = state.outbox.findLast(op => op.key === key)
    const op = { id: nonce(), key, value, base: state.records[key]?.seq || 0 }
    // Never edit an operation which might have crossed the network. A later
    // decision for the same key waits for its predecessor's acknowledgement.
    if (pending && !pending.sent) Object.assign(pending,op)
    else state.outbox.push(op)
    return true
  }
  function write(key, value) {
    if (!enqueue(key, value)) return false
    persist()
    schedule(150)
    return true
  }
  function seed(decisions) {
    let dirty = false
    for (const [key,value] of decisions) {
      if (!read(key) && enqueue(key,value)) dirty = true
    }
    if (dirty) { persist(); schedule(150) }
  }
  async function exchange(s) {
    const batch = [], keys = new Set()
    for (const op of s.outbox) {
      if (keys.has(op.key)) continue
      keys.add(op.key)
      batch.push({id:op.id,key:op.key,base:op.base,value:op.value})
      op.sent = true
      if (batch.length === 32) break
    }
    if (batch.length) persist()
    const r = await call(s.route,s.server,s.cursor,batch)
    if (stopped || s !== state) return
    if (r?.error) throw Error(r.error)
    if (r?.protocol !== 1 || r.server !== s.server || !Array.isArray(r.acks) ||
        r.acks.length !== batch.length || !Array.isArray(r.changes) || r.changes.length > 100 ||
        typeof r.more !== 'boolean' || (r.more && !r.changes.length)) throw Error('invalid')
    let last = s.cursor
    for (const rec of r.changes) {
      if (!validRecord(rec) || rec.seq <= last) throw Error('invalid')
      last = rec.seq
    }
    if (last !== r.cursor) throw Error('invalid')
    for (const [i,ack] of r.acks.entries()) {
      const op = batch[i]
      if (ack.id !== op.id || !['ok','conflict'].includes(ack.status) ||
          !validRecord(ack.record) || ack.record.key !== op.key ||
          (ack.status === 'ok' && ack.record.op !== op.id)) throw Error('invalid')
    }
    for (const rec of [...r.changes,...r.acks.map(a => a.record)]) {
      if ((s.records[rec.key]?.seq || 0) < rec.seq) s.records[rec.key] = rec
    }
    for (const ack of r.acks) {
      const k = ack.record.key
      s.outbox = s.outbox.filter(op => op.id !== ack.id)
      if (ack.status === 'conflict') {
        // Never replay a stale offline intent on top of a different device's
        // decision. Allow a fresh explicit action once the client catches up.
        const latest = s.outbox.findLast(op => op.key === k) || batch.find(op => op.key === k)
        if (JSON.stringify(ack.record.value) !== JSON.stringify(latest.value)) s.conflict = true
        s.outbox = s.outbox.filter(op => op.key !== k)
      } else {
        const following = s.outbox.find(op => op.key === k)
        if (following) following.base = ack.record.seq
      }
    }
    const firstCheck = !verified
    verified = true
    s.cursor = last
    const recovered = error
    error = ''
    failures = 0
    if (batch.length || r.changes.length || recovered || storageFailed) persist()
    else if (firstCheck) changed()
    return r.more || s.outbox.length > 0
  }
  function tick() {
    if (!state || stopped) return
    if (running) return running
    const s = state
    clearTimeout(timer)
    const flight = exchange(s).then(more => {
      if (s === state) schedule(more || s.outbox.length ? 120 : 15000)
      return s === state && more
    }).catch(e => {
      if (stopped || s !== state) return
      error = ['server_changed','rollback','full','invalid','op_reused'].includes(e.message) ? e.message : 'offline'
      failures++
      changed()
      schedule(Math.min(120000,3000 * 2 ** Math.min(6,failures-1)) + Math.random()*1000)
    }).finally(() => { if (running === flight) running = null })
    running = flight
    return flight
  }
  async function checkNow() {
    const selected = state
    if (!selected || stopped) return false
    while (!stopped && selected === state && await tick()) { /* drain paged changes */ }
    return selected === state && !stopped && verified && !error && !storageFailed && !selected.outbox.length
  }
  function rememberHost(agent) {
    if (!state || state.label || !agent?.connectionLabel) return
    const r = state.route
    if (r.connectionId !== agent.connectionId || r.profile !== agent.profile ||
        r.targetProfile !== (agent.targetProfile || agent.profile)) return
    state.label = `${device(agent)} · ${agentName(agent)}`
    persist()
  }
  async function connect(agent) {
    if (state || stopped || connecting) return
    const attempt = ++epoch
    connecting = true
    changed()
    try {
      const route = routeFor(agent)
      const hello = await call(route,null,0,[])
      if (stopped || epoch !== attempt) return
      if (hello?.protocol !== 1 || !opaqueId(hello.server) || hello.cursor !== 0) throw Error('unsupported')
      state = { route, label: `${device(agent)} · ${agentName(agent)}`, server: hello.server, cursor: 0, records: {}, outbox: [] }
      error = ''
      persist()
      while (!stopped && epoch === attempt && await tick()) { /* drain the initial snapshot */ }
    } finally {
      connecting = false
      if (!stopped) changed()
    }
  }
  function disconnect() {
    ++epoch
    clearTimeout(timer)
    state = null
    verified = false
    running = null
    error = ''
    failures = 0
    persist()
  }
  function stop() { stopped = true; clearTimeout(timer) }
  schedule(300)
  return { info, read, write, seed, tick, connect, stop, disconnect, orderOp, checkNow, rememberHost,
    dismiss() { if (state) { state.conflict = false; persist() } } }
}