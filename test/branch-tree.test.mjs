import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

import { installNavigationFold } from '../src/navigation-fold.js';

// Contract: the workspace tab shows the native session list with an optional
// Fork hierarchy: parent rows first, children indented, and a blue Fork toggle
// on rows that have visible children. The native header, search, row menu and
// click-to-open behavior stay intact.

function sessionRow({ id, title = id }) {
  return `<div data-row-key="session:${id}" role="treeitem" tabindex="0">
    <span data-leading=""></span>
    <span data-title="">${title}</span>
    <span data-meta="">now</span>
    <button type="button" data-menu="">...</button>
  </div>`;
}

function sidebarMarkup(rows, { grouped = true } = {}) {
  const body = grouped
    ? `<div class="group-section">
        <div data-row-key="workspace:ws" role="treeitem">Workspace</div>
        ${rows.map(sessionRow).join('')}
      </div>`
    : rows.map(sessionRow).join('');
  return `<div id="sidebar" style="width:260px">
    <div data-window-drag="true"><button data-sidebar-toggle="true" type="button">sidebar</button></div>
    <div data-window-drag="true" id="logo">deepseek HARNESS</div>
    <button id="new-session" type="button">New session</button>
    <nav aria-label="Navigation"><button type="button">Plugins</button></nav>
    <div id="workspaces"><div data-slot="sidebar.workspaces" style="display:contents"><div id="workspace-browser">
      <div id="workspace-header">
        <span id="workspace-label">Workspaces</span>
        <div><div><button id="workspace-search" aria-label="Search sessions" aria-expanded="false">Search</button><input type="text" tabindex="-1"></div></div>
      </div>
      <div id="workspace-list" role="tree">${body}</div>
    </div></div></div>
    <div id="settings">Settings</div>
  </div>`;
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

function snapshotOf(rows) {
  const ids = rows.map(row => row.id);
  const byId = {};
  for (const row of rows) {
    byId[row.id] = {
      id: row.id,
      title: row.title ?? row.id,
      displayTitle: row.title ?? row.id,
      ...(row.parentId === undefined ? {} : { parentId: row.parentId }),
      ...(row.origin === undefined ? {} : { origin: row.origin }),
      running: false,
      blank: false,
      updatedAt: 0,
    };
  }
  return { ids, byId, phase: 'ready', projectionsBySession: {} };
}

function setup(rows, options = {}) {
  const sessions = options.sessions ?? makeSessions(rows);
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><head><style>
    #sidebar{font:14px/20px sans-serif}
    [data-dk-branch-hidden]{display:none!important}
  </style></head><body>${sidebarMarkup(rows, { grouped: options.grouped !== false })}</body></html>`, {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const { document } = dom.window;
  const dispose = installNavigationFold(document, { sessions });
  return { dom, document, sessions, dispose };
}

function rows(document) {
  return [...document.querySelectorAll('[data-row-key^="session:"]')];
}

function order(document) {
  const rank = row => {
    const unit = row.parentElement.tagName === 'SPAN' ? row.parentElement : row;
    const css = document.defaultView.getComputedStyle(unit);
    return Number(css.order === 'var(--dk-branch-order)' ? css.getPropertyValue('--dk-branch-order') : css.order);
  };
  return rows(document).sort((a, b) => rank(a) - rank(b)).map(row => row.dataset.rowKey.slice(8));
}

function row(document, id) {
  return document.querySelector(`[data-row-key="session:${id}"]`);
}

function toggle(document, id) {
  return row(document, id)?.querySelector('[data-dk-branch-toggle]') ?? null;
}

function hidden(document, id) {
  return row(document, id)?.hasAttribute('data-dk-branch-hidden') ?? false;
}

async function nextDomUpdate(window) {
  await new Promise(resolve => window.requestAnimationFrame(() => resolve()));
}

const forkRows = [
  { id: 'a', title: 'A' },
  { id: 'c', parentId: 'b', title: 'C' },
  { id: 'd', parentId: 'a', title: 'D' },
  { id: 'b', parentId: 'a', title: 'B' },
];

test('宿主在首个普通会话前插入新行时，不会把置顶根会话挤到普通行后面', async () => {
  const initial = [{ id: 'p1' }, { id: 'p2' }, { id: 'child', parentId: 'p1' }, { id: 'old' }];
  const { dom, document, dispose } = setup(initial);
  try {
    row(document, 'child').insertAdjacentHTML('beforebegin', sessionRow({ id: 'new' }));
    await nextDomUpdate(dom.window);
    assert.deepEqual(order(document), ['p1', 'child', 'p2', 'new', 'old']);
    assert.deepEqual(rows(document).map(r => r.dataset.rowKey),
      ['session:p1', 'session:p2', 'session:new', 'session:child', 'session:old']);
    dispose();
    assert.deepEqual(order(document), ['p1', 'p2', 'new', 'child', 'old']);
  } finally { dom.window.close(); }
});

test('父行排在子行前，多级 Fork 缩进，只有可展开的行有蓝色图标', () => {
  const { dom, document, dispose } = setup(forkRows);
  try {
    assert.deepEqual(order(document), ['a', 'd', 'b', 'c']);
    assert.equal(row(document, 'a').getAttribute('aria-level'), '1');
    assert.equal(row(document, 'd').getAttribute('aria-level'), '2');
    assert.equal(row(document, 'b').getAttribute('aria-level'), '2');
    assert.equal(row(document, 'c').getAttribute('aria-level'), '3');
    assert.equal(row(document, 'a').getAttribute('data-dk-branch-depth'), null);
    assert.equal(row(document, 'd').getAttribute('data-dk-branch-depth'), '1');
    assert.equal(row(document, 'b').getAttribute('data-dk-branch-depth'), '1');
    assert.equal(row(document, 'c').getAttribute('data-dk-branch-depth'), '2');
    for (const id of ['a', 'b']) {
      const button = toggle(document, id);
      assert.ok(button, id);
      assert.equal(button.getAttribute('aria-expanded'), 'true');
      assert.match(button.getAttribute('aria-label'), /子分支/);
      assert.ok(button.querySelector('svg'), '图标是蓝色分叉图形');
    }
    for (const id of ['c', 'd']) assert.equal(toggle(document, id), null, id);
    const css = document.querySelector('[data-dk-dsh-navigation-fold-style]').textContent;
    assert.match(css, /data-dk-branch-toggle/);
    assert.match(css, /state-business-primary|#4d6bfe/);
  } finally { dispose(); dom.window.close(); }
});

test('点击图标只收起当前子树，不隐藏兄弟，也不打开会话', () => {
  const { dom, document, dispose } = setup(forkRows);
  try {
    const opened = [];
    for (const rowElement of rows(document)) {
      rowElement.addEventListener('click', () => opened.push(rowElement.getAttribute('data-row-key')));
      rowElement.addEventListener('mousedown', () => opened.push('mousedown'));
    }
    const button = toggle(document, 'b');
    button.click();
    assert.equal(hidden(document, 'c'), true);
    assert.equal(hidden(document, 'd'), false, '兄弟 D 不受影响');
    assert.equal(hidden(document, 'b'), false, '父行自身保持可见');
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(opened, [], '点击图标不冒泡到行');
    assert.equal(toggle(document, 'b'), button, '图标仍在，不换成箭头');
    button.click();
    assert.equal(hidden(document, 'c'), false);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(opened, []);
    toggle(document, 'a').click();
    assert.equal(hidden(document, 'a'), false, '根父行保持可见');
    assert.equal(hidden(document, 'b'), true);
    assert.equal(hidden(document, 'd'), true);
    assert.equal(hidden(document, 'c'), true, '多级子树一起收起');
    toggle(document, 'a').click();
    assert.equal(hidden(document, 'b'), false);
    assert.equal(hidden(document, 'd'), false);
    assert.equal(hidden(document, 'c'), false);
    assert.deepEqual(opened, []);
    button.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
    assert.deepEqual(opened, [], '旧式 mousedown 也不冒泡到行');
    row(document, 'b').click();
    assert.deepEqual(opened, ['session:b'], '点击标题或行仍按原生方式打开会话');
  } finally { dispose(); dom.window.close(); }
});

test('图标支持键盘 Enter/Space 展开收起，且不打开会话', () => {
  const { dom, document, dispose } = setup(forkRows);
  try {
    const opened = [];
    row(document, 'b').addEventListener('click', () => opened.push('b'));
    const button = toggle(document, 'b');
    button.focus();
    button.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.equal(hidden(document, 'c'), true);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    button.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    assert.equal(hidden(document, 'c'), false);
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(opened, []);
    assert.equal(document.activeElement, button, '切换后焦点留在图标上');
  } finally { dispose(); dom.window.close(); }
});

test('同名会话和没有父记录的会话不被误挂，父不在列表的子会话回到根级', () => {
  const rowsWithoutLinks = [
    { id: 'one', title: 'Same title' },
    { id: 'two', title: 'Same title' },
    { id: 'orphan', title: 'Orphan', parentId: 'missing' },
  ];
  const { dom, document, dispose } = setup(rowsWithoutLinks);
  try {
    assert.deepEqual(order(document), ['one', 'two', 'orphan']);
    for (const id of ['one', 'two', 'orphan']) {
      assert.equal(row(document, id).getAttribute('aria-level'), null);
      assert.equal(row(document, id).getAttribute('data-dk-branch-depth'), null);
      assert.equal(toggle(document, id), null);
      assert.equal(hidden(document, id), false);
    }
  } finally { dispose(); dom.window.close(); }
});

test('会话列表更新后重新计算父子关系，停用后清理图标和层级标记', async () => {
  const { dom, document, sessions, dispose } = setup([
    { id: 'a', title: 'A' },
    { id: 'b', title: 'B' },
  ]);
  try {
    assert.equal(toggle(document, 'a'), null);
    sessions.update([
      { id: 'a', title: 'A' },
      { id: 'b', parentId: 'a', title: 'B' },
    ]);
    await nextDomUpdate(dom.window);
    assert.deepEqual(order(document), ['a', 'b']);
    assert.ok(toggle(document, 'a'));
    assert.equal(row(document, 'b').getAttribute('aria-level'), '2');
    sessions.update([
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
    ]);
    await nextDomUpdate(dom.window);
    assert.deepEqual(order(document), ['a', 'b']);
    assert.equal(toggle(document, 'a'), null);
    assert.equal(row(document, 'b').getAttribute('aria-level'), null);
  } finally {
    dispose();
    assert.equal(document.querySelector('[data-dk-branch-toggle]'), null);
    assert.equal(document.querySelector('[data-dk-branch-tree]'), null);
    assert.equal(document.querySelector('[data-dk-branch-hidden]'), null);
    assert.deepEqual(order(document), ['a', 'b']);
    dom.window.close();
  }
});

test('搜索结果或扁平列表没有分组时不改写原生行', () => {
  const { dom, document, dispose } = setup([
    { id: 'a', title: 'A' },
    { id: 'b', parentId: 'a', title: 'B' },
  ], { grouped: false });
  try {
    assert.equal(document.querySelector('[data-dk-branch-tree]'), null);
    for (const rowElement of rows(document)) {
      assert.equal(rowElement.hasAttribute('data-dk-branch-depth'), false);
      assert.equal(rowElement.querySelector('[data-dk-branch-toggle]'), null);
    }
  } finally { dispose(); dom.window.close(); }
});

test('父会话归档后，仍可见的子会话回到根级并可正常打开', async () => {
  const { dom, document, sessions, dispose } = setup([
    { id: 'a', title: 'A' },
    { id: 'b', parentId: 'a', title: 'B' },
  ]);
  try {
    const opened = [];
    row(document, 'b').addEventListener('click', () => opened.push('b'));
    row(document, 'a').remove();
    sessions.update([{ id: 'b', parentId: 'a', title: 'B' }]);
    await nextDomUpdate(dom.window);
    assert.deepEqual(order(document), ['b']);
    assert.equal(toggle(document, 'b'), null);
    assert.equal(row(document, 'b').getAttribute('aria-level'), null);
    row(document, 'b').click();
    assert.deepEqual(opened, ['b']);
  } finally { dispose(); dom.window.close(); }
});

test('构建产物通过宿主 sessions 的 Fork 通知在 HoverCard 行上显示分支', async () => {
  const parent = { id: 'parent' }, child = { id: 'child' };
  const sessions = makeSessions([parent]);
  sessions.fork = async opts => {
    sessions.update([child, parent]);
    opts.onCreated?.(child.id);
    return child.id;
  };
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><head></head><body>${sidebarMarkup([parent])}</body></html>`, {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const disposers = [];
  const sessionDisposers = [];
  const attentionDisposers = [];
  try {
    let client;
    const code = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
    runInNewContext(code, {
      window: { __ModuleLoader__: { load(definition) { client = definition.factory(); } } },
      document: dom.window.document,
    });
    const document = dom.window.document;
    const group = document.querySelector('.group-section');
    for (const element of [...group.children]) {
      const card = document.createElement('span');
      element.before(card);
      card.append(element);
    }
    let provideSessions;
    client.apply({
      inject(names, run) {
        // Services may arrive in any order: the session list feeds the Fork
        // tree, the attention strip binds separately from the status feed.
        if (names.includes('sessions')) {
          provideSessions = () => run({ sessions, effect(start) { sessionDisposers.push(start()); } });
        } else {
          run({
            uiSession: { sessionStatus: { getSnapshot: () => new Map(), subscribe: () => () => {} } },
            uiWorkspace: {},
            effect(start) {
              const stop = start();
              if (typeof stop === 'function') attentionDisposers.push(stop);
            },
          });
        }
      },
      effect(start) { disposers.push(start()); },
    });
    assert.ok(document.querySelector('[data-dk-panel-switcher]'), '服务未就绪时标签仍可用');
    assert.equal(typeof provideSessions, 'function', '服务晚于插件加载时也能接入');
    const nativeFork = sessions.fork;
    provideSessions();
    assert.equal(await sessions.fork({ sessionId: parent.id, increaseTitle: true }), child.id);
    group.children[1].insertAdjacentHTML('beforebegin', `<span>${sessionRow(child)}</span>`);
    await nextDomUpdate(dom.window);
    assert.deepEqual(order(document), ['parent', 'child']);
    assert.ok(toggle(document, parent.id));
    assert.equal(row(document, child.id).getAttribute('aria-level'), '2');
    sessionDisposers.pop()(); // retire just the sessions service, not the sidebar plugin
    await nextDomUpdate(dom.window);
    assert.equal(sessions.fork, nativeFork);
    assert.equal(toggle(document, parent.id), null);
    assert.ok(document.querySelector('[data-dk-panel-switcher]'));
  } finally {
    for (const dispose of [...disposers, ...sessionDisposers, ...attentionDisposers]
      .filter(stop => typeof stop === 'function').reverse()) dispose();
    dom.window.close();
  }
});

test('一个分组失去子节点时只恢复该分组，其他分组仍保持分支树', async () => {
  const { dom, document, sessions, dispose } = setup(forkRows);
  try {
    const list = document.getElementById('workspace-list');
    const second = document.createElement('div');
    second.className = 'group-section';
    second.innerHTML = `<div data-row-key="workspace:ws2" role="treeitem">Workspace 2</div>
      ${sessionRow({ id: 'x', title: 'X' })}
      ${sessionRow({ id: 'y', parentId: 'x', title: 'Y' })}`;
    list.append(second);
    sessions.update([...forkRows, { id: 'x', title: 'X' }, { id: 'y', parentId: 'x', title: 'Y' }]);
    await nextDomUpdate(dom.window);
    assert.ok(toggle(document, 'a'));
    assert.ok(toggle(document, 'x'));
    const secondOrder = () => [...second.children]
      .filter(child => child.getAttribute('data-row-key')?.startsWith('session:'))
      .map(child => child.getAttribute('data-row-key').slice('session:'.length));
    assert.deepEqual(secondOrder(), ['x', 'y']);
    row(document, 'y').remove();
    sessions.update([...forkRows, { id: 'x', title: 'X' }]);
    await nextDomUpdate(dom.window);
    assert.equal(toggle(document, 'x'), null);
    assert.equal(row(document, 'x').getAttribute('aria-level'), null);
    assert.ok(toggle(document, 'a'), '另一个分组的分支树不受影响');
    assert.deepEqual(secondOrder(), ['x']);
  } finally { dispose(); dom.window.close(); }
});

// regression (small), #1: rc.5's native Fork reports the child in onCreated,
// before renaming it; its list projection has no parentId. This stand-in
// exposes only those public session operations, not history or private state.
test('原生 Fork 不提供 parentId 时按创建回调关联，重新启用后仍可折叠', async () => {
  const initial = [{ id: 'source', title: 'Plan' }, { id: 'unrelated', title: 'Plan (1)' }];
  const child = { id: 'created', title: 'Renamed' };
  const sessions = makeSessions(initial);
  const { promise, resolve } = Promise.withResolvers();
  const native = function (opts) {
    assert.equal(this, sessions);
    assert.equal(opts.allowMigration, false);
    sessions.update([child, ...initial]);
    opts.onCreated(child.id);
    return promise;
  };
  // In the real ClientSessions service fork is a prototype method.
  Object.setPrototypeOf(sessions, { fork: native });
  const { dom, document, dispose } = setup(initial, { sessions });
  let stop = dispose;
  try {
    let notified;
    const result = sessions.fork({ sessionId: 'source', allowMigration: false, onCreated: id => { notified = id; } });
    document.querySelector('.group-section').insertAdjacentHTML('beforeend', sessionRow(child));
    assert.equal(result, promise, '仍返回原生 promise');
    assert.equal(notified, child.id, '保留调用方的通知');
    await nextDomUpdate(dom.window);
    assert.ok(toggle(document, 'source'), '创建后无需等待改名或出现 parentId');
    toggle(document, 'source').click();
    assert.equal(hidden(document, child.id), true);
    assert.equal(hidden(document, 'unrelated'), false, '相似标题不算分支');
    resolve(child.id);
    assert.equal(await result, child.id);
    dispose();
    assert.equal(sessions.fork, native);
    assert.equal(Object.hasOwn(sessions, 'fork'), false);
    stop = installNavigationFold(document, { sessions });
    assert.ok(toggle(document, 'source'));
    assert.equal(row(document, child.id).getAttribute('aria-level'), '2');
  } finally { stop(); dom.window.close(); }
});

// spec (small), #1: don't absorb a native failure or record after unload.
test('原生 Fork 异常照常交给调用方，停用后的迟到回调不写入关系', async () => {
  const initial = [{ id: 'source' }, { id: 'other' }];
  const sessions = makeSessions(initial);
  const failure = new Error('Fork failed');
  let complete;
  sessions.fork = opts => { complete = opts.onCreated; return Promise.reject(failure); };
  const { dom, document, dispose } = setup(initial, { sessions });
  let stop = dispose;
  try {
    let notified;
    await assert.rejects(sessions.fork({ sessionId: 'source', onCreated: id => { notified = id; } }), e => e === failure);
    assert.equal(toggle(document, 'source'), null);
    // A later consumer may keep the wrapper; disposing must not clobber it.
    const replacement = () => {};
    sessions.fork = replacement;
    dispose();
    assert.equal(sessions.fork, replacement);
    complete('other');
    assert.equal(notified, 'other');
    stop = installNavigationFold(document, { sessions });
    assert.equal(toggle(document, 'source'), null);
  } finally { stop(); dom.window.close(); }
});

// regression (small), #1: rc.5 also uses parentId for subagent ownership.
test('子智能体的父 ID 不表示普通 Fork', () => {
  const { dom, document, dispose } = setup([{ id: 'lead' }, { id: 'worker', parentId: 'lead', origin: 'subagent' }]);
  try { assert.equal(toggle(document, 'lead'), null); }
  finally { dispose(); dom.window.close(); }
});

test('宿主列表新增带历史父 ID 的会话后自动挂到父会话下', async () => {
  const { dom, document, sessions, dispose } = setup([
    { id: 'a', title: 'A' },
    { id: 'b', parentId: 'a', title: 'B' },
  ]);
  try {
    const section = document.querySelector('.group-section');
    section.insertAdjacentHTML('beforeend', sessionRow({ id: 'c', title: 'C' }));
    sessions.update([
      { id: 'a', title: 'A' },
      { id: 'b', parentId: 'a', title: 'B' },
      { id: 'c', parentId: 'b', title: 'C' },
    ]);
    await nextDomUpdate(dom.window);
    assert.deepEqual(order(document), ['a', 'b', 'c']);
    assert.equal(row(document, 'c').getAttribute('aria-level'), '3');
    assert.ok(toggle(document, 'b'));
    assert.equal(toggle(document, 'c'), null);
  } finally { dispose(); dom.window.close(); }
});
