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
 *   (pinned/archived ids and workspace ownership), and the host context menu service directly, or bind them for the lifetime of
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
    '[data-dk-panel-switcher],[data-dk-dsh-navigation-fold-style],[data-dk-dsh-navigation-fold-toggle],[data-dk-workspace-header-spacer],[data-dk-branch-toggle],[data-dk-fork-create],[data-dk-attention-strip]',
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
  for (const stale of document.querySelectorAll('[data-dk-branch-unit]')) clearUnit(stale);
  for (const stale of document.querySelectorAll('[data-dk-branch-tree]')) {
    stale.removeAttribute('data-dk-branch-tree');
    stale.removeAttribute('data-dk-branch-layout');
  }
  const style = document.createElement('style');
  style.dataset.dkDshNavigationFoldStyle = '';
  // The switch sits above the scrollport, so it keeps its place while the
  // selected list scrolls. Fork layout never moves host insertion anchors.
  style.textContent = `
[data-dk-rail-scroll]{overflow-y:auto!important;overflow-x:hidden!important;scrollbar-width:none}
[data-dk-rail-scroll]>nav{gap:var(--dk-gap,4px)!important;margin-bottom:var(--dk-gap,4px)!important}
[data-dk-rail-scroll]>nav+div{flex:none!important;min-height:96px!important}
/* Other sidebar themes flatten the footer and its direct divs with !important. */
[data-dk-dock]:has(>[data-slot="sidebar.footer.action"]):has(>[data-dk-chevron]){display:flex!important;flex-direction:column;align-items:center;position:relative;padding:9px 0 4px}
[data-dk-dock]::before{content:'';position:absolute;top:0;width:24px;border-top:1px solid var(--dsw-alias-border-l1,#8883)}
[data-dk-seat],[data-dk-chevron],[data-dk-drop]{display:grid!important;place-items:center;box-sizing:border-box;width:40px;height:40px;flex:none;order:var(--dk-order);touch-action:none;user-select:none}
[data-dk-seat]{position:relative}
[data-dk-seat] img{-webkit-user-drag:none}
[data-dk-seat=hidden],[data-dk-chevron][hidden]{display:none!important}
[data-dk-chevron]{background:none;color:var(--dsw-alias-label-secondary,inherit);border:0;border-radius:9px;cursor:pointer;order:9999;font:22px/1 sans-serif}
[data-dk-chevron]:hover{background:var(--dsw-alias-interactive-bg-hover,#8882)}
[data-dk-tray],[data-dk-seat=out],[data-dk-drop=out]{position:fixed;left:var(--dk-x);top:var(--dk-y);z-index:1001}
[data-dk-tray]{z-index:1000;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,#8883);border-left:0;border-radius:0 10px 10px 0;background:var(--dsw-specific-sidebar-fill,Canvas)}
[data-dk-drag]{opacity:.32}
[data-dk-drop],[data-dk-hit=swap]{outline:1px dashed var(--dsw-focus-ring-color,#4285ed);outline-offset:-3px;border-radius:10px;background:#4285ed14}
[data-dk-hit=before]::before,[data-dk-hit=after]::before{content:'';position:absolute;inset:0 4px auto;height:2px;background:var(--dsw-focus-ring-color,#4285ed)}
[data-dk-hit=after]::before{top:auto;bottom:0}
[data-dk-seat=out][data-dk-hit=before]::before,[data-dk-seat=out][data-dk-hit=after]::before{inset:4px auto 4px 0;width:2px;height:auto}
[data-dk-seat=out][data-dk-hit=after]::before{left:auto;right:0}
[data-dk-ghost]{position:fixed;pointer-events:none;z-index:2147483646;transform:translate(-50%,-50%);background:var(--dsw-specific-sidebar-fill,Canvas);border-radius:9px;box-shadow:0 2px 12px #0002;outline:1px solid var(--dsw-focus-ring-color,#4285ed)}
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
/* Preserve the native DOM sequence for incremental host updates. */
[data-dk-branch-layout]{display:flex!important;flex-direction:column!important}
[data-dk-branch-layout] > [data-row-key^="overflow:"]{order:2147483647}
[data-dk-branch-layout] > [data-dk-branch-unit],
[data-dk-branch-layout] > span[data-dk-branch-unit] > [data-dk-branch-row]{order:var(--dk-branch-order)!important}
/* Root rows keep the host padding even when the first Fork appears. */
[data-dk-branch-depth]{padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + var(--dsh-workspace-indent,0px) + (var(--dk-branch-depth,0) * 12px))!important}
[data-dk-branch-slot]{position:relative}
[data-dk-fork-create],[data-dk-branch-toggle]{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;margin:0;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary,currentColor);cursor:pointer}
[data-dk-branch-parent] button[data-dk-fork-create]{color:var(--dsw-alias-state-business-primary,#4d6bfe)}
[data-dk-branch-toggle]{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:20px;visibility:hidden;color:var(--dsw-alias-label-primary,currentColor)}
[data-dk-branch-toggle][aria-expanded=true] svg{transform:rotate(90deg)}
[data-dk-branch-parent]:hover [data-dk-branch-toggle],html[data-input-modality=keyboard] [data-dk-branch-parent]:focus-within [data-dk-branch-toggle]{visibility:visible}
[data-dk-branch-parent]:hover [data-dk-branch-slot] > :not([data-dk-branch-toggle]),html[data-input-modality=keyboard] [data-dk-branch-parent]:focus-within [data-dk-branch-slot] > :not([data-dk-branch-toggle]){visibility:hidden}
[data-dk-attention-row]:has([data-dk-fork-create]):is(:hover,[data-dk-attention-menu-open]) [data-dk-attention-workspace],
html[data-input-modality=keyboard] [data-dk-attention-row]:has([data-dk-fork-create]):focus-within [data-dk-attention-workspace]{display:none}
@media(hover:none){[data-dk-attention-row]:has([data-dk-fork-create]) [data-dk-attention-workspace]{display:none}[data-dk-branch-toggle]{visibility:visible}[data-dk-branch-slot] > :not([data-dk-branch-toggle]){visibility:hidden}}
:is([data-dk-fork-create],[data-dk-branch-toggle]) svg{display:block;width:14px;height:14px;pointer-events:none}
:is([data-dk-fork-create],[data-dk-branch-toggle]):focus-visible{outline:2px solid var(--dsw-alias-label-primary,currentColor);outline-offset:1px}
[data-dk-branch-hidden]{display:none!important}
/* Attention strip: manually pinned sessions plus sessions that are running,
   waiting for you, or finished while you were elsewhere. It lives inside the
   list area's scroller, so its rows share the sidebar's one visible scrollbar
   instead of adding a second one, and it leaves the layout when nothing needs
   attention. Each state gets its own group, and rows copy the native 32px row
   so their titles line up with the folder and session labels below. */
[data-dk-attention-strip]{display:flex;flex-direction:column;flex:none;min-width:0;box-sizing:border-box;margin:4px 0 2px;padding:0;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));container-type:inline-size;container-name:dk-attention}
[data-dk-attention-strip][data-dk-attention-hidden]{display:none!important}
[data-dk-attention-rows]{display:flex;flex-direction:column;margin-bottom:4px}
[data-dk-attention-group]{display:flex;flex-direction:column;min-width:0}
[data-dk-attention-group]+[data-dk-attention-group]{padding-top:4px}
[data-dk-attention-heading]{padding:2px 8px;padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) + var(--dsh-workspace-indent,0px));font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,currentColor));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* The native row paints its selection inset through an inline transparent
   border; copying it keeps our content edge (and therefore the dot, title and
   icon) on the same 3px inset as the folder and session rows below. */
[data-dk-attention-row]{display:flex;position:relative;align-items:center;width:100%;height:32px;box-sizing:border-box;margin:0;padding:0 8px;padding-inline-end:8px;padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + var(--dsh-workspace-indent,0px));border-block:0;border-inline:var(--dsh-sidebar-paint-inset,3px) solid transparent;border-radius:var(--dsw-radius-md,6px);background:transparent;background-clip:padding-box;color:var(--dsw-alias-label-primary,currentColor);font:inherit;font-size:14px;line-height:20px;text-align:start;cursor:pointer;-webkit-app-region:no-drag}
@media(hover:hover){[data-dk-attention-row]:hover{background-color:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}}
[data-dk-attention-row]:focus-visible{outline:2px solid var(--dsw-alias-label-primary,currentColor);outline-offset:-2px}
[data-dk-attention-slot]{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px}
[data-dk-attention-dot]{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary,currentColor)}
[data-dk-attention-row][data-dk-attention-state=running] [data-dk-attention-dot]{background:var(--dsw-alias-state-business-primary,#4d6bfe)}
[data-dk-attention-row][data-dk-attention-state=pending] [data-dk-attention-dot]{background:var(--dsw-alias-state-warn-primary,#d98a00)}
[data-dk-attention-row][data-dk-attention-state=unread] [data-dk-attention-dot]{background:var(--dsw-alias-state-done-primary,var(--dsw-alias-state-success-primary,#2ea043))}
[data-dk-attention-title]{flex:1;min-width:0;margin-inline-start:var(--dsh-sidebar-label-gap,6px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Attention rows name the owning workspace beside the title. The badge is a
   non-shrinking right slot: the title ellipsizes first, and the badge sits at
   the row's trailing content edge while the row actions are out of the layout.
   When the actions appear they take their width from that edge, so the badge
   and title move left together. The text truncates inside the slot and the
   title attribute keeps the full name reachable. */
[data-dk-attention-workspace]{display:inline-flex;flex:none;align-items:center;gap:4px;max-width:var(--dsh-attention-workspace-max,96px);margin-inline-start:auto;padding:0 6px;height:20px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,6px);color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary,currentColor));font-size:12px;line-height:16px;overflow:hidden;white-space:nowrap}
[data-dk-attention-workspace] svg{display:block;flex:none;width:12px;height:12px;pointer-events:none}
[data-dk-attention-workspace-title]{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@container dk-attention (max-width:240px){[data-dk-attention-workspace]{display:none}}
/* Trailing row actions mirror the native session row: menu, archive, pin.
   They are positioned against the row's trailing content edge, so invisible
   actions take no width and the title/badge can reach that edge. When they
   become visible the row reserves exactly their width (set per row from the
   number of actions) and the title/badge move left by that much. Rows are our
   own nodes, so row hover, an open host menu, and keyboard-modality focus are
   the visibility signals; touch keeps them visible and keeps the space. */
[data-dk-attention-actions]{position:absolute;inset-inline-end:8px;top:50%;transform:translateY(-50%);display:inline-flex;flex:none;align-items:center}
[data-dk-attention-action]{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;box-sizing:border-box;margin:0;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary,currentColor);cursor:pointer;visibility:hidden;-webkit-app-region:no-drag}
[data-dk-attention-action] svg{display:block;width:14px;height:14px;pointer-events:none}
[data-dk-attention-action]:hover{color:var(--dsw-alias-label-primary,currentColor)}
[data-dk-attention-action]:focus-visible{outline:2px solid var(--dsw-alias-label-primary,currentColor);outline-offset:-2px}
[data-dk-attention-action][data-dk-attention-pinned]{color:var(--dsw-alias-label-primary,currentColor)}
[data-dk-attention-row]:hover [data-dk-attention-action],
[data-dk-attention-row][data-dk-attention-menu-open] [data-dk-attention-action],
html[data-input-modality='keyboard'] [data-dk-attention-row]:focus-within [data-dk-attention-action]{visibility:visible}
@media(hover:hover){[data-dk-attention-row]:hover{padding-inline-end:calc(8px + var(--dk-attention-actions-space,0px))}}
[data-dk-attention-row][data-dk-attention-menu-open]{padding-inline-end:calc(8px + var(--dk-attention-actions-space,0px))}
html[data-input-modality='keyboard'] [data-dk-attention-row]:focus-within{padding-inline-end:calc(8px + var(--dk-attention-actions-space,0px))}
@media(hover:none){[data-dk-attention-action]{visibility:visible}[data-dk-attention-row]{padding-inline-end:calc(8px + var(--dk-attention-actions-space,0px))}}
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
  // The host can auto-read an open Session. Navigation alone is not a
  // confirmation in the strip; keep finishes until a click inside the chat.
  const locallyUnread = new Set();
  const observedStatus = new Map();
  let disposed = false;
  // Collapse is keyed by the recorded session id, so it survives row
  // re-renders and does not depend on DOM order or titles.
  const collapsedBranches = new Set();
  const collapsedPins = new Set();
  const branchSections = new Map();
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
  // rc.5 HoverCard: span > anchor + optional copy-status span. Order that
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
    if (last?.tagName === 'BUTTON' && last.getAttribute('data-row-key') === `overflow:${key.slice('workspace:'.length)}`) units.pop();
    const entries = new Map();
    for (const unit of units) {
      const row = nativeRow(unit);
      const key = row?.getAttribute('data-row-key');
      if (!key?.startsWith('session:')) return null;
      const id = key.slice('session:'.length);
      if (!id || entries.has(id)) return null;
      entries.set(id, { unit, row });
    }
    return { entries, nested };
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
    collapsedPins.delete(parent);
    collapsedBranches.delete(parent);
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
  function forkRows(ids, byId, { pins = null, workspacePins = null } = {}) {
    const members = new Set(ids);
    const parents = new Map();
    for (const id of ids) {
      const summary = byId?.[id];
      const parent = summary && summary.origin !== 'subagent' ? (summary.parentId ?? recordedParent(id)) : null;
      const sameGroup = !workspacePins || workspacePins.has(id) === workspacePins.has(parent);
      parents.set(id, sameGroup && typeof parent === 'string' && parent !== id && members.has(parent) ? parent : null);
    }
    const children = new Map(ids.map(id => [id, []]));
    for (const id of ids) {
      const parent = parents.get(id);
      if (parent) children.get(parent).push(id);
    }
    // Include descendants, never unpinned ancestors. A separately pinned
    // descendant stays in its parent's tree until that parent is unpinned.
    let candidates = ids;
    if (pins) {
      candidates = [...pins].filter(id => members.has(id));
      const included = new Set(candidates);
      for (const id of included) {
        for (const child of children.get(id)) included.add(child);
      }
      for (const id of candidates) if (!included.has(parents.get(id))) parents.set(id, null);
    }
    const roots = candidates.filter(id => !parents.get(id));
    const ordered = [];
    const visiting = new Set();
    const visited = new Set();
    const walk = (id, depth, hiddenByAncestor) => {
      if (visited.has(id) || visiting.has(id)) return;
      visiting.add(id);
      const childIds = children.get(id) ?? [];
      const hasChildren = childIds.length > 0;
      const collapsed = hasChildren && (pins ? collapsedPins : collapsedBranches).has(id);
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
    for (const id of candidates) if (!visited.has(id)) walk(id, 0, false);
    return ordered;
  }
  function toggleBranch(id) {
    if (!id) return;
    if (collapsedBranches.has(id)) collapsedBranches.delete(id);
    else collapsedBranches.add(id);
    enhanceBranches();
  }
  function togglePinnedBranch(id) {
    if (collapsedPins.has(id)) collapsedPins.delete(id);
    else collapsedPins.add(id);
    render();
    for (const button of stripRows.querySelectorAll('[data-dk-branch-toggle]')) {
      if (button.dataset.dkBranchId === id) button.focus({ preventScroll: true });
    }
  }
  function makeBranchButton(toggle, create = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute(create ? 'data-dk-fork-create' : 'data-dk-branch-toggle', '');
    button.innerHTML = !create
      ? '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m6 3 5 5-5 5"/></svg>'
      : '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="3.5" cy="8" r="1.5"/><circle cx="12.5" cy="4" r="1.5"/><circle cx="12.5" cy="12" r="1.5"/><path d="M5 8h2.5c2 0 2-4 3.5-4M7.5 8c2 0 2 4 3.5 4"/></svg>';
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      toggle(button.dataset.dkBranchId);
    });
    button.addEventListener('pointerdown', event => event.stopPropagation());
    // Pointer events cover modern Chromium; mousedown keeps older row handlers
    // from treating the toggle as a row activation.
    button.addEventListener('mousedown', event => event.stopPropagation());
    button.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
      event.preventDefault();
      event.stopPropagation();
      toggle(button.dataset.dkBranchId);
    });
    return button;
  }
  // Select the registered menu command, preserving its access checks and error handling.
  const pendingForks = new Set();
  async function createFork(row, id, zh) {
    if (pendingForks.has(id)) return;
    const menus = contextMenus;
    let resolution;
    const unavailable = () => menus?.notify?.(zh ? '当前会话无法创建分支' : 'Fork unavailable for this session');
    pendingForks.add(id);
    try {
      const displayTitle = row.querySelector('[data-dk-attention-title]')?.textContent ?? row.textContent;
      resolution = menus.resolve({ kind: 'session', value: { sessionId: id, displayTitle } });
      await resolution.ready;
      if (disposed || menus !== contextMenus || !row.isConnected) return;
      const action = resolution.source.getSnapshot().find(entry => entry.commandId === 'session.fork');
      if (!action || action.disabled) return unavailable();
      resolution.select(action.id);
    } catch { unavailable(); }
    finally { resolution?.dispose(); pendingForks.delete(id); }
  }
  function ensureBranchToggle(row, item, zh, actions) {
    const strip = row.hasAttribute('data-dk-attention-row');
    const slot = actions ?? row.querySelector('[data-slot="sidebar.workspaces.session.row.action"]')?.parentElement;
    let fork = row.querySelector('[data-dk-fork-create]');
    if (slot && typeof contextMenus?.resolve === 'function') {
      if (!fork) fork = makeBranchButton(id => createFork(row, id, /^zh/i.test(document.documentElement.lang)), true);
      if (strip) fork.setAttribute('data-dk-attention-action', 'fork');
      fork.dataset.dkBranchId = item.id;
      const label = zh ? '创建分支' : 'Fork session';
      if (fork.getAttribute('aria-label') !== label) {
        fork.setAttribute('aria-label', label);
        fork.title = label;
      }
      if (fork.parentElement !== slot) slot.append(fork);
    } else fork?.remove();

    let button = row.querySelector('[data-dk-branch-toggle]');
    row.toggleAttribute('data-dk-branch-parent', item.hasChildren);
    const leading = row.querySelector(':scope > span:first-child');
    if (!item.hasChildren) {
      button?.remove();
      leading?.removeAttribute('data-dk-branch-slot');
      return;
    }
    if (!button) button = makeBranchButton(strip ? togglePinnedBranch : toggleBranch);
    leading?.setAttribute('data-dk-branch-slot', '');
    if (button.parentElement !== (leading ?? row)) (leading ?? row).append(button);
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
    if (!row.hasAttribute('data-dk-attention-row')) ensureBranchToggle(row, item, zh);
  }
  function clearBranchRow(row) {
    const original = originalBranchAria.get(row);
    if (!original) return;
    originalBranchAria.delete(row);
    row.querySelector('[data-dk-fork-create]')?.remove();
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
  function clearUnit(unit) {
    unit.removeAttribute('data-dk-branch-hidden');
    unit.removeAttribute('data-dk-branch-unit');
    unit.style.removeProperty('--dk-branch-order');
  }
  function clearSection(section) {
    const previous = branchSections.get(section);
    if (!previous) return;
    branchSections.delete(section);
    for (const [unit, row] of previous) {
      clearBranchRow(row);
      clearUnit(unit);
    }
    section.removeAttribute('data-dk-branch-layout');
    section.removeAttribute('data-dk-branch-tree');
  }
  function clearBranches() {
    for (const section of branchSections.keys()) clearSection(section);
  }
  function enhanceBranches() {
    if (disposed || !binding) {
      clearBranches();
      return;
    }
    const snapshot = sessions?.list?.getSnapshot?.();
    if (!snapshot?.byId) {
      clearBranches();
      return;
    }
    if (binding.workspace.search?.getAttribute('aria-expanded') === 'true') {
      clearBranches();
      return;
    }
    const root = binding.workspace.list.querySelector('[role="tree"]:not([data-dk-attention-rows])') ?? binding.workspace.list;
    if (!root) {
      clearBranches();
      return;
    }
    const zh = /^zh(?:-|$)/i.test(document.documentElement.lang);
    const activeSections = new Set();
    let pinIds;
    try { pinIds = workspaceService?.list?.getSnapshot?.()?.pinnedSessionIds; } catch { /* Keep host order. */ }
    const workspacePins = new Set(Array.isArray(pinIds) ? pinIds : []);
    const sections = [...root.children];
    for (const section of sections) {
      const parsed = readSection(section);
      if (!parsed) continue;
      const { entries, nested } = parsed;
      if (nested) sections.push(...nested.children);
      const nativeIds = [...entries.keys()];
      // Partition before walking: an ordinary child must not split the pins,
      // nor should a pinned child be hidden under an ordinary collapsed parent.
      const ids = workspacePins.size ? [...nativeIds.filter(id => workspacePins.has(id)),
        ...nativeIds.filter(id => !workspacePins.has(id))] : nativeIds;
      const items = forkRows(ids, snapshot.byId, { workspacePins });
      const reorder = items.some((item, i) => item.id !== nativeIds[i]);
      if (!reorder && !items.some(item => item.depth > 0 || item.hasChildren) &&
          !(typeof contextMenus?.resolve === 'function' && [...entries.values()].some(({ row }) =>
            row.querySelector('[data-slot="sidebar.workspaces.session.row.action"]')))) {
        clearSection(section);
        continue;
      }
      activeSections.add(section);
      const current = new Map([...entries.values()].map(({ unit, row }) => [unit, row]));
      for (const [unit, row] of branchSections.get(section) ?? []) {
        if (current.get(unit) !== row) clearBranchRow(row);
        if (!current.has(unit)) clearUnit(unit);
      }
      branchSections.set(section, current);
      section.toggleAttribute('data-dk-branch-layout', reorder);
      items.forEach((item, i) => {
        const entry = entries.get(item.id);
        const { unit } = entry;
        if (reorder) {
          unit.setAttribute('data-dk-branch-unit', '');
          unit.style.setProperty('--dk-branch-order', String(i + 1));
        } else if (unit.hasAttribute('data-dk-branch-unit')) clearUnit(unit);
        applyBranchRow(entry, item, zh);
      });
      section.setAttribute('data-dk-branch-tree', '');
    }
    for (const section of branchSections.keys()) {
      if (!activeSections.has(section)) clearSection(section);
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
    clearBranches();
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
    // Follow that application setting, not the OS/browser language.
    const zh = /^zh(?:-|$)/i.test(document.documentElement.lang);
    // Shorten only the 0.3.0 English label on the tab, not the host navigation.
    const hostNavigationLabel = nav.getAttribute('aria-label')?.trim();
    const navigationLabel = hostNavigationLabel === 'Global panels' ? 'Panels' : hostNavigationLabel;
    setLabel(tabs.get('navigation'), navigationLabel || (zh ? '全局面板' : 'Panels'));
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
    if (typeof statuses?.forEach !== 'function' || typeof statuses.get !== 'function') return;
    // Latch new reminders, not every snapshot: a click can precede the
    // host's read update. An idle baseline alone is not a new completion.
    statuses.forEach((status, id) => {
      if (typeof id !== 'string' || !status) return;
      const previous = observedStatus.get(id);
      const current = status.running ? 'running' : status.completionUnread ? 'unread' : 'idle';
      if (current === previous) return;
      observedStatus.set(id, current);
      if (current === 'running') locallyUnread.delete(id);
      else if (previous === 'running' || current === 'unread') locallyUnread.add(id);
    });
    for (const id of observedStatus.keys()) {
      if (statuses.get(id)) continue;
      observedStatus.delete(id);
      locallyUnread.delete(id);
    }
  }
  // Row actions mirror the native session row order: host menu, archive, pin.
  // Inline SVGs keep the icon set dependency-free and inherit currentColor.
  const menuActionIcon = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><circle cx="3.5" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="12.5" cy="8" r="1.3"/></svg>';
  const archiveActionIcon = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="2.6" rx=".7"/><path d="M3.7 5.6v6.6c0 .7.5 1.2 1.2 1.2h6.2c.7 0 1.2-.5 1.2-1.2V5.6"/><path d="M6.4 8.4h3.2"/></svg>';
  const pinActionIcon = filled => `<svg viewBox="0 0 16 16" aria-hidden="true" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.2 2.1 13.9 5.8l-1.9.5-2.4 2.4.3 2.3-1.2 1.2-2.3-2.3-2.7 2.7-.7-.7 2.7-2.7-2.3-2.3 1.2-1.2 2.3.3 2.4-2.4.5-1.9z"/></svg>`;
  // The workspace mark mirrors the folder glyph used by the official workspace
  // headings: it labels the badge, never the row's leading status slot.
  const workspaceBadgeIcon = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 4.7c0-.7.5-1.2 1.2-1.2h3l1.3 1.4h5c.7 0 1.2.5 1.2 1.2v5.4c0 .7-.5 1.2-1.2 1.2H3.4c-.7 0-1.2-.5-1.2-1.2V4.7z"/></svg>';
  function makeWorkspaceBadge(item) {
    const badge = document.createElement('span');
    badge.setAttribute('data-dk-attention-workspace', '');
    // Inert hooks name the concept and the badge role; the row's own data
    // attributes stay focused on session identity and state.
    badge.setAttribute('data-dk-attention-badge', '');
    badge.setAttribute('data-dk-attention-workspace-badge', '');
    badge.title = item.workspaceTitle;
    if (item.workspaceId) badge.setAttribute('data-dk-attention-workspace-id', item.workspaceId);
    if (item.workspacePath) badge.setAttribute('data-dk-attention-workspace-path', item.workspacePath);
    badge.innerHTML = workspaceBadgeIcon;
    const label = document.createElement('span');
    label.setAttribute('data-dk-attention-workspace-title', '');
    label.textContent = item.workspaceTitle;
    badge.append(label);
    return badge;
  }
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
  function acknowledgeConversation(event) {
    const content = event.target?.closest?.('[data-conversation-content][data-conversation-session]');
    const id = content?.getAttribute('data-conversation-session');
    if (id && locallyUnread.delete(id)) schedule();
  }
  function activateAttentionRow(row) {
    const id = row?.getAttribute('data-dk-attention-id');
    if (!id) return;
    // A host that refuses the target (for example an archived Session it no
    // longer lists) must not leave the click unhandled or break rendering.
    try { attention?.openSession?.(id); } catch { /* Navigation was rejected. */ }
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
      // The strip owns all of its rows and never reparents anything from the
      // host tree: React must be able to remove its rows from their original parent.
      stripRows.setAttribute('role', 'tree');
      strip.append(stripRows);
      // Each row owns its click listener (installed when the row is built below).
      // A native bubble listener on this container can be stopped by an
      // ancestor between the row and us, which made a pinned row look inert;
      // the row's own listener runs in the target phase and always sees the
      // click. Rows are replaced wholesale, so no listener outlives its row.
      // The row is the target: never a generic document-level menu. Delegate
      // from the strip because rows are rebuilt whenever the snapshot changes.
      stripRows.addEventListener('contextmenu', event => {
        const row = event.target.closest?.('[data-dk-attention-row]');
        if (!row) return;
        event.preventDefault();
        openSessionMenu(row, { x: event.clientX, y: event.clientY });
      });
      // Keyboard activation: Enter opens the session,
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
  function attachWorkspaces(rows, snapshot) {
    if (!rows.length) return;
    // Ownership comes only from the public workspace snapshot. The first
    // workspace in host order that lists the session wins, matching the core
    // sidebar's owning-group rule; no DOM text or extra host dependency.
    const workspaceBySession = new Map();
    for (const owning of Array.isArray(snapshot?.items) ? snapshot.items : []) {
      if (!owning || !Array.isArray(owning.sessionIds)) continue;
      for (const sessionId of owning.sessionIds) {
        if (typeof sessionId === 'string' && !workspaceBySession.has(sessionId)) {
          workspaceBySession.set(sessionId, owning);
        }
      }
    }
    for (const row of rows) {
      const owning = workspaceBySession.get(row.id);
      const title = `${owning?.title ?? ''}`.trim();
      if (!title) continue;
      row.workspaceTitle = title;
      if (typeof owning.id === 'string') row.workspaceId = owning.id;
      if (typeof owning.path === 'string') row.workspacePath = owning.path;
    }
  }
  function pinnedItems(statuses, pins, omitted) {
    if (!pins.size) return [];
    const byId = sessions?.list?.getSnapshot?.()?.byId ?? {};
    const statusById = new Map();
    statuses?.forEach?.((status, id) => statusById.set(id, status));
    const items = [];
    const ids = Object.keys(byId).filter(id => {
      const summary = byId[id];
      return summary && !omitted.has(id) && summary.origin !== 'subagent' && !summary.blank &&
        `${summary.displayTitle ?? summary.title ?? ''}`.trim();
    });
    for (const branch of forkRows(ids, byId, { pins })) {
      // Hidden descendants remain eligible for waiting/running/unread alerts.
      if (branch.hidden) continue;
      const { id } = branch;
      const summary = byId[id];
      const title = `${summary.displayTitle ?? summary.title ?? ''}`.trim();
      const status = statusById.get(id);
      // The dot still reports the Session's current state; only the grouping
      // moves to the pinned section. A locally recorded finish counts as
      // unread here as well, so a pinned Session does not silently go grey.
      let state = 'pinned';
      if (status?.pendingInteraction) state = 'pending';
      else if (status?.running) state = 'running';
      else if (locallyUnread.has(id)) state = 'unread';
      items.push({ id, title, state, pinned: pins.has(id), branch, updatedAt: Number(summary.updatedAt) || 0 });
    }
    return items;
  }
  function attentionItems(statuses, excluded, omitted) {
    const snapshot = sessions?.list?.getSnapshot?.();
    const byId = snapshot?.byId ?? {};
    const waiting = [];
    const running = [];
    const unread = [];
    const seen = new Set();
    statuses?.forEach?.((status, id) => {
      if (!status || typeof id !== 'string' || seen.has(id) || excluded?.has(id) || omitted.has(id)) return;
      seen.add(id);
      const summary = byId[id];
      // Subagents and blank placeholders are not workspace session entries.
      if (!summary || summary.origin === 'subagent' || summary.blank) return;
      const title = `${summary.displayTitle ?? summary.title ?? ''}`.trim();
      if (!title) return;
      const item = { id, title, updatedAt: Number(summary.updatedAt) || 0 };
      if (status.pendingInteraction) waiting.push({ ...item, state: 'pending' });
      else if (status.running) running.push({ ...item, state: 'running' });
      else if (locallyUnread.has(id)) unread.push({ ...item, state: 'unread' });
    });
    const latestFirst = (a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    waiting.sort(latestFirst);
    running.sort(latestFirst);
    unread.sort(latestFirst);
    return { waiting, running, unread };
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
    let registry;
    try { registry = workspaceService?.list?.getSnapshot?.(); } catch { registry = undefined; }
    const explicitPins = new Set(Array.isArray(registry?.pinnedSessionIds) ? registry.pinnedSessionIds : []);
    const omitted = new Set(Array.isArray(registry?.archivedSessionIds) ? registry.archivedSessionIds : []);
    // Exclude team sessions only from this strip, never from the host registry.
    try {
      const roster = botRoster?.getSnapshot?.();
      // External calls, delegated sessions and past segments are indexed by owner.
      for (const index of [roster?.byId, roster?.roomsById, roster?.sessionOwners]) {
        for (const id of Object.keys(index ?? {})) omitted.add(id);
      }
    } catch { /* An unavailable Bot plugin must not hide ordinary sessions. */ }
    const pinned = pinnedItems(statuses, explicitPins, omitted);
    const hasPinnedTree = pinned.some(item => item.branch.hasChildren);
    const pinnedIds = new Set(pinned.map(item => item.id));
    const { waiting, running, unread } = attentionItems(statuses, pinnedIds, omitted);
    for (const item of [...waiting, ...running, ...unread]) item.pinned = explicitPins.has(item.id);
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
    // Host actions are independent: each missing method removes only its icon.
    const canMenu = typeof contextMenus?.open === 'function';
    const canArchive = typeof attention?.archiveSession === 'function';
    const canPin = typeof attention?.pinSession === 'function' && typeof attention?.unpinSession === 'function';
    const rows = groups.flatMap(([, , items]) => items);
    attachWorkspaces(rows, registry);
    // Language, titles, pin state, and available services are part of the
    // signature: a rename, language switch, pin toggle, or late service bind
    // rebuilds the rows, streamed status noise does not.
    const capabilities = `${typeof contextMenus?.resolve === 'function' ? 'f' : ''}${canMenu ? 'm' : ''}${canArchive ? 'a' : ''}${canPin ? 'p' : ''}`;
    const signature = `${zh}\u0000${capabilities}\u0000${rows.map(row =>
      `${row.state}:${row.id}:${row.title}:${row.pinned ? 1 : 0}:${row.workspaceId ?? ''}:${row.workspaceTitle ?? ''}:${row.workspacePath ?? ''}:${JSON.stringify(row.branch)}`
    ).join('\u0000')}`;
    if (signature !== stripSignature) {
      clearMenuMarker();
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
          if (item.state === 'unread') {
            const hint = zh ? '未读，点击会话正文或输入区标为已读' : 'Unread. Click the conversation or composer to mark as read.';
            row.title += `\n${hint}`;
            row.setAttribute('aria-description', hint);
          }
          row.addEventListener('click', event => {
            // Buttons own their activation and already stop propagation.
            if (event.target.closest?.('[data-dk-attention-action]')) return;
            activateAttentionRow(row);
          });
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
          if (item.workspaceTitle) row.append(makeWorkspaceBadge(item));
          if (item.branch && hasPinnedTree) {
            applyBranchRow({ row, unit: row }, item.branch, zh);
            if (item.branch.hasChildren) row.setAttribute('aria-expanded', String(!item.branch.collapsed));
          }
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
          ensureBranchToggle(row, item.branch ?? { id: item.id, hasChildren: false }, zh, actions);
          if (actions.childElementCount) {
            // Absolute actions do not widen the row; the hover/focus rules
            // reserve this exact width (buttons plus the 2px gap) only while
            // the actions are visible.
            row.style.setProperty('--dk-attention-actions-space', `${actions.childElementCount * 24 + 2}px`);
            row.append(actions);
          }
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
  // The list outlet has no ordering API for other plugins. Style its anchors in
  // place: React still owns the actual buttons, their dialogs and event handlers.
  const dockKey = 'dk-dsh-navigation-fold:footer:v1';
  let dock, preferences;
  try {
    const saved = JSON.parse(window.localStorage.getItem(dockKey));
    if (Array.isArray(saved) && saved.length === 2 && saved.every(Array.isArray) &&
        saved.flat().every(id => typeof id === 'string') && new Set(saved.flat()).size === saved.flat().length) preferences = saved;
  } catch { /* The rail also works without storage. */ }

  function syncDock(navigation) {
    const root = navigation?.root;
    const port = navigation?.nav.parentElement;
    const slots = root?.querySelectorAll('[data-slot="sidebar.footer.action"]');
    const slot = slots?.length === 1 ? slots[0] : null;
    const host = slot?.parentElement;
    const entries = new Map();
    if (host && !port.hasAttribute('data-sidebar-scrollport') && port !== root &&
        root.clientWidth > 0 && root.clientWidth <= 88 && !root.hasAttribute('data-sidebar-animating') &&
        host.nextElementSibling?.querySelector('[data-slot="sidebar.settings"]')) {
      for (const seat of slot.children) {
        if (!seat.childElementCount) continue;
        const id = seat.dataset.plugin;
        if (!seat.hasAttribute('data-slot-item') || !id || entries.has(id) || !seat.querySelector('button')) {
          entries.clear(); // Never guess identities or displace unknown content.
          break;
        }
        entries.set(id, seat);
      }
    }
    if (dock && (dock.host !== host || dock.port !== port || dock.nav !== navigation?.nav ||
        dock.entries.size !== entries.size || [...entries].some(([key, seat]) => dock.entries.get(key) !== seat))) {
      dock.dispose();
      dock = null;
    }
    if (!dock && entries.size) dock = mountDock(host, port, navigation.nav, entries);
    dock?.render();
  }

  function mountDock(host, port, nav, entries) {
    const ids = [...entries.keys()];
    const groups = preferences ? preferences.map(group => group.filter(id => entries.has(id))) : [ids.slice(0, 2), ids.slice(2)];
    for (const id of ids) if (!groups.flat().includes(id)) groups[1].push(id);
    const arrow = document.createElement('button');
    arrow.type = 'button';
    arrow.dataset.dkChevron = '';
    const tray = document.createElement('span');
    tray.dataset.dkTray = '';
    const drop = document.createElement('span');
    drop.textContent = '+';
    host.dataset.dkDock = '';
    port.dataset.dkRailScroll = '';
    host.append(arrow);
    let open = false, drag, suppressed, slots, shown = [], overflow = [];
    const step = 40;
    const place = (node, x, y) => {
      node.style.setProperty('--dk-x', `${x}px`);
      node.style.setProperty('--dk-y', `${y}px`);
    };
    function render() {
      if (drag?.live) return;
      // The sum is invariant when a row moves between the port and footer.
      // Reserve both workspace buttons, then compact the panel rhythm to 40px.
      const rows = nav.children.length;
      const available = port.clientHeight + host.offsetHeight - 96 - 13;
      slots = Math.max(1, Math.floor((available - rows * step) / step));
      const limit = !groups[1].length && groups[0].length <= slots ? slots : slots - 1;
      shown = groups[0].slice(0, limit);
      overflow = [...groups[0].slice(limit), ...groups[1]];
      const used = shown.length + Number(overflow.length > 0);
      const gap = Math.max(4, Math.min(12, (available - used * step) / Math.max(1, rows) - 36));
      port.style.setProperty('--dk-gap', `${gap}px`);
      if (!overflow.length) open = false;
      layout();
    }
    function layout() {
      const moving = drag?.live;
      const expanded = open || !!moving;
      arrow.hidden = !overflow.length && !moving;
      const symbol = expanded ? '‹' : '›';
      if (arrow.textContent !== symbol) arrow.textContent = symbol;
      const label = /^zh/i.test(document.documentElement.lang) ? '更多快捷操作' : 'More shortcuts';
      if (arrow.ariaLabel !== label) arrow.ariaLabel = label;
      if (arrow.getAttribute('aria-expanded') !== String(expanded)) arrow.setAttribute('aria-expanded', String(expanded));
      shown.forEach((id, index) => {
        const seat = entries.get(id);
        seat.dataset.dkSeat = 'pin';
        seat.style.setProperty('--dk-order', index);
      });
      for (const id of overflow) entries.get(id).dataset.dkSeat = expanded ? 'out' : 'hidden';
      if (!moving) drop.remove();
      if (!expanded) { tray.remove(); return; }
      if (moving && (!shown.length || !overflow.length)) {
        drop.dataset.dkDrop = shown.length ? 'out' : 'pin';
        host.append(drop);
      }
      if (!tray.isConnected) host.append(tray);
      const rect = arrow.getBoundingClientRect();
      const x = rect.right + 6;
      const cols = Math.max(1, Math.min(overflow.length || 1, Math.floor((window.innerWidth - x - 10) / step)));
      const lines = Math.ceil((overflow.length || 1) / cols);
      const y = Math.max(2, rect.top - (lines - 1) * step);
      place(tray, x, y - 1);
      tray.style.width = `${cols * step + 5}px`;
      tray.style.height = `${lines * step + 2}px`;
      if (!overflow.length) place(drop, x, y);
      overflow.forEach((id, index) => place(entries.get(id), x + index % cols * step, y + Math.floor(index / cols) * step));
    }
    function down(event) {
      suppressed = false;
      if (!host.contains(event.target)) { if (open) { open = false; layout(); } return; }
      const seat = event.target.closest('[data-dk-seat]');
      if (!seat || drag || event.button !== 0 || event.target.closest('dialog,[role=menu]') || seat.contains(event.target.closest('section,[role=dialog]'))) return;
      const button = seat.querySelector('button');
      if (!button?.contains(event.target) && event.target !== seat) return;
      drag = { seat, button, id: seat.dataset.plugin, pointer: event.pointerId, x: event.clientX, y: event.clientY };
    }
    function move(event) {
      if (!drag || event.pointerId !== drag.pointer) return;
      const { clientX: x, clientY: y } = event;
      if (!drag.live) {
        if (Math.hypot(x - drag.x, y - drag.y) < 5) return;
        drag.live = true;
        host.setPointerCapture?.(drag.pointer);
        drag.seat.dataset.dkDrag = '';
        drag.ghost = drag.button.cloneNode(true);
        drag.ghost.removeAttribute('id');
        drag.ghost.inert = true;
        drag.ghost.dataset.dkGhost = '';
        document.body.append(drag.ghost);
        layout();
      }
      event.preventDefault();
      drag.ghost.style.left = `${x}px`;
      drag.ghost.style.top = `${y}px`;
      drag.target?.removeAttribute('data-dk-hit');
      const target = document.elementFromPoint(x, y)?.closest('[data-dk-seat],[data-dk-drop]');
      drag.target = host.contains(target) && target !== drag.seat ? target : null;
      if (!drag.target) return;
      const rect = target.getBoundingClientRect();
      const pos = target.dataset.dkSeat === 'out' ? x - rect.left : y - rect.top;
      target.dataset.dkHit = pos < 10 ? 'before' : pos > 30 ? 'after' : 'swap';
    }
    function commit({ id, target }) {
      const other = target.dataset.plugin;
      const source = groups.find(group => group.includes(id));
      const hit = target.dataset.dkHit;
      if (other && hit === 'swap') {
        const dest = groups.find(group => group.includes(other));
        const i = source.indexOf(id), j = dest.indexOf(other);
        source[i] = other;
        dest[j] = id;
      } else {
        const pin = (target.dataset.dkSeat || target.dataset.dkDrop) === 'pin';
        const dest = groups[pin ? 0 : 1];
        source.splice(source.indexOf(id), 1);
        let index = other && dest.includes(other) ? dest.indexOf(other) + Number(hit === 'after') : 0;
        if (pin) {
          // When inserting at the last visible edge of a full rail, make the
          // incoming action visible instead of immediately overflowing it.
          const fitsAll = !groups[1].length && dest.length + 1 <= slots;
          index = Math.min(index, Math.max(0, slots - (fitsAll ? 1 : 2)));
        }
        dest.splice(index, 0, id);
      }
      // Only explicit moves write preferences. Absent plugins keep their group.
      preferences = groups.map((group, i) => [...group, ...(preferences?.[i] || []).filter(key => !entries.has(key))]);
      try { window.localStorage.setItem(dockKey, JSON.stringify(preferences)); } catch { /* memory only */ }
    }
    function finish(save) {
      if (!drag) return;
      if (drag.live) {
        suppressed = true;
        if (save && drag.target) commit(drag);
        drag.target?.removeAttribute('data-dk-hit');
        drag.seat.removeAttribute('data-dk-drag');
        drag.ghost.remove();
      }
      if (host.hasPointerCapture?.(drag.pointer)) host.releasePointerCapture(drag.pointer);
      drag = null;
      drop.remove();
      render();
    }
    function key(event) {
      if (event.key !== 'Escape' || (!open && !drag)) return;
      finish(false);
      open = false;
      layout();
      arrow.focus();
    }
    const controller = new window.AbortController();
    const listen = (node, name, fn) => node.addEventListener(name, fn, { capture: true, signal: controller.signal });
    listen(document, 'pointerdown', down);
    listen(document, 'pointermove', move);
    listen(document, 'pointerup', event => { if (drag?.pointer === event.pointerId) finish(true); });
    listen(document, 'pointercancel', () => finish(false));
    listen(window, 'blur', event => { if (event.target === window) finish(false); });
    listen(document, 'keydown', key);
    listen(host, 'dragstart', event => { if (drag) event.preventDefault(); });
    listen(document, 'click', event => {
      if (!suppressed || !event.detail || !host.contains(event.target)) return;
      suppressed = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    });
    arrow.onclick = () => { open = !open; layout(); };
    const resize = window.ResizeObserver && new window.ResizeObserver(schedule);
    resize?.observe(port);
    resize?.observe(nav);
    listen(window, 'resize', schedule);
    return { host, port, nav, entries, render, dispose() {
      controller.abort();
      resize?.disconnect();
      finish(false);
      arrow.remove();
      tray.remove();
      drop.remove();
      delete host.dataset.dkDock;
      delete port.dataset.dkRailScroll;
      port.style.removeProperty('--dk-gap');
      for (const seat of new Set([...entries.values(), ...host.querySelectorAll('[data-dk-seat]')])) {
        delete seat.dataset.dkSeat;
        delete seat.dataset.dkDrag;
        delete seat.dataset.dkHit;
        for (const prop of ['--dk-order', '--dk-x', '--dk-y']) seat.style.removeProperty(prop);
      }
    } };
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
    syncDock(navigation);
    if (!next) return;
    if (binding) binding.workspace = next.workspace;
    else attach(next);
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
    const sidebar = binding?.root || dock?.port.parentElement?.parentElement;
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
  let unsubscribeStatus;
  function bindAttention(services) {
    if (disposed) return () => {};
    const next = services && typeof services === 'object' ? services : undefined;
    // Action scopes can change independently. Only replace the subscription
    // and its local unread history when the underlying status feed changes.
    const changed = attention?.status !== next?.status;
    if (changed) unbindAttention?.();
    attention = next;
    if (changed) {
      trackCompletionStatuses();
      try {
        unsubscribeStatus = attention?.status?.subscribe?.(() => {
          trackCompletionStatuses();
          schedule();
        });
      } catch { /* The status feed is optional. */ }
    }
    const release = () => {
      if (unbindAttention !== release) return;
      unbindAttention = undefined;
      attention = undefined;
      locallyUnread.clear();
      observedStatus.clear();
      try { unsubscribeStatus?.(); } catch { /* Subscription may already be gone. */ }
      unsubscribeStatus = undefined;
      schedule();
    };
    unbindAttention = release;
    schedule();
    return release;
  }
  // The Bot return action exposes the indexed roster even in Workspaces mode.
  // Follow late registration and plugin unload without polling or matching titles.
  const footer = 'sidebar.footer.action';
  let botRoster, offRoster, offFooter;
  function followBots() {
    let next;
    try {
      const entry = options.slots?.entries(footer).find(item => item.options?.id === 'bot-return');
      next = entry?.inject?.()?.hooks?.roster;
    } catch { /* Optional integration; fall back to the original groups. */ }
    if (next === botRoster) return;
    offRoster?.();
    offRoster = undefined;
    botRoster = next;
    try { offRoster = next?.subscribe?.(schedule); } catch { /* Snapshot only. */ }
    schedule();
  }
  try { offFooter = options.slots?.subscribe(footer, followBots); } catch { /* Older client. */ }
  followBots();
  if (options.attention) bindAttention(options.attention);
  options.onBindSessions?.(bindSessions);
  options.onBindAttention?.(bindAttention);
  options.onBindWorkspaces?.(bindWorkspaces);
  options.onBindContextMenus?.(bindContextMenus);
  window.addEventListener('storage', storageChanged);
  document.addEventListener('click', acknowledgeConversation, true);
  sync();
  observer.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-sidebar-toggle', 'data-window-drag', 'data-sidebar-scrollport', 'data-sidebar-animating', 'data-slot', 'aria-label', 'aria-expanded'],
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
    dock?.dispose();
    window.removeEventListener('storage', storageChanged);
    document.removeEventListener('click', acknowledgeConversation, true);
    unbind?.();
    offFooter?.();
    offRoster?.();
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
