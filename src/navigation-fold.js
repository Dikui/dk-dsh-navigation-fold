/**
 * Switch the official sidebar between the workspace browser and the panel
 * navigation. Only one group is rendered at a time, so scrolling one group can
 * no longer push the other group's heading around. This is a structural adapter
 * for the shipped sidebar DOM, not an official sidebar extension contract.
 * @param {Document} document
 * @param {{sessions?: object, attention?: object, workspaces?: object, contextMenus?: object,
 *   onBindSessions?: (bind: (service: object) => () => void) => void,
 *   onBindAttention?: (bind: (services: object) => () => void) => void,
 *   onBindWorkspaces?: (bind: (service: object) => () => void) => void,
 *   onBindContextMenus?: (bind: (service: object) => () => void) => void}} [options] - Supply the session
 *   service (list titles, Fork links), the attention service
 *   (`{status, openSession, pinSession, unpinSession, archiveSession}`), the workspace registry
 *   (pinned ids), and the host context menu service directly, or bind them for the lifetime of
 *   their Cordis scope. Without the attention service the strip is simply absent; without pinned ids it
 *   keeps its status groups; without the menu service rows keep opening on click but have no menu.
 *   Each row action is optional: a missing host method drops only its own icon.
 * @returns {() => void} Restore the original sidebar and remove the enhancement.
 */
export function installNavigationFold(document, options = {}) {
  const window = document.defaultView;
  if (!window || !document.body) return () => {};
  let sessions;
  // Sessions worth a glance (running, waiting for you, finished unread) are
  // listed above the workspace browser. Titles come from the session list; the
  // status feed is optional, so a host without it keeps the original sidebar.
  let attention;
  let unbindAttention;
  // Manually pinned Sessions are registry state, not a status: without the
  // workspace service the strip keeps working from the status feed alone.
  let workspaceService;
  let unbindWorkspaces;
  // Rows are our own nodes, so they never receive the native row trigger
  // props. Open the host menu explicitly and let its registered session
  // contributions decide every item; missing service keeps click-only rows.
  let contextMenus;
  let unbindContextMenus;
  // The host may re-apply a client plugin without disposing the previous run
  // (reload, re-enable, hot update), and every run would stack its own switch
  // above the same sidebar. Take over from that run instead of doubling up.
  const instanceKey = Symbol.for('dk-dsh-navigation-fold.instance');
  const previous = document[instanceKey];
  if (typeof previous === 'function') previous();
  // Also drop artifacts left by a build that could not register itself.
  for (const stale of document.querySelectorAll(
    '[data-dk-panel-switcher],[data-dk-dsh-navigation-fold-style],[data-dk-dsh-navigation-fold-toggle],[data-dk-workspace-header-spacer],[data-dk-branch-toggle],[data-dk-attention-strip]',
  )) stale.remove();
  for (const stale of document.querySelectorAll('[data-dk-panel-hidden],[data-dk-dsh-navigation-fold-hidden]')) {
    stale.removeAttribute('data-dk-panel-hidden');
    stale.removeAttribute('data-dk-dsh-navigation-fold-hidden');
  }
  for (const stale of document.querySelectorAll('[data-dk-branch-row]')) {
    for (const name of ['data-dk-branch-row', 'data-dk-branch-depth', 'data-dk-branch-parent', 'data-dk-branch-hidden',
      'data-dk-branch-slot', 'aria-level', 'aria-posinset', 'aria-setsize']) {
      stale.removeAttribute(name);
    }
    stale.style.removeProperty('--dk-branch-depth');
  }
  for (const stale of document.querySelectorAll('[data-dk-branch-tree]')) stale.removeAttribute('data-dk-branch-tree');
  const style = document.createElement('style');
  style.dataset.dkDshNavigationFoldStyle = '';
  // The switch sits above the scrollport, so it keeps its place while the
  // selected list scrolls. The only host nodes moved are session rows inside
  // their own group section, in Fork order; dispose() puts them back.
  style.textContent = `
[data-dk-panel-switcher]{display:flex;gap:2px;flex-shrink:0;box-sizing:border-box;margin:8px 8px 0;padding:0 4px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18))}
[data-dk-panel-switcher] button[role=tab]{flex:1 1 0;min-width:0;min-height:30px;margin-bottom:-1px;padding:0 6px 6px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,currentColor);font:inherit;font-size:12px;font-weight:400;line-height:20px;text-align:center;cursor:pointer;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;-webkit-app-region:no-drag}
@media(hover:hover){[data-dk-panel-switcher] button[role=tab][aria-selected=false]:hover{color:var(--dsw-alias-label-primary,currentColor)}}
[data-dk-panel-switcher] button[role=tab][aria-selected=true]{color:var(--dsw-alias-label-primary,currentColor);border-bottom-color:currentColor}
[data-dk-panel-switcher] button[role=tab]:focus-visible{outline:2px solid var(--dsw-alias-label-primary,currentColor);outline-offset:-2px}
[data-dk-panel-hidden]{display:none!important}
[data-dk-dsh-navigation-fold-hidden]{display:none!important}
/* The tab already names the group, so the shipped heading keeps its row height
   through this spacer instead of repeating the same word twice. */
[data-dk-workspace-header-spacer]{flex-grow:1;flex-shrink:1;flex-basis:0;min-width:0}
/* One panel at a time: drop the grid's top spacer and the row between panels. */
[data-dk-panel-switcher]+div>[data-sidebar-scrollport]{grid-template-rows:0px max-content 0px max-content}
[data-dk-panel-switcher]+div:has(> [data-sidebar-scrollport]){margin-top:0}
/* Fork hierarchy: the icon is the only new control, and it only exists on a
   row that currently has a child. A 14px gutter holds the icon for every row
   in a Fork section, so a level's title still starts farther right than its
   parent's; a list with no Fork links never gets this attribute and keeps the
   native padding exactly. */
[data-dk-branch-row]{position:relative;padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + var(--dsh-workspace-indent,0px) + 14px + (var(--dk-branch-depth,0) * 12px))!important}
[data-dk-branch-toggle]{position:absolute;inset-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + var(--dsh-workspace-indent,0px) + (var(--dk-branch-depth,0) * 12px));top:50%;transform:translateY(-50%);display:inline-flex;align-items:center;justify-content:center;width:14px;height:16px;margin:0;padding:0;border:0;border-radius:3px;background:transparent;color:var(--dsw-alias-state-business-primary,#4d6bfe);cursor:pointer}
[data-dk-branch-toggle] svg{display:block;width:14px;height:14px;pointer-events:none}
[data-dk-branch-toggle]:focus-visible{outline:2px solid var(--dsw-alias-label-primary,currentColor);outline-offset:1px}
[data-dk-branch-hidden]{display:none!important}
/* Attention strip: manually pinned sessions plus sessions that are running,
   waiting for you, or finished while you were elsewhere. It lives inside the
   list area's scroller, so its rows share the sidebar's one visible scrollbar
   instead of adding a second one, and it leaves the layout when nothing needs
   attention. Each state gets its own group, and rows copy the native 32px row
   so their titles line up with the folder and session labels below. */
[data-dk-attention-strip]{display:flex;flex-direction:column;flex:none;min-width:0;box-sizing:border-box;margin:4px 0 2px;padding:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18))}
[data-dk-attention-strip][data-dk-attention-hidden]{display:none!important}
[data-dk-attention-rows]{display:flex;flex-direction:column;margin-bottom:4px}
[data-dk-attention-group]{display:flex;flex-direction:column;min-width:0}
[data-dk-attention-group]+[data-dk-attention-group]{padding-top:4px}
[data-dk-attention-heading]{padding:2px 8px;padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + var(--dsh-workspace-indent,0px));font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,currentColor));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-dk-attention-row]{display:flex;align-items:center;width:100%;height:32px;box-sizing:border-box;margin:0;padding:0 8px;padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + var(--dsh-workspace-indent,0px));border:0;border-radius:var(--dsw-radius-md,6px);background:transparent;color:var(--dsw-alias-label-primary,currentColor);font:inherit;font-size:14px;line-height:20px;text-align:start;cursor:pointer;-webkit-app-region:no-drag}
@media(hover:hover){[data-dk-attention-row]:hover{background-color:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}}
[data-dk-attention-row]:focus-visible{outline:2px solid var(--dsw-alias-label-primary,currentColor);outline-offset:-2px}
[data-dk-attention-slot]{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px}
[data-dk-attention-dot]{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,currentColor)}
[data-dk-attention-row][data-dk-attention-state=running] [data-dk-attention-dot]{background:var(--dsw-alias-state-business-primary,#4d6bfe)}
[data-dk-attention-row][data-dk-attention-state=pending] [data-dk-attention-dot]{background:var(--dsw-alias-state-warn-primary,#d98a00)}
[data-dk-attention-row][data-dk-attention-state=unread] [data-dk-attention-dot]{background:var(--dsw-alias-state-done-primary,var(--dsw-alias-state-success-primary,#2ea043))}
[data-dk-attention-title]{flex:1;min-width:0;margin-inline-start:var(--dsh-sidebar-label-gap,6px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Trailing row actions mirror the native session row: menu, archive, pin.
   They keep their 24px hit area while invisible, so the title never shifts
   when they appear. Rows are our own nodes, so row hover, an open host menu,
   and keyboard-modality focus are the visibility signals; touch keeps them. */
[data-dk-attention-actions]{display:inline-flex;flex:none;align-items:center;margin-inline-start:2px}
[data-dk-attention-action]{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;box-sizing:border-box;margin:0;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary,currentColor);cursor:pointer;visibility:hidden;-webkit-app-region:no-drag}
[data-dk-attention-action] svg{display:block;width:14px;height:14px;pointer-events:none}
[data-dk-attention-action]:hover{color:var(--dsw-alias-label-primary,currentColor)}
[data-dk-attention-action]:focus-visible{outline:2px solid var(--dsw-alias-label-primary,currentColor);outline-offset:-2px}
[data-dk-attention-action][data-dk-attention-pinned]{color:var(--dsw-alias-label-primary,currentColor)}
[data-dk-attention-row]:hover [data-dk-attention-action],
[data-dk-attention-row][data-dk-attention-menu-open] [data-dk-attention-action],
html[data-input-modality='keyboard'] [data-dk-attention-row]:focus-within [data-dk-attention-action]{visibility:visible}
@media(hover:none){[data-dk-attention-action]{visibility:visible}}
`;
  document.head.append(style);

  // Left-to-right order of the switch; the workspace list stays the default view.
  const panels = ['navigation', 'workspace'];
  const storageKey = 'dk-dsh-navigation-fold:panel:v1';
  const switcher = document.createElement('div');
  switcher.setAttribute('data-dk-panel-switcher', '');
  switcher.setAttribute('role', 'tablist');
  const tabs = new Map();
  // Ids we create for aria-controls are removed again on dispose.
  const ownedIds = new Set();
  let active = 'workspace';
  let binding = null;
  // Track the transition only: a panel that stays hidden must not fight the
  // user who deliberately switches away from an open search.
  let wasSearching = false;
  // The strip is rebuilt only when its rows change, so streamed host updates
  // that do not affect it never replace a row the user is hovering or clicking.
  let strip;
  let stripRows;
  let stripSignature;
  // Native rows are moved, not copied: official visuals, interactions and
  // accessibility stay intact. The self-drawn rows above are the fallback when
  // the host's list structure cannot be recognized.
  let nativeAttentionActive = false;
  let nativeAttentionKey;
  const movedAttention = new Map();
  const attentionOrigins = new Map();
  // Host order before the Fork view reorders a section. Attention restore uses
  // this so turning the plugin off returns rows to their original positions,
  // not to the Fork view's order.
  const nativeSectionOrder = new WeakMap();
  // The host flags a Session as unread only when it finishes away from the
  // main view. A Session watched in the main view therefore leaves both the
  // running group and the unread group the moment it finishes. Keep that
  // finish locally until the user acknowledges the row, mirroring the host's
  // "finished but unacknowledged" state instead of overriding it.
  const locallyUnread = new Set();
  let observedRunning;
  let disposed = false;
  // Collapse is keyed by the recorded session id, so it survives row
  // re-renders and does not depend on DOM order or titles.
  const collapsedBranches = new Set();
  const originalBranchOrder = new Map();
  const originalBranchAria = new WeakMap();
  try {
    const stored = window.localStorage.getItem(storageKey);
    if (panels.includes(stored)) active = stored;
  } catch { /* Memory still works when storage is unavailable. */ }
  function persist() {
    try { window.localStorage.setItem(storageKey, active); } catch { /* Keep the current page usable if persistence is denied. */ }
  }
  function select(panel) {
    if (!binding || active === panel) return;
    active = panel;
    persist();
    render();
  }
  function setLabel(tab, label) {
    if (tab.textContent !== label) tab.textContent = label;
  }
  for (const panel of panels) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('data-dk-panel-tab', panel);
    tab.addEventListener('click', () => select(panel));
    // Roving tabindex: one stop in the tab order, arrows move between panels.
    tab.addEventListener('keydown', event => {
      const current = panels.indexOf(active);
      const next = event.key === 'Home' ? panels[0]
        : event.key === 'End' ? panels[panels.length - 1]
        : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? panels[(current + 1) % panels.length]
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? panels[(current - 1 + panels.length) % panels.length]
        : null;
      if (!next) return;
      event.preventDefault();
      select(next);
      tabs.get(next).focus();
    });
    tabs.set(panel, tab);
    switcher.append(tab);
  }
  // rc.5 HoverCard: span > anchor + optional copy-status span. Move that
  // whole unit, but style and annotate only the native anchor inside it.
  function nativeRow(unit) {
    let row = unit;
    if (unit?.matches('span:not([role]):not([data-row-key])')) {
      const [first, status] = unit.children;
      if (unit.children.length > 2 || (status && !status.matches('span[role=status]:not([data-row-key])')) ||
        status?.childElementCount || [...unit.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) return null;
      row = first;
    }
    return row?.matches('div[role=treeitem][data-row-key]') ? row : null;
  }
  function readSection(section) {
    if (!section.matches('div:not([role]):not([data-row-key])')) return null;
    const units = [...section.children];
    const key = nativeRow(units.shift())?.getAttribute('data-row-key');
    if (!key?.startsWith('workspace:') || key === 'workspace:') return null;
    const nested = units[0]?.matches('div[role=group]') ? units.shift() : null;
    const last = units.at(-1);
    const anchor = last?.tagName === 'BUTTON' && last.getAttribute('data-row-key') === `overflow:${key.slice('workspace:'.length)}` ? units.pop() : null;
    const entries = new Map();
    for (const unit of units) {
      const row = nativeRow(unit);
      const key = row?.getAttribute('data-row-key');
      if (!key?.startsWith('session:')) return null;
      const id = key.slice('session:'.length);
      if (!id || entries.has(id)) return null;
      entries.set(id, { unit, row });
    }
    return { entries, anchor, nested };
  }
  // Normal rc.5 Forks are independent sessions: the source id and child id
  // coexist at creation, not in the subsequent list snapshot. A key per child
  // keeps writes from different tabs independent. Never read chat or titles.
  const forkKey = 'dk-dsh-navigation-fold:fork-parent:v1:';
  const forkParents = new Map();
  function recordedParent(child) {
    if (!forkParents.has(child)) {
      let parent = null;
      try { parent = window.localStorage.getItem(forkKey + child); } catch { /* memory only */ }
      forkParents.set(child, parent);
    }
    return forkParents.get(child);
  }
  function rememberFork(parent, child) {
    if (disposed || typeof parent !== 'string' || !parent || typeof child !== 'string' || !child || parent === child) return;
    forkParents.set(child, parent);
    try { window.localStorage.setItem(forkKey + child, parent); } catch { /* memory only */ }
    schedule();
  }
  function storageChanged(event) {
    if (event.key !== null && !event.key.startsWith(forkKey)) return;
    if (event.key === null) forkParents.clear();
    else forkParents.delete(event.key.slice(forkKey.length));
    schedule();
  }
  // There is no public fork-completed subscription. Observe the documented
  // onCreated seam on this Client instance only; never initiate a Fork, replace
  // a menu handler, change Host data, or override another plugin on teardown.
  function observeForks() {
    if (!sessions?.list) return;
    try {
      const service = sessions;
      let observing = true;
      const original = service.fork;
      if (typeof original !== 'function') return;
      const own = Object.getOwnPropertyDescriptor(service, 'fork');
      if (own && (!('value' in own) || !own.writable)) return;
      function observed(opts, ...rest) {
        if (!observing || !opts || typeof opts.sessionId !== 'string') return original.call(this, opts, ...rest);
        const parent = opts.sessionId;
        return original.call(this, { ...opts, onCreated(child) {
          if (observing) rememberFork(parent, child);
          return opts.onCreated?.(child);
        } }, ...rest);
      }
      Object.defineProperty(service, 'fork', own ? { ...own, value: observed }
        : { value: observed, configurable: true, writable: true });
      return () => {
        observing = false;
        if (Object.getOwnPropertyDescriptor(service, 'fork')?.value !== observed) return;
        if (own) Object.defineProperty(service, 'fork', own);
        else delete service.fork;
      };
    } catch { /* Read-only or incompatible service: preserve native behavior. */ }
  }
  function forkRows(ids, byId) {
    const members = new Set(ids);
    const parents = new Map();
    for (const id of ids) {
      const summary = byId?.[id];
      const parent = summary && summary.origin !== 'subagent' ? (summary.parentId ?? recordedParent(id)) : null;
      parents.set(id, typeof parent === 'string' && parent !== id && members.has(parent) ? parent : null);
    }
    const children = new Map(ids.map(id => [id, []]));
    const roots = [];
    for (const id of ids) {
      const parent = parents.get(id);
      if (parent) children.get(parent).push(id);
      else roots.push(id);
    }
    const ordered = [];
    const visiting = new Set();
    const visited = new Set();
    const walk = (id, depth, hiddenByAncestor) => {
      if (visited.has(id) || visiting.has(id)) return;
      visiting.add(id);
      const childIds = children.get(id) ?? [];
      const hasChildren = childIds.length > 0;
      const collapsed = hasChildren && collapsedBranches.has(id);
      const siblings = parents.get(id) ? children.get(parents.get(id)) : roots;
      ordered.push({
        id,
        depth,
        hasChildren,
        collapsed,
        hidden: hiddenByAncestor,
        posinset: Math.max(1, siblings.indexOf(id) + 1),
        setsize: Math.max(1, siblings.length),
      });
      for (const childId of childIds) walk(childId, depth + 1, hiddenByAncestor || collapsed);
      visiting.delete(id);
      visited.add(id);
    };
    for (const id of roots) walk(id, 0, false);
    // A corrupt parent cycle must not make rows disappear. Emit any remaining
    // row as a root; walk() stops when it reaches a node already in progress.
    for (const id of ids) if (!visited.has(id)) walk(id, 0, false);
    return ordered;
  }
  function toggleBranch(id) {
    if (!id) return;
    if (collapsedBranches.has(id)) collapsedBranches.delete(id);
    else collapsedBranches.add(id);
    enhanceBranches();
  }
  function makeBranchToggle() {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-dk-branch-toggle', '');
    button.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="3.5" cy="8" r="1.5"/><circle cx="12.5" cy="4" r="1.5"/><circle cx="12.5" cy="12" r="1.5"/><path d="M5 8h2.5c2 0 2-4 3.5-4M7.5 8c2 0 2 4 3.5 4"/></svg>';
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      toggleBranch(button.dataset.dkBranchId);
    });
    button.addEventListener('pointerdown', event => event.stopPropagation());
    // Pointer events cover modern Chromium; mousedown keeps older row handlers
    // from treating the toggle as a row activation.
    button.addEventListener('mousedown', event => event.stopPropagation());
    button.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
      event.preventDefault();
      event.stopPropagation();
      toggleBranch(button.dataset.dkBranchId);
    });
    return button;
  }
  function ensureBranchToggle(row, item, zh) {
    let button = row.querySelector('[data-dk-branch-toggle]');
    if (!item.hasChildren) {
      if (button) button.remove();
      row.removeAttribute('data-dk-branch-parent');
      return;
    }
    if (!button) button = makeBranchToggle();
    if (row.firstElementChild !== button) row.insertBefore(button, row.firstChild);
    row.setAttribute('data-dk-branch-parent', '');
    button.dataset.dkBranchId = item.id;
    const expanded = !item.collapsed;
    if (button.getAttribute('aria-expanded') !== String(expanded)) button.setAttribute('aria-expanded', String(expanded));
    const label = zh ? (expanded ? '收起子分支' : '展开子分支') : (expanded ? 'Collapse child branches' : 'Expand child branches');
    if (button.getAttribute('aria-label') !== label) {
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  }
  function applyBranchRow({ row, unit }, item, zh) {
    if (!originalBranchAria.has(row)) {
      originalBranchAria.set(row, {
        level: row.getAttribute('aria-level'),
        posinset: row.getAttribute('aria-posinset'),
        setsize: row.getAttribute('aria-setsize'),
      });
    }
    row.setAttribute('data-dk-branch-row', '');
    if (item.depth > 0) {
      row.setAttribute('data-dk-branch-depth', String(item.depth));
      row.style.setProperty('--dk-branch-depth', String(item.depth));
    } else {
      row.removeAttribute('data-dk-branch-depth');
      row.style.removeProperty('--dk-branch-depth');
    }
    const level = String(item.depth + 1);
    if (row.getAttribute('aria-level') !== level) row.setAttribute('aria-level', level);
    if (row.getAttribute('aria-posinset') !== String(item.posinset)) row.setAttribute('aria-posinset', String(item.posinset));
    if (row.getAttribute('aria-setsize') !== String(item.setsize)) row.setAttribute('aria-setsize', String(item.setsize));
    unit.toggleAttribute('data-dk-branch-hidden', item.hidden);
    ensureBranchToggle(row, item, zh);
  }
  function clearBranchRow(row) {
    const original = originalBranchAria.get(row);
    if (!original) return;
    originalBranchAria.delete(row);
    for (const name of ['data-dk-branch-row', 'data-dk-branch-depth', 'data-dk-branch-parent', 'data-dk-branch-hidden']) {
      row.removeAttribute(name);
    }
    row.style.removeProperty('--dk-branch-depth');
    for (const [name, value] of [['aria-level', original?.level], ['aria-posinset', original?.posinset], ['aria-setsize', original?.setsize]]) {
      if (value === null || value === undefined) row.removeAttribute(name);
      else row.setAttribute(name, value);
    }
    const button = row.querySelector('[data-dk-branch-toggle]');
    if (button) {
      const slot = button.parentElement;
      button.remove();
      if (slot?.hasAttribute('data-dk-branch-slot')) slot.removeAttribute('data-dk-branch-slot');
    }
    for (const slot of row.querySelectorAll('[data-dk-branch-slot]')) slot.removeAttribute('data-dk-branch-slot');
  }
  function clearSection(section, parsed) {
    const original = originalBranchOrder.get(section);
    if (!original) return;
    originalBranchOrder.delete(section);
    for (const { unit, row } of original) {
      clearBranchRow(row);
      unit.removeAttribute('data-dk-branch-hidden');
    }
    section.removeAttribute('data-dk-branch-tree');
    // Only restore within a still-recognizable run, never across a host control.
    if (!parsed || !section.isConnected) return;
    const present = new Set([...parsed.entries.values()].map(entry => entry.unit));
    for (const { unit } of original) if (present.has(unit)) section.insertBefore(unit, parsed.anchor);
  }
  function clearBranches(restoreOrder) {
    for (const section of originalBranchOrder.keys()) clearSection(section, restoreOrder && readSection(section));
  }
  function enhanceBranches() {
    if (disposed || !binding) {
      clearBranches(true);
      return;
    }
    const snapshot = sessions?.list?.getSnapshot?.();
    if (!snapshot?.byId) {
      clearBranches(true);
      return;
    }
    if (binding.workspace.search?.getAttribute('aria-expanded') === 'true') {
      clearBranches(true);
      return;
    }
    const root = binding.workspace.list.querySelector('[role="tree"]:not([data-dk-attention-rows])') ?? binding.workspace.list;
    if (!root) {
      clearBranches(true);
      return;
    }
    const zh = /^zh(?:-|$)/i.test(document.documentElement.lang);
    const activeSections = new Set();
    const sections = [...root.children];
    for (const section of sections) {
      const parsed = readSection(section);
      if (!parsed) continue;
      const { entries, anchor, nested } = parsed;
      if (nested) sections.push(...nested.children);
      const items = forkRows([...entries.keys()], snapshot.byId);
      if (!items.some(item => item.depth > 0 || item.hasChildren)) {
        clearSection(section, parsed);
        continue;
      }
      activeSections.add(section);
      const current = [...entries.values()];
      const original = originalBranchOrder.get(section);
      if (!original) originalBranchOrder.set(section, current);
      else {
        // React may replace an anchor or a whole unit. Don't keep references
        // to retired rows or leave our hidden marker on their former wrappers.
        const pending = new Map(current.map(entry => [entry.unit, entry]));
        const retained = [];
        for (const { unit, row } of original) {
          const next = pending.get(unit);
          if (next?.row !== row) {
            clearBranchRow(row);
            unit.removeAttribute('data-dk-branch-hidden');
          }
          if (next) retained.push(next);
          pending.delete(unit);
        }
        originalBranchOrder.set(section, [...retained, ...pending.values()]);
      }
      if (items.some((item, i) => entries.get(item.id) !== current[i])) {
        for (const item of items) section.insertBefore(entries.get(item.id).unit, anchor);
      }
      for (const item of items) applyBranchRow(entries.get(item.id), item, zh);
      section.setAttribute('data-dk-branch-tree', '');
    }
    for (const section of originalBranchOrder.keys()) {
      if (!activeSections.has(section)) clearSection(section, null);
    }
  }
  function attach(next) {
    const spacer = document.createElement('span');
    spacer.setAttribute('data-dk-workspace-header-spacer', '');
    spacer.setAttribute('aria-hidden', 'true');
    binding = { ...next, spacer };
    for (const [panel, element] of [['workspace', next.workspace.browser], ['navigation', next.nav]]) {
      if (element.id) continue;
      let index = 1;
      while (document.getElementById(`dk-panel-${panel}-${index}`)) index++;
      element.id = `dk-panel-${panel}-${index}`;
      ownedIds.add(element);
    }
  }
  function detach() {
    // Restore the branch tree first: its retained order no longer contains the
    // rows moved into attention. Restoring those rows first would let
    // clearBranches insert the remaining rows around them and lose the host
    // order. Attention restore then slots the moved rows back by that order.
    clearBranches(true);
    restoreMovedAttention();
    nativeAttentionActive = false;
    nativeAttentionKey = undefined;
    if (binding) {
      binding.nav.removeAttribute('data-dk-panel-hidden');
      binding.workspace.browser.removeAttribute('data-dk-panel-hidden');
      binding.workspace.title?.removeAttribute('data-dk-dsh-navigation-fold-hidden');
      binding.spacer.remove();
    }
    for (const element of ownedIds) element.removeAttribute('id');
    ownedIds.clear();
    binding = null;
    wasSearching = false;
    clearMenuMarker();
    strip?.remove();
    strip = undefined;
    stripRows = undefined;
    stripSignature = undefined;
    switcher.remove();
  }
  function render() {
    if (!binding) return;
    const { anchor, nav, workspace, spacer } = binding;
    const { header, title, search } = workspace;
    if (switcher.parentElement !== anchor.parentElement || switcher.nextElementSibling !== anchor) {
      anchor.before(switcher);
    }
    if (title && (spacer.parentElement !== header || spacer.nextElementSibling !== title)) title.before(spacer);
    setLabel(tabs.get('workspace'), workspace.label);
    // DSH's locale service mirrors its active language to <html lang>.
    // Follow that application setting, not the OS/browser language or host text.
    const zh = /^zh(?:-|$)/i.test(document.documentElement.lang);
    setLabel(tabs.get('navigation'), zh ? '功能导航' : 'Navigation');
    const switcherLabel = zh ? '侧栏分组' : 'Sidebar sections';
    if (switcher.getAttribute('aria-label') !== switcherLabel) switcher.setAttribute('aria-label', switcherLabel);
    // A hidden panel cannot take focus, so follow the host when it opens search.
    const searching = search.getAttribute('aria-expanded') === 'true';
    if (searching && !wasSearching && active !== 'workspace') {
      active = 'workspace';
      persist();
    }
    wasSearching = searching;
    for (const panel of panels) {
      const tab = tabs.get(panel);
      const selected = String(active === panel);
      if (tab.getAttribute('aria-selected') !== selected) tab.setAttribute('aria-selected', selected);
      tab.tabIndex = active === panel ? 0 : -1;
      const target = panel === 'navigation' ? nav : workspace.browser;
      target.toggleAttribute('data-dk-panel-hidden', active !== panel);
      if (target.id) tab.setAttribute('aria-controls', target.id);
    }
    title?.setAttribute('data-dk-dsh-navigation-fold-hidden', '');
    spacer.toggleAttribute('data-dk-dsh-navigation-fold-hidden', searching);
    renderAttention(workspace, searching);
  }
  function trackCompletionStatuses() {
    if (!attention) return;
    let statuses;
    try { statuses = attention?.status?.getSnapshot?.(); } catch { return; }
    if (!statuses || typeof statuses.forEach !== 'function') return;
    // First sighting after binding is a baseline: the Session may have
    // finished long before this plugin existed, so only a live
    // running-to-finished transition counts as an unacknowledged finish.
    const previous = observedRunning ?? new Map();
    const present = new Set();
    statuses.forEach((status, id) => {
      if (typeof id !== 'string' || !status) return;
      present.add(id);
      const wasRunning = previous.get(id);
      if (status.running) {
        locallyUnread.delete(id);
        previous.set(id, true);
        return;
      }
      previous.set(id, false);
      if (wasRunning === true && !status.completionUnread) locallyUnread.add(id);
    });
    for (const id of [...previous.keys()]) if (!present.has(id)) previous.delete(id);
    for (const id of [...locallyUnread]) if (!present.has(id)) locallyUnread.delete(id);
    observedRunning = previous;
  }
  // Row actions mirror the native session row order: host menu, archive, pin.
  // Inline SVGs keep the icon set dependency-free and inherit currentColor.
  const menuActionIcon = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/></svg>';
  const archiveActionIcon = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="2.6" rx=".7"/><path d="M3.7 5.6v6.6c0 .7.5 1.2 1.2 1.2h6.2c.7 0 1.2-.5 1.2-1.2V5.6"/><path d="M6.4 8.4h3.2"/></svg>';
  const pinActionIcon = filled => `<svg viewBox="0 0 16 16" aria-hidden="true" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.2 2.1 13.9 5.8l-1.9.5-2.4 2.4.3 2.3-1.2 1.2-2.3-2.3-2.7 2.7-.7-.7 2.7-2.7-2.3-2.3 1.2-1.2 2.3.3 2.4-2.4.5-1.9z"/></svg>`;
  function makeAttentionAction(name, label, icon) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-dk-attention-action', name);
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = icon;
    // Pointer and mouse presses must never reach the row activation handlers;
    // the native branch toggle uses the same guard for host row triggers.
    button.addEventListener('pointerdown', event => event.stopPropagation());
    button.addEventListener('mousedown', event => event.stopPropagation());
    return button;
  }
  // The host menu is a floating overlay this adapter cannot observe. Keep the
  // row actions visible until the next interaction that dismisses or confirms
  // it: a pointer press anywhere, Escape, Enter/Space, or Tab. Rows are rebuilt
  // from host data anyway, so a stale marker cannot outlive its row.
  let menuOpenRow;
  function clearMenuMarker() {
    if (!menuOpenRow) return;
    menuOpenRow.removeAttribute('data-dk-attention-menu-open');
    menuOpenRow = undefined;
    document.removeEventListener('pointerdown', clearMenuMarker, true);
    document.removeEventListener('keydown', clearMenuMarkerKey, true);
  }
  function clearMenuMarkerKey(event) {
    if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar' || event.key === 'Tab') {
      clearMenuMarker();
    }
  }
  function markMenuOpen(row) {
    clearMenuMarker();
    if (!row?.isConnected) return;
    menuOpenRow = row;
    row.setAttribute('data-dk-attention-menu-open', '');
    document.addEventListener('pointerdown', clearMenuMarker, true);
    document.addEventListener('keydown', clearMenuMarkerKey, true);
  }
  function activateAttentionRow(row) {
    const id = row?.getAttribute('data-dk-attention-id');
    if (!id) return;
    // Clicking the row acknowledges a finish the host kept "seen": it is the
    // only signal in the main-view case, where the host deliberately does not
    // set completionUnread. Re-render immediately so the row leaves the strip
    // even when reopening the current Session is a no-op.
    locallyUnread.delete(id);
    attention?.openSession?.(id);
    schedule();
  }
  function openSessionMenu(row, point) {
    if (!contextMenus) return;
    try {
      if (typeof contextMenus.open !== 'function') return;
      const sessionId = row.getAttribute('data-dk-attention-id');
      if (!sessionId) return;
      const displayTitle = row.querySelector('[data-dk-attention-title]')?.textContent ?? row.title ?? '';
      const target = { kind: 'session', value: { sessionId, displayTitle } };
      const x = Number(point?.x) || 0;
      const y = Number(point?.y) || 0;
      // The host service opens the contributions registered for this target.
      // Follow the exported arity: rc.5-style builds take the target plus an
      // anchor, while a request-object build takes both in one argument.
      if (contextMenus.open.length >= 2) contextMenus.open(target, { x, y });
      else {
        const request = { target, x, y };
        // Keep the documented coordinate fields primary while also exposing
        // the named point some host builds read, without widening the shape
        // that a request-object consumer compares or serializes.
        Object.defineProperty(request, 'position', {
          value: { x, y }, enumerable: false, configurable: true, writable: true,
        });
        contextMenus.open(request);
      }
      markMenuOpen(row);
    } catch { /* Missing or incompatible menu support must not break the strip. */ }
  }
  function ensureStrip(workspace) {
    if (!strip) {
      strip = document.createElement('div');
      strip.setAttribute('data-dk-attention-strip', '');
      strip.setAttribute('role', 'group');
      stripRows = document.createElement('div');
      stripRows.setAttribute('data-dk-attention-rows', '');
      // Rows keep the native treeitem structure, so name their container too.
      stripRows.setAttribute('role', 'tree');
      strip.append(stripRows);
      // Native rows keep their own activation. A capture listener only records
      // that the user saw a locally tracked finish, even if the host's row
      // handler stops the bubble; it never prevents or replaces that handler.
      stripRows.addEventListener('click', event => {
        const native = event.target.closest?.('div[role=treeitem][data-row-key^="session:"]');
        if (!native) return;
        const id = native.getAttribute('data-row-key').slice('session:'.length);
        if (locallyUnread.delete(id)) schedule();
      }, true);
      stripRows.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
        const native = event.target.closest?.('div[role=treeitem][data-row-key^="session:"]');
        if (!native) return;
        const id = native.getAttribute('data-row-key').slice('session:'.length);
        if (locallyUnread.delete(id)) schedule();
      }, true);
      // One delegated listener: rows are replaced wholesale when they change.
      stripRows.addEventListener('click', event => {
        // Buttons own their activation and already stop propagation; the
        // guard also covers synthetic clicks that skip the pointer handlers.
        if (event.target.closest?.('[data-dk-attention-action]')) return;
        const row = event.target.closest?.('[data-dk-attention-row]');
        if (!row) return;
        activateAttentionRow(row);
      });
      // The row is the target: never a generic document-level menu. Delegate
      // from the strip because rows are rebuilt whenever the snapshot changes.
      stripRows.addEventListener('contextmenu', event => {
        const row = event.target.closest?.('[data-dk-attention-row]');
        if (!row) return;
        event.preventDefault();
        openSessionMenu(row, { x: event.clientX, y: event.clientY });
      });
      // Native row activation and keyboard parity: Enter opens the session,
      // while Shift+F10 and the ContextMenu key open the same menu anchored
      // inside the focused row.
      stripRows.addEventListener('keydown', event => {
        const row = event.target.closest?.('[data-dk-attention-row]');
        if (!row) return;
        const action = event.target.closest?.('[data-dk-attention-action]');
        if (!action && event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          activateAttentionRow(row);
          return;
        }
        if (event.key !== 'ContextMenu' && event.key !== 'Apps' &&
          !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        const rect = row.getBoundingClientRect?.();
        // Prefer the row's bottom edge; fall back to top+height when a host
        // build exposes only the individual box metrics.
        const bottom = Number(rect?.bottom) || (Number(rect?.top) || 0) + (Number(rect?.height) || 0);
        openSessionMenu(row, { x: Number(rect?.left) || 0, y: bottom });
      });
    }
    // React can re-create the header/list pair; keep the strip anchored above
    // the list instead of assuming the node it was inserted after.
    // rc.5 keeps the section's one visible scrollbar on the list area itself.
    // Sitting above it would put the strip outside that scroller, where it can
    // only overflow the viewport-capped browser, so go inside as the first
    // child and share the same scrollbar. Older builds scroll the browser
    // itself; there the old anchor already shares that scrollbar.
    if (workspace.list.hasAttribute('data-sidebar-list-area')) {
      if (strip.parentElement !== workspace.list || workspace.list.firstElementChild !== strip) {
        workspace.list.insertBefore(strip, workspace.list.firstChild);
      }
    } else if (strip.parentElement !== workspace.browser || strip.nextElementSibling !== workspace.list) {
      workspace.browser.insertBefore(strip, workspace.list);
    }
    return strip;
  }
  function archivedSessionIds() {
    try {
      const registry = workspaceService?.list?.getSnapshot?.();
      return new Set(Array.isArray(registry?.archivedSessionIds) ? registry.archivedSessionIds : []);
    } catch { return new Set(); }
  }
  function pinnedItems(statuses) {
    let snapshot;
    try { snapshot = workspaceService?.list?.getSnapshot?.(); } catch { snapshot = undefined; }
    const pinnedIds = Array.isArray(snapshot?.pinnedSessionIds) ? snapshot.pinnedSessionIds : [];
    if (pinnedIds.length === 0) return [];
    const archived = new Set(Array.isArray(snapshot?.archivedSessionIds) ? snapshot.archivedSessionIds : []);
    const byId = sessions?.list?.getSnapshot?.()?.byId ?? {};
    const statusById = new Map();
    statuses?.forEach?.((status, id) => statusById.set(id, status));
    const items = [];
    const seen = new Set();
    // The registry lists pins most recently pinned first: that is the order the
    // user created, so it wins over update time inside the pinned group.
    for (const id of pinnedIds) {
      if (typeof id !== 'string' || seen.has(id) || archived.has(id)) continue;
      seen.add(id);
      const summary = byId[id];
      if (!summary || summary.origin === 'subagent' || summary.blank) continue;
      const title = `${summary.displayTitle ?? summary.title ?? ''}`.trim();
      if (!title) continue;
      const status = statusById.get(id);
      // The dot still reports the Session's current state; only the grouping
      // moves to the pinned section. A locally recorded finish counts as
      // unread here as well, so a pinned Session does not silently go grey.
      let state = 'pinned';
      if (status?.pendingInteraction) state = 'pending';
      else if (status?.running) state = 'running';
      else if (status?.completionUnread || locallyUnread.has(id)) state = 'unread';
      items.push({ id, title, state, pinned: true, updatedAt: Number(summary.updatedAt) || 0 });
    }
    return items;
  }
  function attentionItems(statuses, excluded) {
    const snapshot = sessions?.list?.getSnapshot?.();
    const byId = snapshot?.byId ?? {};
    // Archive is a host action on the same registry that owns pins. A session
    // archived from the menu must leave every group, not just the pinned one.
    let archived = new Set();
    try {
      const registry = workspaceService?.list?.getSnapshot?.();
      if (Array.isArray(registry?.archivedSessionIds)) archived = new Set(registry.archivedSessionIds);
    } catch { /* Without the registry there is no archive state to apply. */ }
    const waiting = [];
    const running = [];
    const unread = [];
    const seen = new Set();
    statuses?.forEach?.((status, id) => {
      if (!status || typeof id !== 'string' || seen.has(id) || excluded?.has(id) || archived.has(id)) return;
      seen.add(id);
      const summary = byId[id];
      // Subagent sessions run while their parent is open, and the sidebar has
      // no row for them: opening one here would be a detour, not a shortcut.
      if (!summary || summary.origin === 'subagent') return;
      const title = `${summary.displayTitle ?? summary.title ?? ''}`.trim();
      if (!title) return;
      const item = { id, title, updatedAt: Number(summary.updatedAt) || 0 };
      if (status.pendingInteraction) waiting.push({ ...item, state: 'pending' });
      else if (status.running) running.push({ ...item, state: 'running' });
      else if (status.completionUnread || locallyUnread.has(id)) unread.push({ ...item, state: 'unread' });
    });
    const latestFirst = (a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    waiting.sort(latestFirst);
    running.sort(latestFirst);
    unread.sort(latestFirst);
    return { waiting, running, unread };
  }
  // rc.5 renders a session row directly or inside one HoverCard wrapper. Move
  // that whole unit, never the row alone: the wrapper owns the hover card's
  // status/copy markup. The unit is identified by the row's data-row-key; the
  // plugin never adds attributes, nodes or classes to the official row.
  function attentionTree(workspace) {
    const list = workspace.list;
    // rc.5 nests a tree inside the scroll area; older/flat fixtures may put
    // the sections directly in the list. attentionStructure uses the official
    // workspace row to decide whether this is the group list.
    return list.querySelector('[role="tree"]:not([data-dk-attention-rows])') ?? list;
  }
  // The official workspace row owns the expanded state; when it reports a
  // collapsed group, its session rows are intentionally absent from the host
  // tree. A row moved into the strip must disappear with its group, not linger
  // as a detached copy. Builds without this attribute keep the old behavior.
  function attentionParentCollapsed(parent) {
    if (!parent?.matches?.('div:not([role]):not([data-row-key])')) return false;
    const heading = nativeRow(parent.firstElementChild);
    if (!heading?.matches('div[role="treeitem"][data-row-key^="workspace:"]')) return false;
    return heading.getAttribute('aria-expanded') === 'false';
  }
  function rememberNativeSectionOrder(workspace) {
    const root = attentionTree(workspace);
    if (!root) return;
    const visit = section => {
      const parsed = readSection(section);
      if (!parsed) return;
      if (!nativeSectionOrder.has(section)) nativeSectionOrder.set(section, [...section.childNodes]);
      if (parsed.nested) for (const child of [...parsed.nested.children]) visit(child);
    };
    for (const section of [...root.children]) visit(section);
  }
  function attentionStructure(workspace) {
    const root = attentionTree(workspace);
    if (!root) return null;
    // A native workspace row proves this is the group list, not a search or
    // an unrelated tree. Rows are indexed by their own data-row-key only.
    if (!root.querySelector('div[role="treeitem"][data-row-key^="workspace:"]')) return null;
    const byId = new Map();
    let sessionNodes = 0;
    for (const row of root.querySelectorAll('[data-row-key^="session:"]')) {
      if (strip?.contains(row)) continue;
      sessionNodes++;
      if (!row.matches('div[role="treeitem"]')) continue;
      const id = row.getAttribute('data-row-key').slice('session:'.length);
      if (!id || byId.has(id)) continue;
      const parent = row.parentElement;
      const wrapper = parent && parent !== root && parent.matches('span:not([role]):not([data-row-key])');
      if (wrapper && nativeRow(parent) !== row) continue;
      byId.set(id, { unit: wrapper ? parent : row, row });
    }
    // Session-keyed nodes exist but none is a known row shape: the host changed
    // the row. Fall back to self-drawn rows instead of silently emptying the
    // strip. Zero nodes means collapsed groups or the watermark, not a shape
    // failure; those sessions are accepted to disappear.
    if (sessionNodes > 0 && byId.size === 0) return null;
    return { byId };
  }
  // Keep the original sibling order in one snapshot per parent. A row that
  // appeared after the snapshot (React appended it) is inserted relative to
  // its current neighbours, so disposing still restores a stable order.
  function captureAttentionOrigin(unit) {
    const parent = unit.parentNode;
    if (!parent) return { parent: null, order: [] };
    let order = nativeSectionOrder.get(parent) ?? attentionOrigins.get(parent)?.order;
    if (!order) {
      order = [...parent.childNodes];
      attentionOrigins.set(parent, { order });
    }
    if (!order.includes(unit)) {
      let index = -1;
      for (let node = unit.previousSibling; node && index < 0; node = node.previousSibling) {
        const at = order.indexOf(node);
        if (at >= 0) index = at + 1;
      }
      if (index < 0) {
        for (let node = unit.nextSibling; node && index < 0; node = node.nextSibling) {
          const at = order.indexOf(node);
          if (at >= 0) index = at;
        }
      }
      order.splice(index < 0 ? order.length : index, 0, unit);
    }
    return { parent, order };
  }
  function restoreAttentionRecord(record) {
    if (!record) return;
    movedAttention.delete(record.id);
    const { unit, parent, order } = record;
    if (!unit?.isConnected || !parent?.isConnected) return;
    // The nearest following sibling that is still in the parent keeps the
    // original position; rows still in the strip are skipped because this
    // pass restores them in original order.
    let anchor = null;
    const index = order.indexOf(unit);
    if (index < 0) {
      parent.append(unit);
      return;
    }
    for (let i = index + 1; i < order.length; i++) {
      const candidate = order[i];
      // Text nodes in the recorded childNodes snapshot are not row anchors;
      // using one would place the row before/after the wrong sibling.
      if (candidate?.nodeType === 1 && candidate.parentNode === parent) { anchor = candidate; break; }
    }
    parent.insertBefore(unit, anchor);
    // The branch tree's retained order also has to learn the host slot of the
    // restored row. Otherwise the next enhanceBranches appends it and a later
    // disable cannot recover the host order.
    const entries = originalBranchOrder.get(parent);
    if (!entries) return;
    const at = order.indexOf(unit);
    let insertAt = entries.length;
    if (at >= 0) {
      for (let i = at + 1; i < order.length; i++) {
        const next = entries.findIndex(entry => entry.unit === order[i]);
        if (next >= 0) { insertAt = next; break; }
      }
    }
    const existing = entries.findIndex(entry => entry.unit === unit);
    if (existing >= 0) {
      entries.splice(existing, 1);
      if (existing < insertAt) insertAt--;
    }
    entries.splice(insertAt, 0, { unit, row: record.row });
  }
  function restoreMovedAttention(keep) {
    for (const record of [...movedAttention.values()]) {
      if (keep && !keep(record)) {
        record.unit?.remove();
        movedAttention.delete(record.id);
      }
    }
    const byParent = new Map();
    for (const record of movedAttention.values()) {
      const records = byParent.get(record.parent);
      if (records) records.push(record);
      else byParent.set(record.parent, [record]);
    }
    for (const records of byParent.values()) {
      records.sort((a, b) => a.order.indexOf(a.unit) - b.order.indexOf(b.unit));
      for (const record of records) restoreAttentionRecord(record);
    }
    attentionOrigins.clear();
  }
  // A moved row may stop needing attention for reasons that also removed its
  // official node: archive/delete removed it from the Session snapshot, or the
  // host rendered a replacement. In both cases restoring the old node would
  // duplicate or resurrect a row the official list no longer owns.
  function keepMovedAttention(record, structure, archived, byId, hasSessions) {
    const entry = structure?.byId.get(record.id);
    if (entry) {
      // A replacement node is already official; the old moved unit is stale.
      if (entry.unit !== record.unit) return false;
      // React moved the same node back into its section. Leave official
      // placement alone: restoring it is a no-op, and removing it would
      // delete a row the host is still rendering there.
      return true;
    }
    if (archived.has(record.id)) return false;
    // Only a ready Session projection can prove a moved row was deleted; an
    // unbound or still-loading service must keep the official node.
    if (hasSessions && !byId[record.id]) return false;
    return !attentionParentCollapsed(record.parent);
  }
  function nativeAttentionUnit(id, structure) {
    const entry = structure.byId.get(id);
    let record = movedAttention.get(id);
    if (record) {
      if (attentionParentCollapsed(record.parent) && !(entry && entry.unit === record.unit)) {
        // The group collapsed around this moved row. Remove the detached node
        // and resolve the id again, so an official row in another section can
        // still win on this pass. A row React already placed back stays put.
        record.unit?.remove();
        movedAttention.delete(id);
        record = undefined;
      } else if (entry && entry.unit !== record.unit) {
        // Official React rendered a fresh row while the moved one was outside
        // its tree. Drop the orphan so the current official node wins.
        record.unit?.remove();
        movedAttention.delete(id);
        record = undefined;
      } else if (record.unit?.isConnected && strip.contains(record.unit)) {
        return record;
      } else {
        // React moved the same node back into its native section: drop the
        // stale position and resolve it again below.
        movedAttention.delete(id);
        record = undefined;
      }
    }
    if (!entry?.unit || !entry.unit.isConnected || attentionParentCollapsed(entry.unit.parentElement)) return null;
    const origin = captureAttentionOrigin(entry.unit);
    record = { id, unit: entry.unit, row: entry.row, parent: origin.parent, order: origin.order };
    movedAttention.set(id, record);
    return record;
  }
  function rebuildNativeAttention(visibleGroups, sectionLabel) {
    const fragment = document.createDocumentFragment();
    for (const [name, groupLabel, records] of visibleGroups) {
      const group = document.createElement('div');
      group.setAttribute('data-dk-attention-group', name);
      group.setAttribute('role', 'group');
      const heading = document.createElement('div');
      heading.setAttribute('data-dk-attention-heading', '');
      heading.textContent = sectionLabel(groupLabel, records.length);
      group.append(heading);
      for (const record of records) group.append(record.unit);
      fragment.append(group);
    }
    stripRows.replaceChildren(fragment);
  }
  function reconcileNativeAttention(visibleGroups, sectionLabel) {
    for (let index = 0; index < visibleGroups.length; index++) {
      const [name, groupLabel, records] = visibleGroups[index];
      const group = stripRows.children[index];
      const heading = group.firstElementChild;
      const text = sectionLabel(groupLabel, records.length);
      if (heading.textContent !== text) heading.textContent = text;
      for (let position = 0; position < records.length; position++) {
        const unit = records[position].unit;
        if (group.children[position + 1] !== unit) group.insertBefore(unit, group.children[position + 1] ?? null);
      }
      while (group.children.length > records.length + 1) group.lastElementChild.remove();
    }
    while (stripRows.children.length > visibleGroups.length) stripRows.lastElementChild.remove();
  }
  function renderNativeAttention(element, workspace, searching, groups, zh, sectionLabel) {
    const label = zh ? '置顶、待确认、运行中与未读会话' : 'Pinned, waiting, running and unread sessions';
    if (element.getAttribute('aria-label') !== label) element.setAttribute('aria-label', label);
    if (searching) {
      const wasNative = nativeAttentionActive;
      restoreMovedAttention();
      nativeAttentionActive = false;
      nativeAttentionKey = undefined;
      if (wasNative) {
        stripRows.replaceChildren();
        stripSignature = undefined;
      }
      element.toggleAttribute('data-dk-attention-hidden', true);
      return true;
    }
    // The common "nothing to show" pass has no moved rows to inspect; keep it
    // free of tree queries.
    if (groups.length === 0 && !nativeAttentionActive && movedAttention.size === 0) return false;
    // A moved row can stop needing attention because the host archived or
    // deleted the Session, replaced its row, or collapsed its group. Restoring
    // the old node in those cases would duplicate or resurrect a row the
    // official list no longer owns, so resolve that context before the empty
    // and fallback branches.
    let snapshot;
    try { snapshot = sessions?.list?.getSnapshot?.(); } catch { snapshot = undefined; }
    const byId = snapshot?.byId ?? {};
    const hasSessions = Boolean(sessions && snapshot?.byId &&
      (snapshot.phase === undefined || snapshot.phase === 'ready'));
    const archived = archivedSessionIds();
    const structure = attentionStructure(workspace);
    const keepMoved = record => keepMovedAttention(record, structure, archived, byId, hasSessions);
    if (groups.length === 0) {
      // Nothing needs attention: put previously moved rows back, then let the
      // self-drawn path keep its normal empty state.
      if (nativeAttentionActive) {
        restoreMovedAttention(keepMoved);
        nativeAttentionActive = false;
        nativeAttentionKey = undefined;
        stripRows.replaceChildren();
        stripSignature = undefined;
        element.toggleAttribute('data-dk-attention-hidden', true);
        return true;
      }
      return false;
    }
    if (!structure) {
      // Unknown list/row shape: put every moved row back and let the existing
      // self-drawn rows keep the strip visible.
      if (nativeAttentionActive) {
        restoreMovedAttention(keepMoved);
        nativeAttentionActive = false;
        nativeAttentionKey = undefined;
        stripRows.replaceChildren();
        stripSignature = undefined;
      }
      return false;
    }
    const visibleGroups = [];
    const activeIds = new Set();
    for (const [name, groupLabel, items] of groups) {
      const records = [];
      for (const item of items) {
        const record = nativeAttentionUnit(item.id, structure);
        if (!record) continue;
        records.push(record);
        activeIds.add(item.id);
      }
      if (records.length) visibleGroups.push([name, groupLabel, records]);
    }
    for (const id of [...movedAttention.keys()]) {
      if (activeIds.has(id)) continue;
      const record = movedAttention.get(id);
      if (!record) continue;
      if (!keepMoved(record)) {
        // archive/removal, collapsed group, or a replacement node already in
        // the official list: drop the orphan instead of putting it back.
        record.unit?.remove();
        movedAttention.delete(id);
        continue;
      }
      restoreAttentionRecord(record);
    }
    if (visibleGroups.length === 0) {
      // Recognized structure, but the native list does not render these rows
      // (a collapsed workspace group or beyond the watermark). The Issue
      // accepts these sessions disappearing from the strip.
      restoreMovedAttention(keepMoved);
      stripRows.replaceChildren();
      nativeAttentionActive = false;
      nativeAttentionKey = undefined;
      stripSignature = undefined;
      element.toggleAttribute('data-dk-attention-hidden', true);
      return true;
    }
    const key = `${zh}\u0000${visibleGroups.map(([name, groupLabel, records]) =>
      `${name}:${sectionLabel(groupLabel, records.length)}:${records.map(record => record.id).join(',')}`).join('|')}`;
    let rebuild = !nativeAttentionActive || key !== nativeAttentionKey;
    if (!rebuild) {
      rebuild = stripRows.children.length !== visibleGroups.length ||
        visibleGroups.some(([name], index) => {
          const group = stripRows.children[index];
          return !group || group.getAttribute('data-dk-attention-group') !== name ||
            !group.firstElementChild?.hasAttribute('data-dk-attention-heading');
        });
    }
    if (rebuild) {
      rebuildNativeAttention(visibleGroups, sectionLabel);
      nativeAttentionKey = key;
    } else {
      reconcileNativeAttention(visibleGroups, sectionLabel);
    }
    nativeAttentionActive = true;
    stripSignature = undefined;
    element.toggleAttribute('data-dk-attention-hidden', false);
    return true;
  }
  function renderAttention(workspace, searching) {
    // Rendering is also a safe place to sample the status feed, so a build
    // without a status subscription still notices finishes on re-renders.
    trackCompletionStatuses();
    const element = ensureStrip(workspace);
    let statuses;
    try { statuses = attention?.status?.getSnapshot?.(); } catch { statuses = undefined; }
    // A Session belongs to one group only: an explicit pin takes precedence
    // over its current status, which still colours the row's dot.
    const pinned = pinnedItems(statuses);
    const pinnedIds = new Set(pinned.map(item => item.id));
    const { waiting, running, unread } = attentionItems(statuses, pinnedIds);
    const zh = /^zh(?:-|$)/i.test(document.documentElement.lang);
    // Pins first, then waiting for the user (it blocks work), then live work,
    // then what finished while the user was elsewhere.
    const groups = [
      ['pinned', zh ? '置顶' : 'pinned', pinned],
      ['waiting', zh ? '待确认' : 'waiting', waiting],
      ['running', zh ? '运行中' : 'running', running],
      ['unread', zh ? '未读' : 'unread', unread],
    ].filter(([, , items]) => items.length);
    const sectionLabel = (label, count) => zh ? `${label} ${count}` : `${count} ${label}`;
    // Move the official rows; fall back to the self-drawn rows only when the
    // native list cannot be recognized.
    if (renderNativeAttention(element, workspace, searching, groups, zh, sectionLabel)) return;
    // Host actions are independent: each missing method removes only its icon.
    const canMenu = typeof contextMenus?.open === 'function';
    const canArchive = typeof attention?.archiveSession === 'function';
    const canPin = typeof attention?.pinSession === 'function' && typeof attention?.unpinSession === 'function';
    const rows = groups.flatMap(([, , items]) => items);
    // Language, titles, pin state, and available services are part of the
    // signature: a rename, language switch, pin toggle, or late service bind
    // rebuilds the rows, streamed status noise does not.
    const capabilities = `${canMenu ? 'm' : ''}${canArchive ? 'a' : ''}${canPin ? 'p' : ''}`;
    const signature = `${zh}\u0000${capabilities}\u0000${rows.map(row =>
      `${row.state}:${row.id}:${row.title}:${row.pinned ? 1 : 0}`).join('\u0000')}`;
    if (signature !== stripSignature) {
      stripSignature = signature;
      const fragment = document.createDocumentFragment();
      for (const [name, label, items] of groups) {
        const group = document.createElement('div');
        group.setAttribute('data-dk-attention-group', name);
        group.setAttribute('role', 'group');
        const count = document.createElement('div');
        count.setAttribute('data-dk-attention-heading', '');
        count.textContent = sectionLabel(label, items.length);
        group.append(count);
        for (const item of items) {
          // Same outer structure as a native session row: a focusable
          // treeitem that opens on click. Buttons live beside the title
          // instead of inside a row-level <button>.
          const row = document.createElement('div');
          row.setAttribute('data-dk-attention-row', '');
          row.setAttribute('data-dk-attention-state', item.state);
          row.setAttribute('data-dk-attention-id', item.id);
          row.setAttribute('role', 'treeitem');
          row.tabIndex = 0;
          row.title = item.title;
          const slot = document.createElement('span');
          slot.setAttribute('data-dk-attention-slot', '');
          const dot = document.createElement('span');
          dot.setAttribute('data-dk-attention-dot', '');
          dot.setAttribute('aria-hidden', 'true');
          slot.append(dot);
          const title = document.createElement('span');
          title.setAttribute('data-dk-attention-title', '');
          title.textContent = item.title;
          row.append(slot, title);
          const actions = document.createElement('span');
          actions.setAttribute('data-dk-attention-actions', '');
          if (canMenu) {
            const menu = makeAttentionAction('menu', zh ? '更多操作' : 'More actions', menuActionIcon);
            menu.addEventListener('click', event => {
              event.preventDefault();
              event.stopPropagation();
              const rect = menu.getBoundingClientRect?.();
              const bottom = Number(rect?.bottom) || (Number(rect?.top) || 0) + (Number(rect?.height) || 0);
              openSessionMenu(row, { x: Number(rect?.left) || 0, y: bottom });
            });
            actions.append(menu);
          }
          if (canArchive) {
            const archive = makeAttentionAction('archive', zh ? '归档' : 'Archive', archiveActionIcon);
            archive.addEventListener('click', event => {
              event.preventDefault();
              event.stopPropagation();
              // Host rejection keeps the row; the registry snapshot decides
              // when an archived Session leaves the strip.
              try { attention?.archiveSession?.(item.id); } catch { /* Host rejected the action. */ }
            });
            actions.append(archive);
          }
          if (canPin) {
            const pinned = item.pinned === true;
            const pin = makeAttentionAction('pin',
              pinned ? (zh ? '取消置顶' : 'Unpin session') : (zh ? '置顶' : 'Pin session'),
              pinActionIcon(pinned));
            if (pinned) pin.setAttribute('data-dk-attention-pinned', '');
            pin.setAttribute('aria-pressed', String(pinned));
            pin.addEventListener('click', event => {
              event.preventDefault();
              event.stopPropagation();
              try {
                if (pinned) attention?.unpinSession?.(item.id);
                else attention?.pinSession?.(item.id);
              } catch { /* Host rejected the action. */ }
            });
            actions.append(pin);
          }
          if (actions.childElementCount) row.append(actions);
          group.append(row);
        }
        fragment.append(group);
      }
      stripRows.replaceChildren(fragment);
    }
    const label = zh ? '置顶、待确认、运行中与未读会话' : 'Pinned, waiting, running and unread sessions';
    if (element.getAttribute('aria-label') !== label) element.setAttribute('aria-label', label);
    const hidden = searching || rows.length === 0;
    if (element.hasAttribute('data-dk-attention-hidden') !== hidden) {
      element.toggleAttribute('data-dk-attention-hidden', hidden);
    }
  }
  function findNavigation() {
    // DSH 0.2.2-rc.2 moved the navigation into a grid scroll area below the
    // logo row, so the toggle and NAV no longer share a direct parent. Match
    // the sidebar root instead: one NAV whose following region owns the
    // official workspace slot, and insert before the root child holding NAV.
    const candidates = new Map();
    for (const toggle of document.querySelectorAll('button[data-sidebar-toggle]')) {
      let container = toggle.parentElement;
      while (container && container !== document.body) {
        const navs = [...container.querySelectorAll('nav[aria-label]')].filter(nav => {
          const region = nav.nextElementSibling;
          return region?.tagName === 'DIV' &&
            region.querySelector('[data-slot="sidebar.workspaces"]');
        });
        if (navs.length === 1) {
          const nav = navs[0];
          const anchor = [...container.children].find(child => child === nav || child.contains(nav));
          // Never insert above a wrapper that also owns the toggle: that would
          // detach the control from the sidebar body instead of placing it
          // beside NAV. The official rc.1/rc.2 layouts keep them separate.
          if (anchor && !anchor.contains(toggle)) candidates.set(nav, { nav, anchor, root: container });
          break;
        }
        container = container.parentElement;
      }
    }
    return candidates.size === 1 ? [...candidates.values()][0] : null;
  }
  function findWorkspace(region) {
    // DSH 0.2.2-rc.1/rc.2 SlotOutlet wraps the browser in a display:contents
    // anchor: region > [data-slot="sidebar.workspaces"] > browser > header + list.
    // Match the official addressable anchor, never arbitrary wrapper depths.
    // Narrow rails omit the title and have a different shape: leave them alone.
    if (!region || region.children.length !== 1) return null;
    const slot = region.firstElementChild;
    if (slot.tagName !== 'DIV' || slot.getAttribute('data-slot') !== 'sidebar.workspaces' ||
      slot.children.length !== 1) return null;
    const browser = slot.firstElementChild;
    if (browser.tagName !== 'DIV') return null;
    // Our own attention strip lives between header and list: judge the native
    // pair, not the child count, so a strip that survives a re-render never
    // makes the panel look unrecognizable.
    const pair = [...browser.children].filter(child => !child.hasAttribute('data-dk-attention-strip'));
    if (pair.length !== 2) return null;
    const [header, list] = pair;
    if (header.tagName !== 'DIV' || list.tagName !== 'DIV') return null;
    const children = [...header.children].filter(child => !child.hasAttribute('data-dk-workspace-header-spacer'));
    const title = children[0];
    const inputs = header.querySelectorAll('input[type=text]');
    if (title?.tagName !== 'SPAN' || !title.textContent.trim() || inputs.length !== 1) return null;
    const searches = inputs[0].parentElement.querySelectorAll('button[aria-expanded][aria-label]');
    if (searches.length !== 1) return null;
    return { browser, header, list, title, search: searches[0], label: title.textContent.trim() };
  }
  function sync() {
    const navigation = findNavigation();
    const workspace = navigation ? findWorkspace(navigation.nav.nextElementSibling) : null;
    // Both groups must be addressable: hiding the navigation with no workspace
    // panel to show in its place would leave an empty sidebar. The narrow rail
    // renders no titled browser, so it fails the same check and keeps its layout.
    const next = navigation && workspace
      ? { root: navigation.root, anchor: navigation.anchor, nav: navigation.nav, workspace }
      : null;
    if (binding && (!next || next.root !== binding.root || next.anchor !== binding.anchor ||
      next.nav !== binding.nav || next.workspace.browser !== binding.workspace.browser)) detach();
    if (!next) return;
    if (binding) binding.workspace = next.workspace;
    else attach(next);
    // Snapshot host order before the Fork view reorders this section.
    rememberNativeSectionOrder(next.workspace);
    render();
    enhanceBranches();
  }
  let queued = false;
  function schedule() {
    if (queued || disposed) return;
    queued = true;
    window.queueMicrotask(() => {
      queued = false;
      if (!disposed) sync();
    });
  }
  const observer = new window.MutationObserver(records => {
    // Ignore streaming chat updates outside the sidebar; coalesce sidebar changes.
    const sidebar = binding?.root;
    if (sidebar?.isConnected && !records.some(record =>
      record.type === 'attributes' || sidebar.contains(record.target) ||
      [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 &&
        (node === sidebar || node.contains(sidebar) ||
          node.matches('[data-sidebar-toggle]') || node.querySelector('[data-sidebar-toggle]')))
    )) return;
    schedule();
  });
  let unbind;
  function bindSessions(service) {
    if (disposed) return () => {};
    unbind?.();
    sessions = service;
    const stopObservingForks = observeForks();
    let unsubscribe;
    try { unsubscribe = service?.list?.subscribe?.(schedule); } catch { /* Session projection is optional. */ }
    const release = () => {
      if (unbind !== release) return;
      unbind = undefined;
      sessions = undefined;
      try { stopObservingForks?.(); } catch { /* The instance may now be read-only. */ }
      try { unsubscribe?.(); } catch { /* Subscription may already be gone. */ }
      schedule();
    };
    unbind = release;
    schedule();
    return release;
  }
  if (options.sessions) bindSessions(options.sessions);
  function bindWorkspaces(service) {
    if (disposed) return () => {};
    unbindWorkspaces?.();
    workspaceService = service;
    let unsubscribe;
    try { unsubscribe = service?.list?.subscribe?.(schedule); } catch { /* Pin registry is optional. */ }
    const release = () => {
      if (unbindWorkspaces !== release) return;
      unbindWorkspaces = undefined;
      workspaceService = undefined;
      try { unsubscribe?.(); } catch { /* Subscription may already be gone. */ }
      schedule();
    };
    unbindWorkspaces = release;
    schedule();
    return release;
  }
  if (options.workspaces) bindWorkspaces(options.workspaces);
  function bindContextMenus(service) {
    if (disposed) return () => {};
    unbindContextMenus?.();
    contextMenus = service && typeof service === 'object' ? service : undefined;
    const release = () => {
      if (unbindContextMenus !== release) return;
      unbindContextMenus = undefined;
      contextMenus = undefined;
      // Rebuild rows so the ⋯ icon appears or disappears with the service.
      schedule();
    };
    unbindContextMenus = release;
    schedule();
    return release;
  }
  if (options.contextMenus) bindContextMenus(options.contextMenus);
  function bindAttention(services) {
    if (disposed) return () => {};
    unbindAttention?.();
    attention = services && typeof services === 'object' ? services : undefined;
    // Baseline before the first subscription callback, so a Session that was
    // already running when this plugin bound is tracked from its next event.
    trackCompletionStatuses();
    let unsubscribe;
    try {
      unsubscribe = attention?.status?.subscribe?.(() => {
        trackCompletionStatuses();
        schedule();
      });
    } catch { /* The status feed is optional. */ }
    const release = () => {
      if (unbindAttention !== release) return;
      unbindAttention = undefined;
      attention = undefined;
      // Local unread is tied to this bound feed; rebinding starts afresh.
      locallyUnread.clear();
      observedRunning = undefined;
      try { unsubscribe?.(); } catch { /* Subscription may already be gone. */ }
      schedule();
    };
    unbindAttention = release;
    schedule();
    return release;
  }
  if (options.attention) bindAttention(options.attention);
  options.onBindSessions?.(bindSessions);
  options.onBindAttention?.(bindAttention);
  options.onBindWorkspaces?.(bindWorkspaces);
  options.onBindContextMenus?.(bindContextMenus);
  window.addEventListener('storage', storageChanged);
  sync();
  observer.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-sidebar-toggle', 'data-window-drag', 'data-slot', 'aria-label', 'aria-expanded'],
  });
  // <html> is outside body: language changes otherwise never reach sync().
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['lang'],
  });
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    window.removeEventListener('storage', storageChanged);
    unbind?.();
    unbindAttention?.();
    unbindWorkspaces?.();
    unbindContextMenus?.();
    detach();
    style.remove();
    if (document[instanceKey] === dispose) delete document[instanceKey];
  };
  document[instanceKey] = dispose;
  return dispose;
}
