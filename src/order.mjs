// Group membership, not last activity, owns a slot. Keep an offline worker's
// slot until a successful snapshot confirms the turn has actually finished.
export function alignWork(previous, items, group = 'work') {
  const live = new Set(items.filter(r => r.group === group).map(r => r.key))
  const retained = new Set(items.filter(r => r.group === 'stale').map(r => r.key))
  const next = new Set(previous.filter(key => live.has(key) || retained.has(key)))
  const arrivals = [...live].filter(key => !next.has(key))
  // Keep new replies visible at the top; new workers join at the bottom.
  return group === 'ready' ? [...arrivals, ...next] : [...next, ...arrivals]
}

export function moveWork(order, key, target, after, folders = []) {
  if (key === target || !order.includes(key) || !order.includes(target)) return order
  const folder = folders.find(f => f.keys.includes(key) || f.keys.includes(target))
  if (folder) {
    // A folder occupies its first member's slot. Permute only member slots
    // so a child move cannot drag its entire folder past unrelated rows.
    const keys = new Set(folder.keys)
    const members = order.filter(k => keys.has(k))
    const moved = moveWork(members, key, target, after)
    let index = 0
    return moved === members ? order : order.map(k => keys.has(k) ? moved[index++] : k)
  }
  const next = order.filter(k => k !== key)
  next.splice(next.indexOf(target) + Number(after), 0, key)
  return next.every((k, i) => k === order[i]) ? order : next
}

// Match both ends against the full snapshot, before status, search or machine
// filters. A stored session ID (including a lineage alias) is local to a route.
function linkKey(route, id) {
  const parts = [route?.connectionId, route?.profile, route?.targetProfile, route?.installId, id]
  if (parts.every(s => typeof s === 'string' && s.trim())) return JSON.stringify(parts)
}

export function linkedWork(rows, links) {
  const linked = new Map()
  if (!Array.isArray(links) || !links.length) return linked
  const aliases = new Map()
  for (const row of rows) {
    if (row.pending) continue
    const agent = row.agent
    const route = { ...agent, targetProfile: agent.targetProfile || agent.profile }
    for (const id of new Set([row.id, row.resolved_id, row._lineage_root_id])) {
      const key = linkKey(route, id)
      if (key) aliases.set(key, aliases.has(key) ? null : row)
    }
  }
  const resolve = end => aliases.get(linkKey(end, end?.sessionId))
  const parents = new Map()
  for (const pair of links) {
    const parent = resolve(pair?.parent), child = resolve(pair?.child)
    if (!parent || !child || parent === child) continue
    parents.set(child, parents.has(child) && parents.get(child) !== parent ? null : parent)
  }
  // Don't guess between conflicting parents. If a child is also coordinating
  // work, show it just once, at the head of its own group.
  for (const [child, parent] of parents) {
    if (!parent) continue
    linked.set(parent.key, parent)
    if (!linked.has(child.key)) linked.set(child.key, parent)
  }
  return linked
}

// Apply groups to one already sorted, filtered status. Never change the
// underlying queue or pull a Working chat into Ready with its siblings.
export function groupRows(rows, folders, linked) {
  const membership = new Map(), blocks = new Map()
  for (const folder of folders) for (const key of folder.keys) membership.set(key, folder)
  for (const row of rows) {
    const coordinator = linked?.get(row.key)
    const folder = coordinator ? undefined : membership.get(row.key)
    const slot = coordinator || folder || row
    if (!blocks.has(slot)) blocks.set(slot, { folder, coordinator, rows: [] })
    const members = blocks.get(slot).rows
    if (coordinator?.key === row.key) members.unshift(row)
    else members.push(row)
  }
  return [...blocks.values()]
}

export function assignFolder(folders, key, name) {
  const next = folders.map(folder => ({ ...folder, keys: folder.keys.filter(k => k !== key) }))
  if (name) {
    const target = next.find(f => f.name === name)
    if (target) target.keys.push(key)
    else next.push({ name, keys: [key], closed: [] })
  }
  return next.filter(f => f.keys.length)
}

// A row carries its key and original folder (if any). A header carries just
// the folder name. Resolve both against the full, current status, not the
// filtered or folded subset the pointer happened to see.
export function applyDrop(order, folders, source, target, position, linked) {
  if (linked?.size) {
    // Reorder only free slots. Even dragging a whole manual folder must
    // leave its currently linked members in place, with membership intact.
    const movable = order.filter(key => !linked.has(key))
    const moved = applyDrop(movable, folders, source, target, position)
    if (!moved) return null
    let index = 0
    return { folders: moved.folders, order: order.map(key => linked.has(key) ? key : moved.order[index++]) }
  }
  const blocks = groupRows(order.map(key => ({ key })), folders)
  const locate = ({ key, folder }) => blocks.find(block =>
    block.folder?.name === folder && (key ? block.rows.some(r => r.key === key) : !!folder))
  const from = locate(source), to = locate(target)
  const inside = position === 'inside', after = position === 'after'
  if (!from || (!to && (target.key || target.folder))) return null
  if (inside && (!source.key || !to?.folder || from === to)) return null
  if (!source.key && (from === to || (target.key && target.folder))) return null
  if (source.key && target.key && source.folder === target.folder) {
    const next = moveWork(order, source.key, target.key, after, folders)
    return next === order ? null : { order: next, folders }
  }

  const destination = inside || target.key ? target.folder : undefined
  const membership = source.key && destination !== source.folder
    ? assignFolder(folders, source.key, destination) : folders
  // Flatten in visual order before splicing: removing the first child of
  // a group must not move its other children past an intervening loose row.
  const flat = blocks.flatMap(block => block.rows.map(row => row.key))
  const moving = source.key ? [source.key] : from.rows.map(row => row.key)
  const anchor = target.key || (after || inside ? to?.rows.at(-1)?.key : to?.rows[0].key)
  const index = anchor ? flat.indexOf(anchor) + Number(after || inside) : after ? flat.length : 0
  const excluded = new Set(moving)
  const keep = key => !excluded.has(key)
  const next = [...flat.slice(0, index).filter(keep), ...moving, ...flat.slice(index).filter(keep)]
  if (membership === folders && next.every((key, i) => key === flat[i])) return null
  return { order: next, folders: membership }
}

const dragItem = '[data-work], [data-folder]'
const linkedBlock = '[data-linked-group]'
function descriptor(node) {
  return { key: node.dataset.work, folder: node.closest('[data-folder]')?.dataset.folder }
}

// Lines mean insertion at that indentation; a highlighted header means join.
// The gutter and outer edges are exits even if every chat is grouped.
// null marks a protected area that also vetoes a previously drawn line.
function dropAt(d) {
  const hit = d.section.ownerDocument.elementFromPoint(d.x, d.y)
  if (!hit || !d.list.contains(hit)) return
  if (hit.closest(linkedBlock)) return null
  const section = hit.closest('[data-lane]')
  if (section !== d.section) {
    if (hit === d.list && d.y >= d.section.getBoundingClientRect().bottom && !d.section.nextElementSibling)
      return [d.section, 'after']
    return
  }
  const item = hit.closest(dragItem)
  if (!item) {
    if (hit.closest('.ha-group')) return [section, 'before']
    if (hit === section) {
      const next = [...section.children].find(el => el.matches(`${dragItem}, ${linkedBlock}`) && el.getBoundingClientRect().top > d.y)
      if (next?.matches(linkedBlock)) return null
      return next ? [next, 'before'] : [section, 'after']
    }
    return
  }
  const folder = item.closest('[data-folder]')
  if (folder) {
    const box = folder.getBoundingClientRect()
    if (!d.origin.key || !item.dataset.work || d.y >= box.bottom - 5) {
      if (folder === d.source) return
      const head = hit.closest('.ha-folder-head')?.getBoundingClientRect()
      if (d.origin.key && head && d.y > box.top + 6 && d.y < box.bottom - 5 &&
          d.origin.folder !== folder.dataset.folder) return [folder, 'inside']
      // Dropping one header on another must work in both directions, even
      // when the destination is taller than the viewport.
      if (!d.origin.key && head) {
        const down = d.source.getBoundingClientRect().top < head.top
        return [folder, d.y < head.top + head.height * (down ? .4 : .6) ? 'before' : 'after']
      }
      return [folder, d.y < box.top + box.height / 2 ? 'before' : 'after']
    }
  }
  if (item === d.source) return
  const box = item.getBoundingClientRect()
  return [item, d.y < box.top + box.height / 2 ? 'before' : 'after']
}

// Pointer capture keeps a drag inside Activity. No host session moves or
// native drop payloads. Track keys (never indexes) across live refreshes.
export function workDrag(commit) {
  let drag, suppress
  function finish(drop) {
    if (!drag) return
    const { button, started, source, origin, target, position, section, frame, pointer } = drag
    drag = null
    cancelAnimationFrame(frame)
    if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer)
    source.removeAttribute('data-moving')
    target?.removeAttribute('data-insert')
    if (!started) return
    suppress = button
    if (drop && section.isConnected && section.contains(source) && target && section.contains(target))
      commit(origin, descriptor(target), position, section.dataset.lane)
  }
  function update() {
    const d = drag
    if (!d?.started || !d.source.isConnected) return finish(false)
    const box = d.list.getBoundingClientRect()
    const speed = d.y < box.top + 24 ? -8 : d.y > box.bottom - 24 ? 8 : 0
    if (speed) d.list.scrollTop += speed
    d.target?.removeAttribute('data-insert')
    const [target, position] = dropAt(d) || []
    d.target = target
    d.position = position
    if (target) target.dataset.insert = position
    if (speed) d.frame = requestAnimationFrame(update)
  }
  return {
    cancel: () => finish(false),
    events: {
      onPointerDown(e) {
        if (!e.isPrimary || e.button !== 0 || e.pointerType === 'touch') return
        finish(false)
        suppress = null
        const button = e.currentTarget, source = button.closest(dragItem)
        drag = { button, source, origin: descriptor(source), pointer: e.pointerId, section: source.closest('[data-lane]'),
          list: source.closest('.ha-list'), x: e.clientX, y: e.clientY }
        button.setPointerCapture(e.pointerId)
      },
      onPointerMove(e) {
        if (!drag || drag.pointer !== e.pointerId) return
        if (!drag.started && Math.hypot(drag.x - e.clientX, drag.y - e.clientY) < 5) return
        drag.started = true
        drag.source.dataset.moving = ''
        drag.x = e.clientX
        drag.y = e.clientY
        cancelAnimationFrame(drag.frame)
        update()
      },
      onPointerUp(e) {
        if (drag?.pointer !== e.pointerId) return
        // A live update can put a linked block under a stationary pointer.
        // Never commit a stale insertion line through the new heading or rows.
        finish(!!drag.target && dropAt({ ...drag, x: e.clientX, y: e.clientY }) !== null)
      },
      onLostPointerCapture(e) { if (drag?.pointer === e.pointerId) finish(false) },
      onPointerCancel(e) { if (drag?.pointer === e.pointerId) finish(false) },
      onClickCapture(e) {
        if (suppress === e.currentTarget && e.detail !== 0) {
          suppress = null
          e.preventDefault()
          e.stopPropagation()
        }
      },
      onKeyDown(e) {
        if (e.key === 'Escape' && drag) {
          e.stopPropagation()
          finish(false)
        }
        if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return
        e.preventDefault()
        e.stopPropagation()
        const source = e.currentTarget.closest(dragItem)
        const after = e.key === 'ArrowDown'
        const step = after ? 'nextElementSibling' : 'previousElementSibling'
        let sibling = source?.[step]
        while (sibling?.matches(linkedBlock) && !sibling.matches(dragItem)) sibling = sibling[step]
        if (sibling?.matches(dragItem))
          commit(descriptor(source), descriptor(sibling), after ? 'after' : 'before', source.closest('[data-lane]').dataset.lane)
      },
    },
  }
}
