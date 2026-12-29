import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseJsonStrict } from '../src/enet.mjs';
import { check } from '../src/engine.mjs';
import { makeStarter } from '../src/starter.mjs';
import { trialSwap } from '../src/trial.mjs';
import { createModel } from '../src/workbench/model.mjs';

const readExample = file => readFileSync(new URL('../examples/' + file, import.meta.url), 'utf8');
const left = readExample('netlists/host.enet');
const original = readExample('netlists/sensor-a.enet');
const revised = readExample('netlists/sensor-b.enet');
const fixture = (name = 'straight') => parseJsonStrict(readExample('config/' + name + '.json'));

test('工作台使用真实导出网表，改版、交换右端与恢复直连都和独立检查一致', () => {
  const cfg = fixture();
  const model = createModel(left, revised, cfg);
  assert.deepEqual(model.view().report, check(cfg, left, revised));
  assert.equal(model.view().report.counts.conflict, 2);
  model.connect('2', '3');
  const { config, report } = model.view();
  assert.deepEqual(config.wires, fixture('cross').wires);
  assert.deepEqual(report, check(config, left, revised));
  assert.equal(report.status, 'pass');
  assert.equal(Object.hasOwn(report, 'trial'), false);
  model.samePins();
  assert.deepEqual(model.view().config, cfg);
  assert.equal(model.view().report.counts.conflict, 2);
  assert.throws(() => createModel(left, original, fixture('bad-ref')), { side: 'right', code: 'REF_NOT_FOUND' });
});

test('所有输入和 view 快照独立，命名修改会同步更新每个端点', () => {
  const cfg = fixture();
  const model = createModel(left, original, cfg);
  cfg.wires.length = 0;
  cfg.left.roles.MCU_TX.role = 'unknown';
  const snapshot = model.view();
  snapshot.config.right.required.pop();
  snapshot.report.wires[0].left.role = 'rx';
  snapshot.report.right.pins.length = 0;
  assert.deepEqual(model.view().config, fixture());
  assert.deepEqual(model.view().report, check(fixture(), left, original));
  model.setName('left', '控制板 A');
  const { config, report } = model.view();
  assert.equal(config.left.name, '控制板 A');
  assert.equal(report.left.name, config.left.name);
  assert.equal(report.wires.every(w => w.left.board === config.left.name), true);
  assert.equal(report.left.pins.every(p => p.board === config.left.name), true);
});

test('角色与电源域按当前网络更新，清空域和未确认角色都不得沿用旧通过结果', () => {
  const model = createModel(left, original, fixture('unknown'));
  assert.equal(model.view().report.status, 'review');
  model.setRole('right', 'SENSOR_RX', 'rx');
  assert.equal(model.view().report.status, 'pass');
  model.setRole('right', 'VCC', 'power-in', '5V');
  assert.equal(model.view().report.wires[0].code, 'POWER_DOMAIN_MISMATCH');
  model.setRole('right', 'VCC', 'power-in', '');
  assert.equal(model.view().report.wires[0].code, 'POWER_DOMAIN_UNKNOWN');
  model.setRole('right', 'VCC', 'power-in', model.view().config.left.roles['+3V3'].domain);
  assert.equal(model.view().report.status, 'pass');
  model.setRole('right', 'VCC', 'ground');
  assert.deepEqual(model.view().config.right.roles.VCC, { role: 'ground' });
  assert.equal(model.view().report.wires[0].code, 'POWER_GROUND');
  model.setRole('right', 'VCC', 'unknown');
  model.samePins();
  assert.equal(model.view().report.wires[0].code, 'ROLE_UNKNOWN');
});

test('新增线路不抢占已用的右针，空闲目标可改接，线号冲突时唯一命名', () => {
  const cfg = fixture();
  cfg.wires[0].id = '2';
  cfg.wires[1].id = 'second';
  cfg.wires[2].id = '2-2';
  const model = createModel(left, original, cfg);
  model.connect('2', null);
  const before = model.view();
  assert.throws(() => model.connect('2', '1'), error =>
    error.code === 'REUSED_PIN' && error.side === 'right' && error.message.includes('先移除'));
  assert.deepEqual(model.view(), before);
  model.connect('1', '2');
  model.connect('2', '1');
  const wires = model.view().config.wires;
  assert.equal(wires.find(w => w.left === '1').id, '2');
  assert.deepEqual(wires.find(w => w.left === '2'), { id: '2-3', left: '2', right: '1' });
  model.samePins();
  assert.equal(model.view().report.status, 'pass');
  assert.equal(model.view().config.wires[1].id, '2-3');
});

test('无有效线且无必接针时进入可恢复的空状态，不展示旧报告', () => {
  const model = createModel(left, original, fixture());
  model.disconnectAll();
  assert.equal(model.view().report.counts.missing, 8);
  for (const side of ['left', 'right']) {
    for (const pin of model.view().config[side].required) model.setRequired(side, pin, false);
  }
  const empty = model.view();
  assert.equal(empty.report.status, 'error');
  assert.equal(empty.report.error.code, 'EMPTY_CHECK');
  for (const key of ['left', 'right', 'wires', 'counts', 'trial', 'missing']) {
    assert.equal(Object.hasOwn(empty.report, key), false);
  }
  assert.throws(() => model.setName('right', ' '), { code: 'INVALID_IDENTIFIER' });
  assert.deepEqual(model.view(), empty);
  model.setRole('left', 'MCU_RX', 'unknown');
  model.connect('3', '3');
  assert.equal(model.view().report.status, 'review');
  model.disconnectAll();
  model.setRequired('right', '4', true);
  model.setRequired('right', '4', true);
  assert.deepEqual(model.view().config.right.required, ['4']);
  assert.equal(model.view().report.counts.missing, 1);
  model.samePins();
  model.setRole('left', 'MCU_RX', 'rx');
  assert.equal(model.view().report.status, 'pass');
});

test('错误侧别、针号、网络、布尔值与非法角色均不会修改已提交配置', () => {
  const model = createModel(left, original, fixture());
  const before = model.view();
  for (const op of [
    () => model.setName('left', '\u0000'),
    () => model.setRole('left', 'SENSOR_RX', 'tx'),
    () => model.setRole('left', 'MCU_TX', 'guess'),
    () => model.setRole('right', 'VCC', 'power-in', ' V'),
    () => model.setRole('left', 'MCU_TX', 'tx', 'V'),
    () => model.setRequired('left', '1', 'true'),
    () => model.setRequired('left', '99', true),
    () => model.setRequired('__proto__', '1', true),
    () => model.connect('2', ''),
    () => model.connect('2', '03'),
    () => model.connect(2, '3'),
    () => model.connect('99', null),
    () => model.setName('other', 'board'),
  ]) {
    assert.throws(op);
    assert.deepEqual(model.view(), before);
  }
});

test('非数字针号、同名网络多针、特殊属性名均可编辑，空网拒绝角色标注', () => {
  function native(pins) {
    const pinInfoMap = Object.fromEntries(pins.map(pin => [pin, { number: pin, net: pin === 'NC' ? '' : '__proto__' }]));
    return JSON.stringify({ version: '2.0.0', components: { x: { props: { Designator: 'CN' }, pinInfoMap } } });
  }
  const a = native(['A', 'B', '02', 'c', 'NC']);
  const b = native(['B', 'A', '2', 'C']);
  const model = createModel(a, b, makeStarter(a, b, 'CN', 'CN'));
  model.setRole('left', '__proto__', 'tx');
  model.setRole('right', '__proto__', 'rx');
  assert.throws(() => model.setRole('left', '', 'ground'), { code: 'NET_NOT_FOUND' });
  model.samePins();
  const { config, report } = model.view();
  assert.deepEqual(config.wires.map(w => w.id), ['A', 'B']);
  assert.equal(report.counts.pass, 2);
  assert.equal(report.counts.missing, 5);
  assert.equal(report.left.pins.filter(p => p.role === 'tx').length, 4);
  assert.equal(report.left.pins.find(p => p.pin === 'NC').role, 'unknown');
});

test('试算接受 JSON 字段重排，拒绝嵌套类型、字段数及数组顺序被修改的报告', () => {
  const cfg = fixture();
  const report = createModel(left, revised, cfg).view().report;
  report.counts = Object.fromEntries(Object.entries(report.counts).reverse());
  assert.ok(trialSwap(cfg, left, revised, report));
  for (const mutate of [
    item => { item.counts.total = '4'; },
    item => { item.left.pins.reverse(); },
    item => { item.wires[1].left.pretend = true; },
    item => { delete item.wires[2].reason; },
    item => { item.wires[1].left = null; },
    item => { item.missing.length = 2; },
  ]) {
    const changed = structuredClone(report);
    mutate(changed);
    assert.equal(trialSwap(cfg, left, revised, changed), null);
  }
});
