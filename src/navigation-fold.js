/**
 * Switch the official sidebar between the workspace browser and the panel
 * navigation. Only one group is rendered at a time, so scrolling one group can
 * no longer push the other group's heading around. This is a structural adapter
 * for the shipped sidebar DOM, not an official sidebar extension contract.
 * @param {Document} document
 * @param {{ sessions?: { list?: { getSnapshot?: () => any, subscribe?: (fn: () => void) => (() => void) | void } } }} [options]
 * @returns {() => void} Restore the original sidebar and remove the enhancement.
 */
export function installNavigationFold(document, options = {}) {
  const window = document.defaultView;
  if (!window || !document.body) return () => {};
  const sessions = options.sessions;
  // The host may re-apply a client plugin without disposing the previous run
  // (reload, re-enable, hot update), and every run would stack its own switch
  // above the same sidebar. Take over from that run instead of doubling up.
  const instanceKey = Symbol.for('dk-dsh-navigation-fold.instance');
  const previous = document[instanceKey];
  if (typeof previous === 'function') previous();
  // Also drop artifacts left by a build that could not register itself.
  for (const stale of document.querySelectorAll(
    '[data-dk-panel-switcher],[data-dk-dsh-navigation-fold-style],[data-dk-dsh-navigation-fold-toggle],[data-dk-workspace-header-spacer],[data-dk-branch-toggle]',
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
[data-dk-branch-tree]>[data-row-key^="session:"]{position:relative;padding-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + var(--dsh-workspace-indent,0px) + 14px + (var(--dk-branch-depth,0) * 12px))!important}
[data-dk-branch-toggle]{position:absolute;inset-inline-start:calc(var(--dsh-sidebar-row-padding,12px) - var(--dsh-sidebar-paint-inset,3px) + var(--dsh-workspace-indent,0px) + (var(--dk-branch-depth,0) * 12px));top:50%;transform:translateY(-50%);display:inline-flex;align-items:center;justify-content:center;width:14px;height:16px;margin:0;padding:0;border:0;border-radius:3px;background:transparent;color:var(--dsw-alias-state-business-primary,#4d6bfe);cursor:pointer}
[data-dk-branch-toggle] svg{display:block;width:14px;height:14px;pointer-events:none}
[data-dk-branch-toggle]:focus-visible{outline:2px solid var(--dsw-alias-label-primary,currentColor);outline-offset:1px}
[data-dk-branch-hidden]{display:none!important}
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
  function sessionIdOf(element) {
    const key = element.getAttribute('data-row-key');
    return key && key.startsWith('session:') ? key.slice('session:'.length) : null;
  }
  function directChild(section, prefix) {
    return [...section.children].find(child => child.getAttribute('data-row-key')?.startsWith(prefix)) ?? null;
  }
  function sectionAnchor(section, header) {
    let anchor = header?.nextElementSibling ?? null;
    while (anchor && sessionIdOf(anchor)) anchor = anchor.nextElementSibling;
    return anchor;
  }
  function forkRows(ids, byId) {
    const members = new Set(ids);
    const parents = new Map();
    for (const id of ids) {
      const parent = byId?.[id]?.parentId;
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
  function applyBranchRow(row, item, zh) {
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
    row.toggleAttribute('data-dk-branch-hidden', item.hidden);
    ensureBranchToggle(row, item, zh);
  }
  function clearBranchRow(row) {
    const original = originalBranchAria.get(row);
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
  function restoreSectionOrder(section, original) {
    if (!original || !section.isConnected) return;
    const header = directChild(section, 'workspace:');
    if (!header) return;
    const anchor = sectionAnchor(section, header);
    const present = new Set([...section.children].filter(child => sessionIdOf(child)));
    for (const row of original) {
      if (!present.has(row) || row.parentElement !== section) continue;
      if (anchor) section.insertBefore(row, anchor);
      else section.append(row);
    }
  }
  function clearSection(section, restoreOrder) {
    for (const row of [...section.children].filter(child => sessionIdOf(child))) clearBranchRow(row);
    section.removeAttribute('data-dk-branch-tree');
    if (restoreOrder) {
      const original = originalBranchOrder.get(section);
      originalBranchOrder.delete(section);
      restoreSectionOrder(section, original);
    }
  }
  function clearBranches(restoreOrder) {
    for (const row of document.querySelectorAll('[data-dk-branch-row]')) clearBranchRow(row);
    for (const section of document.querySelectorAll('[data-dk-branch-tree]')) section.removeAttribute('data-dk-branch-tree');
    if (restoreOrder) {
      for (const [section, original] of originalBranchOrder) restoreSectionOrder(section, original);
    }
    originalBranchOrder.clear();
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
    const root = binding.workspace.list.querySelector('[role="tree"]') ?? binding.workspace.list;
    if (!root) {
      clearBranches(true);
      return;
    }
    const sections = [...new Set([...root.querySelectorAll('[data-row-key^="workspace:"]')]
      .map(header => header.parentElement)
      .filter(Boolean))];
    const zh = /^zh(?:-|$)/i.test(document.documentElement.lang);
    let applied = false;
    for (const section of sections) {
      const header = directChild(section, 'workspace:');
      const elements = [...section.children].filter(child => sessionIdOf(child));
      if (!header || elements.length === 0) {
        clearSection(section, true);
        continue;
      }
      const ids = elements.map(sessionIdOf);
      const rowById = new Map(elements.map(element => [sessionIdOf(element), element]));
      const items = forkRows(ids, snapshot.byId);
      if (!items.some(item => item.depth > 0 || item.hasChildren)) {
        clearSection(section, true);
        continue;
      }
      if (!originalBranchOrder.has(section)) originalBranchOrder.set(section, elements.slice());
      const desired = items.map(item => rowById.get(item.id)).filter(Boolean);
      const current = [...section.children].filter(child => sessionIdOf(child));
      if (desired.length !== current.length || desired.some((element, index) => element !== current[index])) {
        const anchor = sectionAnchor(section, header);
        for (const element of desired) {
          if (anchor) section.insertBefore(element, anchor);
          else section.append(element);
        }
      }
      for (const item of items) {
        const element = rowById.get(item.id);
        if (element) applyBranchRow(element, item, zh);
      }
      if (!section.hasAttribute('data-dk-branch-tree')) section.setAttribute('data-dk-branch-tree', '');
      applied = true;
    }
    const knownSections = new Set(sections);
    for (const stale of root.querySelectorAll('[data-dk-branch-tree]')) {
      if (!knownSections.has(stale)) clearSection(stale, true);
    }
    if (!applied) clearBranches(true);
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
    clearBranches(true);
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
    if (browser.tagName !== 'DIV' || browser.children.length !== 2) return null;
    const [header, list] = browser.children;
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
  let unsubscribeSessions = null;
  if (sessions?.list?.subscribe) {
    try {
      unsubscribeSessions = sessions.list.subscribe(schedule);
    } catch { /* Session projection is optional; the native list still works. */ }
  }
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
    try { unsubscribeSessions?.(); } catch { /* subscription may already be gone */ }
    unsubscribeSessions = null;
    detach();
    style.remove();
    if (document[instanceKey] === dispose) delete document[instanceKey];
  };
  document[instanceKey] = dispose;
  return dispose;
}
