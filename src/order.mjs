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

// Apply folders to one already sorted, filtered status. Never change the
// underlying queue or pull a Working chat into Ready with its siblings.
export function groupRows(rows, folders) {
  const membership = new Map(), blocks = new Map()
  for (const folder of folders) for (const key of folder.keys) membership.set(key, folder)
  for (const row of rows) {
    const folder = membership.get(row.key)
    const slot = folder || row
    if (!blocks.has(slot)) blocks.set(slot, { folder, rows: [] })
    blocks.get(slot).rows.push(row)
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

// Pointer capture keeps a drag inside Activity. No host session moves or
// native drop payloads. Track keys (never indexes) across live refreshes.
export function workDrag(commit) {
  let drag, suppress
  function finish(drop) {
    if (!drag) return
    const { button, started, source, target, after, frame, pointer } = drag
    drag = null
    cancelAnimationFrame(frame)
    if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer)
    source.removeAttribute('data-moving')
    target?.removeAttribute('data-insert')
    if (!started) return
    suppress = button
    if (drop && source.isConnected && target?.isConnected &&
        source.dataset.group === target.dataset.group && source.closest('section') === target.closest('section')) {
      commit(source.dataset.work, target.dataset.work, after, source.dataset.group)
    }
  }
  function update() {
    const d = drag
    if (!d?.started || !d.source.isConnected) return finish(false)
    const box = d.list.getBoundingClientRect()
    const speed = d.y < box.top + 24 ? -8 : d.y > box.bottom - 24 ? 8 : 0
    if (speed) d.list.scrollTop += speed
    const row = d.section.ownerDocument.elementFromPoint(d.x, d.y)?.closest('[data-work]')
    d.target?.removeAttribute('data-insert')
    d.target = null
    if (row && row !== d.source && row.closest('section') === d.section) {
      d.target = row
      const rect = row.getBoundingClientRect()
      d.after = d.y >= rect.top + rect.height / 2
      row.dataset.insert = d.after ? 'after' : 'before'
    }
    if (speed) d.frame = requestAnimationFrame(update)
  }
  return {
    cancel: () => finish(false),
    events: {
      onPointerDown(e) {
        if (!e.isPrimary || e.button !== 0 || e.pointerType === 'touch') return
        finish(false)
        suppress = null
        const button = e.currentTarget, source = button.closest('[data-work]')
        drag = { button, source, pointer: e.pointerId, section: source.closest('section'),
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
      onPointerUp(e) { if (drag?.pointer === e.pointerId) finish(true) },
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
        const source = e.currentTarget.closest('[data-work]')
        const after = e.key === 'ArrowDown'
        const sibling = after ? source.nextElementSibling : source.previousElementSibling
        if (sibling?.dataset.work && sibling.dataset.group === source.dataset.group)
          commit(source.dataset.work, sibling.dataset.work, after, source.dataset.group)
      },
    },
  }
}
