import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { installNavigationFold } from '../src/navigation-fold.js';

// small/regression: rc.5 ProjectRowItem and SessionNodeItem render a HoverCard
// anchor (one span, optionally followed inside by a copy-status span). JSDOM
// substitutes for the browser; the session snapshot contains only synthetic IDs.
const row = (key, attrs = '') => `<div role="treeitem" data-row-key="${key}" ${attrs}>${key}</div>`;
const card = (anchor, status = false) => `<span>${anchor}${status ? '<span role="status">Copied</span>' : ''}</span>`;
const overflow = key => `<button data-row-key="overflow:${key}">More</button>`;
function setup(t, groups) {
  const dom = new JSDOM(`<aside><button data-sidebar-toggle></button><nav aria-label="Navigation"></nav><div>
    <div data-slot="sidebar.workspaces"><div><div><span>Workspaces</span><div>
    <input type="text"><button aria-expanded="false" aria-label="Search"></button></div></div>
    <div><div role="tree">${groups}</div></div></div></div></div></aside>`, { url: 'https://example.invalid' });
  t.after(() => dom.window.close());
  const document = dom.window.document;
  const byId = { parent: {}, child: { parentId: 'parent' }, outside: { parentId: 'parent' } };
  return { document, install() {
    const dispose = installNavigationFold(document, { sessions: { list: { getSnapshot: () => ({ byId }) } } });
    t.after(dispose);
    return dispose;
  } };
}

for (const [name, header, parent, child] of [
  ['HoverCard', card(row('workspace:w'), true), card(row('session:parent')), card(row('session:child', 'aria-level="7"'), true)],
  ['旧直系行', row('workspace:w'), row('session:parent'), row('session:child', 'aria-level="7"')],
  ['直系标题与 HoverCard 会话', row('workspace:w'), card(row('session:parent')), card(row('session:child', 'aria-level="7"'), true)],
]) {
  test(`${name}：Fork 只重排本组会话，收起和停用以完整原生行为单位`, t => {
    const nestedGroup = `<div role="group"><div>${card(row('workspace:n'))}${card(row('session:outside'))}</div></div>`;
    const { document, install } = setup(t, `<div id="w">${header}${nestedGroup}${child}${parent}${overflow('w')}</div>`);
    const group = document.getElementById('w');
    const [heading, nested, childUnit, parentUnit, more] = group.children;
    const realChild = group.querySelector('[data-row-key="session:child"]');
    const realParent = group.querySelector('[data-row-key="session:parent"]');
    const status = childUnit.querySelector('[role=status]');
    const dispose = install();
    const assertOrder = expected => assert.ok(group.children.length === expected.length &&
      expected.every((node, i) => group.children[i] === node), '只移动本组完整会话单元，其他节点不动');
    assertOrder([heading, nested, childUnit, parentUnit, more]);
    const style = node => document.defaultView.getComputedStyle(node);
    assert.equal(style(group).display, 'flex');
    assert.equal(style(group).flexDirection, 'column');
    const rank = node => Number(style(node).order === 'var(--dk-branch-order)'
      ? style(node).getPropertyValue('--dk-branch-order') : style(node).order);
    assert.deepEqual([...group.children].sort((a, b) => rank(a) - rank(b)).map(node => [...group.children].indexOf(node)),
      [0, 1, 3, 2, 4], '只改变完整会话单元的显示顺序');
    assert.equal(realChild.getAttribute('aria-level'), '2');
    const css = document.defaultView.getComputedStyle(realChild);
    assert.equal(realChild.style.getPropertyValue('--dk-branch-depth'), '1');
    assert.match(css.paddingInlineStart, /--dk-branch-depth|calc\(/, '缩进规则命中真实行');
    const toggle = realParent.querySelector(':scope > button[data-dk-branch-toggle]');
    assert.ok(toggle, '分支按钮属于原生会话行');
    toggle.click();
    assert.equal(document.defaultView.getComputedStyle(childUnit).display, 'none', '包装和状态提示一起收起');
    assert.equal(nested.querySelector('[data-dk-branch-row]'), null, '跨工作区的父记录不产生分支');
    dispose();
    assertOrder([heading, nested, childUnit, parentUnit, more]);
    assert.equal(realChild.getAttribute('aria-level'), '7');
    assert.equal(realChild.style.getPropertyValue('--dk-branch-depth'), '');
    assert.equal(childUnit.querySelector('[role=status]'), status);
    assert.equal(group.querySelector('[data-dk-branch-row], [data-dk-branch-toggle]'), null);
  });
}

test('HoverCard 更换 anchor 后仍还原同一包装的位置和新行的原生属性', async t => {
  const { document, install } = setup(t, `<div id="w">${card(row('workspace:w'))}${card(row('session:child'))}${card(row('session:parent'))}</div>`);
  const group = document.getElementById('w');
  const childUnit = group.children[1];
  const dispose = install();
  childUnit.innerHTML = row('session:child', 'aria-level="6"');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(childUnit.firstElementChild.getAttribute('aria-level'), '2');
  dispose();
  assert.equal(childUnit.firstElementChild.getAttribute('aria-level'), '6');
  assert.equal(group.children[1] === childUnit, true);
});

test('不猜测未知包装、重复身份或被控件隔开的会话；保留原生 ARIA 和顺序', t => {
  const header = row('workspace:w');
  const c = row('session:child', 'aria-level="7"');
  const p = row('session:parent');
  const variants = [
    header + card(card(c)) + p,
    header + card(c + '<button>extra</button>') + p,
    header + card(c + row('session:other')) + p,
    header + c + p + card(row('workspace:second')),
    header + c + p + card(c),
    header + c + overflow('w') + p,
    header + c + '<div role="group"></div>' + p,
    `<span><div role="group"><div>${header}${c}${p}</div></div></span>`, // not a native group boundary
    header + row('session:outside', 'aria-level="5"'), // valid, but no local relationship
  ];
  const { document, install } = setup(t, variants.map(body => `<div>${body}</div>`).join(''));
  const sections = [...document.querySelector('[role=tree]').children];
  const before = sections.map(section => section.outerHTML);
  const dispose = install();
  const assertUnchanged = () => sections.forEach((section, i) =>
    assert.ok(section.outerHTML === before[i], `结构 ${i + 1} 必须保持不变`));
  assertUnchanged();
  dispose();
  assertUnchanged();
});
