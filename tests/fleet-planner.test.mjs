import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFleet } from '../src/fleet/engine.mjs';
import { planFleet } from '../src/fleet/planner.mjs';

function socket(ref, pins) {
  return { ref, pins: pins.map((data, i) => {
    const p = typeof data === 'string' ? { role: data } : data;
    return { pin: String(i + 1), net: ref + '-' + i, ...(p.role === 'ground' ? {} : { domain: '3V3' }), ...p };
  }) };
}

function harness(id, ref, n) {
  return {
    id, name: '线束 ' + id, left: { board: 'A', ref }, right: { board: 'B', ref },
    wires: Array.from({ length: n }, (_, i) => ({ id: 'w' + (i + 1), left: String(i + 1), right: String(i + 1) }))
  };
}

function pair(left, right) {
  return {
    schema: 2, title: '复核样例',
    boards: [{ id: 'A', name: '左板', connectors: [socket('J', left)] },
      { id: 'B', name: '右板', connectors: [socket('J', right)] }],
    harnesses: [harness('H', 'J', left.length)]
  };
}

function expectBlocked(fleet, code) {
  const before = structuredClone(fleet);
  const result = planFleet(fleet);
  assert.equal(result.status, 'blocked');
  assert.equal(result.code, code);
  assert.deepEqual(result.moves, []);
  assert.equal(result.candidate, null);
  assert.equal(result.cost, null);
  assert.equal(result.ambiguous, false);
  assert.deepEqual(fleet, before);
  return result;
}

function expectReady(fleet, cost, ambiguous = false) {
  const before = structuredClone(fleet);
  const result = planFleet(fleet);
  assert.equal(result.status, 'ready', result.reason);
  assert.equal(result.cost, cost);
  assert.equal(result.moves.length, cost);
  assert.equal(result.ambiguous, ambiguous);
  assert.ok(result.checked >= (ambiguous ? 2 : 1));
  assert.equal(checkFleet(result.candidate).status, 'pass');
  assert.deepEqual(planFleet(fleet), result);
  assert.deepEqual(fleet, before);
  assert.notEqual(result.candidate.boards[0], fleet.boards[0]);
  const replay = structuredClone(fleet);
  for (const change of result.moves) {
    const bundle = replay.harnesses.find(h => h.id === change.harness);
    const wire = bundle.wires.find(w => w.id === change.id);
    assert.ok(!wire.locked);
    assert.equal(wire.right, change.from);
    assert.notEqual(change.from, change.to);
    wire.right = change.to;
  }
  assert.deepEqual(replay, result.candidate);
  return result;
}

test('三针循环按变动线数计价，锁定线、左针和原报告不变', () => {
  const fleet = pair(['tx', 'rx', 'power-out', 'ground'], ['tx', 'power-in', 'rx', 'ground']);
  fleet.harnesses[0].wires[3].locked = true;
  const result = expectReady(fleet, 3);
  assert.deepEqual(result.moves, [
    { harness: 'H', id: 'w1', from: '1', to: '3' },
    { harness: 'H', id: 'w2', from: '2', to: '1' },
    { harness: 'H', id: 'w3', from: '3', to: '2' }
  ]);
  assert.equal(checkFleet(fleet).status, 'conflict');
  const clean = planFleet(result.candidate);
  assert.equal(clean.status, 'unchanged');
  assert.equal(clean.cost, 0);
  assert.deepEqual(clean.moves, []);
  assert.equal(clean.candidate, null);
});

test('阻断缺线、无网、未知角色或域、单侧功能组，拒绝非法配置', () => {
  const fixture = () => pair(['tx', 'ground'], ['ground', 'rx']);
  for (const [code, mutate] of [
    ['MISSING_REQUIRED', f => f.harnesses[0].wires.pop()],
    ['NO_NET', f => { f.boards[0].connectors[0].pins[0].net = null; }],
    ['ROLE_UNKNOWN', f => { f.boards[0].connectors[0].pins[0].role = 'unknown'; }],
    ['DOMAIN_UNKNOWN', f => { delete f.boards[1].connectors[0].pins[1].domain; }],
    ['BUS_UNKNOWN', f => { f.boards[0].connectors[0].pins[0].bus = 'uart0'; }],
    ['LOCKED_CONFLICT', f => { f.harnesses[0].wires[0].locked = true; }]
  ]) {
    const fleet = fixture();
    mutate(fleet);
    assert.equal(expectBlocked(fleet, code).checked, 0);
  }
  const bad = fixture();
  bad.harnesses[0].wires[1].right = '1';
  assert.throws(() => planFleet(bad), { code: 'REUSED_PIN' });
});

test('功能组按重排后的配对核对，区分可选的空白与真正的单边缺失', () => {
  const tx = { role: 'tx', bus: 'uart0' }, rx = { role: 'rx', bus: 'uart0' };
  expectReady(pair([tx, 'ground'], ['ground', rx]), 2);
  const labelled = pair([tx, 'tx'], ['rx', rx]);
  assert.equal(checkFleet(labelled).status, 'review');
  expectReady(labelled, 2);
  labelled.harnesses[0].wires[0].locked = true;
  expectBlocked(labelled, 'BUS_UNKNOWN');
  expectBlocked(pair([tx], [{ ...rx, bus: 'uart1' }]), 'NO_MATCH');
});

test('不借用空闲针脚或相邻线束的右端，锁定占用导致无解时明确说明', () => {
  const spare = pair(['tx'], ['tx', { role: 'rx', required: false }]);
  expectBlocked(spare, 'NO_MATCH');
  const split = pair(['tx', 'rx'], ['tx', 'rx']);
  const [a] = split.harnesses;
  split.harnesses.push({ ...a, id: 'H2', wires: [a.wires.pop()] });
  expectBlocked(split, 'NO_MATCH');
  const ground = domain => ({ role: 'ground', domain });
  const lock = pair(['ground', ground('B')], [ground('B'), ground('A')]);
  expectReady(lock, 2);
  lock.harnesses[0].wires[0].locked = true;
  assert.match(expectBlocked(lock, 'LOCKED_CONFLICT').reason, /锁定/);
});

test('逐线两处冲突的最小交换会并接两个发送网，全局最优需改四针且有同分解', () => {
  const b = { role: 'tx', net: 'TX_B' }, y = { role: 'rx', net: 'RX_Y' };
  const fleet = pair(['tx', b, b, 'rx'], [y, 'rx', 'tx', y]);
  assert.equal(checkFleet(fleet).summary.conflict, 2);
  const cheap = structuredClone(fleet);
  cheap.harnesses[0].wires[2].right = '4';
  cheap.harnesses[0].wires[3].right = '3';
  assert.equal(checkFleet(cheap).status, 'review');
  const result = expectReady(fleet, 4, true);
  assert.ok(result.checked > 2);
  assert.match(result.reason, /其他排法/);
  assert.ok(['2143', '2413'].includes(result.moves.map(m => m.to).join('')));
});

test('跨线束共网按整机复算，逐线同分解中仅一个能避开多驱动', () => {
  const source = { role: 'tx', net: 'S' }, sink = { role: 'rx', net: 'R' };
  const fleet = pair([source, 'tx', 'rx', { role: 'rx', domain: '5V' }],
    ['tx', { role: 'tx', domain: '5V' }, 'rx', sink]);
  fleet.boards[0].connectors.push(socket('J.2|', [source]));
  fleet.boards[1].connectors.push(socket('J.2|', [sink]));
  const other = harness('__proto__', 'J.2|', 1);
  other.wires[0].locked = true;
  fleet.harnesses.push(other);
  const { candidate } = expectReady(fleet, 4);
  assert.equal(candidate.harnesses[0].wires[0].right, '4');
  assert.equal(candidate.harnesses[1].wires[0].right, '1');
});

test('锁定的多源共网不能解除，未锁定时也有整机无解的情况', () => {
  const sink = { role: 'power-in', net: 'V' };
  const fleet = pair(['power-out', 'power-out'], [sink, sink]);
  expectBlocked(fleet, 'NO_GLOBAL_MATCH');
  for (const wire of fleet.harnesses[0].wires) wire.locked = true;
  expectBlocked(fleet, 'LOCKED_GROUP');
});

test('两个线束复用同一份 JS 线序模板，输出仍各自独立', () => {
  const fleet = pair(['sda', 'scl'], ['scl', 'sda']);
  fleet.boards[0].connectors.push(socket('P', ['output', 'input']));
  fleet.boards[1].connectors.push(socket('P', ['input', 'output']));
  const other = harness('H.p|q', 'P', 2);
  other.wires = fleet.harnesses[0].wires;
  fleet.harnesses.push(other);
  const result = planFleet(fleet);
  assert.equal(result.status, 'ready');
  assert.equal(result.cost, 2);
  assert.equal(checkFleet(result.candidate).status, 'pass');
  assert.deepEqual(result.candidate.harnesses[1].wires, other.wires);
});

test('32 针稠密同分与 128 针确定循环均完成整机复验', () => {
  const roles = Array.from({ length: 32 }, (_, i) => i < 16 ? 'tx' : 'rx');
  assert.equal(expectReady(pair(roles, roles), 32, true).checked, 2);
  const channels = Array.from({ length: 128 }, (_, i) => 'group-' + i);
  const large = pair(channels.map(bus => ({ role: 'output', bus })),
    channels.map((_, i) => ({ role: 'input', bus: channels[(i + 1) % channels.length] })));
  assert.equal(expectReady(large, 128).checked, 1);
});

test('高度对称的多驱动搜索达到上限时不声称无解，不泄露中间候选', () => {
  const fleet = pair(Array(8).fill('tx'), Array(8).fill({ role: 'rx', net: '共网' }));
  const result = expectBlocked(fleet, 'SEARCH_LIMIT');
  assert.match(result.reason, /不能据此判断无解/);
  assert.ok(result.checked > 0 && result.checked <= 256);
});
