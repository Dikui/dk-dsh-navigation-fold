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
      blank: row.blank ?? false,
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

function makeWorkspaces({ pinned = [], archived = [], items = [] } = {}) {
  const listeners = new Set();
  let state = { items: [...items], pinnedSessionIds: [...pinned], archivedSessionIds: [...archived] };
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

// rc.5 renders session rows inside workspace group sections. The fixture
// gives those rows an original parent, like the host React tree.
function groupedSidebarMarkup(sections) {
  const groups = sections.map(section => {
    const body = `<div data-row-key="workspace:${section.id}" role="treeitem">${section.id}</div>
        ${section.rows}
        <button data-row-key="overflow:${section.id}">更多</button>`;
    return `<div class="group-section">${body}</div>`;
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

function setup({ rows = rowsFixture(), statuses = {}, pinned = [], archived = [], workspaceItems = [], delayed = false,
  listArea = false, contextMenus, markup, slots } = {}) {
  const sessions = makeSessions(rows);
  const attention = makeAttention();
  attention.set(statuses);
  const workspaces = makeWorkspaces({ pinned, archived, items: workspaceItems });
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
    : { sessions, attention, workspaces, contextMenus, slots });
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
function badges(document) {
  return [...document.querySelectorAll('[data-dk-attention-workspace]')];
}
function badgeText(row) {
  return row.querySelector('[data-dk-attention-workspace-title]')?.textContent;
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

// small/spec — pinned Fork tree request. setup substitutes host registries.
const forkFixture = [
  { id: 'grand', title: '孙', parentId: 'child' },
  { id: 'child', title: '子', parentId: 'root' },
  { id: 'root', title: '父' },
];
const stripIds = doc => rows(doc).map(row => row.dataset.dkAttentionId);
test('置顶父会话时多级 Fork 只显示一次，取消后保留单独置顶的子树', async t => {
  const { dom, document, dispose, workspaces, attention } = setup({ rows: forkFixture, pinned: ['root'] });
  t.after(dispose);
  assert.deepEqual(stripIds(document), ['root', 'child', 'grand']);
  assert.deepEqual(rows(document).map(row => row.getAttribute('aria-level')), ['1','2','3']);
  const pin = () => rows(document)[1].querySelector('[data-dk-attention-action="pin"]');
  assert.equal(pin().getAttribute('aria-pressed'), 'false');
  pin().click();
  assert.deepEqual(attention.pinned, ['child']);
  workspaces.set({ pinnedSessionIds: ['child', 'root'] });
  await settle(dom.window);
  assert.equal(pin().getAttribute('aria-pressed'), 'true');
  assert.deepEqual(stripIds(document), ['root', 'child', 'grand']);
  workspaces.set({ pinnedSessionIds: ['child'] });
  await settle(dom.window);
  assert.deepEqual(stripIds(document), ['child', 'grand']);
});

test('折叠置顶分支时待确认提醒仍可见，键盘展开后归回树中', t => {
  const { dom, document, dispose, attention } = setup({ rows: forkFixture, pinned: ['root', 'grand'],
    statuses: { grand: { pendingInteraction: true } } });
  t.after(dispose);
  rows(document)[0].querySelector('[data-dk-branch-toggle]').click();
  assert.deepEqual(stripIds(document), ['root', 'grand']);
  assert.deepEqual(groups(document), ['pinned', 'waiting']);
  assert.equal(rows(document)[0].getAttribute('aria-expanded'), 'false');
  assert.equal(rows(document)[1].querySelector('[data-dk-attention-action="pin"]').getAttribute('aria-pressed'), 'true');
  assert.equal(document.activeElement.getAttribute('aria-expanded'), 'false');
  document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.deepEqual(groups(document), ['pinned']);
  assert.deepEqual(stripIds(document), ['root', 'child', 'grand']);
  rows(document)[2].click();
  assert.deepEqual(attention.opened, ['grand']);
});

test('新 Fork 跟随置顶父会话，归档和子智能体不会混入', async t => {
  const { dom, document, sessions, dispose } = setup({ rows: [forkFixture[2]], pinned: ['root'], archived: ['grand'] });
  t.after(dispose);
  sessions.update([...forkFixture, { id: 'agent', title: '代理', parentId: 'root', origin: 'subagent' }]);
  await settle(dom.window);
  assert.deepEqual(stripIds(document), ['root', 'child']);
});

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

test('上层容器拦住冒泡时，置顶行仍能打开会话', () => {
  const { dom, document, attention, dispose } = setup({
    pinned: ['idle-1'],
    statuses: { 'run-new': { running: true } },
  });
  try {
    // 原生列表可能在外层处理拖拽/选择并停止冒泡；行自己的监听在目标阶段
    // 先于任何祖先冒泡监听执行，因此跳转不能依赖委托到关注栏容器。
    const blocker = event => event.stopPropagation();
    document.getElementById('workspace-browser').addEventListener('click', blocker);
    rows(document)[0].querySelector('[data-dk-attention-title]').click();
    assert.deepEqual(attention.opened, ['idle-1']);
  } finally { dispose(); dom.window.close(); }
});

test('置顶与运行中行都显示所属工作区标签', () => {
  const workspaceItems = [
    { id: 'ws-front', title: '前端项目', path: '/work/frontend', sessionIds: ['idle-1', 'run-new'] },
    { id: 'ws-back', title: '后端项目', path: '/work/backend', sessionIds: ['run-old'] },
  ];
  const { dom, document, dispose } = setup({
    pinned: ['idle-1', 'run-old'],
    statuses: { 'run-new': { running: true } },
    workspaceItems,
  });
  try {
    const [idle, runOld, runNew] = rows(document);
    assert.equal(badgeText(idle), '前端项目');
    assert.equal(badgeText(runOld), '后端项目');
    assert.equal(badgeText(runNew), '前端项目');
    const badge = idle.querySelector('[data-dk-attention-workspace]');
    assert.equal(badge.title, '前端项目', 'hover 给出完整工作区名');
    assert.equal(badge.getAttribute('data-dk-attention-workspace-id'), 'ws-front');
    assert.equal(badge.getAttribute('data-dk-attention-workspace-path'), '/work/frontend');
    assert.equal(badge.querySelector('svg').getAttribute('aria-hidden'), 'true',
      '文件夹字形只解释标签，不进入可访问名称');
    assert.equal(idle.querySelector('[data-dk-attention-slot] [data-dk-attention-dot]')
      .getAttribute('aria-hidden'), 'true', '行首状态点结构不变');
    assert.deepEqual([...idle.children].map(element =>
      element.hasAttribute('data-dk-attention-slot') ? 'slot'
        : element.hasAttribute('data-dk-attention-title') ? 'title'
          : element.hasAttribute('data-dk-attention-workspace') ? 'badge'
            : element.hasAttribute('data-dk-attention-actions') ? 'actions' : 'other'),
    ['slot', 'title', 'badge', 'actions'], '标签在标题右侧、行尾操作之前');
  } finally { dispose(); dom.window.close(); }
});

test('没有置顶时，待确认、运行中和未读行也显示各自的工作区', () => {
  const { dom, document, dispose } = setup({
    pinned: [],
    statuses: {
      'run-old': { pendingInteraction: true, running: true },
      'run-new': { running: true },
      'done-1': { completionUnread: true },
    },
    workspaceItems: [
      { id: 'ws1', title: '前端', sessionIds: ['run-old', 'done-1'] },
      { id: 'ws2', title: '后端', sessionIds: ['run-new'] },
    ],
  });
  try {
    assert.deepEqual(rows(document).map(badgeText), ['前端', '后端', '前端']);
  } finally { dispose(); dom.window.close(); }
});

test('未分组、未知 id 与空标题的置顶会话没有标签，行照常显示', () => {
  const { dom, document, dispose } = setup({
    pinned: ['idle-1', 'done-1', 'run-old'],
    workspaceItems: [
      { id: 'ws-empty', title: '   ', sessionIds: ['idle-1'] },
      { id: 'ws-other', title: '其他项目', sessionIds: ['run-new'] },
    ],
  });
  try {
    assert.equal(rows(document).length, 3, '没有归属的置顶行仍然显示');
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-id')),
      ['idle-1', 'done-1', 'run-old']);
    assert.equal(badges(document).length, 0, '不留空胶囊，也不猜归属');
  } finally { dispose(); dom.window.close(); }
});

test('同一工作区的多条置顶显示同一工作区标题，按 items 顺序取首个归属', () => {
  const items = [
    { id: 'ws-first', title: '第一个工作区', sessionIds: ['idle-1', 'run-old'] },
    { id: 'ws-second', title: '第二个工作区', sessionIds: ['idle-1', 'done-1'] },
  ];
  const { dom, document, dispose } = setup({
    pinned: ['idle-1', 'run-old'],
    workspaceItems: items,
  });
  try {
    assert.deepEqual(rows(document).map(badgeText), ['第一个工作区', '第一个工作区']);
    assert.equal(items.find(item => item.id === 'ws-first').title, badgeText(rows(document)[0]),
      '标签文案与工作区快照标题同源同文');
  } finally { dispose(); dom.window.close(); }
});

test('工作区改名、移动或消失后置顶标签即时更新', async () => {
  const { dom, document, workspaces, dispose } = setup({
    pinned: ['idle-1'],
    workspaceItems: [{ id: 'ws1', title: '旧名称', sessionIds: ['idle-1'] }],
  });
  try {
    const badge = () => rows(document)[0].querySelector('[data-dk-attention-workspace]');
    assert.equal(badge().textContent, '旧名称');
    workspaces.set({ items: [{ id: 'ws1', title: '改名后的工作区', sessionIds: ['idle-1'] }] });
    await settle(dom.window);
    assert.equal(badge().textContent, '改名后的工作区');
    assert.equal(badge().title, '改名后的工作区');
    workspaces.set({ items: [{ id: 'ws2', title: '另一个工作区', sessionIds: ['idle-1'] }] });
    await settle(dom.window);
    assert.equal(badge().textContent, '另一个工作区');
    assert.equal(badge().getAttribute('data-dk-attention-workspace-id'), 'ws2');
    workspaces.set({ items: [] });
    await settle(dom.window);
    assert.equal(badge(), null, '归属消失后只撤标签');
    assert.equal(rows(document).length, 1, '置顶行仍在');
  } finally { dispose(); dom.window.close(); }
});

test('长工作区名在标签内截断，完整名称保留在 title 属性', () => {
  const longTitle = '这是一个名称非常长需要省略显示的工作区';
  const { dom, document, dispose } = setup({
    pinned: ['idle-1'],
    workspaceItems: [{ id: 'ws-long', title: longTitle, sessionIds: ['idle-1'] }],
  });
  try {
    const badge = rows(document)[0].querySelector('[data-dk-attention-workspace]');
    assert.equal(badge.title, longTitle);
    assert.equal(badge.querySelector('[data-dk-attention-workspace-title]').textContent, longTitle);
    const style = dom.window.getComputedStyle(badge.querySelector('[data-dk-attention-workspace-title]'));
    assert.equal(style.overflow, 'hidden');
    assert.equal(style.textOverflow, 'ellipsis');
    assert.equal(style.whiteSpace, 'nowrap');
  } finally { dispose(); dom.window.close(); }
});

// Regression: hidden row actions occupied their 3 × 24px hit area, so a pinned
// row's trailing badge stopped at the actions' left edge instead of the row's
// content edge. JSDOM does not lay out, so this pins the CSS contract and the
// per-row width that the hover/menu/focus rules consume.
test('置顶行空闲时行尾操作不占宽，悬停或菜单打开时才让出按钮宽度', () => {
  const { dom, document, dispose } = setup({
    pinned: ['idle-1'],
    workspaceItems: [{ id: 'ws1', title: '前端项目', sessionIds: ['idle-1'] }],
    contextMenus: makeContextMenus(),
  });
  try {
    const row = rows(document)[0];
    const actions = row.querySelector('[data-dk-attention-actions]');
    const { getComputedStyle } = dom.window;
    // jsdom keeps calc()/var() unresolved; resolve this plugin's linear
    // "8px + actions width" expression so the pixel contract is still checked.
    const reservedEnd = () => {
      const computed = getComputedStyle(row).paddingInlineEnd;
      if (!computed.startsWith('calc(')) return Number.parseFloat(computed);
      const extra = Number.parseFloat(row.style.getPropertyValue('--dk-attention-actions-space')) || 0;
      return 8 + extra;
    };
    assert.equal(getComputedStyle(row).position, 'relative', '行是按钮绝对定位的包含块');
    assert.equal(getComputedStyle(actions).position, 'absolute', '按钮槽脱离文档流，空闲时不占宽');
    assert.equal(row.style.getPropertyValue('--dk-attention-actions-space'), '74px',
      '三个 24px 按钮加 2px 间距，悬停时按实际按钮数让出');
    assert.equal(reservedEnd(), 8, '空闲态不预留按钮宽度');
    row.setAttribute('data-dk-attention-menu-open', '');
    assert.equal(reservedEnd(), 82,
      '菜单打开时按 74px 按钮宽度加基础 8px 预留');
    row.removeAttribute('data-dk-attention-menu-open');
    assert.equal(reservedEnd(), 8, '菜单关闭后恢复空闲宽度');
    document.documentElement.setAttribute('data-input-modality', 'keyboard');
    row.focus();
    assert.equal(reservedEnd(), 82, '键盘聚焦时同样让出按钮宽度');
    row.blur();
    document.documentElement.removeAttribute('data-input-modality');

    const css = document.querySelector('[data-dk-dsh-navigation-fold-style]').textContent;
    const reserve = 'padding-inline-end:calc(8px + var(--dk-attention-actions-space,0px))';
    assert.ok(css.includes(`@media(hover:hover){[data-dk-attention-row]:hover{${reserve}}}`),
      '悬停时让出按钮宽度');
    assert.ok(css.includes(`[data-dk-attention-row][data-dk-attention-menu-open]{${reserve}}`),
      '菜单保持打开时按钮仍可见，宽度继续保留');
    assert.ok(css.includes(`html[data-input-modality='keyboard'] [data-dk-attention-row]:focus-within{${reserve}}`),
      '键盘聚焦时按钮可见，宽度同样让出');
    assert.ok(css.includes(`@media(hover:none){[data-dk-attention-action]{visibility:visible}[data-dk-attention-row]{${reserve}}}`),
      '触屏上按钮常显，行始终保留宽度');
    assert.ok(css.includes('[data-dk-attention-row]{display:flex;position:relative;align-items:center;width:100%;height:32px;box-sizing:border-box;margin:0;padding:0 8px;'),
      '行基础右内边距仍为 8px，不为不可见按钮常留空间');
  } finally { dispose(); dom.window.close(); }
});

test('workspaces 快照没有 items 时置顶行只少标签，其余分组照常', () => {
  const { dom, document, dispose } = setup({
    pinned: ['idle-1'],
    statuses: { 'run-new': { running: true } },
  });
  try {
    assert.deepEqual(headings(document), ['置顶 1', '运行中 1']);
    assert.equal(badges(document).length, 0, '没有归属数据就不显示标签');
    assert.equal(rows(document).length, 2, '置顶段和状态段都不消失');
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
    const releaseWorkspaces = bindWorkspaces(makeWorkspaces({
      pinned: ['idle-1'],
      items: [{ id: 'ws1', title: '晚绑定的工作区', sessionIds: ['idle-1'] }],
    }));
    await settle(dom.window);
    assert.deepEqual(headings(document), ['置顶 1', '运行中 1']);
    assert.equal(badgeText(rows(document)[0]), '晚绑定的工作区', '晚绑定快照同样带来工作区标签');
    releaseWorkspaces();
    await settle(dom.window);
    assert.deepEqual(headings(document), ['运行中 1']);
    assert.equal(badges(document).length, 0, '解绑后标签随置顶分组一起移除');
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
    assert.equal(row.style.getPropertyValue('--dk-attention-actions-space'), '50px',
      '只有两个按钮时只让出 50px，不多留一个槽位');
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
    assert.equal(rows(second.document)[0].style.getPropertyValue('--dk-attention-actions-space'), '26px',
      '只有一个按钮时只让出 26px');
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

function conversation(document, id) {
  const content = document.createElement('div');
  content.dataset.conversationContent = '';
  content.dataset.conversationSession = id;
  content.innerHTML = '<div data-conversation-scroll><p>消息</p><div data-composer-seat><textarea></textarea></div></div>';
  document.body.append(content);
  return content;
}

test('主窗口内完成后，打开入口不确认，点击对应会话正文才移除未读', async () => {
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
    conversation(document, 'run-old').querySelector('p').click();
    const content = conversation(document, 'run-new');
    await settle(dom.window);
    assert.deepEqual(headings(document), ['未读 1']);
    content.querySelector('p').click();
    await settle(dom.window);
    assert.equal(rows(document).length, 0);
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

test('宿主打开时自动清除未读，关注栏仍等会话内点击，确认后不受旧快照影响', async () => {
  const { dom, document, attention, dispose } = setup({
    statuses: { 'done-1': { completionUnread: true }, 'run-new': { running: true } },
  });
  try {
    attention.set({ 'done-1': { completionUnread: false }, 'run-new': { completionUnread: true } });
    await settle(dom.window);
    assert.deepEqual(headings(document), ['未读 2']);
    conversation(document, 'run-new').querySelector('p').click();
    attention.set({ 'done-1': { completionUnread: false }, 'run-new': { completionUnread: true } });
    await settle(dom.window);
    assert.deepEqual(rows(document).map(row => row.dataset.dkAttentionId), ['done-1']);
    conversation(document, 'done-1').querySelector('p').click();
    await settle(dom.window);
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('置顶会话本地记为未读后圆点变绿，点击输入区后恢复置顶色', async () => {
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
    assert.equal(rows(document)[0].getAttribute('data-dk-attention-state'), 'unread');
    assert.match(rows(document)[0].title, /点击会话正文或输入区/);
    conversation(document, 'run-old').querySelector('textarea').click();
    await settle(dom.window);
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

test('新建占位、子智能体与未知会话不进关注栏', () => {
  const { dom, document, dispose } = setup({
    rows: rowsFixture().concat(
      { id: 'sub-1', title: '子智能体', origin: 'subagent' },
      { id: 'blank-1', title: '新建占位', blank: true },
    ),
    pinned: ['blank-1'],
    statuses: {
      'sub-1': { running: true },
      'blank-1': { running: true },
      'gone-1': { running: true },
      'done-1': { completionUnread: true },
    },
  });
  try {
    assert.deepEqual(rows(document).map(row => row.getAttribute('data-dk-attention-id')), ['done-1']);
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
    assert.equal(rows(document)[0].querySelector('[data-dk-attention-actions]'), null,
      '没有任何可用动作时不渲染按钮槽');
    assert.equal(rows(document)[0].style.getPropertyValue('--dk-attention-actions-space'), '',
      '没有动作也就没有需要让出的宽度');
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
  const workspaces = makeWorkspaces({
    pinned: ['idle-1'],
    items: [{ id: 'ws1', title: '前端项目', sessionIds: ['idle-1', 'run-new'] }],
  });
  const contextMenus = makeContextMenus();
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('idle-1', '空闲会话') + sessionRow('run-new', '重构登录模块') },
  ]);
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><head></head><body>${markup}</body></html>`, {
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
    'uiSession.sessionStatus': attention.status,
    uiSession: {},
    uiWorkspace: {
      openSession: id => attention.openSession(id),
      pinSession: id => attention.pinSession(id),
      unpinSession: id => attention.unpinSession(id),
      archiveSession: id => attention.archiveSession(id),
    },
    contextMenus,
  };
  const injected = [];
  try {
    client.apply({
      effect(start) { disposers.push(start()); },
      inject(names, activate) {
        injected.push(...names);
        if (!names.every(name => Object.hasOwn(services, name))) return;
        const scope = { effect(start) { disposers.push(start()); }, ...services };
        activate(scope);
      },
    });
    await settle(dom.window);
    assert.deepEqual(injected,
      ['sessions', 'workspaces', 'uiSession.sessionStatus', 'uiSession', 'uiWorkspace', 'contextMenus'],
      '桌面版把状态源作为独立服务 uiSession.sessionStatus 提供，动作服务单独注入');
    assert.ok(strip(document));
    assert.deepEqual(headings(document), ['置顶 1', '运行中 1', '未读 1']);
    assert.deepEqual(rowActions(rows(document)[0]), ['menu', 'archive', 'pin'],
      '构建产物把三个行尾操作接到注入的宿主服务');
    assert.equal(badgeText(rows(document)[0]), '前端项目',
      '构建产物从 workspaces.list 快照渲染置顶行的所属工作区');
    rows(document)[0].querySelector('[data-dk-attention-action=pin]').click();
    assert.deepEqual(attention.unpinned, ['idle-1'], '构建产物调用 uiWorkspace.unpinSession');
    rows(document)[0].dispatchEvent(new dom.window.MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 3, clientY: 4,
    }));
    // Normalize the plain data crossing from the bundle's VM realm.
    assert.deepEqual(structuredClone(contextMenus.opened[0].target),
      { kind: 'session', value: { sessionId: 'idle-1', displayTitle: '空闲会话' } },
      '构建产物把宿主菜单服务接到关注栏行');
    rows(document)[0].click();
    assert.deepEqual(attention.opened, ['idle-1']);
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const hostRow = document.querySelector('[data-row-key="session:idle-1"]');
    assert.equal(hostRow.parentElement, section);
    for (const stop of disposers.splice(0).reverse()) stop();
    assert.equal(strip(document), null);
    assert.equal(hostRow.parentElement, section);
    assert.equal(document.querySelector('[data-dk-panel-hidden]'), null);
    assert.notEqual(dom.window.getComputedStyle(document.getElementById('workspace-list')).display, 'none');
  } finally { for (const stop of disposers) stop(); dom.window.close(); }
});

// Simulate Cordis activating and disposing individual services without stopping the plugin.
async function attentionClient(t) {
  const markup = groupedSidebarMarkup([{ id: 'ws1', rows: sessionRow('run-new', '重构登录模块') }]);
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><body>${markup}</body></html>`, {
    url: 'http://localhost/', pretendToBeVisual: true,
  });
  const { document } = dom.window;
  const scopes = new Map();
  const disposers = new Set();
  t.after(() => {
    for (const stop of [...disposers].reverse()) stop();
    dom.window.close();
  });
  let client;
  runInNewContext(await readFile(new URL('../lib/client.js', import.meta.url), 'utf8'), {
    window: { __ModuleLoader__: { load(definition) { client = definition.factory(); } } }, document,
  });
  client.apply({
    effect(start) { disposers.add(start()); },
    inject([name], activate) { scopes.set(name, activate); },
  });
  function provide(name, service) {
    let stop;
    scopes.get(name)({ [name]: service, effect(start) { stop = start(); } });
    disposers.add(stop);
    return () => { disposers.delete(stop); stop(); };
  }
  provide('sessions', makeSessions(rowsFixture()));
  provide('workspaces', makeWorkspaces({ pinned: ['idle-1'], items: [] }));
  return { document, provide, flush: () => settle(dom.window) };
}

test('单独解绑关注栏服务后不再响应旧状态或调用旧动作', async t => {
  const { document, provide, flush } = await attentionClient(t);
  const attention = makeAttention();
  attention.set({ 'run-new': { running: true } });
  const stopStatus = provide('uiSession.sessionStatus', attention.status);
  const stopActions = provide('uiWorkspace', attention);
  await flush();
  assert.deepEqual(headings(document), ['置顶 1', '运行中 1']);
  stopActions();
  await flush();
  rows(document)[0].click();
  assert.deepEqual(attention.opened, []);
  assert.deepEqual(rowActions(rows(document)[0]), []);
  assert.deepEqual(headings(document), ['置顶 1', '运行中 1']);
  provide('uiWorkspace', attention);
  stopStatus();
  attention.set({ 'run-new': { completionUnread: true } });
  await flush();
  assert.deepEqual(headings(document), ['置顶 1']);
  rows(document)[0].click();
  assert.deepEqual(attention.opened, ['idle-1']);
});

test('工作区动作晚绑定及解绑时保留同一状态源的本地未读', async t => {
  const { document, provide, flush } = await attentionClient(t);
  const attention = makeAttention();
  attention.set({ 'run-new': { running: true } });
  provide('uiSession', { sessionStatus: attention.status });
  attention.set({ 'run-new': { running: false, completionUnread: false } });
  await flush();
  assert.deepEqual(headings(document), ['置顶 1', '未读 1']);
  const stopActions = provide('uiWorkspace', attention);
  await flush();
  assert.deepEqual(headings(document), ['置顶 1', '未读 1']);
  stopActions();
  await flush();
  assert.deepEqual(headings(document), ['置顶 1', '未读 1']);
  provide('uiWorkspace', attention);
  rows(document)[1].click();
  await flush();
  assert.deepEqual(attention.opened, ['run-new']);
  assert.deepEqual(headings(document), ['置顶 1', '未读 1']);
  conversation(document, 'run-new').querySelector('p').click();
  await flush();
  assert.deepEqual(headings(document), ['置顶 1']);
});

test('status falls back to the uiSession.sessionStatus property on newer clients', async () => {
  const fixture = rowsFixture();
  const sessions = makeSessions(fixture);
  const attention = makeAttention();
  attention.set({ 'run-new': { running: true } });
  const workspaces = makeWorkspaces({ pinned: [], items: [] });
  const contextMenus = makeContextMenus();
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') },
  ]);
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><head></head><body>${markup}</body></html>`, {
    url: 'http://localhost/', pretendToBeVisual: true,
  });
  const { document } = dom.window;
  let client;
  const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
  runInNewContext(code, {
    window: { __ModuleLoader__: { load(definition) { client = definition.factory(); } } },
    document,
  });
  const disposers = [];
  // 0.3.x exposes the feed as an own property; the dotted service is absent.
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
  const injected = [];
  try {
    client.apply({
      effect(start) { disposers.push(start()); },
      inject(names, activate) {
        injected.push(...names);
        if (!names.every(name => Object.hasOwn(services, name))) return;
        const scope = { effect(start) { disposers.push(start()); }, ...services };
        activate(scope);
      },
    });
    await settle(dom.window);
    assert.deepEqual(injected,
      ['sessions', 'workspaces', 'uiSession.sessionStatus', 'uiSession', 'uiWorkspace', 'contextMenus'],
      '未提供的点号服务只挂起，uiSession 属性仍能绑定状态');
    assert.ok(strip(document));
    assert.deepEqual(headings(document), ['运行中 1']);
  } finally { for (const stop of disposers) stop(); dom.window.close(); }
});

// Regression: React removes keyed nodes from the original workspace group
// during a commit, before a MutationObserver can repair a reparented node.
test('工作区折叠时宿主可从原分组删除已置顶的会话行', async () => {
  const markup = groupedSidebarMarkup([{ id: 'ws1', rows: sessionRow('idle-1', '空闲会话') }]);
  const { dom, document, attention, dispose } = setup({ pinned: ['idle-1'], markup });
  try {
    const heading = document.querySelector('[data-row-key="workspace:ws1"]');
    const section = heading.parentElement;
    const hostRow = document.querySelector('[data-row-key="session:idle-1"]');
    assert.deepEqual(headings(document), ['置顶 1']);

    heading.setAttribute('aria-expanded', 'false');
    assert.doesNotThrow(() => section.removeChild(hostRow));
    await settle(dom.window);

    assert.deepEqual(headings(document), ['置顶 1'], '工作区折叠不影响置顶入口');
    rows(document)[0].click();
    assert.deepEqual(attention.opened, ['idle-1']);
    assert.equal(hostRow.isConnected, false, '插件不重新插回宿主已删除的行');
  } finally { dispose(); dom.window.close(); }
});

test('关注栏独立排序，不改变工作区原生行和 HoverCard 包装的归属', () => {
  const wrapped = `<span>${sessionRow('run-old', '设计评审')}<span role="status">已复制</span></span>`;
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: wrapped + sessionRow('done-1', '迁移文档') },
    { id: 'ws2', rows: sessionRow('run-new', '重构登录模块') },
  ]);
  const { dom, document, dispose } = setup({
    pinned: ['idle-1', 'run-old'],
    statuses: {
      'run-new': { running: true }, 'run-old': { running: true }, 'done-1': { completionUnread: true },
    },
    markup,
  });
  try {
    const tree = document.getElementById('workspace-tree');
    const [ws1, ws2] = tree.children;
    const runOld = ws1.querySelector('[data-row-key="session:run-old"]');
    const wrapper = runOld.parentElement;
    const done = ws1.querySelector('[data-row-key="session:done-1"]');
    const runNew = ws2.querySelector('[data-row-key="session:run-new"]');
    assert.equal(wrapper.parentElement, ws1);
    assert.equal(wrapper.querySelector('[role="status"]').textContent, '已复制');
    assert.equal(done.parentElement, ws1);
    assert.equal(runNew.parentElement, ws2);
    assert.equal(strip(document).querySelector('[data-row-key]'), null, '关注栏不是宿主树的一部分');
    assert.deepEqual(headings(document), ['置顶 2', '运行中 1', '未读 1']);
    assert.deepEqual(rows(document).map(row => row.dataset.dkAttentionId), ['idle-1', 'run-old', 'run-new', 'done-1'],
      '尚未渲染的置顶会话可见，置顶优先于状态且栏内不重复');
  } finally { dispose(); dom.window.close(); }
});

test('宿主归档、删除或替换原生行时关注栏不干涉工作区更新', async () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('run-new', '重构登录模块') + sessionRow('idle-1', '空闲会话') },
  ]);
  const { dom, document, sessions, workspaces, dispose } = setup({
    pinned: ['idle-1'], statuses: { 'run-new': { running: true } }, markup,
  });
  try {
    const section = document.querySelector('[data-row-key="workspace:ws1"]').parentElement;
    const previous = section.querySelector('[data-row-key="session:run-new"]');
    const archived = section.querySelector('[data-row-key="session:idle-1"]');
    const replacement = previous.cloneNode(true);
    assert.deepEqual(headings(document), ['置顶 1', '运行中 1']);

    workspaces.set({ archivedSessionIds: ['idle-1'] });
    section.removeChild(archived);
    section.replaceChild(replacement, previous);
    await settle(dom.window);
    assert.deepEqual(headings(document), ['运行中 1']);
    assert.equal(replacement.parentElement, section);
    assert.equal(previous.isConnected, false);
    assert.equal(archived.isConnected, false);

    sessions.update(rowsFixture().filter(row => row.id !== 'run-new'));
    section.removeChild(replacement);
    await settle(dom.window);
    assert.deepEqual(rows(document), []);
    assert.equal(hidden(document), true);
  } finally { dispose(); dom.window.close(); }
});

test('工作区 Fork 不跨置顶边界，取消置顶后重新挂回父行', async () => {
  const markup = groupedSidebarMarkup([{ id: 'ws1', rows:
    sessionRow('a', 'A') + sessionRow('p', 'P') + sessionRow('b', 'B') }]);
  const { dom, document, dispose, workspaces } = setup({ markup, pinned: ['a', 'p'],
    rows: [{ id: 'a', title: 'A' }, { id: 'p', title: 'P' }, { id: 'b', title: 'B', parentId: 'a' }] });
  try {
    const native = id => document.querySelector(`[data-row-key="session:${id}"]`);
    assert.notEqual(native('b').getAttribute('aria-level'), '2');
    assert.deepEqual(stripIds(document), ['a', 'b', 'p']);
    workspaces.set({ pinnedSessionIds: ['p', 'b'] });
    await settle(dom.window);
    assert.equal(native('b').style.getPropertyValue('--dk-branch-order'), '2');
    assert.equal(native('a').style.getPropertyValue('--dk-branch-order'), '3');
    assert.notEqual(native('b').getAttribute('aria-level'), '2');
    workspaces.set({ pinnedSessionIds: [] });
    await settle(dom.window);
    assert.equal(native('b').getAttribute('aria-level'), '2');
    assert.equal(native('a').style.getPropertyValue('--dk-branch-order'), '1');
  } finally { dispose(); dom.window.close(); }
});

test('关注栏不移除 Fork 父行，停用后恢复宿主原始顺序', () => {
  const markup = groupedSidebarMarkup([
    { id: 'ws1', rows: sessionRow('b', 'B') + sessionRow('a', 'A') },
  ]);
  const { dom, document, dispose } = setup({
    rows: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B', parentId: 'a' }],
    statuses: { a: { running: true } },
    markup,
  });
  try {
    const heading = document.querySelector('[data-row-key="workspace:ws1"]');
    const section = heading.parentElement;
    const overflow = section.querySelector('[data-row-key="overflow:ws1"]');
    const parent = section.querySelector('[data-row-key="session:a"]');
    const child = section.querySelector('[data-row-key="session:b"]');
    assert.deepEqual([...section.children], [heading, child, parent, overflow]);
    assert.equal(parent.style.getPropertyValue('--dk-branch-order'), '1');
    assert.equal(child.style.getPropertyValue('--dk-branch-order'), '2');
    assert.ok(parent.querySelector('[data-dk-branch-toggle]'));
    assert.equal(child.getAttribute('aria-level'), '2');
    assert.equal(rows(document)[0].dataset.dkAttentionId, 'a');
    assert.equal(rows(document)[0].querySelector('[data-dk-branch-toggle]'), null);

    dispose();
    assert.equal(strip(document), null);
    assert.deepEqual([...section.children], [heading, child, parent, overflow]);
    assert.equal(parent.querySelector('[data-dk-branch-toggle]'), null);
    assert.equal(child.getAttribute('aria-level'), null);
  } finally { dispose(); dom.window.close(); }
});

test('二级会话可连续 Fork，只有左侧箭头折叠子树', async t => {
  const selected = [];
  const contextMenus = {
    open() {},
    resolve(target) {
      return {
        ready: Promise.resolve(),
        source: { getSnapshot: () => [{ commandId: 'session.fork', id: 'native/fork' }] },
        select(id) { selected.push([target.value.sessionId, id]); },
        dispose() {},
      };
    },
  };
  const { document, dispose } = setup({ rows: forkFixture, pinned: ['root'], contextMenus });
  t.after(dispose);
  const [parent, middle, leaf] = rows(document);
  assert.deepEqual(rowActions(parent), ['menu', 'archive', 'pin', 'fork']);
  assert.equal(parent.style.getPropertyValue('--dk-attention-actions-space'), '98px');
  const create = leaf.querySelector('[data-dk-attention-actions] [data-dk-fork-create]');
  assert.equal(create.hasAttribute('aria-expanded'), false);
  create.click();
  await Promise.resolve();
  const again = middle.querySelector('[data-dk-attention-action=fork]');
  for (let i = 0; i < 2; i++) {
    again.click();
    await Promise.resolve();
    assert.equal(middle.getAttribute('aria-expanded'), 'true');
  }
  middle.querySelector('[data-dk-attention-slot] [data-dk-branch-toggle]').click();
  assert.deepEqual(stripIds(document), ['root', 'child']);
  assert.equal(rows(document)[1].getAttribute('aria-expanded'), 'false');
  assert.deepEqual(selected, [['grand', 'native/fork'], ['child', 'native/fork'], ['child', 'native/fork']]);
});


test('顶部按 Bot 名册过滤各组，保留同名普通会话，支持迟加载与卸载', async t => {
  let entry, refresh, changed, snapshot = {};
  const slots = {
    entries: key => key === 'sidebar.footer.action' && entry ? [entry] : [],
    subscribe(key, fn) { refresh = fn; return () => { refresh = undefined; }; },
  };
  const roster = {
    getSnapshot: () => snapshot,
    subscribe(fn) { changed = fn; return () => { changed = undefined; }; },
  };
  const { dom, document, dispose } = setup({ slots, pinned: ['pin'],
    rows: ['pin', 'run', 'room', 'wait', 'ordinary'].map(id => ({ id, title: 'Same Bot' })),
    statuses: { run: { running: true }, room: { completionUnread: true },
      wait: { pendingInteraction: true }, ordinary: { completionUnread: true } },
  });
  t.after(dispose);
  const all = ['置顶 1', '待确认 1', '运行中 1', '未读 2'];
  assert.deepEqual(headings(document), all);
  entry = { options: { id: 'bot-return' }, inject: () => ({ hooks: { roster } }) };
  refresh();
  snapshot = { byId: { pin: {}, run: {}, wait: {} }, roomsById: { room: {} } };
  changed();
  await settle(dom.window);
  assert.deepEqual(stripIds(document), ['ordinary']);
  assert.deepEqual(headings(document), ['未读 1']);
  entry = undefined;
  refresh();
  await settle(dom.window);
  assert.equal(changed, undefined);
  assert.deepEqual(headings(document), all);
  dispose();
  assert.equal(refresh, undefined);
});

test('外部调用、委派和历史分段按归属退出四组，不误删同名普通会话', async t => {
  let changed, snapshot = {};
  const roster = {
    getSnapshot: () => snapshot,
    subscribe(fn) { changed = fn; return () => { changed = undefined; }; },
  };
  const slots = {
    entries: key => key === 'sidebar.footer.action'
      ? [{ options: { id: 'bot-return' }, inject: () => ({ hooks: { roster } }) }] : [],
  };
  const { dom, document, dispose } = setup({ slots, pinned: ['root'],
    rows: ['root', 'part', 'sub', 'past', 'ordinary'].map(id => ({ id, title: 'Example (ext sub)' })),
    statuses: { part: { pendingInteraction: true }, sub: { running: true },
      past: { completionUnread: true }, ordinary: { completionUnread: true } },
  });
  t.after(dispose);
  assert.deepEqual(headings(document), ['置顶 1', '待确认 1', '运行中 1', '未读 2']);
  const root = { kind: 'external-thread', botId: 'a', threadId: 'thread' };
  const sub = { kind: 'bot', botId: 'b' };
  snapshot = { sessionOwners: { root, part: root, sub, past: sub } };
  changed();
  await settle(dom.window);
  assert.deepEqual(stripIds(document), ['ordinary']);
  assert.deepEqual(headings(document), ['未读 1']);
});
