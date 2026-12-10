import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

import { installNavigationFold } from '../src/navigation-fold.js';

// Contract: manually pinned sessions, sessions that are running, sessions
// waiting for the user, and sessions finished while the user was elsewhere
// appear above the workspace list. A click opens that session through the
// workspace service; a right-click or keyboard context-menu gesture opens the
// host's registered session menu through the optional contextMenus service.
// The strip leaves the layout without a trace when nothing needs attention and
// when the plugin is disposed.

function sessionRow(id, title) {
  return `<div data-row-key="session:${id}" role="treeitem" tabindex="0">
    <span data-title="">${title}</span>
  </div>`;
}

function nativeRows() {
  return `${sessionRow('run-new', '重构登录模块')}
        ${sessionRow('run-old', '设计评审')}
        ${sessionRow('done-1', '迁移文档')}
        ${sessionRow('idle-1', '空闲会话')}`;
}

function sidebarMarkup({ listArea = false } = {}) {
  // rc.5 owns one visible scrollbar on the list area and renders the tree
  // inside it; earlier builds scrolled the browser with the tree as the list.
  const list = listArea
    ? `<div id="workspace-list" data-sidebar-list-area="">
        <div id="workspace-tree" role="tree">
          ${nativeRows()}
        </div>
      </div>`
    : `<div id="workspace-list" role="tree">
        ${nativeRows()}
      </div>`;
  return `<div id="sidebar" style="width:260px">
    <div data-window-drag="true"><button data-sidebar-toggle="true" type="button">整个侧栏开关</button></div>
    <div data-window-drag="true" id="logo">deepseek HARNESS</div>
    <nav aria-label="功能入口"><button type="button">插件</button></nav>
    <div id="workspaces"><div data-slot="sidebar.workspaces" style="display:contents"><div id="workspace-browser">
      <div id="workspace-header">
        <span id="workspace-label">工作区</span>
        <div><div><button id="workspace-search" aria-label="搜索会话" aria-expanded="false">搜索</button><input type="text" tabindex="-1"></div></div>
      </div>
      ${list}
    </div></div></div>
    <div id="settings">设置</div>
  </div>`;
}

function snapshotOf(rows) {
  const ids = rows.map(row => row.id);
  const byId = {};
  for (const row of rows) {
    byId[row.id] = {
      id: row.id,
      title: row.title,
      displayTitle: row.title,
      ...(row.parentId === undefined ? {} : { parentId: row.parentId }),
      ...(row.origin === undefined ? {} : { origin: row.origin }),
      running: false,
      blank: false,
      updatedAt: row.updatedAt ?? 0,
    };
  }
  return { ids, byId, phase: 'ready', projectionsBySession: {} };
}

function makeSessions(rows) {
  const listeners = new Set();
  let state = snapshotOf(rows);
  return {
    list: {
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    update(next) {
      state = snapshotOf(next);
      for (const listener of listeners) listener();
    },
  };
}

function makeWorkspaces({ pinned = [], archived = [] } = {}) {
  const listeners = new Set();
  let state = { items: [], pinnedSessionIds: [...pinned], archivedSessionIds: [...archived] };
  return {
    list: {
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    set(next) {
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    },
  };
}

function makeAttention() {
  const listeners = new Set();
  const opened = [];
  const pinned = [];
  const unpinned = [];
  const archived = [];
  let state = new Map();
  return {
    status: {
      getSnapshot: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    opened,
    pinned,
    unpinned,
    archived,
    openSession(id) { opened.push(id); },
    pinSession(id) { pinned.push(id); },
    unpinSession(id) { unpinned.push(id); },
    archiveSession(id) { archived.push(id); },
    set(entries) {
      state = new Map(Object.entries(entries));
      for (const listener of listeners) listener();
    },
  };
}

// Two exported shapes are covered: the session target plus an anchor, and a
// single request object. Both must receive the same discriminated target.
function makeContextMenus({ request = false } = {}) {
  const opened = [];
  if (request) {
    return {
      opened,
      open(options) { opened.push(options); },
    };
  }
  return {
    opened,
    open(target, position) { opened.push({ target, position }); },
  };
}

// Set via a factory so each test owns its rows and statuses.
function rowsFixture() {
  return [
    { id: 'run-new', title: '重构登录模块', updatedAt: 9 },
    { id: 'run-old', title: '设计评审', updatedAt: 1 },
    { id: 'done-1', title: '迁移文档', updatedAt: 5 },
    { id: 'idle-1', title: '空闲会话', updatedAt: 2 },
  ];
}

// rc.5 renders session rows inside workspace group sections. The native
// attention path moves those official rows; the flat fixtures above remain
// useful for exercising the self-drawn fallback.
function groupedSidebarMarkup(sections, { flat = false } = {}) {
  const groups = sections.map(section => {
    const body = `<div data-row-key="workspace:${section.id}" role="treeitem">${section.id}</div>
        ${section.rows}
        <button data-row-key="overflow:${section.id}">更多</button>`;
    return flat ? body : `<div class="group-section">${body}</div>`;
  }).join('');
  return `<div id="sidebar" style="width:260px">
    <div data-window-drag="true"><button data-sidebar-toggle="true" type="button">整个侧栏开关</button></div>
    <div data-window-drag="true" id="logo">deepseek HARNESS</div>
    <nav aria-label="功能入口"><button type="button">插件</button></nav>
    <div id="workspaces"><div data-slot="sidebar.workspaces" style="display:contents"><div id="workspace-browser">
      <div id="workspace-header">
        <span id="workspace-label">工作区</span>
        <div><div><button id="workspace-search" aria-label="搜索会话" aria-expanded="false">搜索</button><input type="text" tabindex="-1"></div></div>
      </div>
      <div id="workspace-list" data-sidebar-list-area="">
        <div id="workspace-tree" role="tree">${groups}</div>
      </div>
    </div></div></div>
    <div id="settings">设置</div>
  </div>`;
}

function setup({ rows = rowsFixture(), statuses = {}, pinned = [], archived = [], delayed = false, listArea = false,
  contextMenus, markup } = {}) {
  const sessions = makeSessions(rows);
  const attention = makeAttention();
  attention.set(statuses);
  const workspaces = makeWorkspaces({ pinned, archived });
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><head><style>
    #sidebar{font:14px/20px sans-serif;--dsh-sidebar-row-padding:12px;--dsh-sidebar-label-gap:6px}
  </style></head><body>${markup ?? sidebarMarkup({ listArea })}</body></html>`, {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const { document } = dom.window;
  let bind;
  let bindWorkspaces;
  let bindContextMenus;
  const dispose = installNavigationFold(document, delayed
    ? {
      sessions,
      onBindAttention(next) { bind = next; },
      onBindWorkspaces(next) { bindWorkspaces = next; },
      onBindContextMenus(next) { bindContextMenus = next; },
    }
    : { sessions, attention, workspaces, contextMenus });
  return { dom, document, sessions, attention, workspaces, contextMenus, dispose, bind, bindWorkspaces, bindContextMenus };
}

function strip(document) {
  return document.querySelector('[data-dk-attention-strip]');
}
function rows(document) {
  return [...document.querySelectorAll('[data-dk-attention-row]')];
}
function rowActions(row) {
  return [...row.querySelectorAll('[data-dk-attention-action]')]
    .map(button => button.getAttribute('data-dk-attention-action'));
}
function headings(document) {
  return [...document.querySelectorAll('[data-dk-attention-heading]')].map(element => element.textContent);
}
function groups(document) {
  return [...document.querySelectorAll('[data-dk-attention-group]')]
    .map(element => element.getAttribute('data-dk-attention-group'));
}
function hidden(document) {
  const element = strip(document);
  return !element || document.defaultView.getComputedStyle(element).display === 'none';
}
function settle(window) {
  return new Promise(resolve => window.setTimeout(resolve, 0));
}

test('运行中与未读会话置顶在列表上方，按最近更新排序', () => {
  const { dom, document, dispose } = setup({
    statuses: {
      'run-new': { running: true },
      'run-old': { running: true },
      'done-1': { completionUnread: true },
      'idle-1': { running: false, completionUnread: false },
    },
  });
  try {
    const element = strip(document);
    assert.ok(element);
    // The strip sits between the title row and the list, not inside either.
    assert.equal(element.previousElementSibling.id, 'workspace-header');
    assert.equal(element.nextElementSibling.id, 'workspace-list');
    assert.equal(element.getAttribute('role'), 'group');
    assert.equal(element.getAttribute('aria-label'), '置顶、待确认、运行中与未读会话');
    assert.deepEqual(headings(document), ['运行中 2', '未读 1']);
    assert.deepEqual(groups(document), ['running', 'unread'], '状态分组，顺序与优先级一致');
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-id')),
      ['run-new', 'run-old', 'done-1'], '组内按 updatedAt 降序，运行中在前');
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-state')),
      ['running', 'running', 'unread']);
    assert.equal(rows(document)[0].title, '重构登录模块');
    assert.equal(rows(document)[0].querySelector('[data-dk-attention-slot] [data-dk-attention-dot]').getAttribute('aria-hidden'), 'true');
    assert.equal(rows(document)[0].querySelector('[data-dk-attention-title]').textContent, '重构登录模块');
    // Native row metrics: folder and session labels below sit on the same grid.
    assert.equal(dom.window.getComputedStyle(rows(document)[0]).height, '32px');
    assert.equal(dom.window.getComputedStyle(rows(document)[0]).fontSize, '14px');
    assert.equal(hidden(document), false);
    // Native rows are untouched.
    assert.equal(document.querySelectorAll('[data-row-key^="session:"]').length, 4);
  } finally { dispose(); dom.window.close(); }
});

test('关注栏不建立自己的滚动区，行数多时随侧栏同一条滑轨滚动', () => {
  const { dom, document, dispose } = setup({
    rows: Array.from({ length: 12 }, (_, index) => ({ id: `run-${index}`, title: `运行中的会话 ${index}`, updatedAt: 12 - index })),
    statuses: Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`run-${index}`, { running: true }])),
  });
  try {
    const { getComputedStyle } = dom.window;
    const rowsElement = document.querySelector('[data-dk-attention-rows]');
    const stripElement = strip(document);
    assert.equal(rows(document).length, 12, '12 行全部进入布局，不因高度上限被裁掉');
    assert.ok(['', 'none'].includes(getComputedStyle(rowsElement).maxHeight), '关注栏不再设置高度上限');
    assert.notEqual(getComputedStyle(rowsElement).overflowY, 'auto');
    assert.notEqual(getComputedStyle(rowsElement).overflowY, 'scroll');
    assert.notEqual(getComputedStyle(stripElement).overflowY, 'auto');
    assert.notEqual(getComputedStyle(stripElement).overflowY, 'scroll');
  } finally { dispose(); dom.window.close(); }
});

test('rc.5 下关注栏插在滚动列表区首位，与列表共用唯一滚动条', async () => {
  const { dom, document, dispose } = setup({
    listArea: true,
    statuses: { 'run-new': { running: true } },
  });
  try {
    const element = strip(document);
    const listArea = document.getElementById('workspace-list');
    const tree = document.getElementById('workspace-tree');
    assert.equal(element.parentElement, listArea, '关注栏在列表区内部，和列表共用同一条滚动条');
    assert.equal(listArea.firstElementChild, element, '关注栏排在列表内容之前');
    assert.equal(tree.previousElementSibling, element);
    assert.equal(document.getElementById('workspace-browser').children.length, 2,
      '浏览器仍是标题行 + 列表区两个子节点');
    // React 重建列表内容或别处挪动后，下一次同步把关注栏放回列表区首位。
    listArea.append(element);
    assert.notEqual(listArea.firstElementChild, element);
    tree.append(document.createElement('div'));
    await settle(dom.window);
    assert.equal(listArea.firstElementChild, element);
    assert.equal(element.parentElement, listArea);
  } finally { dispose(); dom.window.close(); }
});

test('手动置顶的会话在关注栏单独成组，优先于状态分组', () => {
  const { dom, document, attention, dispose } = setup({
    statuses: {
      'run-new': { running: true },
      'run-old': { running: true },
      'done-1': { completionUnread: true },
    },
    pinned: ['idle-1', 'run-old'],
  });
  try {
    assert.deepEqual(headings(document), ['置顶 2', '运行中 1', '未读 1']);
    assert.deepEqual(groups(document), ['pinned', 'running', 'unread']);
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-id')),
      ['idle-1', 'run-old', 'run-new', 'done-1'],
      '置顶组内按最近置顶排序，置顶会话不再重复进入状态组');
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-state')),
      ['pinned', 'running', 'running', 'unread'], '置顶行仍用圆点显示当前状态');
    assert.equal(strip(document).getAttribute('aria-label'), '置顶、待确认、运行中与未读会话');
    rows(document)[0].click();
    assert.deepEqual(attention.opened, ['idle-1']);
    assert.equal(document.querySelectorAll('[data-row-key^="session:"]').length, 4,
      '原生工作区分组行保持不动');
  } finally { dispose(); dom.window.close(); }
});

test('取消置顶或归档后置顶分组实时消失，状态分组接管', async () => {
  const { dom, document, workspaces, dispose } = setup({
    statuses: { 'run-old': { running: true } },
    pinned: ['idle-1', 'run-old'],
  });
  try {
    assert.deepEqual(headings(document), ['置顶 2']);
    workspaces.set({ pinnedSessionIds: [] });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['运行中 1']);
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-id')), ['run-old']);
    workspaces.set({ pinnedSessionIds: ['idle-1'] });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['置顶 1', '运行中 1']);
    workspaces.set({ archivedSessionIds: ['idle-1'] });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['运行中 1'], '归档的置顶会话不显示，其他状态分组照常');
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-id')), ['run-old']);
  } finally { dispose(); dom.window.close(); }
});

test('onBindWorkspaces 晚绑定后出现置顶分组，解绑后恢复状态分组', async () => {
  const { dom, document, attention, dispose, bind, bindWorkspaces } = setup({ delayed: true });
  try {
    attention.set({ 'run-new': { running: true } });
    const releaseAttention = bind({ status: attention.status, openSession: id => attention.openSession(id) });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['运行中 1']);
    const releaseWorkspaces = bindWorkspaces(makeWorkspaces({ pinned: ['idle-1'] }));
    await settle(dom.window);
    assert.deepEqual(headings(document), ['置顶 1', '运行中 1']);
    releaseWorkspaces();
    await settle(dom.window);
    assert.deepEqual(headings(document), ['运行中 1']);
    releaseAttention();
    await settle(dom.window);
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('onBindContextMenus 晚绑定后菜单可用，解绑后回到无菜单', async () => {
  const contextMenus = makeContextMenus();
  const { dom, document, attention, dispose, bind, bindContextMenus } = setup({ delayed: true });
  try {
    attention.set({ 'run-new': { running: true } });
    bind({ status: attention.status, openSession: id => attention.openSession(id) });
    await settle(dom.window);
    const row = () => rows(document)[0];
    row().dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    assert.equal(contextMenus.opened.length, 0, '服务未绑定时不打开菜单');
    const release = bindContextMenus(contextMenus);
    row().dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    assert.equal(contextMenus.opened.length, 1);
    release();
    row().dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    assert.equal(contextMenus.opened.length, 1, '解绑后不再调用宿主菜单');
  } finally { dispose(); dom.window.close(); }
});

test('没有需要关注的会话时整栏不占位', () => {
  const { dom, document, dispose } = setup({
    statuses: { 'idle-1': { running: false, completionUnread: false } },
  });
  try {
    assert.ok(strip(document), '结构保留，避免反复创建');
    assert.equal(rows(document).length, 0);
    assert.deepEqual(headings(document), []);
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('点击行通过工作区服务打开会话，点标题文字同样生效', () => {
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-new': { running: true }, 'done-1': { completionUnread: true } },
  });
  try {
    rows(document)[0].click();
    rows(document)[1].querySelector('[data-dk-attention-title]').click();
    assert.deepEqual(attention.opened, ['run-new', 'done-1']);
  } finally { dispose(); dom.window.close(); }
});

test('右键置顶行以会话目标与指针坐标打开宿主菜单', () => {
  const contextMenus = makeContextMenus();
  const { dom, document, dispose } = setup({
    statuses: {},
    pinned: ['idle-1'],
    contextMenus,
  });
  try {
    const row = rows(document)[0];
    const event = new dom.window.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 12, clientY: 34,
    });
    row.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true, '右键由关注栏接管，不再弹出浏览器默认菜单');
    assert.deepEqual(contextMenus.opened, [{
      target: { kind: 'session', value: { sessionId: 'idle-1', displayTitle: '空闲会话' } },
      position: { x: 12, y: 34 },
    }]);
    // Click keeps its existing meaning: open the session, never open a menu.
    row.click();
    assert.deepEqual(contextMenus.opened.length, 1);
  } finally { dispose(); dom.window.close(); }
});

test('状态行右键同样打开会话目标，宿主动作后分组与标题即时更新', async () => {
  const contextMenus = makeContextMenus();
  const { dom, document, sessions, workspaces, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    contextMenus,
  });
  try {
    const row = rows(document)[0];
    row.dispatchEvent(new dom.window.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 5, clientY: 6,
    }));
    assert.deepEqual(contextMenus.opened[0].target,
      { kind: 'session', value: { sessionId: 'run-new', displayTitle: '重构登录模块' } });
    // The host executes the chosen item; its registry snapshot drives the
    // strip, so pin/unpin must move the row without local state.
    workspaces.set({ pinnedSessionIds: ['run-new'] });
    await settle(dom.window);
    assert.deepEqual(groups(document), ['pinned']);
    workspaces.set({ pinnedSessionIds: [] });
    await settle(dom.window);
    assert.deepEqual(groups(document), ['running']);
    // Rename arrives through the session projection and replaces the title.
    sessions.update(rowsFixture().map(item => item.id === 'run-new'
      ? { ...item, title: '重命名后的会话' }
      : item));
    await settle(dom.window);
    assert.equal(rows(document)[0].querySelector('[data-dk-attention-title]').textContent, '重命名后的会话');
  } finally { dispose(); dom.window.close(); }
});

test('Shift+F10 与 ContextMenu 键在行内打开同一菜单', () => {
  const contextMenus = makeContextMenus();
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    contextMenus,
  });
  try {
    const row = rows(document)[0];
    row.getBoundingClientRect = () => ({
      left: 14, top: 20, right: 200, bottom: 52, width: 186, height: 32,
    });
    const shiftF10 = new dom.window.KeyboardEvent('keydown', {
      key: 'F10', shiftKey: true, bubbles: true, cancelable: true,
    });
    row.dispatchEvent(shiftF10);
    assert.equal(shiftF10.defaultPrevented, true);
    const contextKey = new dom.window.KeyboardEvent('keydown', {
      key: 'ContextMenu', bubbles: true, cancelable: true,
    });
    row.dispatchEvent(contextKey);
    assert.equal(contextKey.defaultPrevented, true);
    assert.deepEqual(contextMenus.opened.map(call => call.target),
      Array.from({ length: 2 }, () => ({
        kind: 'session', value: { sessionId: 'run-new', displayTitle: '重构登录模块' },
      })));
    assert.deepEqual(contextMenus.opened.map(call => call.position),
      [{ x: 14, y: 52 }, { x: 14, y: 52 }], '菜单锚定在行内');
  } finally { dispose(); dom.window.close(); }
});

test('关注栏行沿用原生行结构，行尾图标顺序为 ⋯、归档、置顶', () => {
  const contextMenus = makeContextMenus();
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    contextMenus,
  });
  try {
    const row = rows(document)[0];
    assert.equal(row.tagName, 'DIV', '行根不再是 button，按钮不再嵌套');
    assert.equal(row.getAttribute('role'), 'treeitem');
    assert.equal(row.tabIndex, 0, '行本身是会话入口，可键盘聚焦');
    assert.equal(row.getAttribute('data-dk-attention-id'), 'run-new');
    assert.equal(row.getAttribute('data-dk-attention-state'), 'running');
    assert.equal(row.querySelector('[data-dk-attention-slot] [data-dk-attention-dot]')?.getAttribute('aria-hidden'), 'true',
      '行内保留状态点');
    assert.equal(row.querySelector('[data-dk-attention-title]').textContent, '重构登录模块');
    assert.deepEqual(rowActions(row), ['menu', 'archive', 'pin'], '顺序与原生会话行一致');
    const [menu, archive, pin] = row.querySelectorAll('[data-dk-attention-action]');
    for (const button of [menu, archive, pin]) {
      assert.ok(button.querySelector('svg'), '内联 SVG 图标，不引入图标包');
    }
    assert.equal(menu.getAttribute('aria-label'), '更多操作');
    assert.equal(archive.getAttribute('aria-label'), '归档');
    assert.equal(pin.getAttribute('aria-label'), '置顶');
  } finally { dispose(); dom.window.close(); }
});

test('图钉按置顶态显示实心或空心，点击切换且不打开会话', () => {
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-old': { running: true } },
    pinned: ['idle-1'],
  });
  try {
    const pinnedRow = rows(document).find(row => row.getAttribute('data-dk-attention-id') === 'idle-1');
    const pinnedPin = pinnedRow.querySelector('[data-dk-attention-action=pin]');
    assert.equal(pinnedPin.hasAttribute('data-dk-attention-pinned'), true);
    assert.equal(pinnedPin.getAttribute('aria-pressed'), 'true');
    assert.equal(pinnedPin.getAttribute('aria-label'), '取消置顶');
    assert.equal(pinnedPin.querySelector('svg').getAttribute('fill'), 'currentColor', '已置顶为实心');
    pinnedPin.click();
    assert.deepEqual(attention.unpinned, ['idle-1']);
    assert.deepEqual(attention.pinned, []);
    assert.deepEqual(attention.opened, [], '点图钉不触发打开会话');

    const statusRow = rows(document).find(row => row.getAttribute('data-dk-attention-id') === 'run-old');
    const statusPin = statusRow.querySelector('[data-dk-attention-action=pin]');
    assert.equal(statusPin.hasAttribute('data-dk-attention-pinned'), false);
    assert.equal(statusPin.getAttribute('aria-pressed'), 'false');
    assert.equal(statusPin.getAttribute('aria-label'), '置顶');
    assert.equal(statusPin.querySelector('svg').getAttribute('fill'), 'none', '未置顶为空心');
    statusPin.click();
    assert.deepEqual(attention.pinned, ['run-old']);
    assert.deepEqual(attention.opened, []);
  } finally { dispose(); dom.window.close(); }
});

test('归档按钮调用 uiWorkspace.archiveSession，宿主归档后行消失', async () => {
  const { dom, document, attention, workspaces, dispose } = setup({
    statuses: { 'run-new': { running: true } },
  });
  try {
    rows(document)[0].querySelector('[data-dk-attention-action=archive]').click();
    assert.deepEqual(attention.archived, ['run-new']);
    assert.deepEqual(attention.opened, [], '点归档不触发打开会话');
    assert.equal(rows(document).length, 1, '宿主确认前不擅自移除行');
    workspaces.set({ archivedSessionIds: ['run-new'] });
    await settle(dom.window);
    assert.equal(rows(document).length, 0, '归档后该行从关注栏消失');
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('⋯ 以按钮下沿为锚点打开宿主菜单，并在菜单打开期间保持图标可见', () => {
  const contextMenus = makeContextMenus();
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    contextMenus,
  });
  try {
    const row = rows(document)[0];
    const menu = row.querySelector('[data-dk-attention-action=menu]');
    menu.getBoundingClientRect = () => ({ left: 120, top: 8, right: 144, bottom: 32, width: 24, height: 24 });
    menu.click();
    assert.deepEqual(attention.opened, [], '点⋯不触发打开会话');
    assert.deepEqual(contextMenus.opened, [{
      target: { kind: 'session', value: { sessionId: 'run-new', displayTitle: '重构登录模块' } },
      position: { x: 120, y: 32 },
    }]);
    assert.equal(row.hasAttribute('data-dk-attention-menu-open'), true);
    // The right button opens the same host menu for the same row.
    row.dispatchEvent(new dom.window.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 4, clientY: 6,
    }));
    assert.equal(contextMenus.opened.length, 2);
    assert.deepEqual(contextMenus.opened[1].target, contextMenus.opened[0].target);
    // A pointer press confirms or dismisses the floating menu, after which
    // visibility follows hover/focus again.
    document.body.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true }));
    assert.equal(row.hasAttribute('data-dk-attention-menu-open'), false);
  } finally { dispose(); dom.window.close(); }
});

test('缺少宿主服务时只少对应图标，行仍可打开会话', async () => {
  // No context menu service: only archive and pin remain.
  const first = setup({ statuses: { 'run-new': { running: true } } });
  try {
    const row = rows(first.document)[0];
    assert.deepEqual(rowActions(row), ['archive', 'pin']);
    row.click();
    assert.deepEqual(first.attention.opened, ['run-new']);
  } finally { first.dispose(); first.dom.window.close(); }

  // Attention service without pin/archive methods: only ⋯ remains.
  const contextMenus = makeContextMenus();
  const second = setup({ delayed: true });
  try {
    second.attention.set({ 'run-new': { running: true } });
    second.bind({ status: second.attention.status, openSession: id => second.attention.openSession(id) });
    second.bindContextMenus(contextMenus);
    await settle(second.dom.window);
    assert.deepEqual(rowActions(rows(second.document)[0]), ['menu']);
  } finally { second.dispose(); second.dom.window.close(); }

  // One host action available: only that icon is added.
  const third = setup({ delayed: true });
  try {
    third.attention.set({ 'run-new': { running: true } });
    third.bind({ status: third.attention.status, pinSession() {}, unpinSession() {} });
    await settle(third.dom.window);
    assert.deepEqual(rowActions(rows(third.document)[0]), ['pin']);
  } finally { third.dispose(); third.dom.window.close(); }
});

test('请求对象式菜单服务收到同一会话目标', () => {
  const contextMenus = makeContextMenus({ request: true });
  const { dom, document, dispose } = setup({
    statuses: {},
    pinned: ['idle-1'],
    contextMenus,
  });
  try {
    rows(document)[0].dispatchEvent(new dom.window.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 7, clientY: 8,
    }));
    assert.deepEqual(contextMenus.opened, [{
      target: { kind: 'session', value: { sessionId: 'idle-1', displayTitle: '空闲会话' } },
      x: 7,
      y: 8,
    }]);
    assert.deepEqual(contextMenus.opened[0].position, { x: 7, y: 8 },
      '请求对象也带具名锚点，兼容按 position 读取的宿主版本');
  } finally { dispose(); dom.window.close(); }
});

test('菜单服务缺失时右键不报错，点击仍打开会话', () => {
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-new': { running: true } },
  });
  try {
    const row = rows(document)[0];
    const event = new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    assert.doesNotThrow(() => row.dispatchEvent(event));
    assert.equal(attention.opened.length, 0);
    row.click();
    assert.deepEqual(attention.opened, ['run-new'], '没有菜单服务时行仍是纯展示入口');
  } finally { dispose(); dom.window.close(); }
});

test('归档的状态会话从关注栏消失，置顶与状态分组都覆盖', async () => {
  const { dom, document, workspaces, dispose } = setup({
    statuses: { 'run-new': { running: true }, 'done-1': { completionUnread: true } },
    pinned: ['idle-1'],
    archived: ['run-new'],
  });
  try {
    assert.deepEqual(groups(document), ['pinned', 'unread']);
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-id')),
      ['idle-1', 'done-1'], '状态分组的归档会话不显示');
    workspaces.set({ archivedSessionIds: ['idle-1', 'done-1', 'run-new'] });
    await settle(dom.window);
    assert.equal(rows(document).length, 0);
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('待确认排在运行中与未读之前，三段各自成组', () => {
  const { dom, document, dispose } = setup({
    statuses: {
      'run-new': { running: true },
      'run-old': { running: true, pendingInteraction: true },
      'done-1': { completionUnread: true },
      'idle-1': { running: false },
    },
  });
  try {
    assert.deepEqual(groups(document), ['waiting', 'running', 'unread']);
    assert.deepEqual(headings(document), ['待确认 1', '运行中 1', '未读 1']);
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-state'), 'pending');
  } finally { dispose(); dom.window.close(); }
});

test('状态变化即时刷新，确认完成后回到运行中', async () => {
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-new': { running: true } },
  });
  try {
    assert.deepEqual(headings(document), ['运行中 1']);
    attention.set({ 'run-new': { running: true, pendingInteraction: true } });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['待确认 1'], '等待确认单独成组');
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-state'), 'pending');
    attention.set({ 'done-1': { completionUnread: true } });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['未读 1']);
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-id'), 'done-1');
    attention.set({});
    await settle(dom.window);
    assert.equal(rows(document).length, 0);
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('主窗口内完成的会话保留为未读，点击关注栏该行才移除', async () => {
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-new': { running: true } },
  });
  try {
    assert.deepEqual(headings(document), ['运行中 1']);
    // 首页正停留在该会话时，宿主不会写 completionUnread；关注栏仍要留住这次结束。
    attention.set({ 'run-new': { running: false, completionUnread: false } });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['未读 1']);
    assert.deepEqual(groups(document), ['unread']);
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-id'), 'run-new');
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-state'), 'unread');
    rows(document)[0].click();
    await settle(dom.window);
    assert.deepEqual(attention.opened, ['run-new']);
    assert.equal(rows(document).length, 0, '点击该行即确认，不再显示');
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('插件绑定前已结束的会话不补记为未读', () => {
  const { dom, document, dispose } = setup({
    statuses: { 'done-1': { running: false, completionUnread: false } },
  });
  try {
    assert.equal(rows(document).length, 0, '只有观察到运行中到结束的转变才记未读');
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('本地未读的会话重新运行后回到运行中', async () => {
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-new': { running: true } },
  });
  try {
    attention.set({ 'run-new': { running: false, completionUnread: false } });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['未读 1']);
    attention.set({ 'run-new': { running: true } });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['运行中 1']);
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-state'), 'running');
  } finally { dispose(); dom.window.close(); }
});

test('置顶会话本地记为未读后圆点变绿，点击后恢复置顶色', async () => {
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-old': { running: true } },
    pinned: ['run-old'],
  });
  try {
    assert.deepEqual(headings(document), ['置顶 1']);
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-state'), 'running');
    attention.set({ 'run-old': { running: false, completionUnread: false } });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['置顶 1']);
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-state'), 'unread', '置顶行不只跟随宿主未读标记');
    rows(document)[0].click();
    await settle(dom.window);
    assert.deepEqual(attention.opened, ['run-old']);
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-state'), 'pinned');
    assert.deepEqual(headings(document), ['置顶 1'], '置顶行不会离开置顶分组');
  } finally { dispose(); dom.window.close(); }
});

test('宿主展开搜索时隐藏，收起后恢复', async () => {
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
  });
  try {
    const search = document.getElementById('workspace-search');
    search.setAttribute('aria-expanded', 'true');
    await settle(dom.window);
    assert.equal(hidden(document), true, '搜索时列表被替换，关注栏不能挡住结果');
    search.setAttribute('aria-expanded', 'false');
    await settle(dom.window);
    assert.equal(hidden(document), false);
  } finally { dispose(); dom.window.close(); }
});

test('标题取自会话列表；子智能体与未知会话不进关注栏', () => {
  const rowsWithSubagent = rowsFixture().concat({ id: 'sub-1', title: '子智能体', origin: 'subagent' });
  const { dom, document, dispose } = setup({
    rows: rowsWithSubagent,
    statuses: {
      'sub-1': { running: true },
      'gone-1': { running: true },
      'done-1': { completionUnread: true },
    },
  });
  try {
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-id')), ['done-1'],
      '子智能体没有侧栏行，未知会话没有标题');
  } finally { dispose(); dom.window.close(); }
});

test('英文界面用英文说明与计数', async () => {
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true }, 'done-1': { completionUnread: true } },
  });
  try {
    document.documentElement.lang = 'en';
    await settle(dom.window);
    assert.deepEqual(headings(document), ['1 running', '1 unread']);
    assert.equal(strip(document).getAttribute('aria-label'), 'Pinned, waiting, running and unread sessions');
  } finally { dispose(); dom.window.close(); }
});

test('停用后恢复列表结构，不留关注栏标记', () => {
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true }, 'done-1': { completionUnread: true } },
  });
  try {
    assert.ok(strip(document));
    dispose();
    assert.equal(strip(document), null);
    assert.equal(document.querySelector('[data-dk-attention-hidden]'), null);
    assert.equal(document.querySelector('[data-dk-panel-switcher]'), null);
    assert.equal(document.querySelector('[data-dk-panel-hidden]'), null);
    const browser = document.getElementById('workspace-browser');
    assert.deepEqual([...browser.children].map(child => child.id), ['workspace-header', 'workspace-list']);
    assert.equal(document.querySelectorAll('[data-row-key^="session:"]').length, 4);
    assert.notEqual(dom.window.getComputedStyle(document.querySelector('nav')).display, 'none');
  } finally { dispose(); dom.window.close(); }
});

test('onBindAttention 绑定后才出现，解绑后隐藏（Cordis 注入契约）', async () => {
  const { dom, document, attention, dispose, bind } = setup({ delayed: true });
  try {
    assert.ok(strip(document));
    assert.equal(hidden(document), true, '没有绑定服务时不显示');
    assert.equal(typeof bind, 'function');
    attention.set({ 'run-new': { running: true } });
    const release = bind({ status: attention.status, openSession: id => attention.openSession(id) });
    await settle(dom.window);
    assert.equal(hidden(document), false);
    assert.deepEqual(headings(document), ['运行中 1']);
    rows(document)[0].click();
    assert.deepEqual(attention.opened, ['run-new']);
    release();
    await settle(dom.window);
    assert.equal(hidden(document), true);
    assert.equal(rows(document).length, 0);
  } finally { dispose(); dom.window.close(); }
});

test('构建产物通过公开注入装配关注栏并可完全停用', async () => {
  const fixture = rowsFixture();
  const sessions = makeSessions(fixture);
  const attention = makeAttention();
  attention.set({ 'run-new': { running: true }, 'done-1': { completionUnread: true } });
  const workspaces = makeWorkspaces({ pinned: ['idle-1'] });
  const contextMenus = makeContextMenus();
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><head></head><body>${sidebarMarkup()}</body></html>`, {
    url: 'http://localhost/', pretendToBeVisual: true,
  });
  const { document } = dom.window;
  let client;
  const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
  // Only the ModuleLoader/Context boundary is substituted, not the strip logic.
  runInNewContext(code, {
    window: { __ModuleLoader__: { load(definition) { client = definition.factory(); } } },
    document,
  });
  const disposers = [];
  const services = {
    sessions,
    workspaces,
    uiSession: { sessionStatus: attention.status },
    uiWorkspace: {
      openSession: id => attention.openSession(id),
      pinSession: id => attention.pinSession(id),
      unpinSession: id => attention.unpinSession(id),
      archiveSession: id => attention.archiveSession(id),
    },
    contextMenus,
  };
  try {
    client.apply({
      effect(start) { disposers.push(start()); },
      inject(names, activate) {
        const scope = { effect(start) { disposers.push(start()); } };
        for (const name of names) scope[name] = services[name];
        activate(scope);
      },
    });
    await settle(dom.window);
    assert.ok(strip(document));
    assert.deepEqual(headings(document), ['置顶 1', '运行中 1', '未读 1']);
    assert.deepEqual(rowActions(rows(document)[0]), ['menu', 'archive', 'pin'],
      '构建产物把三个行尾操作接到注入的宿主服务');
    rows(document)[0].querySelector('[data-dk-attention-action=pin]').click();
    assert.deepEqual(attention.unpinned, ['idle-1'], '构建产物调用 uiWorkspace.unpinSession');
    rows(document)[0].dispatchEvent(new dom.window.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 3, clientY: 4,
    }));
    assert.deepEqual(contextMenus.opened[0].target,
      { kind: 'session', value: { sessionId: 'idle-1', displayTitle: '空闲会话' } },
      '构建产物把宿主菜单服务接到关注栏行');
    rows(document)[0].click();
    assert.deepEqual(attention.opened, ['idle-1']);
    for (const stop of disposers.splice(0).reverse()) stop();
    assert.equal(strip(document), null);
    assert.equal(document.querySelector('[data-dk-panel-hidden]'), null);
    assert.notEqual(dom.window.getComputedStyle(document.getElementById('workspace-list')).display, 'none');
  } finally { for (const stop of disposers) stop(); dom.window.close(); }
});

// Native rows: the strip only draws group headings, then moves the official
// session row units under them. The official node keeps its own visuals,
// interactions and accessibility; it is not cloned or annotated.
function nativeIds(document) {
  return [...strip(document).querySelectorAll('[data-row-key^="session:"]')]
    .map(element => element.getAttribute('data-row-key').slice('session:'.length));
}

test('扁平工作区列表带官方工作区行时也搬动原生行', () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
    { id: 'ws2', rows: sessionRow('run-old', '设计评审') },
  ], { flat: true });
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const tree = document.getElementById('workspace-tree');
    const row = document.querySelector('[data-row-key="session:run-new"]');
    assert.equal(strip(document).contains(row), true);
    assert.equal(tree.contains(row), false, '扁平列表同样不保留重复行');
    assert.deepEqual(headings(document), ['运行中 1']);
    dispose();
    assert.equal(tree.contains(row), true, '停用后回到扁平列表原位');
    assert.equal(strip(document), null);
  } finally { dom.window.close(); }
});

test('原生会话行搬入关注栏，官方分组不再重复且行本身不被改写', () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') + sessionRow('run-old', '设计评审') },
    { id: 'ws2', rows: sessionRow('done-1', '迁移文档') + sessionRow('idle-1', '空闲会话') },
  ]);
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true }, 'done-1': { completionUnread: true } },
    pinned: ['idle-1'],
    markup,
  });
  try {
    const element = strip(document);
    const nativeRow = id => document.querySelector(`[data-row-key="session:${id}"]`);
    for (const id of ['idle-1', 'run-new', 'done-1']) {
      assert.equal(element.contains(nativeRow(id)), true, `${id} 的原生行在关注栏`);
    }
    assert.equal(element.contains(nativeRow('run-old')), false, '不在关注栏的会话留在原生列表');
    const sections = [...document.querySelectorAll('#workspace-tree > .group-section')];
    assert.equal(sections[0].querySelector('[data-row-key="session:run-new"]'), null, '原生分组不再重复');
    assert.equal(sections[1].querySelector('[data-row-key="session:done-1"]'), null);
    assert.deepEqual(groups(document), ['pinned', 'running', 'unread']);
    assert.deepEqual(headings(document), ['置顶 1', '运行中 1', '未读 1']);
    for (const group of element.querySelectorAll('[data-dk-attention-group]')) {
      assert.equal(group.firstElementChild.getAttribute('data-dk-attention-heading'), '');
      assert.ok(group.querySelector('[data-row-key^="session:"]')?.matches('[role=treeitem]'));
    }
    assert.equal(document.querySelector('[data-dk-attention-row]'), null, '没有复刻的自绘行');
    const pinnedRow = nativeRow('idle-1');
    assert.equal(pinnedRow.getAttribute('role'), 'treeitem');
    assert.equal(pinnedRow.hasAttribute('data-dk-attention-id'), false);
    assert.equal(pinnedRow.hasAttribute('data-dk-attention-state'), false);
    let clicks = 0;
    pinnedRow.addEventListener('click', () => { clicks++; });
    pinnedRow.click();
    assert.equal(clicks, 1, '同一节点上的原生监听保留');
  } finally { dispose(); dom.window.close(); }
});

test('原生行按置顶顺序与各段更新时间排列', () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-old', '设计评审') + sessionRow('done-1', '迁移文档') },
    { id: 'ws2', rows: sessionRow('idle-1', '空闲会话') + sessionRow('run-new', '重构登录模块') },
  ]);
  const { dom, document, dispose } = setup({
    rows: rowsFixture().map(row => ({ ...row, updatedAt: row.id === 'run-new' ? 9 : row.id === 'run-old' ? 1 : 5 })),
    statuses: {
      'run-new': { running: true },
      'run-old': { running: true },
      'done-1': { completionUnread: true },
    },
    pinned: ['idle-1', 'run-old'],
    markup,
  });
  try {
    assert.deepEqual(headings(document), ['置顶 2', '运行中 1', '未读 1']);
    assert.deepEqual(nativeIds(document), ['idle-1', 'run-old', 'run-new', 'done-1'],
      '置顶段按最近置顶、状态段按更新时间倒序');
    assert.equal(document.querySelector('[data-row-key="session:run-old"]')
      .closest('[data-dk-attention-group]').getAttribute('data-dk-attention-group'), 'pinned',
    '置顶优先于状态，不在运行中段重复');
  } finally { dispose(); dom.window.close(); }
});

test('原生未渲染的会话消失在关注栏，不退回自绘行', () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
    { id: 'ws2', rows: '' },
  ]);
  const { dom, document, dispose } = setup({
    statuses: {
      'run-new': { running: true },
      'done-1': { completionUnread: true },
      'run-old': { pendingInteraction: true },
    },
    markup,
  });
  try {
    assert.deepEqual(headings(document), ['运行中 1'], '只计数真正搬入的行');
    assert.deepEqual(nativeIds(document), ['run-new']);
    assert.equal(document.querySelector('[data-dk-attention-row]'), null, '缺行不触发自绘兜底');
    assert.equal(document.querySelector('[data-row-key="session:done-1"]'), null);
    assert.equal(document.querySelector('[data-row-key="session:run-old"]'), null);
  } finally { dispose(); dom.window.close(); }
});

test('原生分组折叠到没有会话行时关注栏隐藏，不回退自绘行', () => {
  const markup = groupedSidebarMarkup([{ id: 'ws1', rows: '' }]);
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    assert.equal(hidden(document), true);
    assert.equal(document.querySelector('[data-dk-attention-row]'), null);
    assert.deepEqual(headings(document), []);
  } finally { dispose(); dom.window.close(); }
});

test('停用后原生行按原顺序归位，关注栏标题全部移除', () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') + sessionRow('run-old', '设计评审') },
    { id: 'ws2', rows: sessionRow('done-1', '迁移文档') },
  ]);
  const { dom, document, dispose } = setup({
    statuses: {
      'run-new': { running: true },
      'run-old': { running: true },
      'done-1': { completionUnread: true },
    },
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const heading = section.querySelector('[data-row-key="workspace:ws1"]');
    const overflow = section.querySelector('[data-row-key="overflow:ws1"]');
    const runNew = document.querySelector('[data-row-key="session:run-new"]');
    const runOld = document.querySelector('[data-row-key="session:run-old"]');
    assert.equal(strip(document).contains(runNew), true);
    assert.equal(strip(document).contains(runOld), true);
    dispose();
    assert.equal(strip(document), null);
    assert.deepEqual([...section.children], [heading, runNew, runOld, overflow],
      '同一批原生节点回到原位置与原顺序');
    assert.equal(document.querySelector('[data-dk-attention-heading]'), null);
    assert.equal(document.querySelector('[data-dk-attention-group]'), null);
  } finally { dom.window.close(); }
});

test('搜索展开时归还原生行，收起后重新搬入', async () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
  ]);
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const row = document.querySelector('[data-row-key="session:run-new"]');
    assert.equal(strip(document).contains(row), true);
    const search = document.getElementById('workspace-search');
    search.setAttribute('aria-expanded', 'true');
    await settle(dom.window);
    assert.equal(hidden(document), true);
    assert.equal(section.contains(row), true, '搜索时行回到原生分组，不被隐藏的栏吞掉');
    search.setAttribute('aria-expanded', 'false');
    await settle(dom.window);
    assert.equal(hidden(document), false);
    assert.equal(strip(document).contains(row), true);
    assert.equal(section.contains(row), false);
  } finally { dispose(); dom.window.close(); }
});

test('官方重建原生行后重新定位并搬入关注栏', async () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
  ]);
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const overflow = section.querySelector('[data-row-key="overflow:ws1"]');
    const previous = document.querySelector('[data-row-key="session:run-new"]');
    const replacement = document.createElement('div');
    replacement.setAttribute('data-row-key', 'session:run-new');
    replacement.setAttribute('role', 'treeitem');
    replacement.textContent = '重构登录模块';
    // Official React render creates a fresh row in the native section while
    // the previously moved node is outside its tree.
    section.insertBefore(replacement, overflow);
    await settle(dom.window);
    assert.equal(strip(document).contains(replacement), true, '重建后的行被搬到同一分组');
    assert.equal(section.contains(replacement), false);
    assert.equal(strip(document).querySelectorAll('[data-row-key="session:run-new"]').length, 1, '不残留重复行');
    assert.equal(previous.isConnected, false);
  } finally { dispose(); dom.window.close(); }
});

test('HoverCard 包装随原生行整体搬动，状态提示不丢失', () => {
  const wrapped = `<span>${sessionRow('run-new', '重构登录模块')}<span role="status">已复制</span></span>`;
  const markup = groupedSidebarMarkup([{ id: 'ws1', rows: wrapped }]);
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const row = document.querySelector('[data-row-key="session:run-new"]');
    const unit = row.parentElement;
    assert.equal(unit.tagName, 'SPAN');
    assert.equal(strip(document).contains(unit), true, '包装一起搬动，不拆开 HoverCard');
    assert.equal(strip(document).contains(row), true);
    assert.equal(unit.querySelector('[role=status]').textContent, '已复制');
    assert.equal(unit.closest('[data-dk-attention-group]').getAttribute('data-dk-attention-group'), 'running');
    assert.equal(row.hasAttribute('data-dk-attention-id'), false);
  } finally { dispose(); dom.window.close(); }
});

test('搬入关注栏的会话归档后从关注栏消失，不把旧节点插回原生分组', async () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
  ]);
  const { dom, document, workspaces, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const row = document.querySelector('[data-row-key="session:run-new"]');
    assert.equal(strip(document).contains(row), true);
    workspaces.set({ archivedSessionIds: ['run-new'] });
    await settle(dom.window);
    assert.equal(strip(document).contains(row), false, '归档后从关注栏消失');
    assert.equal(section.contains(row), false, '不把归档行重新插回原生分组');
    assert.equal(row.isConnected, false);
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('会话不再关注且官方已重建行时，旧节点不重复插回', async () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
  ]);
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const overflow = section.querySelector('[data-row-key="overflow:ws1"]');
    const previous = document.querySelector('[data-row-key="session:run-new"]');
    assert.equal(strip(document).contains(previous), true);
    // The official list renders a fresh row while the previous node is still
    // in the strip; clearing the status must not restore that orphan too.
    const replacement = document.createElement('div');
    replacement.setAttribute('data-row-key', 'session:run-new');
    replacement.setAttribute('role', 'treeitem');
    replacement.textContent = '重构登录模块';
    attention.set({});
    section.insertBefore(replacement, overflow);
    await settle(dom.window);
    const current = [...section.querySelectorAll('[data-row-key="session:run-new"]')];
    assert.equal(current.length, 1, '原生分组只保留官方新节点');
    assert.equal(current[0], replacement);
    assert.equal(previous.isConnected, false);
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('搬入关注栏后原生分组折叠，行从关注栏消失，展开后新行重新搬入', async () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
  ]);
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const heading = document.querySelector('[data-row-key="workspace:ws1"]');
    const section = heading.parentElement;
    const overflow = section.querySelector('[data-row-key="overflow:ws1"]');
    const row = document.querySelector('[data-row-key="session:run-new"]');
    assert.equal(strip(document).contains(row), true);
    // The host reports the group collapsed; official rows are no longer part
    // of its tree, so the moved row must disappear as well.
    heading.setAttribute('aria-expanded', 'false');
    await settle(dom.window);
    assert.equal(row.isConnected, false);
    assert.equal(strip(document).contains(row), false);
    assert.equal(hidden(document), true);
    // Expanding renders a fresh official row; the strip picks it up again.
    heading.setAttribute('aria-expanded', 'true');
    const fresh = document.createElement('div');
    fresh.setAttribute('data-row-key', 'session:run-new');
    fresh.setAttribute('role', 'treeitem');
    fresh.textContent = '重构登录模块';
    section.insertBefore(fresh, overflow);
    await settle(dom.window);
    assert.equal(strip(document).contains(fresh), true);
    assert.equal(section.contains(fresh), false);
  } finally { dispose(); dom.window.close(); }
});

test('原生结构无法识别时保留自绘行作为回退', () => {
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
  });
  try {
    const self = document.querySelector('[data-dk-attention-row][data-dk-attention-id="run-new"]');
    assert.ok(self, '扁平/未知结构仍显示自绘行');
    assert.equal(self.getAttribute('role'), 'treeitem');
    const native = document.querySelector('[data-row-key="session:run-new"]');
    assert.ok(native, '原生行不被搬动');
    assert.equal(strip(document).contains(native), false);
    assert.deepEqual(headings(document), ['运行中 1']);
  } finally { dispose(); dom.window.close(); }
});

test('点击原生行确认本地未读，行离开关注栏并归还原生分组', async () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
  ]);
  const { dom, document, attention, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const row = document.querySelector('[data-row-key="session:run-new"]');
    assert.equal(strip(document).contains(row), true);
    // The main view was on this Session, so the host does not set its unread
    // flag; the strip keeps the observed finish locally until the row is used.
    attention.set({ 'run-new': { running: false, completionUnread: false } });
    await settle(dom.window);
    assert.deepEqual(groups(document), ['unread']);
    assert.equal(strip(document).contains(row), true);
    row.click();
    await settle(dom.window);
    assert.equal(strip(document).contains(row), false, '点击即确认，行离开关注栏');
    assert.equal(section.contains(row), true, '确认后回到原生分组');
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('搬进关注栏的行不继承 Fork 缩进，停用后恢复宿主原始顺序', async () => {
  // The host order is child before parent; only the Fork view reorders them.
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('b', 'B') + sessionRow('a', 'A') },
  ]);
  const { dom, document, attention, dispose } = setup({
    rows: [
      { id: 'a', title: 'A', updatedAt: 2 },
      { id: 'b', title: 'B', parentId: 'a', updatedAt: 1 },
    ],
    statuses: {},
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const heading = section.querySelector('[data-row-key="workspace:ws1"]');
    const overflow = section.querySelector('[data-row-key="overflow:ws1"]');
    const parent = document.querySelector('[data-row-key="session:a"]');
    const child = document.querySelector('[data-row-key="session:b"]');
    assert.ok(parent.querySelector('[data-dk-branch-toggle]'), '先按 Fork 树标注父行');
    assert.equal(child.getAttribute('aria-level'), '2');
    attention.set({ a: { running: true } });
    await settle(dom.window);
    assert.equal(strip(document).contains(parent), true);
    assert.equal(parent.hasAttribute('data-dk-branch-row'), false);
    assert.equal(parent.hasAttribute('data-dk-branch-depth'), false);
    assert.equal(parent.querySelector('[data-dk-branch-toggle]'), null, '关注栏行不带分支按钮');
    assert.equal(parent.getAttribute('aria-level'), null);
    assert.equal(section.contains(child), true);
    assert.equal(child.getAttribute('aria-level'), null, '父行搬走后子行回到根级');
    dispose();
    assert.deepEqual([...section.children], [heading, child, parent, overflow],
      '停用先按宿主原始 Fork 顺序归位，再把搬走的行放回');
  } finally { dispose(); dom.window.close(); }
});

test('停用后搬走运行中的行不打断仍在 Fork 树中的剩余行顺序', () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('a', 'A') + sessionRow('b', 'B') + sessionRow('c', 'C') },
  ]);
  const { dom, document, dispose } = setup({
    rows: [
      { id: 'a', title: 'A', updatedAt: 3 },
      { id: 'b', title: 'B', updatedAt: 2 },
      { id: 'c', title: 'C', updatedAt: 1, parentId: 'a' },
    ],
    statuses: { b: { running: true } },
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const heading = section.querySelector('[data-row-key="workspace:ws1"]');
    const overflow = section.querySelector('[data-row-key="overflow:ws1"]');
    const a = document.querySelector('[data-row-key="session:a"]');
    const b = document.querySelector('[data-row-key="session:b"]');
    const c = document.querySelector('[data-row-key="session:c"]');
    assert.equal(strip(document).contains(b), true, '运行中的 b 搬入关注栏');
    assert.ok(a.querySelector('[data-dk-branch-toggle]'), 'a→c 的 Fork 树仍留在原生分组');
    assert.equal(c.getAttribute('aria-level'), '2');
    dispose();
    assert.deepEqual([...section.children], [heading, a, b, c, overflow],
      '停用后恢复宿主原顺序 [a,b,c]');
    assert.equal(a.querySelector('[data-dk-branch-toggle]'), null);
    assert.equal(c.getAttribute('aria-level'), null);
  } finally { dom.window.close(); }
});

test('运行中的行恢复原生分组后，停用仍按宿主原顺序归位', async () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('a', 'A') + sessionRow('b', 'B') + sessionRow('c', 'C') },
  ]);
  const { dom, document, attention, dispose } = setup({
    rows: [
      { id: 'a', title: 'A', updatedAt: 3 },
      { id: 'b', title: 'B', updatedAt: 2 },
      { id: 'c', title: 'C', updatedAt: 1, parentId: 'a' },
    ],
    statuses: { b: { running: true } },
    markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const heading = section.querySelector('[data-row-key="workspace:ws1"]');
    const overflow = section.querySelector('[data-row-key="overflow:ws1"]');
    const a = document.querySelector('[data-row-key="session:a"]');
    const b = document.querySelector('[data-row-key="session:b"]');
    const c = document.querySelector('[data-row-key="session:c"]');
    assert.equal(strip(document).contains(b), true);
    attention.set({});
    await settle(dom.window);
    assert.equal(section.contains(b), true, 'b 回到原生分组');
    dispose();
    assert.deepEqual([...section.children], [heading, a, b, c, overflow],
      '恢复关注栏后停用仍按宿主原顺序归位');
  } finally { dom.window.close(); }
});

test('会话键存在但行结构变化时回退到自绘行', () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: '<button data-row-key="session:run-new">重构登录模块</button>' },
  ]);
  const { dom, document, dispose } = setup({
    statuses: { 'run-new': { running: true } },
    markup,
  });
  try {
    const self = document.querySelector('[data-dk-attention-row][data-dk-attention-id="run-new"]');
    assert.ok(self, '无法识别的行不掏空关注栏');
    const native = document.querySelector('button[data-row-key="session:run-new"]');
    assert.ok(native);
    assert.equal(strip(document).contains(native), false, '未知形状的原生节点不被挪动');
    assert.deepEqual(headings(document), ['运行中 1']);
  } finally { dispose(); dom.window.close(); }
});

test('构建产物同样搬动原生行，停用后归还原位', async () => {
  const sessions = makeSessions(rowsFixture());
  const attention = makeAttention();
  attention.set({ 'run-new': { running: true } });
  const workspaces = makeWorkspaces();
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') + sessionRow('run-old', '设计评审') },
  ]);
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><head></head><body>${markup}</body></html>`, {
    url: 'http://localhost/', pretendToBeVisual: true,
  });
  const { document } = dom.window;
  let client;
  const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
  // Only the ModuleLoader/Context boundary is substituted, not the row move.
  runInNewContext(code, {
    window: { __ModuleLoader__: { load(definition) { client = definition.factory(); } } },
    document,
  });
  const disposers = [];
  const services = {
    sessions,
    workspaces,
    uiSession: { sessionStatus: attention.status },
    uiWorkspace: { openSession: id => attention.openSession(id) },
  };
  try {
    client.apply({
      effect(start) { disposers.push(start()); },
      inject(names, activate) {
        const scope = { effect(start) { disposers.push(start()); } };
        for (const name of names) scope[name] = services[name];
        activate(scope);
      },
    });
    await settle(dom.window);
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const row = document.querySelector('[data-row-key="session:run-new"]');
    assert.equal(strip(document).contains(row), true, '构建产物把原生行搬进关注栏');
    assert.equal(section.contains(row), false);
    for (const stop of disposers.splice(0).reverse()) stop();
    assert.equal(strip(document), null);
    assert.equal(section.contains(row), true, '构建产物停用后把原生行放回原位');
    assert.equal(document.querySelector('[data-dk-attention-heading]'), null);
  } finally { for (const stop of disposers) stop(); dom.window.close(); }
});
