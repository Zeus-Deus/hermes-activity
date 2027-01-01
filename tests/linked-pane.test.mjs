import assert from 'node:assert/strict'
import test from 'node:test'
import { agent, find, pane as render } from './pane.mjs'

const endpoint = sessionId => ({ ...agent, targetProfile: 'writer', sessionId })
const links = ['draft', 'review', 'approval'].map(id => ({ parent: endpoint('plan'), child: endpoint(id) }))
const sessions = ['draft', 'loose', 'review', 'approval', 'plan'].map(id => ({ id, title: id, message_count: 1, pinned: false }))
const pane = (t, chats = sessions) => render(t, { chats,
  live: Object.fromEntries(chats.map(({ id }) => [id, id === 'approval' ? 'waiting' : 'working'])) })

const linked = tree => find(tree, node => node['data-linked-group'] !== undefined)
const roles = tree => find(tree, node => node['data-linked-role']).map(node => node['data-linked-role'])
const button = tree => find(tree, node => node.className === 'ha-fold')[0]
const action = (tree, label) => find(tree, node => node.onSelect && node.children.includes(label))[0].onSelect

test('a passive subscription groups existing chats in their lanes, independently of Chat groups', async t => {
  const ui = await pane(t)
  const normal = ui.show(undefined)
  assert.equal(linked(normal).length, 0)
  assert.equal(find(normal, n => n['data-work']).length, 4)
  const saved = structuredClone(ui.writes)
  const tree = ui.show(links)
  assert.equal(linked(tree).length, 2)
  const [need, work] = linked(tree)
  assert.deepEqual(roles(need), ['child'])
  assert.equal(find(need, n => n.className === 'ha-live ha-warn')[0].children[0], 'Needs input')
  assert.equal(button(need).disabled, true)
  assert.deepEqual(roles(work), ['parent', 'child', 'child'])
  assert.equal(find(tree, n => n['data-group']).length, sessions.length)
  assert.equal(find(tree, n => n['data-work']).length, 1)
  assert.equal(find(button(work), n => n.name === 'git-merge').length, 1)
  assert.equal(find(work, n => n === 'Rename' || n === 'Pin').length, 6)
  button(work).onClick()
  const folded = ui.show(links)
  assert.deepEqual(roles(folded), ['child'])
  assert.equal(button(linked(folded)[1])['aria-expanded'], false)
  assert.equal(linked(ui.show({ links })).length, 0)
  assert.equal(find(ui.show([]), n => n['data-work']).length, 4)
  assert.deepEqual(ui.writes, saved)
  assert.ok(ui.queries.length)
  ui.show()
  for (const query of ui.queries) {
    assert.equal(query.enabled, false)
    assert.ok(!('initialData' in query) && !('placeholderData' in query))
    assert.deepEqual(query.queryFn(), [])
  }
})

test('linked groups use the regular folder header and tree for every chat, without a section label', async t => {
  const ui = await pane(t)
  const [, work] = linked(ui.show(links))
  assert.equal(work.className, 'ha-folder')
  const [head, ...rows] = work.children
  assert.equal(head.className, 'ha-folder-head')
  assert.equal(find(head, n => n.className === 'ha-fold').length, 1)
  assert.equal(find(head, n => n.type === 'span')[0].children[0], 'plan')
  assert.equal(find(head, n => n.type === 'small')[0].children[0], 3)
  assert.equal(find(head, n => n.className === 'ha-action' || n.onPointerDown).length, 0)
  assert.equal(rows.length, 3)
  for (const row of rows) assert.equal(find(row, n => n.className === 'ha-row').length, 1)
  assert.deepEqual(roles(work), ['parent', 'child', 'child'])
})

test('links suppress pointer, keyboard and folder moves even when the original handler survives', async t => {
  const ui = await pane(t)
  action(ui.show(), 'Chat groups')()
  const flat = ui.show()
  const drag = find(flat, n => n.onPointerDown)[0]
  const [draft, loose] = find(flat, n => n['data-work']).map(n => n['data-work'])
  const lane = { dataset: { lane: 'work' } }
  const target = { matches: () => true, dataset: { work: loose }, closest() {} }
  const source = { nextElementSibling: target, dataset: { work: draft }, closest: s => s === '[data-lane]' ? lane : null }
  const move = () => drag.onKeyDown({ key: 'ArrowDown', altKey: true, preventDefault() {}, stopPropagation() {}, currentTarget: { closest: () => source } })
  const saved = structuredClone(ui.writes)
  const tree = ui.show(links)
  for (const block of linked(tree)) {
    assert.equal(find(block, n => n.onPointerDown || n.onKeyDown || n['data-folder']).length, 0)
    assert.equal(find(block, n => n === 'Add to group' || n === 'Move to group' || n === 'Edit group…').length, 0)
  }
  assert.equal(find(tree, n => n === 'Add to group').length, 1)
  move()
  assert.deepEqual(ui.writes, saved)
  ui.show([])
  move()
  assert.equal(ui.writes.at(-1)[1][0], loose)
})

test('a stale menu and an open new-group dialog cannot move a newly linked chat', async t => {
  const ui = await pane(t)
  action(ui.show(), 'Chat groups')()
  const create = action(ui.show(), 'New group…')
  create()
  find(ui.show(), n => n['aria-label'] === 'New group')[0].onChange({ target: { value: 'Notes' } })
  const save = find(ui.show(), n => n.onClick && n.children.includes('Save'))[0]
  assert.equal(save.disabled, false)
  ui.show(links)
  await save.onClick()
  assert.equal(ui.writes.some(([key]) => key === 'groups-v1'), false)
  create()
  assert.equal(find(ui.show(links), n => n['aria-label'] === 'New group').length, 0)
})

test('a saved folder returns unchanged after unlinking; a status filter never imports the coordinator', async t => {
  const ui = await pane(t)
  action(ui.show(), 'Chat groups')()
  action(ui.show(), 'New group…')()
  find(ui.show(), n => n['aria-label'] === 'New group')[0].onChange({ target: { value: 'Notes' } })
  await find(ui.show(), n => n.onClick && n.children.includes('Save'))[0].onClick()
  const manual = tree => find(tree, n => n.className === 'ha-folder' && n['data-linked-group'] === undefined)
  assert.equal(manual(ui.show()).length, 1)
  const saved = structuredClone(ui.writes)
  assert.equal(manual(ui.show(links)).length, 0)
  action(ui.show(links), 'Needs you')()
  const filtered = ui.show(links)
  assert.deepEqual(roles(filtered), ['child'])
  assert.equal(find(filtered, n => n['data-group']).length, 1)
  action(filtered, 'All activity')()
  assert.equal(manual(ui.show([])).length, 1)
  assert.deepEqual(ui.writes, saved)
})

test('a coordinator beyond the first page still leads its visible group, without duplicating any chat', async t => {
  const extra = Array.from({ length: 42 }, (_, i) => ({ id: `row-${i}`, message_count: 1 }))
  const ui = await pane(t, [sessions[0], ...extra, sessions.at(-1)])
  const tree = ui.show(links)
  assert.deepEqual(roles(tree), ['parent', 'child'])
  find(tree, n => n.onClick && n.children.includes('Show more'))[0].onClick()
  const more = ui.show(links)
  assert.deepEqual(roles(more), ['parent', 'child'])
  assert.equal(find(more, n => n['data-work']).length, extra.length)
})