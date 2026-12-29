import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, judgeWires } from '../src/engine.mjs';
import { makeStarter } from '../src/starter.mjs';
import { trialSwap } from '../src/trial.mjs';

function enet(nets) {
  const pinInfoMap = Object.fromEntries(nets.map((net, i) => [i + 1, { number: String(i + 1), net }]));
  return JSON.stringify({ version: '2.0.0', components: { x: { props: { Designator: 'J' }, pinInfoMap } } });
}

function pair(leftNets, rightNets, a = 'tx', b = 'rx') {
  const left = enet(leftNets), right = enet(rightNets);
  const config = makeStarter(left, right, 'J', 'J', { samePins: true });
  for (const [side, role] of [['left', a], ['right', b]]) {
    for (const item of Object.values(config[side].roles)) {
      item.role = role;
      if (role.startsWith('power-')) item.domain = 'V33';
    }
  }
  return { left, right, config, run: () => check(config, left, right) };
}

const codes = r => r.wires.map(w => w.code);
const uart = 'UART_MULTI_DRIVER';
const power = 'POWER_MULTI_SOURCE';

test('同网多接收针汇入两个独立发送网络，左右互换后均提示复核', () => {
  for (const p of [
    pair(['T1', 'T2'], ['R', 'R']),
    pair(['R', 'R'], ['T1', 'T2'], 'rx', 'tx'),
  ]) {
    const r = p.run();
    assert.deepEqual(codes(r), [uart, uart]);
    assert.deepEqual(r.counts, { pass: 0, review: 2, conflict: 0, missing: 0, total: 2 });
    assert.equal(r.status, 'review');
    assert.match(r.wires[0].reason, /T1.*T2/);
    const forged = r.wires.map(w => ({ ...w, status: 'pass', code: 'UART_MATCH' }));
    assert.deepEqual(judgeWires(forged).map(w => w.code), [uart, uart]);
    assert.equal(forged[0].status, 'pass');
  }
});

test('沿跨针连接追到整个组，独立信号不受影响，线号和原顺序不变', () => {
  const p = pair(['R', 'R', 'S', 'Q'], ['T1', 'T2', 'T2', 'T3'], 'rx', 'tx');
  p.config.wires.reverse();
  const r = p.run();
  assert.deepEqual(codes(r), ['UART_MATCH', uart, uart, uart]);
  assert.deepEqual(r.wires.map(w => w.id), ['4', '3', '2', '1']);
  assert.equal(r.counts.pass, 1);
  assert.equal(r.counts.review, 3);
});

test('两板即使同名也分开识别，单输出扇出、同网并线和共地不误报', () => {
  for (const p of [
    pair(['A', 'B', 'C'], ['B', 'A', 'C']),
    pair(['T', 'T', 'T'], ['R1', 'R2', 'R2']),
    pair(['__proto__', '__proto__'], ['R', 'R']),
    pair(['V', 'V'], ['A', 'B'], 'power-out', 'power-in'),
    pair(['GND', 'GND'], ['G1', 'G2'], 'ground', 'ground'),
  ]) {
    p.config.left.name = p.config.right.name = '同名板';
    assert.equal(p.run().status, 'pass');
  }
});

test('同域多供电输出待确认，保留域缺失、域不符、角色未知及空网的原判定', () => {
  const p = pair(['V', 'V', 'V', 'V', 'V', 'V'], ['A', 'B', 'C', 'D', 'E', ''], 'power-in', 'power-out');
  p.config.right.roles.C.domain = 'V5';
  delete p.config.right.roles.D.domain;
  delete p.config.right.roles.E;
  const r = p.run();
  assert.deepEqual(codes(r), [power, power, 'POWER_DOMAIN_MISMATCH', 'POWER_DOMAIN_UNKNOWN', 'ROLE_UNKNOWN', 'NO_NET']);
  assert.deepEqual(r.counts, { pass: 0, review: 4, conflict: 2, missing: 0, total: 6 });
  assert.equal(r.status, 'conflict');
  assert.match(r.wires[0].reason, /2 个不同的供电输出网络/);
  const separate = pair(['A', 'B'], ['V', 'V'], 'power-out', 'power-in');
  delete separate.config.left.roles.B.domain;
  assert.deepEqual(codes(separate.run()), ['POWER_MATCH', 'POWER_DOMAIN_UNKNOWN']);
});

test('试换两根线会把独立发送网络接在一起时，不提供候选', () => {
  const p = pair(['T1', 'R1', 'T2'], ['A', 'B', 'B']);
  p.config.left.roles.R1.role = 'rx';
  p.config.right.roles.A.role = 'tx';
  const before = p.run();
  assert.deepEqual(codes(before), ['TX_TX', 'RX_RX', 'UART_MATCH']);
  assert.equal(trialSwap(p.config, p.left, p.right, before), null);
  p.config.wires[0].right = '2';
  p.config.wires[1].right = '1';
  assert.deepEqual(codes(p.run()), [uart, 'UART_MATCH', uart]);
});

test('穷举三发三收网络的 512 种连线子集，复核每条受影响的线', () => {
  const pairs = Array.from({ length: 9 }, (_, i) => ({
    left: { net: 'T' + Math.floor(i / 3), role: 'tx' }, right: { net: 'R' + (i % 3), role: 'rx' },
  }));
  for (let mask = 0; mask < 512; mask++) {
    const wires = pairs.filter((_, i) => mask & (1 << i));
    // In this bipartite graph an output belongs to a shared group iff at
    // least one of its receivers also has a connection to a different output.
    const expected = wires.map(w => wires.some(a => a.left.net === w.left.net &&
      wires.some(b => b.right.net === a.right.net && b.left.net !== a.left.net)));
    const results = judgeWires(wires);
    assert.deepEqual(results.map(r => r.code), expected.map(x => x ? uart : 'UART_MATCH'), String(mask));
  }
});

test('长链逐段共用针脚网络，迭代复核全部线路且无需递归', () => {
  const wires = Array.from({ length: 8192 }, (_, i) => ({
    left: { net: 'T' + Math.floor(i / 2), role: 'tx' }, right: { net: 'R' + Math.ceil(i / 2), role: 'rx' },
  }));
  const results = judgeWires(wires);
  assert.equal(results.length, wires.length);
  assert.equal(results.every(x => x.code === uart && x.status === 'review'), true);
  assert.match(results[0].reason, /4096 个不同的 UART 发送网络/);
});
