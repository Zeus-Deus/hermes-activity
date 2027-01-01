import * as SDK from '@hermes/plugin-sdk'
import { createElement as h, useEffect, useMemo, useRef, useState } from 'react'
import { createSync, reviewKeys, applyReview, syncOrder } from './sync.mjs'
import { alignWork, applyDrop, workDrag, assignFolder, groupRows, linkedWork } from './order.mjs'
import { merge, act, routeFor, sourceKey, revOf, sameReceipt } from './queue.mjs'
import { laterChoices, toFields, fromFields, applyLater, endedLater, laterTurn, wakeOrder, wakeLabel } from './later.mjs'
import { applyBots, botKey, botState, botSummary, reopen } from './bots.mjs'
import { collect, openBot, agentName, device, matches, orderedAgents, pickerChoices, enterChoice, ownsDraft, hoverProvider, pinTarget, renameChat } from './sources.mjs'

const {
  host,
  Button,
  Input,
  Codicon,
  AgentOrb,
  SessionStatusDot,
  icons,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  useQuery,
  useI18n,
  useValue,
} = SDK
const id = 'hermes-activity'
const paneId = `${id}:queue`
// Linked Work owns this optional cache entry. Observe only, never seed it,
// fetch links from gateways, persist them or remove the publisher's query.
const linkedKey = ['hermes-linked-work', 'session-links', 'v1']
const readLinks = () => SDK.queryClient.getQueryData(linkedKey) ?? []
const groups = {
  need: 'Needs you',
  ready: 'Ready for review',
  work: 'Working',
  stale: 'Status unavailable',
  bots: 'Bots',
  later: 'Later',
  past: 'Settled',
  history: 'From Chats',
}
const style = `
[data-hermes-activity] {
 --muted:var(--ui-text-secondary);
 --brand:var(--portal-text-brand,var(--ui-accent));
 --hover:var(--portal-sidebar-hover,var(--ui-control-active-background));
 --line:var(--ui-stroke-secondary); --gap:.45rem;
 --control:var(--portal-radius-control,3px);
 --action:var(--portal-sidebar-action,var(--hover));
 --press:var(--portal-sidebar-press,var(--hover));
 --rim:var(--portal-sidebar-action-rim,var(--line));
 --ring:var(--portal-focus-ring-width,2px) solid var(--portal-focus-ring-color,var(--brand));
 height:100%; min-height:0; display:flex; flex-direction:column; position:relative;
 font: .875rem/1.35 var(--portal-font-body,sans-serif); color:var(--ui-text-primary);
 container:activity / inline-size;
}
[data-hermes-activity] button {cursor:pointer; -webkit-app-region:no-drag}
[data-hermes-activity] button:disabled {opacity:.48;cursor:default}
[data-hermes-activity] button:focus-visible {outline:2px solid var(--brand);outline-offset:-2px}
/* Header: Chats' own insets. Native takes its last 12px from the column gap; this pane has no
   column gap, so the full bottom inset stays here and the split still starts 90px down. */
[data-hermes-activity] .ha-head {display:flex;flex-shrink:0;align-items:flex-start;justify-content:space-between;gap:var(--portal-sidebar-action-gap,.625rem);padding:var(--portal-sidebar-head-top,1rem) var(--portal-sidebar-head-end,1rem) var(--portal-sidebar-head-bottom,1rem) var(--portal-sidebar-head-start,1rem)}
[data-hermes-activity] .ha-title {display:flex;min-width:0;align-items:center;gap:.5rem;margin-right:auto;color:var(--ui-text-primary);font:var(--portal-weight-display,300) var(--portal-sidebar-wordmark-size,1.8rem)/var(--portal-sidebar-wordmark-line,2.2rem) var(--portal-font-display,sans-serif);letter-spacing:var(--portal-sidebar-wordmark-tracking,-.04em)}
[data-hermes-activity] .ha-title span {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-hermes-activity] .ha-title svg {flex:none;color:var(--muted)}
[data-hermes-activity] .ha-tools {display:flex;flex-shrink:0;align-items:center;gap:.25rem;-webkit-app-region:no-drag}
/* The 30px square on the action fill that Chats gives mark read, filter and search. */
[data-hermes-activity] :is(.ha-tools,.ha-find) button {width:var(--portal-sidebar-search-button,1.875rem);height:var(--portal-sidebar-search-button,1.875rem);min-width:0;flex-shrink:0;padding:0;border-radius:var(--control);background:var(--action);color:var(--ui-text-secondary)}
[data-hermes-activity] :is(.ha-tools,.ha-find,.ha-start) button svg {width:1rem;height:1rem;flex:none}
[data-hermes-activity] :is(.ha-tools,.ha-find) button:hover {background:var(--hover);color:var(--ui-text-primary)}
[data-hermes-activity] :is(.ha-tools,.ha-find) button:is([aria-pressed=true],[aria-expanded=true],[data-state=open]) {background:var(--press);color:var(--ui-text-primary)}
[data-hermes-activity] :is(.ha-tools,.ha-find,.ha-start) button:focus-visible {outline:var(--ring);outline-offset:var(--portal-focus-ring-inset,-2px);box-shadow:none}
[data-hermes-activity] .ha-pad {margin:0 var(--portal-sidebar-gutter,1rem) var(--portal-sidebar-actions-gap,.75rem)}
/* New chat's slab: 40px, the control radius, the action fill and no rim. Two actions share it,
   split by the rule native draws before its agent picker. */
[data-window-start][data-window-top]:not([data-zone-header]) [data-hermes-activity] {border-start-start-radius:calc(var(--portal-radius-frame) - var(--frame-stroke-width))}
[data-window-start][data-window-bottom] [data-hermes-activity] {border-end-start-radius:calc(var(--portal-radius-frame) - var(--frame-stroke-width))}
[data-hermes-activity] .ha-start {display:flex;flex-shrink:0;min-height:var(--portal-row-panel,2.5rem);border-radius:var(--control);background:var(--action);overflow:hidden}
[data-hermes-activity] .ha-start > button {display:flex;flex:1 1 auto;min-width:0;height:auto;align-items:center;justify-content:flex-start;gap:var(--portal-sidebar-action-gap,.625rem);padding:0 var(--portal-sidebar-action-pad,.75rem);border-radius:0;background:transparent;color:var(--ui-text-primary);font:var(--portal-sidebar-action-weight,500) var(--portal-type-ui-size,.875rem)/var(--portal-sidebar-row-line,1.25rem) var(--portal-font-body,sans-serif)}
[data-hermes-activity] .ha-start > button > span {min-width:0;overflow:hidden;text-align:start;text-overflow:ellipsis;white-space:nowrap}
[data-hermes-activity] .ha-start > button + button {flex:0 1 auto;border-inline-start:1px solid var(--rim)}
[data-hermes-activity] .ha-start > button:hover,[data-hermes-activity] .ha-row:hover,[data-hermes-activity] .ha-action:hover,[data-hermes-activity] .ha-row:focus-within {background:var(--hover)}
[data-hermes-activity] .ha-start > button:active {background:var(--press)}
[data-hermes-activity] .ha-list {overflow:auto;min-height:0;flex:1;scrollbar-width:thin;padding:0 var(--portal-sidebar-gutter,1rem) .7rem}
[data-hermes-activity] .ha-group {width:100%;display:flex;align-items:center;gap:.45rem;color:var(--muted);font:500 .8rem/1.3 var(--portal-font-signal,monospace);padding:1rem .7rem .55rem}
[data-hermes-activity] .ha-group span {background:var(--portal-sidebar-card,var(--hover));font-size:.72rem;border-radius:.4rem;padding:.08rem .36rem}
[data-hermes-activity] .ha-group svg {margin-left:auto}
[data-hermes-activity] .ha-folder {border-radius:var(--control);margin-block:.3rem;--rail:color-mix(in srgb,var(--muted) 32%,transparent)}
[data-hermes-activity] .ha-folder-head {position:relative;display:flex;align-items:center;border-radius:inherit}
[data-hermes-activity] .ha-folder-head:hover {background:var(--hover)}
[data-hermes-activity] .ha-fold {display:flex;align-items:center;gap:.45rem;min-width:0;width:100%;padding:.55rem .88rem .55rem .36rem;font-weight:550}
[data-hermes-activity] .ha-fold svg {flex:none}
[data-hermes-activity] .ha-fold svg:first-child {color:var(--muted)}
[data-hermes-activity] .ha-fold svg:nth-child(2) {color:var(--folder)}
[data-hermes-activity] .ha-fold span {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-hermes-activity] .ha-fold small {margin-inline-start:auto;color:var(--muted);font-weight:400}
[data-hermes-activity] .ha-folder-head:has(.ha-action):is(:hover,:focus-within) small {visibility:hidden}
[data-hermes-activity] .ha-folder-head:is(:hover,:focus-within) .ha-action {opacity:1;pointer-events:auto}
[data-hermes-activity] .ha-folder .ha-row {margin-inline-start:1.55rem}
[data-hermes-activity] .ha-folder .ha-row::before {content:"";position:absolute;inset-inline-start:-.78rem;top:-.14rem;height:calc(50% + .14rem);width:.7rem;border-inline-start:1px solid var(--rail);border-bottom:1px solid var(--rail);border-end-start-radius:.5rem;pointer-events:none}
[data-hermes-activity] .ha-folder .ha-row:not(:last-child) .ha-open::before {content:"";position:absolute;inset-inline-start:-.78rem;top:calc(50% - .5rem);bottom:0;border-inline-start:1px solid var(--rail);pointer-events:none}
/* Bots: folded, the section becomes the Bot Chat button; hovering that button peeks at it. */
.ha-stack {display:flex;flex:none;align-items:center}
.ha-stack > span {position:relative;display:grid;border-radius:50%;box-shadow:0 0 0 2px var(--ha-cut,var(--portal-sidebar-card,var(--ui-bg-elevated)))}
.ha-stack > span + span {margin-inline-start:-.1rem}
.ha-stack > span:nth-child(1) {z-index:2}
.ha-stack > span:nth-child(2) {z-index:1}
[data-hermes-activity] .ha-start > button > .ha-count {flex:none}
.ha-count::before {content:"";display:inline-block;width:.42rem;height:.42rem;margin-inline-end:.38rem;vertical-align:.08rem;border-radius:50%;background:var(--ui-text-primary)}
.ha-count[data-state=work]::before {background:var(--portal-text-brand,var(--ui-accent));animation:ha-breathe 1.8s ease-in-out infinite}
.ha-count[data-state=need]::before {background:var(--portal-sidebar-amber,var(--ui-warning))}
.ha-stack > span::after,.ha-peek .ha-orb::after {content:"";position:absolute;right:-.1rem;bottom:-.1rem;width:.42rem;height:.42rem;border-radius:50%;background:var(--portal-text-brand,var(--ui-accent));box-shadow:0 0 0 1.5px var(--ui-bg-elevated)}
.ha-peek .ha-orb:not([data-state])::after {display:none}
:is(.ha-stack > span,.ha-peek .ha-orb)[data-state=need]::after {background:var(--portal-sidebar-amber,var(--ui-warning))}
:is(.ha-stack > span,.ha-peek .ha-orb)[data-state=new]::after {background:var(--ui-text-primary)}
:is(.ha-stack > span,.ha-peek .ha-orb)[data-state=work]::after {animation:ha-breathe 1.8s ease-in-out infinite}
@keyframes ha-breathe {50% {opacity:.5}}
@media (prefers-reduced-motion:reduce) {:is(.ha-stack > span,.ha-peek .ha-orb)::after,.ha-count::before {animation:none!important}}
[data-hermes-activity] .ha-start > button > span.ha-stack {overflow:visible}
[data-hermes-activity] .ha-start > button + button:has(.ha-stack,.ha-count) {flex:0 0 auto;max-width:68%;gap:.5rem;padding-inline:.65rem}
[data-hermes-activity] .ha-start > button > .ha-needs {color:var(--portal-sidebar-amber,var(--ui-warning))}
.ha-peek {font-size:.85rem;color:var(--ui-text-primary)}
.ha-peek > div {display:grid;gap:.1rem;max-height:min(28rem,65vh);overflow:auto;scrollbar-width:thin}
.ha-peek button {display:flex;align-items:center;gap:.65rem;width:100%;min-width:0;padding:.4rem .5rem;border-radius:.5rem;text-align:start}
.ha-peek button:is(:hover,:focus-visible) {background:var(--portal-sidebar-hover,var(--ui-control-active-background))}
.ha-peek .ha-orb {position:relative;display:grid;flex:none}
.ha-peek .ha-who {min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ha-peek small {color:var(--ui-text-secondary);font-size:.76rem}
.ha-peek .ha-who small {margin-inline-start:.4rem}
.ha-peek [data-state=work] > small {color:var(--portal-text-brand,var(--ui-accent))}
.ha-peek [data-state=need] > small {color:var(--portal-sidebar-amber,var(--ui-warning))}
.ha-peek [data-state=new] > small {color:var(--ui-text-primary);font-weight:600}
.ha-peek .ha-unfold {border-top:1px solid var(--ui-stroke-secondary);border-radius:0 0 .5rem .5rem;margin-top:.25rem;color:var(--ui-text-secondary);font-size:.78rem}
.ha-peek [data-state=new] .ha-who {font-weight:600}
.ha-peek .ha-who small {font-weight:400}
[data-hermes-activity] .ha-live.ha-new {color:var(--ui-text-primary)}
.ha-when-hint {margin-inline-start:auto;padding-inline-start:1.4rem;color:var(--ui-text-secondary);font-size:.78rem}
.ha-when {display:flex;gap:.6rem}
.ha-when label {display:grid;gap:.3rem;flex:1;font-size:.78rem;color:var(--ui-text-secondary)}
:root.dark .ha-when input {color-scheme:dark}
[data-hermes-activity] .ha-foot {border-top:1px solid var(--line);padding:.25rem var(--portal-sidebar-gutter,1rem) .6rem}
[data-hermes-activity] .ha-foot .ha-past {border:0;padding:0}
[data-hermes-activity] .ha-foot .ha-group {padding-block:.5rem}
[data-hermes-activity] .ha-foot > section {max-height:42vh;overflow:auto;scrollbar-width:thin}
[data-hermes-activity] .ha-group em {font-style:normal;font-weight:400;font-size:.76rem;margin-left:auto}
[data-hermes-activity] .ha-group em + svg {margin-left:0}
[data-hermes-activity] .ha-action.ha-defer {right:2.3rem}
[data-hermes-activity] .ha-action[data-state=open] {opacity:1;pointer-events:auto;background:var(--hover)}
[data-hermes-activity] .ha-row:is(:hover,:focus-within,:has([data-state=open])):has(.ha-defer) .ha-text {padding-right:3.1rem}
[data-hermes-activity] .ha-row:is(:hover,:focus-within,:has([data-state=open])):has(.ha-defer) .ha-time {display:none}
[data-hermes-activity] .ha-past {border-top:1px solid var(--line);padding:.25rem var(--portal-sidebar-gutter,1rem) .6rem}
[data-hermes-activity] .ha-row {position:relative;display:flex;align-items:center;border-radius:var(--portal-sidebar-machine-radius,.65rem);margin-block:.12rem}
[data-hermes-activity] :is([data-lane],[data-folder]) {position:relative}
[data-hermes-activity] [data-lane]:has([data-folder]) {padding-bottom:.55rem}
[data-hermes-activity] :is([data-work] .ha-open,[data-folder] .ha-fold:enabled) {cursor:grab;user-select:none}
[data-hermes-activity] [data-moving] {opacity:.55}
[data-hermes-activity] [data-moving] :is(.ha-open,.ha-fold) {cursor:grabbing}
[data-hermes-activity] [data-insert=inside] > .ha-folder-head {box-shadow:inset 0 0 0 2px var(--folder);background:color-mix(in srgb,var(--folder) 16%,transparent)}
[data-hermes-activity] [data-insert]:not([data-insert=inside])::after {content:"";position:absolute;inset-inline:0;height:2px;pointer-events:none;background:var(--brand);border-radius:1px;z-index:2}
[data-hermes-activity] [data-insert=before]::after {top:-2px}
[data-hermes-activity] [data-insert=after]::after {bottom:-2px}
[data-hermes-activity] .ha-row[aria-current=true] {background:var(--portal-sidebar-row-selected,var(--hover));box-shadow:inset 0 0 0 1px var(--portal-sidebar-row-selected-rule,var(--brand))}
[data-hermes-activity] .ha-open {min-width:0;width:100%;display:flex;gap:.65rem;align-items:center;text-align:left;padding:var(--gap) .72rem;border-radius:inherit}
[data-hermes-activity] .ha-orb {position:relative;flex-shrink:0;display:grid;place-items:center}
[data-hermes-activity] .ha-dot {position:absolute;bottom:-1px;right:-1px}
[data-hermes-activity] .ha-text {min-width:0;flex:1;display:grid;gap:2px}
[data-hermes-activity] .ha-line,.ha-tip .ha-line {display:flex;align-items:center;gap:.35rem;min-width:0;color:var(--muted,var(--ui-text-secondary));font-size:.78rem;line-height:1.35}
[data-hermes-activity] .ha-label {line-height:1.45;font-size:.875rem;font-weight:500;color:var(--ui-text-primary)}
[data-hermes-activity] .ha-line>span:first-child {white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
[data-hermes-activity] .ha-project {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
[data-hermes-activity] .ha-fresh {font-weight:650}
[data-hermes-activity] .ha-time,[data-hermes-activity] .ha-live {margin-left:auto;font-size:.76rem;font-weight:400;color:var(--muted);flex:none;white-space:nowrap}
[data-hermes-activity] .ha-live {color:var(--brand)}
[data-hermes-activity] .ha-warn {color:var(--portal-sidebar-amber,var(--ui-warning))}
[data-hermes-activity] .ha-action {display:grid;place-items:center;width:1.8rem;height:1.8rem;border-radius:.45rem;color:var(--ui-text-secondary);position:absolute;right:.4rem;top:50%;transform:translateY(-50%);opacity:0;pointer-events:none}
[data-hermes-activity] .ha-row:is(:hover,:focus-within) .ha-action,[data-hermes-activity] .ha-action.ha-always {opacity:1;pointer-events:auto}
[data-hermes-activity] .ha-row:is(:hover,:focus-within):has(.ha-action) .ha-time,[data-hermes-activity] .ha-row:has(.ha-always) .ha-time {visibility:hidden}
[data-hermes-activity] .ha-row:has(.ha-action) .ha-label {padding-right:.25rem}
[data-hermes-activity] .ha-sync {padding:.85rem .65rem;color:var(--muted);font-size:.8125rem;line-height:1.55}
[data-hermes-activity] .ha-sync strong {display:block;font-size:.95rem;font-weight:600;color:var(--ui-text-primary);overflow-wrap:anywhere;margin:.12rem 0 .45rem}
[data-hermes-activity] .ha-sync-state {display:flex;align-items:center;gap:.4rem;color:var(--ui-text-primary);margin-bottom:.25rem}
[data-hermes-activity] .ha-sync-state svg {color:var(--brand);flex:none}
[data-hermes-activity] .ha-sync-actions {display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin-top:.85rem}
[data-hermes-activity] .ha-sync-actions button {color:var(--muted);font-weight:500;min-height:1.95rem;padding:0 .6rem;border-radius:var(--control)}
[data-hermes-activity] .ha-sync-actions button:first-child {color:var(--ui-text-primary);background:var(--action);box-shadow:inset 0 0 0 1px var(--rim)}
[data-hermes-activity] .ha-sync-actions button:hover {background:var(--hover);color:var(--ui-text-primary)}
[data-hermes-activity] .ha-note {padding:1rem .7rem;color:var(--muted);font-size:.83rem;line-height:1.5}
[data-hermes-activity] .ha-link {color:var(--brand);font-size:.8rem;margin:.5rem .7rem;text-align:left}
/* Search takes the split's 40px row on a rim instead of a fill, so the list under it never moves. */
[data-hermes-activity] .ha-find {display:flex;flex-shrink:0;align-items:center;gap:.25rem}
[data-hermes-activity] .ha-find input {flex:1;min-width:0;height:var(--portal-row-panel,2.5rem);padding-inline:var(--portal-sidebar-action-pad,.75rem);border:1px solid var(--rim);border-radius:var(--control);font-size:var(--portal-type-ui-size,.875rem);line-height:1.4}
[data-hermes-activity] .ha-filter {display:flex;justify-content:space-between;font-size:.8rem;align-items:center;color:var(--brand);gap:.5rem}
[data-hermes-activity] .ha-notice {display:flex;align-items:center;gap:.5rem;padding:.5rem .7rem;font-size:.8rem;color:var(--ui-text-secondary);background:var(--hover);border-radius:.5rem}
[data-hermes-activity] .ha-notice button {margin-left:auto;color:var(--brand)}
/* SDK tooltip content is portaled outside the pane. Replace the inverted hint
   surface and its ink together, using the same tokens as Desktop's floating UI. */
.hermes-activity-card[data-slot=tooltip-content] {
 width:17.5rem;max-width:min(calc(100vw - 1.5rem),var(--radix-tooltip-content-available-width,17.5rem));
 padding:.84rem .96rem;background:var(--ui-bg-elevated);color:var(--ui-text-primary);
 border:1px solid var(--ui-stroke-secondary);border-radius:var(--portal-radius-floating,.65rem);
 box-shadow:var(--portal-shadow-floating);font-family:var(--portal-font-body,inherit);font-weight:400;
}
.hermes-activity-card [data-slot=tooltip-arrow] {visibility:hidden}
.hermes-activity-card .ha-tip {display:grid;gap:.38rem;text-align:left;overflow-wrap:anywhere;white-space:normal}
.hermes-activity-card .ha-tip strong {font-size:.875rem;line-height:1.4;margin-bottom:.18rem;font-weight:600}
.hermes-activity-card .ha-line {gap:.56rem;color:var(--ui-text-secondary);align-items:flex-start;font-size:.81rem;line-height:1.4}
.hermes-activity-card .ha-line svg {flex:none;margin-top:.11rem}
.hermes-activity-card .ha-tip-state {border-top:1px solid var(--ui-stroke-secondary);margin-top:.3rem;padding-top:.57rem;color:var(--ui-text-secondary);font-size:.77rem}
:root[data-portal-sidebar=slim] [data-hermes-activity] .ha-open {padding-block:.24rem}
@media (hover:none) { [data-hermes-activity] .ha-action {opacity:1;pointer-events:auto} [data-hermes-activity] .ha-row:has(.ha-action) .ha-open {padding-right:2.25rem} [data-hermes-activity] .ha-row:has(.ha-defer) .ha-open {padding-right:4.1rem} [data-hermes-activity] .ha-row:has(.ha-action) .ha-label {padding-right:0} [data-hermes-activity] .ha-row:has(.ha-action) .ha-time {visibility:visible!important} }
@container activity (max-width:290px) { [data-hermes-activity] .ha-list {padding-inline:.4rem} }
@container activity (max-width:270px) { [data-hermes-activity] .ha-title {font-size:1.5rem} }
@container activity (max-width:250px) { [data-hermes-activity] .ha-start > button {gap:.375rem;padding-inline:.5rem} }
`
const icon = (name, size = 16) => h(icons[name], { size, 'aria-hidden': true })
const tool = (title, onClick, child, active) =>
  h(
    SDK.Tip,
    { label: title },
    h(
      Button,
      { size: 'icon', variant: 'ghost', onClick, 'aria-label': title, 'aria-pressed': active },
      child,
    ),
  )
const item = (label, onSelect, checked = false) =>
  h(DropdownMenuItem, { key: label, onSelect }, label, checked && icon('Check'))
// Later and Bots show a row elsewhere; its receipt keeps the ledger's status.
const sessionOf = (r) => r.resolved_id || r.id
const receipt = (r) => (r.was ? { ...r, group: r.was } : r)
const changed = 'Activity changed. Review the latest turn.'
const laterFailed = 'Could not save Later on this device.'
const seconds = () => Math.floor(Date.now() / 1000)
const clockTime = (at) => new Date(at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
function age(at) {
  const t = Math.max(0, seconds() - at)
  if (!at) return ''
  return t < 60
    ? 'now'
    : t < 3600
      ? `${Math.floor(t / 60)}m`
      : t < 86400
        ? `${Math.floor(t / 3600)}h`
        : `${Math.floor(t / 86400)}d`
}
function info(name, text) {
  return text && h('span', { className: 'ha-line' }, icon(name, 14), text)
}
function avatar(a, r) {
  return h(
    'span',
    { className: 'ha-orb' },
    h(AgentOrb, { size: 27, profile: a.profile, connectionId: a.connectionId }),
    r &&
      !r.offline &&
      !r.ambiguous &&
      h(SessionStatusDot, { className: 'ha-dot', storedSessionId: r.resolved_id || r.id }),
  )
}
function ProviderLine({ row }) {
  const [provider, setProvider] = useState('')
  useEffect(() => {
    let active = true
    hoverProvider(host, row).then(name => { if (active) setProvider(name) })
    return () => { active = false }
  }, [row.key, row.rev, row.model, row.pending, row.offline])
  return provider ? info('Globe', `Provider: ${provider}`) : null
}
function menuAction(label, glyph, onSelect, disabled = false) {
  return h(SDK.ContextMenuItem, { onSelect, disabled },
    h(Codicon, { name: glyph, size: '.875rem', 'aria-hidden': true }), label)
}

const folderIcons = ['FolderOpen', 'Monitor', 'Wrench', 'Star', 'GitBranch', 'MessageCode']
const folderColors = [7, 1, 5, 9, 0, 3]
function folderIcon(folder) {
  return icon(folderIcons.includes(folder.glyph) ? folder.glyph : 'FolderOpen', 16)
}
function NameDialog({ row, folder, folders = [], onSave, onClose }) {
  const { t } = useI18n(), copy = t.sidebar.row
  const [value, setValue] = useState(folder ? folder.name : row.title)
  const [glyph, setGlyph] = useState(folder?.glyph || folderIcons[0])
  const [color, setColor] = useState(folder?.color ?? folderColors[folders.length % folderColors.length])
  const heading = folder ? (folder.name ? 'Edit group' : 'New group') : copy.renameTitle
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const duplicate = folder && folders.some(f => f !== folder && f.name.toLowerCase() === value.trim().toLowerCase())
  const disabled = saving || !value.trim() || duplicate || (!folder && value.trim() === row.title)
  async function submit() {
    if (disabled) return
    setSaving(true)
    try {
      await onSave(folder ? { ...folder, name: value.trim(), glyph, color } : value)
      onClose()
    } catch {
      setFailed(true)
      setSaving(false)
    }
  }
  return h(SDK.Dialog, { open: true, onOpenChange: open => { if (!open && !saving) onClose() } },
    h(SDK.DialogContent, { className: 'max-w-md' },
      h(SDK.DialogHeader, null, h(SDK.DialogTitle, null, heading),
        h(SDK.DialogDescription, null, folder ? 'Group chats on this device without changing their status.' :
          `${agentName(row.agent)} · ${device(row.agent)}`)),
      h(Input, { autoFocus: true, 'aria-label': heading, value, disabled: saving, maxLength: folder ? 50 : undefined,
        placeholder: folder ? 'Group name' : copy.untitledPlaceholder,
        onFocus: e => e.target.select(), onChange: e => setValue(e.target.value),
        onKeyDown: e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit() }
        } }),
      folder && h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '.3rem' } },
        folderIcons.map(name => h(Button, { key: name, variant: glyph === name ? 'secondary' : 'ghost',
          size: 'icon', 'aria-label': name, 'aria-pressed': glyph === name, onClick: () => setGlyph(name),
          title: name, style: { color: SDK.PROFILE_SWATCHES[color],
            outline: glyph === name ? '1px solid currentColor' : undefined } }, icon(name, 19)))),
      folder && h('div', { style: { display: 'flex', gap: '.3rem' } },
        folderColors.map((n, i) => h(Button, { key: n, size: 'icon', variant: 'ghost',
          'aria-label': ['Blue', 'Orange', 'Mint', 'Purple', 'Red', 'Lime'][i],
          'aria-pressed': n === color, onClick: () => setColor(n) },
          h('span', { style: { background: SDK.PROFILE_SWATCHES[n], width: '1.1rem', height: '1.1rem',
            borderRadius: '50%', outline: color === n ? '1px solid currentColor' : 'none', outlineOffset: 3 } })))),
      duplicate && h('div', { role: 'alert' }, 'A group with this name already exists.'),
      failed && h('div', { role: 'alert' }, copy.renameFailed),
      h(SDK.DialogFooter, null,
        h(Button, { variant: 'ghost', disabled: saving, onClick: onClose }, t.common.cancel),
        h(Button, { disabled, onClick: submit }, t.common.save))))
}

// Headings only exist for groups with a listed chat. List every saved group
// here so one whose chats are filtered out, settled or gone can be removed.
function GroupsDialog({ folders, onRemove, onClose }) {
  const { t } = useI18n()
  return h(SDK.Dialog, { open: true, onOpenChange: open => { if (!open) onClose() } },
    h(SDK.DialogContent, { className: 'max-w-md' },
      h(SDK.DialogHeader, null, h(SDK.DialogTitle, null, 'Manage groups'),
        h(SDK.DialogDescription, null, 'Removing a group keeps its chats.')),
      h('div', { style: { maxHeight: '50vh', overflowY: 'auto' } },
        !folders.length && 'No groups.',
        folders.map(f => h('div', { key: f.name, style: { display: 'flex', alignItems: 'center', gap: '.6rem' } },
          h('span', { style: { color: SDK.PROFILE_SWATCHES[f.color], flex: 'none' } }, folderIcon(f)),
          h('span', { style: { flex: 1, minWidth: 0, overflowWrap: 'anywhere' } }, f.name),
          h(Button, { size: 'icon', variant: 'ghost', 'aria-label': `Remove group: ${f.name}`, title: 'Remove group',
            onClick: () => onRemove(f) }, h(Codicon, { name: 'trash', size: '1rem', 'aria-hidden': true }))))),
      h(SDK.DialogFooter, null, h(Button, { variant: 'ghost', onClick: onClose }, t.common.done || 'Done'))))
}

function folderMenu(folder, folders, onGroup) {
  return h(SDK.ContextMenuSub, null,
    h(SDK.ContextMenuSubTrigger, null, icon('FolderOpen', 15), folder ? 'Move to group' : 'Add to group'),
    h(SDK.ContextMenuSubContent, { style: { maxHeight: '65vh', overflowY: 'auto', maxWidth: '18rem' } },
      ...folders.filter(f => f !== folder).map(f => h(SDK.ContextMenuItem, {
        key: f.name, onSelect: () => onGroup(f.name),
      }, h('span', { style: { color: SDK.PROFILE_SWATCHES[f.color] } }, folderIcon(f)), f.name)),
      menuAction('New group…', 'add', () => onGroup()),
      folder && menuAction('Remove from group', 'remove', () => onGroup(null))))
}

function Folder({ folder, coordinator, status, members, tint, search, update, edit, renderRow, isCurrent, drag }) {
  // Both kinds use the same tree. Only manual folders own editable membership.
  const [folded, setFolded] = useState(false)
  const closed = coordinator ? folded : folder.closed.includes(status)
  const expanded = search || (!!coordinator && status === 'need')
  const collapsed = closed && !expanded
  const toggle = () => coordinator ? setFolded(!folded) : update({ ...folder, closed: closed
    ? folder.closed.filter(g => g !== status) : [...folder.closed, status] })
  const color = SDK.PROFILE_SWATCHES[folder?.color ?? folderColors[0]] || 'var(--brand)'
  const name = coordinator ? (coordinator.bot ? agentName(coordinator.agent) : coordinator.title) : folder.name
  const label = coordinator ? `Linked Work · ${name}` : undefined
  const heading = h('button', { className: 'ha-fold', 'aria-expanded': !collapsed, disabled: expanded,
    title: label, onClick: toggle, ...drag },
    icon(collapsed ? 'ChevronRight' : 'ChevronDown', 13),
    coordinator ? h(Codicon, { name: 'git-merge', size: 16, 'aria-hidden': true, style: { color: 'var(--folder)' } }) : folderIcon(folder),
    h('span', null, name), h('small', null, members.length))
  const actions = (Item) => [
    h(Item, { key: 'edit', onSelect: edit }, 'Edit group…'),
    h(Item, { key: 'remove', onSelect: () => update(null) }, 'Remove group'),
  ]
  return h('section', { className: 'ha-folder', 'data-folder': drag ? folder.name : undefined,
    'data-linked-group': coordinator ? '' : undefined, 'aria-label': label, style: { '--folder': color,
    background: tint ? SDK.profileColorSoft(color, 9) : undefined } },
    h('div', { className: 'ha-folder-head' },
      coordinator ? heading : h(SDK.ContextMenu, null,
        h(SDK.ContextMenuTrigger, { asChild: true }, heading),
        h(SDK.ContextMenuContent, null, actions(SDK.ContextMenuItem))),
      !coordinator && h(DropdownMenu, null,
        h(DropdownMenuTrigger, { asChild: true },
          h('button', { className: 'ha-action', 'aria-label': `Group actions: ${folder.name}` }, icon('MoreHorizontal'))),
        h(DropdownMenuContent, { align: 'end' }, actions(DropdownMenuItem)))),
    (collapsed ? members.filter(isCurrent) : members).map(r =>
      renderRow(r, folder, coordinator && (coordinator.key === r.key ? 'parent' : 'child'))))
}

function statusText(r, simple, copy) {
  let status = ''
  if (r.group === 'need') status = simple ? copy.statusNeedsYou : copy.statusNeedsInput
  if (r.group === 'work')
    status = r.children
      ? (simple ? copy.statusDelegatingSimple : copy.statusDelegatingAdvanced)(r.children)
      : r.background
        ? simple
          ? copy.statusBackgroundSimple
          : copy.statusBackgroundAdvanced
        : copy.statusWorking
  if (r.group === 'stale') status = r.offline ? 'Offline' : 'Unknown'
  return status || (r.dock && botState(r) === 'new' ? 'New reply' : '')
}

const statusLabel = (r, simple, copy) => h('span', {
  className: 'ha-live' + (r.group === 'work' ? '' : r.group === 'ready' ? ' ha-new' : ' ha-warn'),
}, statusText(r, simple, copy))

// Hover peeks, click opens the full picker. The peek never takes focus, so
// the keyboard and touch path stays the button itself.
function BotButton({ bots, folded, simple, copy, onPick, onOpen, onUnfold }) {
  const [peek, setPeek] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const soon = (value, ms) => () => { clearTimeout(timer.current); timer.current = setTimeout(() => setPeek(value), ms) }
  const close = (run) => () => { clearTimeout(timer.current); setPeek(false); run() }
  const active = folded && bots.length > 0
  useEffect(() => { if (!active) setPeek(false) }, [active])
  const { bots: busy, parts, text } = botSummary(folded ? bots : [])
  // Past three there is no room for everyone, so count by colour instead of picturing some.
  const button = (extra) => h(Button, { variant: 'ghost', ...extra },
    !text ? icon('MessageCircle') : busy.length <= 3 && h('span', { className: 'ha-stack' },
      busy.map(r => h('span', { key: r.key, 'data-state': botState(r) },
        h(AgentOrb, { size: 20, profile: r.agent.profile, connectionId: r.agent.connectionId })))),
    busy.length > 3
      ? parts.map(([state, words]) => h('span', { key: state, className: 'ha-count', 'data-state': state }, words))
      : h('span', { className: parts[0]?.[0] === 'need' ? 'ha-needs' : undefined }, text || 'Bot Chat'))
  if (!active) return button({ onClick: onPick })
  const hovered = (e) => e.pointerType === 'mouse'
  return h(SDK.Popover, { open: peek, onOpenChange: setPeek },
    h(SDK.PopoverTrigger, { asChild: true }, button({
      'aria-label': `Bot Chat${text ? ': ' + text : ''}`, 'aria-haspopup': undefined,
      onPointerEnter: e => hovered(e) && soon(true, 180)(), onPointerLeave: soon(false, 220),
      onClick: e => { e.preventDefault(); close(onPick)() } })),
    h(SDK.PopoverContent, { variant: 'menu', align: 'end', 'aria-label': 'Active bots', style: { width: '18.5rem' },
      onOpenAutoFocus: e => e.preventDefault(), onCloseAutoFocus: e => e.preventDefault(),
      onPointerEnter: () => clearTimeout(timer.current), onPointerLeave: soon(false, 220) },
      h('div', { className: 'ha-peek' },
        h('div', null, bots.map(r => h('button', { key: r.key, 'data-state': botState(r) || undefined, disabled: r.offline, onClick: close(() => onOpen(r)) },
          h('span', { className: 'ha-orb', 'data-state': botState(r) || undefined },
            h(AgentOrb, { size: 24, profile: r.agent.profile, connectionId: r.agent.connectionId })),
          h('span', { className: 'ha-who' }, agentName(r.agent), h('small', null, device(r.agent))),
          h('small', null, statusText(r, simple, copy) || age(r.at))))),
        h('button', { className: 'ha-unfold', onClick: close(onUnfold) }, icon('ChevronDown', 14), 'Show in the sidebar'))))
}

function LaterDialog({ row, onSave, onClose }) {
  const { t } = useI18n()
  const [value, set] = useState(() => toFields(row.until || laterChoices(seconds()).find(c => c.id === 'tomorrow').until))
  // Keep an untouched deadline as it was: an hour can occur twice in autumn.
  const kept = row.until > seconds() && toFields(row.until)
  const until = kept && kept.date === value.date && kept.time === value.time ? row.until : fromFields(value.date, value.time, seconds())
  const valid = until > seconds()
  const save = () => { if (until > seconds()) { onSave(until); onClose() } }
  const field = (type, label, extra) => h('label', null, label, h(Input, { type, value: value[type], ...extra,
    onChange: e => set({ ...value, [type]: e.target.value }), onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); save() } } }))
  return h(SDK.Dialog, { open: true, onOpenChange: open => { if (!open) onClose() } },
    h(SDK.DialogContent, { className: 'max-w-sm' },
      h(SDK.DialogHeader, null, h(SDK.DialogTitle, null, 'Bring back at'), h(SDK.DialogDescription, null, row.title)),
      h('div', { className: 'ha-when' }, field('date', 'Date', { min: toFields(seconds()).date, max: '9999-12-31', autoFocus: true }), field('time', 'Time')),
      h('div', { role: 'status', style: { fontSize: '.82rem', color: 'var(--ui-text-secondary)' } }, valid
        ? `Returns ${new Date(until * 1000).toLocaleString([], { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}`
        : until ? 'Choose a time in the future.' : 'Choose a valid date and time.'),
      h(SDK.DialogFooter, null, h(Button, { variant: 'ghost', onClick: onClose }, t.common.cancel),
        h(Button, { disabled: !valid, onClick: save }, t.common.save))))
}

// Mounted when a menu opens. Keep the turn the user saw: a refresh can replace
// the row behind an open menu, and a new reply must not be postponed with it.
function LaterItems({ Item, row, onLater }) {
  const [seen] = useState(row)
  return [
    ...laterChoices(seconds()).map(c => h(Item, { key: c.id, onSelect: () => onLater(seen, c.id) }, c.label,
      h('span', { className: 'ha-when-hint' }, c.id === 'week' ? wakeLabel(c.until, seconds(), undefined, true) : clockTime(c.until)))),
    h(Item, { key: 'custom', onSelect: () => onLater(seen, 'custom') }, 'Custom…'),
  ]
}

function Row({ r, active, drag, linkedRole, onLater, onSettle, onOpen, onAction, onRename, onPin, onRead, branch, project, simple, copy, organize }) {
  const name = agentName(r.agent),
    machine = device(r.agent),
    title = r.bot ? name : r.title
  const action = { past: 'Unsettle', history: 'Add to Activity', ready: 'Settle', later: 'Bring back' }[r.group]
  const status = statusText(r, simple, copy)
  const open = h(
    'button',
    { className: 'ha-open', onClick: () => onOpen(), disabled: r.offline || r.pending, ...drag },
    avatar(r.agent, r),
    h(
      'span',
      { className: 'ha-text' },
      h(
        'span',
        { className: 'ha-line ha-label' + (r.fresh ? ' ha-fresh' : '') },
        h('span', null, title),
        r.bot && icon('MessageCircle', 13),
        !status && h('span', { className: 'ha-time' }, r.group === 'later' ? wakeLabel(r.until, seconds()) : age(r.at)),
      ),
      h(
        'span',
        { className: 'ha-line' },
        h('span', null, `${r.bot ? 'Bot chat' : name} · ${machine}`),
        status && statusLabel(r, simple, copy),
        r.back && h('span', { className: 'ha-live' }, 'Back from Later'),
      ),
      project &&
        r.project &&
        h(
          'span',
          { className: 'ha-line' },
          icon('FolderOpen', 13),
          h('span', { className: 'ha-project' }, r.project),
        ),
      branch &&
        r.branch &&
        h(
          'span',
          { className: 'ha-line' },
          icon('GitBranch', 13),
          h('span', { className: 'ha-project' }, r.branch),
        ),
    ),
  )
  // A refresh can replace the row behind an open menu. Review actions apply to
  // the turn that was showing when the menu opened, never to a newer one.
  const [seen, see] = useState(r)
  const row = h(
    'div',
    { className: 'ha-row', 'aria-current': active, 'data-group': r.group,
      'data-work': drag ? r.key : undefined, 'data-linked-role': linkedRole },
    h(
      Tooltip,
      { delayDuration: 350 },
      h(TooltipTrigger, { asChild: true }, open),
      h(
        TooltipContent,
        {
          className: 'hermes-activity-card',
          placement: 'row',
          side: 'right',
          align: 'start',
          sideOffset: 24,
          boundary: 'viewport',
        },
        h(
          'div',
          { className: 'ha-tip' },
          h('strong', null, r.title),
          info('FolderOpen', r.project),
          info('Monitor', machine),
          info('AtSign', name),
          info('GitBranch', r.branch),
          info('Cpu', r.model && `Model ID: ${r.model}`),
          r.model && !r.pending && !r.offline &&
            h(ProviderLine, { key: JSON.stringify([r.key, r.rev, r.model]), row: r }),
          h('span', { className: 'ha-tip-state' },
            [status || (r.dock ? '' : groups[r.group]), r.at ? age(r.at) : ''].filter(Boolean).join(' · '),
          ),
        ),
      ),
    ),
    action &&
      !r.offline &&
      h(
        'button',
        {
          className: 'ha-action' + (['ready', 'later'].includes(r.group) ? '' : ' ha-always'),
          'aria-label': `${action}: ${title}`,
          title: action,
          onClick: () => onAction(r),
        },
        icon(r.group === 'past' ? 'ArchiveOff' : r.group === 'ready' ? 'CheckCircle2' : r.group === 'later' ? 'ArrowUp' : 'Plus', 17),
      ),
    action && onLater && ['ready', 'later'].includes(r.group) && !r.offline &&
      h(DropdownMenu, null,
        h(DropdownMenuTrigger, { asChild: true },
          h('button', { className: 'ha-action ha-defer', 'aria-label': `${r.group === 'later' ? 'Change time' : 'Later'}: ${title}`, title: r.group === 'later' ? 'Change time' : 'Later' }, icon('Clock', 17))),
        h(DropdownMenuContent, { align: 'end' }, h(LaterItems, { Item: DropdownMenuItem, row: r, onLater }))),
  )
  if (r.pending) return row
  return h(SDK.ContextMenu, { onOpenChange: open => { if (open) see(r) } },
    h(SDK.ContextMenuTrigger, { asChild: true }, row),
    h(SDK.ContextMenuContent, null,
      !r.bot && menuAction(copy.openInNewTab, 'add', () => onOpen('tab'), r.offline),
      !r.bot && menuAction(copy.rename, 'edit', onRename, r.offline),
      r.pinned !== undefined && menuAction(r.pinned ? copy.unpin : copy.pin,
        r.pinned ? 'pinned' : 'pin', () => onPin(!r.pinned), r.offline || r.ambiguous || !host.sessions?.pin),
      r.fresh && !r.offline && menuAction(copy.markRead, 'mail-read', () => onRead(seen)),
      h(SDK.CopyButton, { appearance: 'context-menu-item', label: copy.copyId,
        text: r.resolved_id || r.id, errorMessage: copy.copyIdFailed, iconClassName: 'size-3.5 text-current' }),
      organize,
      action && !r.offline && h(SDK.ContextMenuSeparator),
      action && onLater && ['ready', 'later'].includes(r.group) && !r.offline && h(SDK.ContextMenuSub, null,
        h(SDK.ContextMenuSubTrigger, null, icon('Clock', 15), r.group === 'later' ? 'Change time' : 'Later'),
        h(SDK.ContextMenuSubContent, null, h(LaterItems, { Item: SDK.ContextMenuItem, row: seen, onLater }))),
      r.group === 'later' && !r.offline && menuAction('Settle', 'check', () => onSettle(seen)),
      action && !r.offline && menuAction(action, r.group === 'ready' ? 'check' : 'add', () => onAction(seen))))
}

function picker(kind, options, choose, status = () => null) {
  return h(
    'div',
    { className: 'ha-list' },
    h('div', { className: 'ha-group' }, kind === 'bot' ? 'Open a Bot Chat' : 'Choose an agent'),
    options.length === 0 && h('div', { className: 'ha-note' }, 'No matching agents.'),
    options.map(({ agent: a, available }) =>
      h(
        'div',
        { key: sourceKey(a), className: 'ha-row' },
        h(
          'button',
          { className: 'ha-open', disabled: !available, onClick: () => choose(a) },
          avatar(a),
          h(
            'span',
            { className: 'ha-text' },
            h('span', { className: 'ha-label' }, agentName(a)),
            h('span', { className: 'ha-line' }, h('span', null, available ? device(a) : `${device(a)} · Unavailable`),
              status(a)),
          ),
        ),
      ),
    ),
  )
}

export default {
  id,
  name: 'Hermes Activity',
  version: '0.5.0',
  description: 'Review work across agents and machines in one sidebar.',
  register(ctx) {
    const reveal = () => host.revealPane(paneId)
    const label = 'Show Hermes Activity'
    ctx.register({
      id: 'show',
      area: SDK.PALETTE_AREA,
      data: { id: id + '.show', label, keywords: ['chats', 'review'], run: reveal },
    })
    ctx.register({
      id: 'toggle',
      area: SDK.KEYBINDS_AREA,
      data: {
        id: id + '.toggle',
        label: 'Toggle Hermes Activity',
        defaults: ['mod+alt+a'],
        run: () => host.revealPane(host.paneVisibility(paneId).get() ? 'sessions' : paneId),
      },
    })
    const storage = ctx.storage
    const ledger = storage.get('reviews-v1', {}) || {}
    const orders = {}
    for (const group of ['work', 'ready']) {
      const saved = storage.get(`${group}-order-v1`, [])
      orders[group] = Array.isArray(saved) ? saved : []
    }
    function storeOrder(group, next) {
      const previous = orders[group]
      if (next.length === previous.length && next.every((k, i) => k === previous[i])) return
      orders[group] = next
      storage.set(`${group}-order-v1`, next)
    }
    const prefs = storage.get('display', {}) || {}
    const shows = k => prefs[k] ?? ['projects', 'bots', 'later'].includes(k)
    // Not cached: another window may have written since.
    const readLater = () => storage.get('later-v1', {}) || {}
    const readOpened = () => storage.get('bots-v1', {}) || {}
    // A decision on this turn also ends its postponement.
    function endLater(row) {
      const next = readLater()
      if (next[row.key]?.rev !== row.rev) return true
      delete next[row.key]
      return storage.set('later-v1', next) !== false
    }
    // Also without a pane, or work seen only at startup would go unnoticed.
    function pruneLater(rows) {
      const next = readLater(), ended = endedLater(next, rows, seconds())
      for (const key of ended) delete next[key]
      return ended.length ? storage.set('later-v1', next) !== false : null
    }
    const savedFolders = storage.get('groups-v1', [])
    let folders = Array.isArray(savedFolders) ? savedFolders.filter(f =>
      typeof f?.name === 'string' && Array.isArray(f.keys) && Array.isArray(f.closed)) : []
    const key = [id, 'fleet']
    let pages = [],
      disposed = false,
      generation = 0,
      lastSaved = JSON.stringify(ledger)
    function save() {
      const next = JSON.stringify(ledger)
      if (next !== lastSaved) {
        storage.set('reviews-v1', ledger)
        lastSaved = next
      }
    }
    const listeners = new Set()
    // Bridge Desktop's asynchronous writes until the routed listing catches up.
    const pendingPins = new Map()
    const identities = new Map()
    let rows = [], scan = 0
    // A drag, context menu or naming dialog can outlive its render. Recheck
    // both the publisher's cache and the latest fleet at the point of mutation.
    const currentLinks = () => linkedWork(rows, readLinks())
    let applied = storage.get('applied-order-v1', null)
    function rememberOrder(op) {
      applied = op
      storage.set('applied-order-v1',op)
    }
    const notify = () => listeners.forEach(f => f())
    const sync = createSync(storage, (...args) => host.requestProfile(...args), () => {
      if (disposed) return
      reconcile()
      notify()
    })
    function reconcile() {
      if (!sync.info().route) return
      let changed = false
      for (const row of rows) {
        const ids = identities.get(row.key)
        if (!ids || ids.rev !== row.rev || ids.install !== row.agent.installId) continue
        if (!applyReview(ledger.entries, row, sync.read(ids.review))) continue
        changed = true
        if (ledger.entries[row.key].group === 'past' && !endLater(row)) host.notify({ kind: 'error', message: laterFailed })
      }
      if (changed) save()
    }
    async function identify() {
      const token = ++scan
      if (!sync.info().route) return
      const next = new Map()
      for (let i = 0; i < rows.length; i += 64) {
        await Promise.all(rows.slice(i,i+64).map(async row => {
          const old = identities.get(row.key)
          const install = row.agent.installId
          if (old && old.rev === row.rev && old.install === install) next.set(row.key,old)
          else {
            const ids = await reviewKeys(row)
            if (ids) next.set(row.key,{...ids,rev:row.rev,install})
          }
        }))
        if (disposed || scan !== token || !sync.info().route) return
      }
      identities.clear()
      next.forEach((v,k) => identities.set(k,v))
      // Import explicit settlements only when the server has no decision for
      // this exact turn. Never seed auto-ready over another laptop's settle.
      if (!sync.info().connecting && !sync.info().error) seedReviews()
      reconcile()
      notify()
    }
    function seedReviews() {
      const decisions = new Map()
      for (const row of rows) {
        const ids = identities.get(row.key)
        const entry = ledger.entries[row.key]
        if (ids?.rev === row.rev && entry?.rev === row.rev && entry.group === 'past' && !row.offline && !row.unknown)
          decisions.set(ids.review, 'past')
      }
      sync.seed(decisions)
    }
    const query = {
      queryKey: key,
      retry: false,
      staleTime: 2000,
      queryFn: async ({ signal }) => {
        const cancelled = () => disposed || signal.aborted
        const result = await collect(host, pages, cancelled)
        if (cancelled()) return null
        pages = result.pages
        rows = merge(ledger, pages, seconds()).items.map(r => ({ ...r, source: sourceKey(r.agent) }))
        pruneLater(rows)
        for (const [key, pin] of pendingPins) {
          const row = rows.find(r => r.key === key)
          if (pin.until <= Date.now() || !row || row.agent.installId !== pin.install ||
              (!row.offline && row.pinned === pin.value)) pendingPins.delete(key)
        }
        save()
        identify().catch(() => notify())
        return result
      },
    }
    // Establish the baseline even when the pane is not frontmost. React Query shares the read.
    const wakeSync = () => sync.tick()
    window.addEventListener('online', wakeSync)
    window.addEventListener('focus', wakeSync)
    window.addEventListener('focus', notify)
    SDK.queryClient.prefetchQuery(query)
    ctx.onDispose(() => {
      disposed = true
      sync.stop()
      window.removeEventListener('online', wakeSync)
      window.removeEventListener('focus', wakeSync)
      window.removeEventListener('focus', notify)
      generation++
      SDK.queryClient.removeQueries({ queryKey: key, exact: true })
    })

    function Activity() {
      const { t } = useI18n(),
        copy = t.sidebar.row
      const [mode, switchMode] = useState(''),
        [text, setText] = useState(''),
        [notice, tell] = useState('')
      const [closed, fold] = useState({ past: true, later: true }),
        [machine, scope] = useState(''),
        [status, narrow] = useState('')
      const [limit, more] = useState(40),
        [revision, redraw] = useState(0)
      const [density, setDensity] = useState(() => host.settings.get('sessionListDensity'))
      const selected = useValue(host.state.focusedStoredSessionId),
        owner = useValue(host.state.focusedSessionOwner),
        runtime = useValue(host.state.focusedSessionId)
      const focusedBusy = useValue(host.state.busy),
        busy = useValue(host.state.busyBySession)
      const [roster, setRoster] = useState(null)
      const [draft, setDraft] = useState(null)
      const [renaming, setRenaming] = useState(null)
      const [timing, setTiming] = useState(null)
      const [allBots, showAllBots] = useState(false)
      const [editing, editFolder] = useState(null)
      const [managing, manageGroups] = useState(false)
      function saveFolders(next) {
        folders = next
        if (storage.set('groups-v1', folders) === false) tell('Could not save chat groups on this device.')
        refresh()
      }
      function replaceFolder(folder, next) {
        saveFolders(folders.map(f => f === folder ? next : f).filter(Boolean))
      }
      function organize(row, name) {
        if (currentLinks().has(row.key)) return
        if (name === undefined) editFolder({ name: '', keys: [row.key], closed: [] })
        else saveFolders(assignFolder(folders, row.key, name))
      }
      function saveFolder(next) {
        if (editing.name) replaceFolder(editing, next)
        else if (!currentLinks().has(next.keys[0])) saveFolders([...assignFolder(folders, next.keys[0], null), next])
      }
      function saveLater(edit) {
        const next = readLater()
        edit(next)
        if (storage.set('later-v1', next) === false) return tell(laterFailed)
        refresh()
      }
      function postpone(row, choice) {
        const until = typeof choice === 'number' ? choice : laterChoices(seconds()).find(c => c.id === choice)?.until
        const entry = ledger.entries[row.key]
        // Another window can be ahead, so check its postponement as well.
        const saved = readLater()[row.key]
        const other = saved && saved.rev !== row.rev ? !laterTurn(row, saved) : saved?.until !== row.until
        if (!sameReceipt(entry, receipt(row)) || entry.group !== 'ready' || other) {
          tell(changed)
          return refresh()
        }
        if (choice === 'custom') return setTiming(row)
        if (!(until > seconds())) return tell('That time has passed. Choose another.')
        saveLater(next => { next[row.key] = { rev: row.rev, at: row.at, until } })
      }
      // Only the postponement this row showed, never a newer one.
      function bringBack(row) {
        const saved = readLater()[row.key]
        if (saved?.rev === row.rev && saved.until === row.until) saveLater(next => { delete next[row.key] })
      }
      // A reopened bot counts as recent again, even without a new turn.
      function keepBot(source, id) {
        if (storage.set('bots-v1', reopen(readOpened(), botKey(source, id), seconds())) === false)
          tell('Could not keep this bot in Bots on this device.')
        refresh()
      }
      function returnBot(row) {
        const r = receipt(row)
        if (!sameReceipt(ledger.entries[r.key], r)) return tell(changed)
        if (['past', 'history'].includes(r.group)) decide(r)
        keepBot(r.source, r.id)
      }
      // A bot from before Activity has no review state yet, so give it one.
      function settleBot(row) {
        if (row.was !== 'history') return decide(row)
        if (!act(ledger, receipt(row), 'restore')) return tell(changed)
        decide({ ...row, was: undefined })
      }
      function pinRow(row, pinned) {
        const target = pinTarget(row, rows)
        if (!target) return tell('Cannot confirm a unique chat for this pin.')
        host.sessions.pin(target, pinned)
        pendingPins.set(row.key, { value: pinned, install: row.agent.installId, until: Date.now() + 5000 })
        refresh()
      }
      async function rename(value) {
        await renameChat(host, renaming, rows, value, () => !disposed && rows.some(r =>
          r.key === renaming.key && r.title === renaming.title && !r.offline && !r.bot &&
          (r.resolved_id || r.id) === (renaming.resolved_id || renaming.id)))
        if (disposed) return
        await result.refetch()
        if (!rows.some(r => r.key === renaming.key && r.title === value.trim())) throw new Error(copy.renameFailed)
        host.notify({ kind: 'success', message: copy.renamed })
      }
      const input = useRef(null)
      useEffect(() => {
        if (draft && !ownsDraft(draft, owner, selected, runtime)) setDraft(null)
      }, [draft, owner, selected, runtime])
      useEffect(() => host.settings.subscribe('sessionListDensity', setDensity), [])
      const result = useQuery({ ...query, refetchInterval: 10000, refetchOnWindowFocus: true })
      const links = useQuery({ queryKey: linkedKey, enabled: false, queryFn: readLinks })?.data
      useEffect(() => {
        const timer = setTimeout(() => SDK.queryClient.invalidateQueries({ queryKey: key }), 500)
        return () => clearTimeout(timer)
      }, [busy, focusedBusy])
      useEffect(() => {
        if (mode) input.current?.focus()
      }, [mode])
      const refresh = () => redraw((v) => v + 1)
      useEffect(() => {
        listeners.add(refresh)
        return () => listeners.delete(refresh)
      }, [])
      const [syncPanel, showSync] = useState(false)
      const [confirmOff, askOff] = useState(false)
      const activitySync = sync.info()
      const [manual, setManual] = useState('')
      useEffect(() => {
        if (manual !== 'done') return
        const timer = setTimeout(() => setManual(''), 3500)
        return () => clearTimeout(timer)
      }, [manual])
      async function checkNow() {
        setManual('checking')
        const ok = await sync.checkNow()
        if (!disposed) setManual(ok ? 'done' : '')
      }
      const change = (k) => {
        prefs[k] = !shows(k)
        storage.set('display', prefs)
        if (k === 'later' && status === k) narrow('')
        refresh()
      }
      const current = result.data?.pages || pages
      const agents = useMemo(() => orderedAgents(current), [current])
      const view = (k) => {
        showSync(false)
        setRoster((k === 'new' || k === 'bot') && agents.length ? agents : null)
        switchMode(k)
        setText('')
        more(40)
        tell('')
      }
      const choosing = mode === 'new' || mode === 'bot'
      useEffect(() => {
        if (choosing && !roster && agents.length) setRoster(agents)
      }, [choosing, roster, agents])
      const options = choosing ? pickerChoices(roster || [], current, text) : []
      const devices = new Map(current.map((p) => [p.agent.connectionId, device(p.agent)]))
      const snapshot = useMemo(
        () => merge(structuredClone(ledger), current, seconds()).items.map(r => ({ ...r, source: sourceKey(r.agent) })),
        [current, revision],
      )
      const linked = useMemo(() => linkedWork(snapshot, links), [snapshot, links])
      useEffect(() => {
        if (editing && !editing.name && linked.has(editing.keys[0])) editFolder(null)
      }, [editing, linked])
      const ids = new Set(),
        duplicates = new Set()
      for (const r of snapshot) {
        const sid = r.resolved_id || r.id
        if (ids.has(sid)) duplicates.add(sid)
        ids.add(sid)
      }
      const isCurrent = (r) =>
        owner?.connectionId === r.agent.connectionId &&
        owner?.profile === r.agent.profile &&
        selected === (r.resolved_id || r.id)
      const drag = useMemo(() => workDrag((source, target, position, group) => {
        const active = prefs.groups ? folders : []
        const drop = applyDrop(orders[group], active, source, target, position, currentLinks())
        if (!drop) return
        if (drop.folders !== active) saveFolders(drop.folders)
        const next = drop.order
        storeOrder(group, next)
        if (group === 'work' && sync.info().route) {
          const ranks = [...new Set(next.map(k => identities.get(k)?.worker).filter(Boolean))]
          if (ranks.length > 1 && ranks.length <= 128) {
            sync.write('order', ranks)
            rememberOrder(sync.orderOp())
          }
          else tell('Order saved here only. Sync needs 2–128 identified workers.')
        }
        refresh()
      }), [])
      useEffect(() => drag.cancel, [drag, links])
      const classified = snapshot
        .map((r) => ({ ...r }))
        .map((r) => {
          r.ambiguous = duplicates.has(r.resolved_id || r.id)
          const pin = pendingPins.get(r.key)
          if (pin && pin.until > Date.now() && pin.install === r.agent.installId) r.pinned = pin.value
          if (!r.offline && focusedBusy && isCurrent(r) && r.group !== 'need') r.group = 'work'
          return r
        })
      // One clock for the whole render, so a deadline cannot fall between the
      // rows below and the timer that redraws them.
      const now = seconds(), later = readLater()
      const botsOnTop = shows('bots') && !prefs.hideBots
      const bots = botsOnTop ? applyBots(classified, readOpened(), agents.map(sourceKey), now) : []
      if (shows('later')) applyLater(classified, later, now)
      // Also with Later off: a postponement must not outlive its turn. Redrawing
      // after a failed write would retry it at once.
      useEffect(() => {
        const ended = current.length ? pruneLater(classified) : null
        if (ended) refresh()
        else if (ended === false) tell(laterFailed)
        // Nor may a dialog opened before this work postpone its result.
        if (timing && classified.some(r => r.key === timing.key && ['work', 'need'].includes(r.group))) setTiming(null)
      }, [current, revision, owner, selected, focusedBusy])
      const wake = Math.min(...[...Object.values(later).map(l => l.until), ...bots.map(r => r.quietAt)].filter(at => at > now))
      useEffect(() => {
        if (wake === Infinity) return
        // At most a minute, since a timer stands still while the computer sleeps.
        const timer = setTimeout(refresh, Math.min(Math.max(0, wake - seconds()) * 1000 + 50, 60000))
        return () => clearTimeout(timer)
      }, [wake, revision])
      const aligned = alignWork(orders.work, classified)
      // A chat waiting in Later gives up its place, so it returns on top as an arrival.
      const readyKeys = alignWork(orders.ready, classified, 'ready')
      const incoming = sync.orderOp()
      const useIncoming = incoming && incoming !== applied && aligned.length && classified.every(r =>
        r.group !== 'work' || r.pending || !r.agent.installId || identities.get(r.key)?.rev === r.rev)
      const orderedKeys = useIncoming ? syncOrder(aligned, identities, sync.read('order')) : aligned
      useEffect(() => {
        if (current.length) {
          storeOrder('work', orderedKeys)
          storeOrder('ready', readyKeys)
        }
        if (useIncoming) rememberOrder(incoming)
      }, [current, revision, owner, focusedBusy, selected])
      const activeFolders = prefs.groups ? folders : []
      const folderNames = new Map()
      for (const f of activeFolders) for (const key of f.keys) if (!linked.has(key)) folderNames.set(key, f.name)
      const visible = classified.filter((r) => {
          return (
            (!machine || machine === r.agent.connectionId) &&
            (!status || r.group === status) &&
            (!prefs.hideBots || !r.bot) &&
            (r.group !== 'history' || text.trim()) &&
            matches(text, r.title, agentName(r.agent), device(r.agent), r.branch, r.project, r.model, folderNames.get(r.key))
          )
        })
      const listed = visible.filter(r => !r.dock)
      // A reply the user is looking at is not news. Checked again on window focus.
      useEffect(() => {
        const seen = bots.find(r => botState(r) === 'new' && isCurrent(r))
        if (seen && document.hasFocus()) markRead([seen])
      }, [current, revision, selected, owner])
      function markRead(items) {
        const read = items.filter(row => act(ledger, receipt(row), 'read'))
        for (const row of read)
          // Hermes takes no connection here, so the ID must be unique in the fleet.
          if (rows.filter(r => sessionOf(r) === sessionOf(row)).length < 2)
            SDK.ackStoredSessionId(sessionOf(row), row.agent.profile)
        if (!read.length) return false
        save()
        refresh()
        return true
      }
      async function decide(row) {
        const r = receipt(row)
        if (!act(ledger, r, r.group === 'ready' ? 'settle' : 'restore')) return tell(changed)
        save()
        if (!endLater(r)) tell(laterFailed)
        if (sync.info().route) {
          const ownerRoute = sync.info().route
          const entry = ledger.entries[r.key]
          const decision = entry.group
          const cached = identities.get(r.key)
          const ids = cached?.rev === r.rev && cached.install === r.agent.installId ? cached :
            await reviewKeys(r).catch(() => null)
          if (disposed || ownerRoute !== sync.info().route) return
          if (ids) sync.write(ids.review, decision)
          else tell('Saved here only. This chat has no verified sync identity yet.')
        }
        refresh()
        if (r.group !== 'ready') {
          narrow('')
          fold({ ...closed, ready: false })
        }
      }
      async function open(a, r, bot = false, intent) {
        const token = ++generation,
          valid = () => !disposed && token === generation
        // Opening can take a while. Remember which turn this click was about; the
        // picker knows only the agent, so look its conversation up.
        const meant = r || (bot && rows.find(x => x.bot && x.source === sourceKey(a)))
        const before = meant && { ...ledger.entries[meant.key] }
        setDraft(null)
        view('')
        try {
          if (!bot && !r?.bot) host.setWorkspaceScope?.('sessions')
          let found
          if (bot || r?.bot) found = await openBot(host, a, r?.id, valid)
          else if (r)
            await host.openSession(r.resolved_id || r.id, {
              intent,
              profile: a.profile,
              route: routeFor(a),
              keepAllProfilesScope: true,
              awaitHydration: true,
              expectHistory: r.message_count > 0,
            })
          else await host.newChat(routeFor(a))
          if (!valid()) return
          if (!bot && !r?.bot) {
            const actual = host.state.focusedSessionOwner.get()
            const stored = host.state.focusedStoredSessionId.get()
            const correct = r
              ? actual?.connectionId === a.connectionId && actual.profile === a.profile &&
                [r.id, r.resolved_id].filter(Boolean).includes(stored)
              : ownsDraft(a, actual, stored, host.state.focusedSessionId.get())
            if (!correct) {
              const message = `Could not confirm ${agentName(a)} · ${device(a)}. Check the destination before sending.`
              tell(message)
              host.notify({ kind: 'error', message })
              return
            }
            if (!r) setDraft(a)
          }
          if (!found) {
            if (r?.fresh) markRead([r])
            if (r?.back) bringBack(r)
            return
          }
          const onTop = shows('bots') && !prefs.hideBots
          const entry = meant && ledger.entries[meant.key]
          // The registry can already be a session or a reply ahead of the list.
          const same = sameReceipt(entry, before) && entry.rev === revOf(found)
          const row = same && { ...meant, was: undefined, group: entry.group }
          if (row && entry.fresh && (r || onTop)) markRead([row])
          if (!onTop) return
          if (row) returnBot(row)
          else keepBot(sourceKey(a), found.id)
        } catch {
          if (valid())
            tell(
              bot || r?.bot
                ? 'Could not reopen this Bot Chat. Open it in Hermes first.'
                : 'Could not open this chat. Check the connection and retry.',
            )
        }
      }
      const choose = (a, bot = mode === 'bot') => {
        if (!pages.some((p) => !p.offline && sourceKey(p.agent) === sourceKey(a))) {
          tell('That agent is unavailable. Reopen the picker to refresh the list.')
          return
        }
        open(a, null, bot)
      }
      const section = (g) => {
        const rows = listed.filter((r) => r.group === g)
        if (g === 'later') rows.sort(wakeOrder)
        const order = g === 'work' ? orderedKeys : g === 'ready' ? readyKeys : null
        if (order) {
          const ranks = new Map(order.map((k, i) => [k, i]))
          rows.sort((a, b) => ranks.get(a.key) - ranks.get(b.key))
        }
        if (!rows.length && (g !== 'past' || text || status)) return null
        const collapsed = closed[g] && !text && g !== status
        const header = h(
          'button',
          {
            className: 'ha-group',
            'aria-expanded': !collapsed,
            disabled: !rows.length,
            onClick: () => fold({ ...closed, [g]: !closed[g] }),
          },
          groups[g],
          h('span', null, rows.length),
          g === 'later' && collapsed && h('em', null, `Next: ${wakeLabel(rows[0].until, seconds(), undefined, true)}`),
          icon(collapsed ? 'ChevronRight' : 'ChevronDown', 14),
        )
        if (g === 'past' && collapsed) return h('div', { className: 'ha-past' }, header)
        if (g === 'later' && collapsed) return header
        // Keep a linked block together across the page boundary, but only
        // within this filtered lane. Unrelated rows keep their usual limit.
        const page = rows.slice(0, limit)
        if (!collapsed && linked.size && rows.length > limit) {
          const shown = new Set(page.map(r => linked.get(r.key)).filter(Boolean))
          for (const row of rows.slice(limit)) if (shown.has(linked.get(row.key))) page.push(row)
        }
        const renderRow = (r, folder, linkedRole) => h(Row, {
          key: r.key, r, linkedRole, active: isCurrent(r), drag: order && !linkedRole ? drag.events : undefined,
          copy, project: shows('projects'), branch: prefs.branch, simple: prefs.simple,
          onOpen: intent => open(r.agent, r, false, intent),
          onRename: () => setRenaming(r),
          onPin: pinned => pinRow(r, pinned),
          onRead: row => markRead([row]) || tell(changed),
          onAction: row => row.group === 'later' ? bringBack(row) : row.bot && botsOnTop ? returnBot(row) : decide(row),
          onLater: shows('later') && !r.bot ? postpone : undefined,
          onSettle: decide,
          organize: prefs.groups && !linkedRole && folderMenu(folder, folders, name => organize(r, name)),
        })
        return h(
          'section',
          { key: g, 'data-lane': order ? g : undefined },
          header,
          !collapsed && groupRows(page, activeFolders, linked).map(({ folder, coordinator, rows: members }) =>
            coordinator || folder ? h(Folder, {
              key: coordinator ? `linked:${coordinator.key}` : `folder:${folder.name}`,
              coordinator, folder, status: g, members, renderRow,
              drag: order && !coordinator ? drag.events : undefined,
              tint: prefs.groups && prefs.tint, search: !!text.trim(), isCurrent, edit: () => editFolder(folder),
              update: next => replaceFolder(folder, next),
            }) : renderRow(members[0])),
          !collapsed &&
            rows.length > page.length &&
            h('button', { className: 'ha-link', onClick: () => more(page.length + 40) }, 'Show more'),
        )
      }
      const syncHost = activitySync.route && current.find(p => sourceKey(p.agent) === sourceKey(activitySync.route))?.agent
      const hostLabel = syncHost ? `${device(syncHost)} · ${agentName(syncHost)}` : activitySync.label
      useEffect(() => { if (syncHost) sync.rememberHost(syncHost) }, [syncHost, activitySync.label])
      const filters = h(
        DropdownMenu,
        null,
        h(
          DropdownMenuTrigger,
          { asChild: true },
          h(
            Button,
            {
              size: 'icon',
              variant: 'ghost',
              'aria-label': t.sidebar.filter?.filters || 'Filters',
              title: t.sidebar.filter?.filters || 'Filters',
              'aria-pressed': !!(machine || status || prefs.hideBots),
            },
            h(Codicon, { name: 'list-filter', size: '1rem', 'aria-hidden': true }),
          ),
        ),
        h(
          DropdownMenuContent,
          { align: 'end', style: { minWidth: 200, maxHeight: '70vh', overflowY: 'auto' } },
          item('All machines', () => scope(''), !machine),
          ...[...devices].map(([key, name]) =>
            h(
              DropdownMenuItem,
              { key, onSelect: () => scope(key) },
              name,
              key === machine && icon('Check'),
            ),
          ),
          h(DropdownMenuSeparator),
          item('All activity', () => narrow(''), !status),
          ...['need', 'ready', 'work', ...(shows('later') ? ['later'] : []), 'past'].map((g) =>
            item(
              groups[g],
              () => {
                narrow(g)
                fold({ ...closed, [g]: false })
              },
              status === g,
            ),
          ),
          h(DropdownMenuSeparator),
          item('Include bot chats', () => change('hideBots'), !prefs.hideBots),
          !prefs.hideBots && item('Bots section', () => change('bots'), shows('bots')),
          !prefs.hideBots && shows('bots') && item('Fold bots into the button', () => change('botsFolded'), prefs.botsFolded),
          item('Later section', () => change('later'), shows('later')),
          item('Show projects', () => change('projects'), shows('projects')),
          item('Show branch', () => change('branch'), prefs.branch),
          item('Simple labels', () => change('simple'), prefs.simple),
          item('Chat groups', () => change('groups'), prefs.groups),
          prefs.groups && item('Group color background', () => change('tint'), prefs.tint),
          prefs.groups && folders.length > 0 && item('Manage groups…', () => manageGroups(true)),
          h(DropdownMenuSeparator),
          h(DropdownMenuItem, {
            onSelect: () => { view(''); askOff(false); showSync(true) },
            'aria-label': 'Activity Sync',
          }, 'Activity Sync', hostLabel && h('span', {
            style: { marginLeft:'auto', paddingLeft:'.8rem', color:'var(--ui-text-secondary)',
              fontSize:'.78rem', maxWidth:'10rem', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' },
            title: `Default sync device: ${hostLabel}`,
          }, hostLabel)),
          item('Refresh', () => { result.refetch(); sync.tick() }),
        ),
      )
      const title = h(
        DropdownMenu,
        null,
        h(
          DropdownMenuTrigger,
          { asChild: true },
          h(
            'button',
            { className: 'ha-title', type: 'button', 'aria-label': 'Switch sidebar view' },
            h('span', null, 'Activity'),
            icon('ChevronDown'),
          ),
        ),
        // The same width and trailing check as the Chats heading's own menu.
        h(
          DropdownMenuContent,
          { align: 'start', className: 'min-w-40' },
          h(
            DropdownMenuItem,
            { onSelect: () => host.revealPane('sessions') },
            t.simplifiedAgents?.chats || 'Chats',
          ),
          h(
            DropdownMenuItem,
            { 'aria-current': 'true' },
            'Activity',
            h(icons.Check, { size: 16, className: 'ml-auto', 'aria-hidden': true }),
          ),
        ),
      )
      const concerns = [
        ...new Set([
          ...(result.data?.unavailable || []),
          ...current.filter((p) => p.offline).map((p) => device(p.agent)),
        ]),
      ]
      const warning = result.isError
        ? 'Refresh failed. Showing last known activity.'
        : concerns.length
          ? 'Unavailable: ' + concerns.join(', ')
          : current.some((p) => p.partial)
            ? 'Some live details are unavailable.'
            : ''
      const syncWarning = {
        offline: 'Sync offline · retrying automatically',
        storage: 'Storage full · keep this window open until synced',
        server_changed: 'Sync paused · host identity changed',
        rollback: 'Sync paused · host data was restored',
        full: 'Sync paused · host storage full',
        invalid: 'Sync paused · check companion version',
        op_reused: 'Sync paused · conflicting operation',
      }[activitySync.error] || (activitySync.conflict ? 'Sync kept the first saved change' : '')
      const configure = async a => {
        tell('')
        try {
          await sync.connect(a)
          if (disposed) return
          await identify()
        } catch {
          tell('Could not connect. Enable the Activity companion on that profile and restart its gateway.')
        }
      }
      const setup = syncPanel && h('div', { className: 'ha-list' },
        h('div', { className:'ha-pad ha-filter' }, 'Activity Sync', tool('Close sync', () => showSync(false), icon('X'))),
        activitySync.route ? h('div', { className:'ha-sync' },
          h('div', null, activitySync.error === 'storage' ? 'Sync device · not saved' : 'Default sync device'),
          h('strong', null, hostLabel || 'Resolving saved device…'),
          h('div', { className:'ha-sync-state', role:'status' },
            syncWarning ? null : icon(activitySync.verified && manual !== 'checking' ? 'Check' : 'RefreshCw',14),
            syncWarning || (activitySync.connecting || !activitySync.verified ? 'Connecting…' :
              manual === 'checking' || activitySync.pending ? 'Syncing…' : manual === 'done' ? 'Up to date' : 'Connected')),
          h('div', null, activitySync.error === 'storage' ? 'This choice may not survive a restart.' :
            `Automatic sync on · ${activitySync.pending} pending`),
          h('div', null, 'Reviews and Working order'),
          confirmOff && h('p',null,'Keep your local queue and host data. Pending sync changes on this device will be discarded.'),
          h('div', { className:'ha-sync-actions' },
            h('button', { onClick:checkNow, disabled:manual === 'checking' || activitySync.connecting },
              manual === 'checking' ? 'Syncing…' : 'Sync now'),
            activitySync.conflict && h('button',{onClick:()=>sync.dismiss()},'Dismiss conflict'),
            h('button',{onClick:()=>{
              if (!confirmOff) return askOff(true)
              setManual(''); sync.disconnect(); identities.clear(); rememberOrder(null); askOff(false)
            }},confirmOff ? 'Confirm disconnect' : 'Disconnect'),
          ),
        ) : h('div',null,
          h('div',{className:'ha-note'},'Choose your default sync device and profile. Activity remembers this choice and syncs automatically. Enable the Hermes Activity backend plugin there first. Everyone with session control on it can see and change shared review state and order. No chat text is sent.'),
          activitySync.connecting && h('div',{className:'ha-note'},'Connecting…'),
          ...agents.map(a=>h('button',{className:'ha-open',key:sourceKey(a),disabled:activitySync.connecting,onClick:()=>configure(a)},
            avatar(a), h('span',{className:'ha-text'},h('span',{className:'ha-label'},agentName(a)),h('span',{className:'ha-line'},device(a))))),
        ))
      const pastAtFoot = closed.past && !text && !status
      // Open in place: below Working it would expand out of sight.
      const laterAtFoot = !text && !status && listed.some(r => r.group === 'later')
      const footed = (r) => (r.group === 'past' && pastAtFoot) || (r.group === 'later' && laterAtFoot)
      const botStatus = (a) => {
        const r = bots.find(r => r.source === sourceKey(a))
        return r && statusText(r, prefs.simple, copy) && statusLabel(r, prefs.simple, copy)
      }
      // Folded, the button speaks for the section. A search or filter always shows its matches.
      const narrowed = !!text.trim() || !!status
      const botRows = prefs.botsFolded && !narrowed ? [] : bots.filter(r => visible.includes(r))
      const foldBots = () => { change('botsFolded'); showAllBots(false) }
      const botPage = allBots || narrowed ? botRows : botRows.slice(0, 5)
      const unread = visible.filter((r) => r.fresh && r.group === 'ready' && !r.offline && (!r.dock || botPage.includes(r)))
      const botSection = botRows.length > 0 && h('section', { key: 'bots', 'aria-label': groups.bots },
        h('button', { className: 'ha-group', 'aria-expanded': true, disabled: narrowed,
          title: narrowed ? undefined : 'Fold into the Bot Chat button', onClick: foldBots },
          groups.bots, h('span', null, botRows.length), icon('ChevronDown', 14)),
        botPage.map(r => h(Row, { key: r.key, r, active: isCurrent(r), simple: prefs.simple, copy,
          onOpen: () => open(r.agent, r), onPin: pinned => pinRow(r, pinned), onRead: row => markRead([row]) || tell(changed),
          onAction: settleBot })),
        botRows.length > botPage.length &&
          h('button', { className: 'ha-link', onClick: () => showAllBots(true) }, `Show ${botRows.length - botPage.length} more`))
      return h(
        'div',
        {
          // Let the host stylesheet resolve the texture URL relative to its own assets.
          className: 'portal-sidebar',
          'data-hermes-activity': '',
          style: { '--gap': { compact: '.38rem', comfortable: '.57rem', detailed: '.7rem' }[density] },
          onKeyDown: (e) => {
            if (e.key === 'Escape' && mode) {
              e.stopPropagation()
              view('')
            }
          },
        },
        h('style', null, style),
        timing && h(LaterDialog, { row: timing, onSave: until => postpone(timing, until), onClose: () => setTiming(null) }),
        renaming && h(NameDialog, { row: renaming, onSave: rename, onClose: () => setRenaming(null) }),
        editing && h(NameDialog, { folder: editing, folders, onSave: saveFolder, onClose: () => editFolder(null) }),
        managing && h(GroupsDialog, { folders, onRemove: f => replaceFolder(f, null), onClose: () => manageGroups(false) }),
        h(
          'div',
          { className: 'ha-head' },
          title,
          h(
            'div',
            { className: 'ha-tools' },
            !choosing &&
              !syncPanel &&
              unread.length > 0 &&
              tool(
                'Mark visible replies as read',
                () => markRead(unread),
                h(Codicon, { name: 'check-all', size: '1rem', 'aria-hidden': true }),
              ),
            filters,
            tool(
              mode === 'search' ? 'Close search' : t.sidebar.searchAria || 'Search chats',
              () => view(mode === 'search' ? '' : 'search'),
              icon('Search'),
              mode === 'search',
            ),
          ),
        ),
        !syncPanel && (mode
          ? h(
              'div',
              { className: 'ha-pad ha-find' },
              h(Input, {
                ref: input,
                value: text,
                placeholder: choosing ? 'Find an agent' : 'Search chats',
                onChange: (e) => {
                  if (choosing) tell('')
                  setText(e.target.value)
                  more(40)
                },
                onKeyDown: (e) => {
                  if (choosing && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    e.stopPropagation()
                    const a = enterChoice(options)
                    if (a) choose(a, e.shiftKey || mode === 'bot')
                    else tell('Select an available agent and machine, or narrow the search.')
                  }
                },
              }),
              tool('Cancel', () => view(''), icon('X')),
            )
          : h(
              'div',
              { className: 'ha-pad ha-start' },
              h(
                Button,
                { variant: 'ghost', onClick: () => view('new') },
                icon(icons.Message ? 'Message' : 'MessageCircle'),
                h('span', null, 'New chat'),
              ),
              h(BotButton, { bots: bots.filter(r => !machine || machine === r.agent.connectionId), folded: !!prefs.botsFolded && !narrowed, simple: prefs.simple, copy,
                onPick: () => view('bot'), onOpen: r => open(r.agent, r), onUnfold: foldBots }),
            )),
        !syncPanel && syncWarning && h('button',{className:'ha-pad ha-filter',onClick:()=>showSync(true)},syncWarning),
        draft && !mode && ownsDraft(draft, owner, selected, runtime) &&
          h('div', { className: 'ha-pad ha-filter', role: 'status' },
            `New chat · ${agentName(draft)} · ${device(draft)}`),
        (notice || (!syncPanel && !choosing && warning)) &&
          h(
            'div',
            { className: 'ha-pad ha-notice', role: 'status' },
            notice || warning,
            h(
              'button',
              { onClick: () => (notice ? tell('') : result.refetch()) },
              notice ? 'Dismiss' : 'Retry',
            ),
          ),
        !syncPanel && !choosing &&
          (status || machine || prefs.hideBots) &&
          h(
            'button',
            {
              className: 'ha-pad ha-filter',
              onClick: () => {
                scope('')
                narrow('')
                if (prefs.hideBots) change('hideBots')
              },
            },
            [devices.get(machine), groups[status], prefs.hideBots ? 'Chats only' : '']
              .filter(Boolean)
              .join(' · '),
            icon('X', 13),
          ),
        syncPanel ? setup : choosing
          ? picker(mode, options, choose, mode === 'bot' ? botStatus : undefined)
          : h(
              'div',
              { className: 'ha-list' },
              !botSection && !listed.some((r) => !footed(r)) &&
                h(
                  'div',
                  { className: 'ha-note' },
                  result.isPending
                    ? 'Checking agents…'
                    : mode === 'search' || status || machine
                      ? 'No matching activity.'
                      : 'Nothing to review. New work will appear here. Search to add an older chat.',
                ),
              botSection,
              ...['need', 'ready', 'work', 'stale', ...(laterAtFoot ? [] : ['later']), ...(pastAtFoot ? [] : ['past']), 'history'].map(
                section,
              ),
              mode === 'search' &&
                current.some((p) => p.limited) &&
                h(
                  'div',
                  { className: 'ha-note' },
                  'Search covers up to 500 chats per agent. Find earlier history in Chats.',
                ),
            ),
        !syncPanel && !choosing && (laterAtFoot
          ? h('div', { className: 'ha-foot' }, section('later'), pastAtFoot && section('past'))
          : pastAtFoot && section('past')),
      )
    }
    ctx.register({
      id: 'queue',
      area: 'panes',
      title: 'Activity',
      data: {
        placement: 'left',
        hideOnly: true,
        // Activity has its own view switcher. Decline a second header only while
        // this pane is active, without writing the user's zone or app settings.
        headerVeto: true,
        // Ignored by hosts without a native Chats view selector.
        chatSidebarView: true,
        collapsible: true,
        width: '340px',
        dock: { pane: 'sessions', pos: 'center', enforce: true },
      },
      render: () => h(Activity),
    })
  },
}