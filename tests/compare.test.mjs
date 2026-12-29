import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from '../src/engine.mjs';
import { compareRight } from '../src/compare.mjs';

const read = name => readFileSync(new URL('../examples/' + name, import.meta.url), 'utf8');
const fixture = (name = 'straight') => JSON.parse(read('config/' + name + '.json'));
const left = read('netlists/host.enet');
const a = read('netlists/sensor-a.enet');
const b = read('netlists/sensor-b.enet');
const restored = read('netlists/sensor-restored.enet');

function withPins(text, ref, change) {
  const data = JSON.parse(text);
  const target = Object.values(data.components).find(c => c.props.Designator === ref);
  change(target.pinInfoMap);
  return JSON.stringify(data);
}
const revision = change => withPins(a, 'J2', change);

test('A01 → A03 保留两份完整复检，只有第 2、3 线的网络和判定变化', () => {
  const config = fixture();
  const result = compareRight(config, left, a, b);
  assert.deepEqual(result.before, check(config, left, a));
  assert.deepEqual(result.current, check(config, left, b));
  assert.equal(result.before.status, 'pass');
  assert.equal(result.current.status, 'conflict');
  assert.deepEqual(result.lines, result.current.wires.map((wire, index) => ({
    id: wire.id, before: result.before.wires[index], current: wire,
    netChanged: index === 1 || index === 2, verdictChanged: index === 1 || index === 2,
  })));
  assert.deepEqual(result.pins, result.current.right.pins.map((p, index) => ({
    pin: p.pin, before: result.before.right.pins[index], current: p, changed: index === 1 || index === 2,
  })));
  assert.deepEqual(result.lines.map(line => line.current.code), ['POWER_MATCH', 'TX_TX', 'RX_RX', 'GROUND_MATCH']);
  assert.deepEqual(config, fixture());
});

test('A03 → A01 和 A03 → A04 都解除两处冲突，A01 → A04 接口没有变化', () => {
  for (const text of [a, restored]) {
    const { before, current, lines } = compareRight(fixture(), left, b, text);
    assert.equal(before.counts.conflict, 2);
    assert.equal(current.counts.pass, 4);
    assert.deepEqual(lines.filter(l => l.verdictChanged).map(l => l.id), ['2', '3']);
  }
  const same = compareRight(fixture(), left, a, restored);
  assert.ok(same.pins.every(p => !p.changed));
  assert.ok(same.lines.every(l => !l.netChanged && !l.verdictChanged));
});

test('固定交叉线序按线号对齐，右针表按实际针号对齐，保留线束原顺序', () => {
  const config = fixture('cross');
  config.wires.reverse();
  config.wires[1].id = '__proto__';
  config.wires[2].id = 'constructor';
  const { before, current, lines, pins } = compareRight(config, left, a, b);
  assert.equal(before.status, 'conflict');
  assert.equal(current.status, 'pass');
  assert.deepEqual(lines.map(l => l.id), ['4', '__proto__', 'constructor', '1']);
  assert.deepEqual(lines.filter(l => l.netChanged).map(l => [l.before.right.pin, l.before.code, l.current.code]), [
    ['2', 'RX_RX', 'UART_MATCH'], ['3', 'TX_TX', 'UART_MATCH'],
  ]);
  assert.deepEqual(pins.filter(p => p.changed).map(p => p.pin), ['2', '3']);
});

test('同一针换网不一定改变判定，新网没有声明时不得复用旧角色', () => {
  const config = fixture();
  const renamed = revision(p => { p['2'].net = 'RX_NEW'; });
  const unknown = compareRight(config, left, a, renamed);
  assert.equal(unknown.lines[1].netChanged, true);
  assert.equal(unknown.lines[1].verdictChanged, true);
  assert.equal(unknown.lines[1].current.code, 'ROLE_UNKNOWN');
  assert.equal(unknown.current.status, 'review');
  config.right.roles.RX_NEW = { role: 'rx' };
  const known = compareRight(config, left, a, renamed);
  assert.equal(known.lines[1].netChanged, true);
  assert.equal(known.lines[1].verdictChanged, false);
  assert.equal(known.pins[1].changed, true);
  assert.equal(known.current.status, 'pass');
});

test('冲突类型变化也属于判定变化，未接网和方向冲突不能等同', () => {
  const nc = revision(p => { p['2'].net = ''; });
  const { lines } = compareRight(fixture(), left, nc, b);
  assert.equal(lines[1].before.status, lines[1].current.status);
  assert.equal(lines[1].before.code, 'NO_NET');
  assert.equal(lines[1].current.code, 'TX_TX');
  assert.equal(lines[1].verdictChanged, true);
});

test('另一根线改网引发共网多驱动时，本线网名不变也要报告判定变化', () => {
  const config = fixture();
  config.left.roles.MCU_RX.role = 'tx';
  config.right.roles.SENSOR_TX.role = 'rx';
  const shared = revision(p => { p['3'].net = p['2'].net; });
  const { lines, pins } = compareRight(config, left, a, shared);
  assert.equal(lines[1].before.code, 'UART_MATCH');
  assert.equal(lines[1].current.code, 'UART_MULTI_DRIVER');
  assert.equal(lines[1].netChanged, false);
  assert.equal(lines[1].verdictChanged, true);
  assert.equal(pins[1].changed, false);
});

test('未接可选针新增、删除和改网单独列出，先按当前顺序再列已删除的针', () => {
  const previous = revision(p => {
    p['01'] = { number: '01', net: '' };
    p.constructor = { number: 'constructor', net: 'GND' };
    p.toString = { number: 'toString', net: 'GND' };
  });
  const next = revision(p => {
    p.constructor = { number: 'constructor', net: 'VCC' };
    p.AUX = { number: 'AUX', net: null };
    Object.defineProperty(p, '__proto__', { value: { number: '__proto__', net: 'GND' }, enumerable: true });
  });
  const { lines, pins } = compareRight(fixture(), left, previous, next);
  assert.ok(lines.every(l => !l.netChanged && !l.verdictChanged));
  const changed = pins.filter(p => p.changed);
  assert.deepEqual(changed.map(p => [p.pin, p.before?.net ?? null, p.current?.net ?? null]), [
    ['constructor', 'GND', 'VCC'], ['AUX', null, ''], ['__proto__', null, 'GND'],
    ['01', '', null], ['toString', 'GND', null],
  ]);
  assert.equal(changed[1].before, null);
  assert.equal(changed[3].current, null);
});

test('无连线时继续比较未接必接针，两份报告各自保留漏接记录', () => {
  const config = fixture();
  config.wires = [];
  const { before, current, lines, pins } = compareRight(config, left, a, b);
  assert.deepEqual(lines, []);
  assert.equal(before.missing.length, 8);
  assert.equal(current.missing.length, 8);
  assert.deepEqual(pins.filter(p => p.changed).map(p => p.pin), ['2', '3']);
});

test('任一版无效时停止对照，保留原始错误码、涉及侧和首次失败阶段', () => {
  const missing = revision(p => { delete p['2']; });
  const config = fixture();
  for (const [text, code] of [['{', 'INVALID_JSON'], [left, 'REF_NOT_FOUND'], [missing, 'PIN_NOT_FOUND']]) {
    assert.throws(() => compareRight(config, left, text, b), { code, phase: 'before', side: 'right' });
    assert.throws(() => compareRight(config, left, a, text), { code, phase: 'current', side: 'right' });
  }
  assert.throws(() => compareRight(config, a, a, b), { code: 'REF_NOT_FOUND', phase: 'before', side: 'left' });
  config.wires.push({ ...config.wires[0] });
  assert.throws(() => compareRight(config, left, a, b), { code: 'DUPLICATE_WIRE', phase: 'before', side: 'config' });
});
