import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { installNavigationFold } from '../src/navigation-fold.js';

function rail(t) {
  const { window } = new JSDOM(`<div id="root"><button data-sidebar-toggle></button>
    <div><div id="port"><nav aria-label="Panels"><button></button><button></button></nav>
    <div><div data-slot="sidebar.workspaces"></div></div></div></div>
    <div><div><div data-slot="sidebar.footer.action" style="display:contents">
    ${['bot','power','reload','quota'].map(id => `<div data-slot-item data-plugin="${id}" style="display:contents"><button>${id}</button></div>`).join('')}
    </div></div><div><div data-slot="sidebar.settings"></div></div></div></div>`, {url:'https://example.test'});
  const doc = window.document;
  const port = doc.querySelector('#port');
  let slots = 4;
  Object.defineProperty(doc.querySelector('#root'), 'clientWidth', {value:56});
  Object.defineProperty(port, 'clientHeight', {get: () => 189 + slots * 40});
  const seat = id => doc.querySelector(`[data-plugin="${id}"]`);
  const arrow = () => doc.querySelector('[data-dk-chevron]');
  const pins = () => [...doc.querySelectorAll('[data-dk-seat=pin]')].sort((a,b) =>
    a.style.getPropertyValue('--dk-order') - b.style.getPropertyValue('--dk-order')).map(el => el.dataset.plugin);
  const fire = (el,type,x=0,y=0) => el.dispatchEvent(new window.PointerEvent(type, {bubbles:true,clientX:x,clientY:y,pointerId:1}));
  const start = (from,to,x=20,y=20) => {
    doc.elementFromPoint = () => typeof to === 'string' ? seat(to) : to();
    fire(seat(from).firstElementChild,'pointerdown');
    // Pressing a shortcut blurs the previously focused disclosure button.
    arrow().dispatchEvent(new window.FocusEvent('blur'));
    fire(doc,'pointermove',x,y);
  };
  const end = () => fire(doc,'pointerup');
  const resize = async n => { slots=n; window.dispatchEvent(new window.Event('resize')); await Promise.resolve(); };
  const dispose = installNavigationFold(doc);
  t.after(() => { dispose(); window.close(); });
  return {window,doc,port,seat,arrow,pins,start,end,resize,dispose};
}

test('折叠栏随高度临时收纳、还原，不写入偏好；展开后释放原生插槽', async t => {
  const {window,doc,port,pins,resize,arrow} = rail(t);
  assert.deepEqual(pins(), ['bot','power']);
  await resize(2);
  assert.deepEqual(pins(), ['bot']);
  await resize(0);
  assert.deepEqual(pins(), []);
  arrow().click();
  assert.equal(doc.querySelectorAll('[data-dk-seat=out]').length,4);
  await resize(4);
  assert.deepEqual(pins(), ['bot','power']);
  assert.equal(window.localStorage.length,0);
  port.setAttribute('data-sidebar-scrollport','');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(doc.querySelector('[data-dk-seat],[data-dk-chevron],[data-dk-tray],[data-dk-rail-scroll]'),null);
});

test('拖动自动展开，中心交换，边缘排序，重装还原；普通点击不替换', t => {
  const {doc,seat,arrow,pins,start,end,dispose} = rail(t);
  let clicks = 0;
  seat('bot').firstElementChild.onclick = () => clicks++;
  seat('bot').firstElementChild.click();
  assert.equal(clicks,1);
  start('power','reload');
  assert.equal(arrow().getAttribute('aria-expanded'),'true');
  assert.equal(seat('reload').dataset.dkHit,'swap');
  end();
  assert.deepEqual(pins(),['bot','reload']);
  start('reload','bot',20,3); end();
  assert.deepEqual(pins(),['reload','bot']);
  dispose();
  const stop = installNavigationFold(doc);
  assert.deepEqual(pins(),['reload','bot']);
  stop();
  assert.equal(seat('reload').style.display,'contents');
});

test('满栏插入挤出末项，变高恢复，全部固定隐藏箭头，仍能拖出', async t => {
  const {doc,arrow,pins,start,end,resize} = rail(t);
  await resize(3);
  arrow().click();
  start('reload','power',20,38); end();
  assert.deepEqual(pins(),['bot','reload']);
  await resize(4);
  assert.deepEqual(pins(),['bot','reload','power']);
  start('quota','power',20,38); end();
  assert.equal(arrow().hidden,true);
  start('bot',()=>doc.querySelector('[data-dk-drop=out]')); end();
  assert.deepEqual(pins(),['reload','power','quota']);
  assert.equal(arrow().hidden,false);
});

test('取消、停用和插槽身份冲突不遗留拖动状态', async t => {
  const {window,doc,seat,start,pins,dispose} = rail(t);
  start('power','bot');
  doc.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape'}));
  assert.deepEqual(pins(),['bot','power']);
  start('power','bot');
  seat('quota').parentNode.append(seat('quota').cloneNode(true));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(doc.querySelector('[data-dk-ghost],[data-dk-seat],[data-dk-hit],[data-dk-chevron]'),null);
  dispose();
  assert.equal(window.localStorage.length,0);
});
