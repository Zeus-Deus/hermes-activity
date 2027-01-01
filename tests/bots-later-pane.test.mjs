import assert from 'node:assert/strict'
import test from 'node:test'
import { agent, find, pane, words } from './pane.mjs'

const now = Math.floor(Date.now() / 1000)
const source = JSON.stringify([agent.connectionId, agent.profile, agent.profile])
const key = id => JSON.stringify([source, id])
const entry = (id, group, fresh = false, count = 3) => [key(id), { rev: JSON.stringify([id, count]), group, fresh }]
const ledger = (...entries) => ({ started: true, sources: { [source]: now - 9e6 }, entries: Object.fromEntries(entries) })
const chat = (id, extra) => ({ id, title: id, message_count: 3, last_active: now - 60, ...extra })
const named = (tree, label) => find(tree, n => n['aria-label'] === label)[0]
const sections = tree => find(tree, n => n.className === 'ha-group').map(words)
const rows = (tree, group) => find(tree, n => n['data-group'] === group).map(n => words(find(n, x => x.className === 'ha-open')[0]))
const item = (tree, label) => find(tree, n => n.onSelect && words(n).startsWith(label))[0]
const group = (ui, id) => ui.saved['reviews-v1'].entries[key(id)].group

test('a working bot stays out of Working, and settling it is a real settle', async t => {
  const live = { bot: 'working' }
  const ui = await pane(t, { chats: [chat('plan')], live, bot: chat('bot'),
    stored: { 'reviews-v1': ledger(entry('plan', 'ready'), entry('bot', 'past')) } })
  let tree = ui.show()
  assert.deepEqual(sections(tree), ['Bots 1', 'Ready for review 1', 'Settled 0'])
  assert.equal(named(tree, 'Settle: writer'), undefined)
  delete live.bot
  await ui.poll()
  tree = ui.show()
  assert.match(words(named(tree, 'Bots')), /New reply/)
  named(tree, 'Settle: writer').onClick()
  tree = ui.show()
  assert.equal(group(ui, 'bot'), 'past')
  assert.deepEqual(sections(tree), ['Ready for review 1', 'Settled 1'])
})

test('a bot settled before, or never reviewed, can be brought back and settled again', async t => {
  const ui = await pane(t, { chats: [], bot: chat('bot'), stored: { 'reviews-v1': ledger(entry('bot', 'history')) } })
  named(ui.show(), 'Settle: writer').onClick()
  assert.equal(group(ui, 'bot'), 'past')
  find(ui.show(), n => n.className === 'ha-group' && words(n) === 'Settled 1')[0].onClick()
  named(ui.show(), 'Unsettle: writer').onClick()
  assert.equal(group(ui, 'bot'), 'ready')
  assert.deepEqual(sections(ui.show()), ['Bots 1', 'Settled 0'])
})

test('opening a quiet bot from the picker brings it back to Bots', async t => {
  const ui = await pane(t, { chats: [], bot: chat('bot', { last_active: now - 9e5 }),
    stored: { 'reviews-v1': ledger(entry('bot', 'ready')) } })
  let tree = ui.show()
  assert.deepEqual(sections(tree), ['Settled 1'])
  find(tree, n => n.type !== 'span' && words(n) === 'Bot Chat' && n.onClick)[0].onClick()
  find(ui.show(), n => n.className === 'ha-open')[0].onClick()
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(ui.opens, ['bot'])
  assert.deepEqual(sections(ui.show()), ['Bots 1', 'Settled 0'])
})

test('folding moves the section into the button and survives a restart; search still finds the bot', async t => {
  const options = { chats: [], live: { bot: 'waiting' }, bot: chat('bot'), stored: { 'reviews-v1': ledger(entry('bot', 'past')) } }
  const ui = await pane(t, options)
  find(ui.show(), n => n.title === 'Fold into the Bot Chat button')[0].onClick()
  assert.deepEqual(sections(ui.show()), ['Settled 0'])
  assert.ok(named(ui.show(), 'Bot Chat: 1 needs you'))
  const again = await pane(t, { ...options, stored: ui.saved })
  assert.deepEqual(sections(again.show()), ['Settled 0'])
  named(again.show(), 'Search chats').onClick()
  find(again.show(), n => n.placeholder === 'Search chats')[0].onChange({ target: { value: 'writer' } })
  assert.deepEqual(sections(again.show()), ['Bots 1'])
})

test('turning Bots and Later off restores the plain lists', async t => {
  const ui = await pane(t, { chats: [chat('plan')], bot: chat('bot'), stored: {
    display: { bots: false, later: false }, 'reviews-v1': ledger(entry('plan', 'ready'), entry('bot', 'ready')),
    'later-v1': { [key('plan')]: { rev: JSON.stringify(['plan', 3]), until: now + 9e5 } } } })
  const tree = ui.show()
  assert.deepEqual(sections(tree), ['Ready for review 2', 'Settled 0'])
  assert.equal(named(tree, 'Later: plan'), undefined)
  assert.ok(ui.saved['later-v1'][key('plan')])
})

test('Later keeps the ledger on Ready, and its chats can be read, settled or brought back', async t => {
  const ui = await pane(t, { chats: [chat('plan'), chat('draft')],
    stored: { 'reviews-v1': ledger(entry('plan', 'ready', true), entry('draft', 'ready')) } })
  // Each snooze takes the first chat off the top of Ready.
  for (let i = 0; i < 2; i++) item(ui.show(), 'Tomorrow').onSelect()
  let tree = ui.show()
  assert.match(sections(tree)[0], /^Later 2 Next: tomorrow /)
  assert.equal(group(ui, 'plan'), 'ready')
  find(tree, n => n.className === 'ha-group' && words(n).startsWith('Later'))[0].onClick()
  tree = ui.show()
  assert.equal(rows(tree, 'later').length, 2)
  item(tree, 'Mark read').onSelect()
  assert.equal(ui.saved['reviews-v1'].entries[key('plan')].fresh, false)
  named(ui.show(), 'Bring back: plan').onClick()
  tree = ui.show()
  assert.equal(rows(tree, 'ready').length, 1)
  find(tree, n => n.onSelect && words(n) === 'Settle').at(-1).onSelect()
  assert.equal(group(ui, 'draft'), 'past')
  ui.show()
  assert.deepEqual(ui.saved['later-v1'], {})
})

const ready = (...ids) => ({ 'reviews-v1': ledger(...ids.map(id => entry(id, 'ready'))) })
const postponed = (id, until, count = 3) => ({ 'later-v1': { [key(id)]: { rev: JSON.stringify([id, count]), at: now - 60, until } } })
const clock = (t, start = now) => { let time = start; t.mock.method(Date, 'now', () => time * 1000); return value => { time = value } }

const settle = () => new Promise(r => setTimeout(r, 20))
const menus = (tree, label) => find(tree, n => n.type === 'menu' && find(n, x => x['aria-label'] === label).length)
const last = (tree, label) => find(tree, n => n.onSelect && words(n).startsWith(label)).at(-1)
const pick = async ui => {
  find(ui.show(), n => n.type !== 'span' && words(n) === 'Bot Chat' && n.onClick)[0].onClick()
  find(ui.show(), n => n.className === 'ha-open')[0].onClick()
}
const held = () => { let finish; return { open: () => new Promise(r => { finish = r }), done: async () => { finish(); await settle() } } }
const stale = 'Activity changed. Review the latest turn.'

// The row's context menu comes first, the clock menu inside it second.
for (const [which, name] of [[0, 'context'], [1, 'clock']])
  test(`a ${name} menu acts on the turn it was opened for`, async t => {
    const chats = [chat('plan')]
    const ui = await pane(t, { chats, stored: ready('plan') })
    const menu = tree => menus(tree, 'Later: plan')[which]
    const reply = async count => { chats[0] = chat('plan', { message_count: count }); await ui.poll() }
    // A reply that came before the menu opened is the one the user sees.
    ui.show()
    await reply(5)
    ui.openMenu(menu(ui.show()))
    ui.show()
    await reply(7)
    if (!which) {
      item(menu(ui.show()), 'Mark read').onSelect()
      assert.equal(ui.saved['reviews-v1'].entries[key('plan')].fresh, true)
      assert.deepEqual(ui.acks, [])
    }
    // The submenu mounts only now, with the newer row already in place.
    const sub = () => find(menu(ui.show()), n => n.type === 'menu').at(-1)
    if (!which) ui.openMenu(sub())
    for (const label of which ? ['Tomorrow'] : ['Tomorrow', 'Settle']) {
      last(menu(ui.show()), label).onSelect()
      const tree = ui.show()
      assert.deepEqual(sections(tree), ['Ready for review 1', 'Settled 0'])
      assert.ok(words(tree).includes(stale))
    }
    if (!which) ui.closeMenu(sub())
    ui.closeMenu(menu(ui.show()))
    ui.show()
    ui.openMenu(menu(ui.show()))
    if (!which) ui.openMenu(sub())
    last(menu(ui.show()), 'Tomorrow').onSelect()
    assert.match(sections(ui.show())[0], /^Later 1/)
  })

test('a choice counts from the click, and the chat returns by itself when its time comes', async t => {
  const at = clock(t)
  const ui = await pane(t, { chats: [chat('plan')], stored: ready('plan') })
  const tree = ui.show()
  at(now + 3600)
  item(tree, 'In 3 hours').onSelect()
  assert.equal(ui.saved['later-v1'][key('plan')].until, now + 4 * 3600)
  assert.match(sections(ui.show())[0], /^Later 1/)
  at(now + 4 * 3600)
  assert.match(words(ui.show()), /Ready for review 1.*Back from Later/)
  ui.focus.focusedSessionOwner.value = agent
  ui.focus.focusedStoredSessionId.value = 'plan'
  find(ui.show(), n => n.className === 'ha-open')[0].onClick()
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(ui.saved['later-v1'], {})
})

test('a slow open cannot remove a newer postponement', async t => {
  let finish
  const chats = [chat('plan')]
  const ui = await pane(t, { chats, stored: { ...ready('plan'), ...postponed('plan', now - 5) }, open: () => new Promise(r => { finish = r }) })
  ui.focus.focusedSessionOwner.value = agent
  ui.focus.focusedStoredSessionId.value = 'plan'
  find(ui.show(), n => n.className === 'ha-open')[0].onClick()
  ui.saved['later-v1'] = postponed('plan', now + 9e4, 5)['later-v1']
  finish()
  await new Promise(r => setTimeout(r, 20))
  assert.equal(ui.saved['later-v1'][key('plan')].until, now + 9e4)
})

test('work the gateway has not reported yet still ends Later', async t => {
  const ui = await pane(t, { chats: [chat('plan')], stored: { ...ready('plan'), ...postponed('plan', now + 9e4) } })
  ui.focus.focusedSessionOwner.value = agent
  ui.focus.focusedStoredSessionId.value = 'plan'
  assert.match(sections(ui.show())[0], /^Later 1/)
  for (const busy of [true, false]) { ui.focus.busy.value = busy; ui.show() }
  assert.deepEqual(sections(ui.show()), ['Ready for review 1', 'Settled 0'])
})

test('two windows keep each other’s postponements', async t => {
  const saved = ready('plan', 'draft')
  const options = { chats: [chat('plan'), chat('draft')], saved }
  const one = await pane(t, options), two = await pane(t, options)
  const first = one.show(), second = two.show()
  const pick = (tree, id) => find(tree, n => n['data-group'] && find(n, x => x['aria-label'] === `Later: ${id}`).length)[0]
  item(pick(first, 'plan'), 'Tomorrow').onSelect()
  item(pick(second, 'draft'), 'Tomorrow').onSelect()
  assert.deepEqual(Object.keys(saved['later-v1']).sort(), [key('draft'), key('plan')].sort())
  assert.match(sections(one.show())[0], /^Later 2/)
})

test('settling with Later off still ends the postponement', async t => {
  const ui = await pane(t, { chats: [chat('plan')], stored: { display: { later: false }, ...ready('plan'), ...postponed('plan', now + 9e4) } })
  named(ui.show(), 'Settle: plan').onClick()
  ui.show()
  assert.deepEqual(ui.saved['later-v1'], {})
})

test('the picker never touches the review of a conversation it did not open', async t => {
  const options = { chats: [], bot: chat('old'), stored: { 'reviews-v1': ledger(entry('old', 'past', true)) } }
  const ui = await pane(t, options)
  const tree = ui.show()
  find(tree, n => n.type !== 'span' && words(n) === 'Bot Chat' && n.onClick)[0].onClick()
  const choice = find(ui.show(), n => n.className === 'ha-open')[0]
  ui.replaceBot(chat('new'))
  choice.onClick()
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(ui.opens, ['new'])
  assert.deepEqual(ui.saved['reviews-v1'].entries[key('old')], entry('old', 'past', true)[1])
})

test('the folded button follows the machine and status filters', async t => {
  const ui = await pane(t, { chats: [], live: { bot: 'waiting' }, bot: chat('bot'),
    stored: { display: { botsFolded: true }, 'reviews-v1': ledger(entry('bot', 'past')) } })
  assert.ok(named(ui.show(), 'Bot Chat: 1 needs you'))
  find(ui.show(), n => n.onSelect && words(n) === 'Ready for review')[0].onSelect()
  assert.equal(named(ui.show(), 'Bot Chat: 1 needs you'), undefined)
})

test('settling a bot leaves its reply unread, like any chat', async t => {
  const ui = await pane(t, { chats: [], bot: chat('bot'), stored: { 'reviews-v1': ledger(entry('bot', 'ready', true)) } })
  named(ui.show(), 'Settle: writer').onClick()
  assert.deepEqual(ui.saved['reviews-v1'].entries[key('bot')], entry('bot', 'past', true)[1])
  assert.deepEqual(ui.acks, [])
})

test('the picker leaves the review alone when the bot moved on to another session', async t => {
  const old = entry('bot', 'past', true)
  old[1].rev = JSON.stringify(['old', 3])
  const ui = await pane(t, { chats: [], bot: chat('bot', { resolved_id: 'old' }), stored: { 'reviews-v1': ledger(old) } })
  ui.show()
  ui.replaceBot(chat('bot', { resolved_id: 'new' }))
  await pick(ui)
  await settle()
  assert.deepEqual(ui.opens, ['new'])
  assert.deepEqual(ui.saved['reviews-v1'].entries[key('bot')], old[1])
  assert.deepEqual(ui.acks, [])
})

test('a slow open never undoes what happened meanwhile', async t => {
  const start = async (first, options) => {
    const slow = held()
    const ui = await pane(t, { chats: [], bot: chat('bot'), stored: { 'reviews-v1': ledger(first) }, open: slow.open, ...options })
    await pick(ui)
    await settle()
    return { ui, done: slow.done }
  }
  // Settled while opening.
  let { ui, done } = await start(entry('bot', 'ready', true))
  named(ui.show(), 'Settle: writer').onClick()
  await done()
  assert.equal(group(ui, 'bot'), 'past');
  // Bots switched off while opening.
  ({ ui, done } = await start(entry('bot', 'past', true)))
  item(ui.show(), 'Bots section').onSelect()
  await done()
  assert.deepEqual(ui.saved['reviews-v1'].entries[key('bot')], entry('bot', 'past', true)[1])
  assert.equal(ui.saved['bots-v1'], undefined);
  // A newer reply while opening.
  ({ ui, done } = await start(entry('bot', 'ready', true)))
  ui.replaceBot(chat('bot', { message_count: 5 }))
  await ui.poll()
  await done()
  assert.deepEqual(ui.saved['reviews-v1'].entries[key('bot')], entry('bot', 'ready', true, 5)[1])
})

test('Hermes is told about a read only when the chat ID is unique', async t => {
  for (const [chats, acks] of [[[], [['bot', 'writer']]], [[chat('other', { resolved_id: 'bot' })], []]]) {
    const ui = await pane(t, { chats, bot: chat('bot'), stored: { 'reviews-v1': ledger(entry('bot', 'ready', true)) } })
    await pick(ui)
    await settle()
    assert.equal(ui.saved['reviews-v1'].entries[key('bot')].fresh, false)
    assert.deepEqual(ui.acks, acks)
  }
})

test('a failed write is reported once, not retried on every render', async t => {
  const ui = await pane(t, { chats: [chat('plan')], stored: { ...ready('plan'), ...postponed('plan', now + 9e4) } })
  ui.focus.focusedSessionOwner.value = agent
  ui.focus.focusedStoredSessionId.value = 'plan'
  ui.focus.busy.value = true
  ui.broken.set('later-v1', 0)
  for (let i = 0; i < 6; i++) ui.show()
  assert.equal(ui.broken.get('later-v1'), 1)
  const failed = 'Could not save Later on this device.'
  assert.ok(words(ui.show()).includes(failed))
  ui.broken.clear()
  await ui.poll()
  ui.show()
  assert.deepEqual(ui.saved['later-v1'], {})
  // Settling removes the postponement as well, and says so when it cannot.
  const settled = await pane(t, { chats: [chat('plan')], stored: { display: { later: false }, ...ready('plan'), ...postponed('plan', now + 9e4) } })
  settled.broken.set('later-v1', 0)
  named(settled.show(), 'Settle: plan').onClick()
  assert.ok(words(settled.show()).includes(failed))
})

test('a window that is behind cannot remove or replace a newer postponement', async t => {
  for (const at of [now - 60, now - 5]) {
    const ui = await pane(t, { chats: [chat('plan')], stored: ready('plan') })
    const tree = ui.show()
    const newer = { [key('plan')]: { rev: JSON.stringify(['plan', 5]), at, until: now + 9e4 } }
    ui.saved['later-v1'] = structuredClone(newer)
    item(tree, 'Tomorrow').onSelect()
    await ui.poll()
    ui.show()
    assert.deepEqual(ui.saved['later-v1'], newer)
  }
  // Nor a new time another window gave the same turn.
  const ui = await pane(t, { chats: [chat('plan')], stored: { ...ready('plan'), ...postponed('plan', now + 9e4) } })
  find(ui.show(), n => n.className === 'ha-group' && words(n).startsWith('Later'))[0].onClick()
  const tree = ui.show()
  ui.saved['later-v1'][key('plan')].until = now + 8e5
  item(menus(tree, 'Change time: plan')[0], 'Tomorrow').onSelect()
  assert.equal(ui.saved['later-v1'][key('plan')].until, now + 8e5)
  assert.ok(words(ui.show()).includes(stale))
})

test('work that ends on the same message count is still a new result', async t => {
  const live = {}
  const ui = await pane(t, { chats: [chat('plan')], live, stored: ready('plan') })
  const work = async () => { live.plan = 'working'; await ui.poll(); ui.show(); delete live.plan; await ui.poll() }
  item(ui.show(), 'Custom…').onSelect()
  const save = find(ui.show(), n => words(n) === 'Save' && n.onClick)[0]
  await work()
  save.onClick()
  assert.deepEqual(sections(ui.show()), ['Ready for review 1', 'Settled 0'])
  const settle = named(ui.show(), 'Settle: plan')
  await work()
  settle.onClick()
  assert.equal(group(ui, 'plan'), 'ready')
})

test('another window that is behind does not cancel a postponement', async t => {
  const saved = { 'reviews-v1': ledger(entry('plan', 'history'), entry('draft', 'past')) }
  const options = { chats: [chat('plan'), chat('draft')], saved }
  const behind = await pane(t, options)
  behind.show()
  Object.assign(saved, ready('plan', 'draft'))
  const ui = await pane(t, options)
  for (let i = 0; i < 2; i++) item(ui.show(), 'Tomorrow').onSelect()
  await behind.poll()
  behind.show()
  assert.equal(Object.keys(saved['later-v1']).length, 2)
})

test('a postponement of another session is replaced only by a turn that is known to be newer', async t => {
  const ui = await pane(t, { chats: [chat('plan')], stored: ready('plan') })
  const tree = ui.show()
  const other = { [key('plan')]: { rev: JSON.stringify(['next', 1]), at: now - 60, until: now + 9e4 } }
  ui.saved['later-v1'] = structuredClone(other)
  item(tree, 'Tomorrow').onSelect()
  assert.deepEqual(ui.saved['later-v1'], other)
})

test('the picker leaves the review alone when the bot already has a newer reply', async t => {
  const ui = await pane(t, { chats: [], bot: chat('bot'), stored: { 'reviews-v1': ledger(entry('bot', 'past', true)) } })
  ui.show()
  ui.replaceBot(chat('bot', { message_count: 5 }))
  await pick(ui)
  await settle()
  assert.deepEqual(ui.opens, ['bot'])
  assert.deepEqual(ui.saved['reviews-v1'].entries[key('bot')], entry('bot', 'past', true)[1])
  assert.deepEqual(ui.acks, [])
  await ui.poll()
  assert.match(words(named(ui.show(), 'Bots')), /New reply/)
})

test('Add to Activity keeps an old bot listed with the Bots section off', async t => {
  const ui = await pane(t, { chats: [], bot: chat('bot', { last_active: now - 9e5 }), stored: { 'reviews-v1': ledger(entry('bot', 'history')) } })
  named(ui.show(), 'Search chats').onClick()
  find(ui.show(), n => n.placeholder === 'Search chats')[0].onChange({ target: { value: 'writer' } })
  find(ui.show(), n => n.className === 'ha-group' && words(n) === 'Settled 1').forEach(n => n.onClick())
  const add = find(ui.show(), n => /^(Add to Activity|Unsettle): writer$/.test(n['aria-label']))[0]
  add.onClick()
  assert.equal(group(ui, 'bot'), 'ready')
  named(ui.show(), 'Close search')?.onClick()
  item(ui.show(), 'Bots section').onSelect()
  assert.deepEqual(sections(ui.show()), ['Ready for review 1', 'Settled 0'])
})

test('a reopening that cannot be saved is reported', async t => {
  const ui = await pane(t, { chats: [], bot: chat('bot', { last_active: now - 9e5 }), stored: { 'reviews-v1': ledger(entry('bot', 'ready')) } })
  ui.broken.set('bots-v1', 0)
  await pick(ui)
  await settle()
  assert.ok(words(ui.show()).includes('Could not keep this bot in Bots on this device.'))
})

test('unsettling a chat does not send it back to Later', async t => {
  const ui = await pane(t, { chats: [chat('plan')], stored: { 'reviews-v1': ledger(entry('plan', 'past')), ...postponed('plan', now + 9e4) } })
  find(ui.show(), n => n.className === 'ha-group' && words(n) === 'Settled 1')[0].onClick()
  named(ui.show(), 'Unsettle: plan').onClick()
  assert.deepEqual(sections(ui.show()), ['Ready for review 1', 'Settled 0'])
})

test('a deadline that passed can move to the second occurrence of its hour', async t => {
  const zone = process.env.TZ
  process.env.TZ = 'Europe/Brussels'
  t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })
  const first = new Date(2027, 9, 31, 2, 30).getTime() / 1000
  clock(t, first + 900)
  const ui = await pane(t, { chats: [chat('plan')], stored: { ...ready('plan'), ...postponed('plan', first) } })
  item(ui.show(), 'Custom…').onSelect()
  find(ui.show(), n => words(n) === 'Save' && n.onClick)[0].onClick()
  assert.equal(ui.saved['later-v1'][key('plan')].until, first + 3600)
})

test('work seen while the pane was closed still ends Later', async t => {
  const first = await pane(t, { chats: [chat('plan')], live: { plan: 'working' }, stored: { ...ready('plan'), ...postponed('plan', now + 9e4) } })
  const next = await pane(t, { chats: [chat('plan')], stored: first.saved })
  assert.deepEqual(sections(next.show()), ['Ready for review 1', 'Settled 0'])
})

test('a menu opened on a working bot cannot settle the result', async t => {
  const live = { bot: 'working' }
  const ui = await pane(t, { chats: [], live, bot: chat('bot'), stored: { 'reviews-v1': ledger(entry('bot', 'ready')) } })
  const menu = () => find(named(ui.show(), 'Bots'), n => n.type === 'menu')[0]
  ui.openMenu(menu())
  delete live.bot
  await ui.poll()
  last(menu(), 'Settle').onSelect()
  assert.equal(group(ui, 'bot'), 'ready')
  assert.ok(words(ui.show()).includes(stale))
})

test('a dialog cannot restore a postponement that work has ended', async t => {
  const ui = await pane(t, { chats: [chat('plan')], stored: { ...ready('plan'), ...postponed('plan', now + 9e4) } })
  ui.focus.focusedSessionOwner.value = agent
  ui.focus.focusedStoredSessionId.value = 'plan'
  find(ui.show(), n => n.className === 'ha-group' && words(n).startsWith('Later'))[0].onClick()
  const change = item(ui.show(), 'Custom…')
  change.onSelect()
  const save = () => find(ui.show(), n => words(n) === 'Save' && n.onClick)[0]
  const open = save()
  for (const busy of [true, false]) { ui.focus.busy.value = busy; ui.show() }
  assert.equal(save(), undefined)
  open.onClick()
  change.onSelect()
  assert.equal(save(), undefined)
  assert.deepEqual(sections(ui.show()), ['Ready for review 1', 'Settled 0'])
})

test('marking visible replies as read leaves out folded bots', async t => {
  const ui = await pane(t, { chats: [chat('plan')], bot: chat('bot'),
    stored: { display: { botsFolded: true }, 'reviews-v1': ledger(entry('plan', 'ready', true), entry('bot', 'ready', true)) } })
  named(ui.show(), 'Mark visible replies as read').onClick()
  assert.deepEqual(ui.acks, [['plan', 'writer']])
  assert.equal(named(ui.show(), 'Mark visible replies as read'), undefined)
  item(ui.show(), 'Fold bots into the button').onSelect()
  named(ui.show(), 'Mark visible replies as read').onClick()
  assert.equal(ui.acks.length, 2)
})

test('the sync panel offers no bulk read for replies it hides', async t => {
  const ui = await pane(t, { chats: [chat('plan')], stored: { 'reviews-v1': ledger(entry('plan', 'ready', true)) } })
  assert.ok(named(ui.show(), 'Mark visible replies as read'))
  find(ui.show(), n => n.onSelect && words(n).includes('Activity Sync'))[0].onSelect()
  assert.equal(named(ui.show(), 'Mark visible replies as read'), undefined)
})
