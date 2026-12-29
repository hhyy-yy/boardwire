import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareRight } from '../src/compare.mjs';
import { sampleFiles } from '../src/samples.mjs';
import { renderComparison } from '../src/workbench/compare-view.mjs';

const names = { leftName: '左侧.enet', beforeName: '上一版.enet', currentName: '这一版.enet' };
const read = path => readFileSync(path, 'utf8');

// Ignore formatting, icons, element names and visual ordering of sections.
function facts(html, ...expected) {
  const text = html.replace(/<[^>]*>/g, '').replace(/\s+/g, '');
  for (const value of expected) {
    assert.ok(text.includes(value.replace(/\s+/g, '')), '对照缺少「' + value + '」');
  }
  return text;
}

function enet(ref, pins) {
  const pinInfoMap = Object.fromEntries(Object.entries(pins).map(([number, net]) => [number, { number, net }]));
  return JSON.stringify({ version: '2.0.0', components: { c: { props: { Designator: ref }, pinInfoMap } } });
}

function fixture() {
  const cfg = {
    schema: 1, title: '对照',
    left: { name: '主板', ref: 'J1', required: ['1'], roles: { T1: { role: 'tx' }, T2: { role: 'tx' } } },
    right: { name: '小板', ref: 'J2', required: ['1'], roles: { R1: { role: 'rx' }, R2: { role: 'rx' } } },
    wires: [{ id: '线甲', left: '1', right: '1' }],
  };
  function compare(oldPins, newPins, leftPins = { 1: 'T1' }) {
    return compareRight(cfg, enet(cfg.left.ref, leftPins), enet(cfg.right.ref, oldPins), enet(cfg.right.ref, newPins));
  }
  return { cfg, compare };
}

test('真实 A01 至 A03 对照列明变更后的两个方向冲突，反向对照不污染原报告', () => {
  const a = sampleFiles('A01'), b = sampleFiles('A03');
  const cfg = JSON.parse(read(a.config)), left = read(a.left);
  const diff = compareRight(cfg, left, read(a.right), read(b.right));
  const original = structuredClone(diff);
  const html = renderComparison(diff, names);
  assert.deepEqual(diff, original);
  facts(html, ...Object.values(names), '对照版', '当前版', 'J1.2', 'J2.2', 'J1.3', 'J2.3',
    'SENSOR_RX', 'SENSOR_TX', 'TX 接 TX', 'RX 接 RX', '2 条线换网', '2 条线判定变化',
    '对照版上一版.enet通过', '当前版这一版.enet冲突');
  const reverse = compareRight(cfg, left, read(b.right), read(a.right));
  const reverseHtml = renderComparison(reverse, names);
  facts(reverseHtml, '对照版上一版.enet冲突', '当前版这一版.enet通过');
  assert.equal(reverse.current.status, 'pass');
  assert.deepEqual(diff, original);
});

test('文件名、网名和线号中的标签、引号与符号只能作为文字显示', () => {
  const { cfg, compare } = fixture();
  const marker = tag => tag + '<x-note data-v="a&b">\'记录\'</x-note>';
  const meta = { leftName: marker('左'), beforeName: marker('前'), currentName: marker('今') };
  cfg.wires[0].id = marker('线');
  const diff = compare({ 1: marker('旧网') }, { 1: marker('新网') });
  const html = renderComparison(diff, meta);
  assert.doesNotMatch(html, /<\/?x-note\b|data-v="a&b"/i);
  for (const label of ['左', '前', '今', '线', '旧网', '新网']) {
    assert.ok(html.includes(label + '&lt;x-note data-v=&quot;a&amp;b&quot;&gt;&#39;记录&#39;&lt;/x-note&gt;'),
      label + ' 应完整转义并保留文字');
  }
});

test('同角色改名仍可匹配，未声明的新网名显示待确认', () => {
  const { compare } = fixture();
  const known = compare({ 1: 'R1' }, { 1: 'R2' });
  assert.ok(known.lines[0].netChanged && !known.lines[0].verdictChanged);
  facts(renderComparison(known, names), 'R1', 'R2', '换网', '判定不变', '当前版这一版.enet通过');
  const unknown = compare({ 1: 'R1' }, { 1: 'RX_NEW' });
  assert.equal(unknown.current.status, 'review');
  facts(renderComparison(unknown, names), 'R1', 'RX_NEW', '当前版这一版.enet待确认', 'J2.1');
});

test('共享接收网络改变了未换网连线的判定，两条线都要说明原因', () => {
  const { cfg, compare } = fixture();
  cfg.wires.push({ id: '线乙', left: '2', right: '2' });
  const diff = compare({ 1: 'R1', 2: 'R2' }, { 1: 'R1', 2: 'R1' }, { 1: 'T1', 2: 'T2' });
  assert.deepEqual(diff.lines.map(line => [line.netChanged, line.verdictChanged]), [[false, true], [true, true]]);
  const text = facts(renderComparison(diff, names), '线甲', '线乙', '当前版这一版.enet待确认', 'UART 发送网络', '1 条线换网', '2 条线判定变化');
  assert.ok(text.split('UART发送网络').length >= 3, '两条受影响的线均需展示多驱动依据');
});

test('未接线的可选针保留新增、删除和网名变化，不虚构连线', () => {
  const { compare } = fixture();
  const diff = compare({ 1: 'R1', 2: '旧二', 3: '旧三' }, { 1: 'R1', 3: '新三', 4: '新四' });
  assert.equal(diff.lines.length, 1);
  assert.ok(!diff.lines[0].netChanged && !diff.lines[0].verdictChanged);
  facts(renderComparison(diff, names), '未接线', '新增', '删除', 'J2.2', 'J2.3', 'J2.4', '旧二', '旧三', '新三', '新四',
    '0 条线换网', '0 条线判定变化', '当前版这一版.enet通过');
});

test('两版都漏接时，即使零条线发生变化也须保留两端必接问题', () => {
  const { cfg, compare } = fixture();
  cfg.wires = [];
  const diff = compare({ 1: 'R1' }, { 1: 'R1' });
  const text = facts(renderComparison(diff, names), '必接端点', '漏接', 'J1.1', 'J2.1',
    '对照版上一版.enet冲突', '当前版这一版.enet冲突', '漏接端点 2');
  assert.doesNotMatch(text, /全部通过|均通过|均匹配|全部匹配/);
});

test('同号针仍存在但原理图改为空网时应显示冲突，不能把它当作删除针脚', () => {
  const { compare } = fixture();
  const diff = compare({ 1: 'R1' }, { 1: null });
  assert.equal(diff.current.wires[0].code, 'NO_NET');
  const text = facts(renderComparison(diff, names), 'J2.1', 'R1', '无网络', '当前版这一版.enet冲突');
  assert.doesNotMatch(text, /无此针脚|删除/);
});

test('任一版本读取失败都不允许把另一次成功当成本次对照', () => {
  const { compare } = fixture();
  const valid = compare({ 1: 'R1' }, { 1: 'R1' });
  for (const phase of ['before', 'current']) {
    const pins = { 1: 'R1' }, absent = { 2: 'R2' };
    assert.throws(() => phase === 'before' ? compare(absent, pins) : compare(pins, absent),
      { code: 'PIN_NOT_FOUND', side: 'right', phase });
    const incomplete = { ...valid, [phase]: { status: 'error', error: { code: 'PIN_NOT_FOUND' } } };
    const text = facts(renderComparison(incomplete, names), '无法对照');
    assert.doesNotMatch(text, /通过|匹配|J1\.1|J2\.1/);
  }
});
