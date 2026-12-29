import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/engine.mjs';
import { trialSwap } from '../src/trial.mjs';

const pins = ['P', '2', '03', 'G'];
const ids = ['VBUS', '串口 A', '串口 B', '0'];
const domain = '3V3';
function fixture() {
  return {
    schema: 1, title: '线束验证',
    left: { name: '主板', ref: 'J1', required: pins, roles: {
      V: { role: 'power-out', domain }, T: { role: 'tx' }, R: { role: 'rx' }, G: { role: 'ground' },
    } },
    right: { name: '子板', ref: 'J2', required: pins, roles: {
      VCC: { role: 'power-in', domain }, T: { role: 'tx' }, R: { role: 'rx' }, G: { role: 'ground' },
    } },
    wires: pins.map((pin, i) => ({ id: ids[i], left: pin, right: pin })),
  };
}
function enet(ref, nets) {
  const pinInfoMap = Object.fromEntries(pins.map((pin, i) => [pin, { number: pin, net: nets[i] }]));
  return JSON.stringify({ version: '2.0.0', components: { target: { props: { Designator: ref }, pinInfoMap } } });
}
const left = enet('J1', ['V', 'T', 'R', 'G']);
const original = enet('J2', ['VCC', 'R', 'T', 'G']);
const revised = enet('J2', ['VCC', 'T', 'R', 'G']);
function powerCrossed() {
  const config = fixture();
  config.wires[0].right = 'G';
  config.wires[3].right = 'P';
  return config;
}

function trial(config, right) {
  return trialSwap(config, left, right, check(config, left, right));
}

test('A03 改版后仅对两条冲突线试换右端，重验所有线，保留原判定和输入', () => {
  const config = fixture();
  const report = { ...check(config, left, revised), source: { mode: 'offline' } };
  const before = structuredClone({ config, report });
  const candidate = trialSwap(config, left, revised, report);
  assert.deepEqual(candidate.ids, ['串口 A', '串口 B']);
  assert.deepEqual(candidate.changes, [
    { id: '串口 A', left: '2', before: '2', after: '03' },
    { id: '串口 B', left: '03', before: '03', after: '2' },
  ]);
  assert.deepEqual(candidate.counts, { total: 4, pass: 4, missing: 0, review: 0, conflict: 0 });
  assert.match(candidate.message, /纸面复核/);
  const crossed = fixture();
  crossed.wires[1].right = '03';
  crossed.wires[2].right = '2';
  const rerun = check(crossed, left, revised);
  assert.deepEqual(candidate.wires, rerun.wires);
  assert.equal(trial(crossed, revised), null);
  assert.deepEqual({ config, report }, before);
  assert.equal(report.status, 'conflict');
  assert.equal(report.counts.conflict, 2);

  // The same proposed wiring fails after restoring the original board.
  assert.deepEqual(check(crossed, left, original).wires.map(w => w.code),
    ['POWER_MATCH', 'TX_TX', 'RX_RX', 'GROUND_MATCH']);
});

test('A02 仅复核电源与地两根线，禁止把正确的 UART 同时反接', () => {
  const config = powerCrossed();
  const candidate = trial(config, original);
  assert.deepEqual(candidate.ids, ['VBUS', '0']);
  assert.deepEqual(candidate.wires.map(w => w.right.pin), pins);
  assert.deepEqual(candidate.wires.map(w => w.code), ['POWER_MATCH', 'UART_MATCH', 'UART_MATCH', 'GROUND_MATCH']);
  assert.equal(trial(fixture(), original), null);
  assert.equal(trial(config, revised), null); // four conflicts
});

test('两处冲突不足以证明互换有效，交换后待确认、供电域不符或仍冲突均无候选', () => {
  const config = powerCrossed();
  for (const supply of [null, '5V']) {
    config.right.roles.VCC.domain = supply;
    assert.equal(check(config, left, original).counts.conflict, 2);
    assert.equal(trial(config, original), null);
  }
  const nc = enet('J2', ['VCC', '', '', 'G']);
  assert.equal(check(fixture(), left, nc).counts.conflict, 2);
  assert.equal(trial(fixture(), nc), null);
});

test('有待确认或未接必接端点时拒绝提出局部互换', () => {
  const config = fixture();
  delete config.right.roles.G;
  const pending = check(config, left, revised);
  assert.deepEqual(pending.counts, { pass: 1, conflict: 2, review: 1, missing: 0, total: 4 });
  assert.equal(trialSwap(config, left, revised, pending), null);
  config.wires.pop();
  assert.equal(check(config, left, revised).counts.missing, 2);
  assert.equal(trial(config, revised), null);
});

test('旧报告、手改结果、错误报告均不能触发试算', () => {
  const config = fixture();
  const old = check(config, left, revised);
  assert.equal(trialSwap(config, left, original, old), null);
  old.wires[1].left.net = 'wrong';
  assert.equal(trialSwap(config, left, revised, old), null);
  assert.equal(trialSwap(config, left, revised, { status: 'error' }), null);
  assert.equal(trialSwap(config, left, revised, null), null);
});
