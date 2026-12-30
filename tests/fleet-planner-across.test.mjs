import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkFleet } from '../src/fleet/engine.mjs';
import { versionMatrix } from '../src/fleet/matrix.mjs';
import { planAcross, planFleet } from '../src/fleet/planner.mjs';

function board(id, labels) {
  const pins = labels.map((net, i) => ({
    pin: 'P' + i, net, role: net.startsWith('T') ? 'tx' : 'rx', domain: '3V3'
  }));
  return { id, name: id, connectors: [{ ref: 'J', pins }] };
}

function layout(...pairs) {
  const boards = pairs.flatMap((pair, i) => [board('A' + i, pair[0]), board('B' + i, pair[1])]);
  const harnesses = pairs.map(([left], i) => ({
    id: 'H' + i, name: '线束', left: { board: 'A' + i, ref: 'J' }, right: { board: 'B' + i, ref: 'J' },
    wires: left.map((_, k) => ({ id: 'w' + k, left: 'P' + k, right: 'P' + k }))
  }));
  return { schema: 2, title: '同时兼容', boards, harnesses };
}

function verify(fleet, revisions, expected) {
  const copy = structuredClone([fleet, revisions]);
  const plan = planAcross(fleet, revisions);
  assert.deepEqual([fleet, revisions], copy);
  assert.deepEqual(planAcross(fleet, revisions), plan);
  assert.equal(plan.versions, 2 ** revisions.length);
  assert.equal(plan.checked % plan.versions, 0);
  for (const [key, value] of Object.entries(expected)) assert.equal(plan[key], value, plan.reason);
  if (plan.status === 'ready') {
    assert.deepEqual(plan.candidate.boards, fleet.boards);
    assert.equal(plan.moves.length, plan.cost);
    assert.ok(plan.checked >= plan.versions);
    const cells = versionMatrix(fleet, plan, revisions);
    assert.equal(cells.length, plan.versions);
    assert.ok(cells.every(cell => !cell.regression && cell.after.status === 'pass'));
  } else {
    assert.equal(plan.candidate, null);
    assert.deepEqual(plan.moves, []);
    assert.equal(plan.ambiguous, false);
  }
  return plan;
}

test('四块板 16 种组合共享线序，按针号匹配，不依赖网名或引脚数组顺序', () => {
  const fleet = layout([['T0', 'R1'], ['T2', 'R3']], [['R0', 'T1'], ['R2', 'T3']]);
  const revisions = structuredClone(fleet.boards).reverse();
  for (const b of revisions) for (const pin of b.connectors[0].pins.reverse()) pin.net += '.new';
  const plan = verify(fleet, revisions, { status: 'ready', cost: 4, ambiguous: false, checked: 16 });
  verify(plan.candidate, revisions, { status: 'unchanged', cost: 0, checked: 0 });
  assert.deepEqual(planAcross(fleet), planFleet(fleet));
});

test('各版单独都有解但右针要求互斥，不把单版试算包装为通解', () => {
  const fleet = layout([['T0', 'R1'], ['T2', 'R3']]);
  const next = board('B0', ['R2', 'T3']);
  const one = planFleet(fleet);
  assert.equal(one.status, 'ready');
  assert.ok(versionMatrix(fleet, one, [next])[1].regression);
  const plan = verify(fleet, [next], { status: 'blocked', code: 'NO_COMMON_MATCH', cost: null });
  assert.match(plan.reason, /H0.*w0.*P0.*区分线束/);
  fleet.harnesses[0].wires[0].locked = true;
  verify(fleet, [next], { status: 'blocked', code: 'LOCKED_CONFLICT' });
});

test('三种组合原样通过，仅双板同时换版才暴露共网风险，仍能求出共同最优解', () => {
  const fleet = layout([['T', 'T', 'T'], ['R0', 'R1', 'R2']]);
  const revisions = [board('A0', ['T', 'T2', 'T']), board('B0', ['R', 'R', 'Q'])];
  const before = versionMatrix(fleet, null, revisions).map(row => row.before.status);
  assert.deepEqual(before, ['pass', 'pass', 'pass', 'review']);
  const plan = verify(fleet, revisions, { status: 'ready', cost: 2, ambiguous: false });
  assert.deepEqual(plan.moves.map(m => m.id), ['w1', 'w2']);
  assert.ok(plan.checked >= 8);
});

test('同一线束单版只改两针，兼容共网改版需改四针且存在多个解', () => {
  const fleet = layout([['TA', 'TB', 'TB', 'RC'], ['RY', 'RX', 'TD', 'RZ']]);
  const next = board('B0', ['RY', 'RX', 'TD', 'RY']);
  assert.equal(planFleet(fleet).cost, 2);
  verify(fleet, [next], { status: 'ready', cost: 4, ambiguous: true });
});

test('只有混用两块对照板时整组无解，逐线交集非空也不能给候选', () => {
  const fleet = layout([['T', 'T'], ['R', 'Q']]);
  const revisions = [board('A0', ['T1', 'T2']), board('B0', ['R', 'R'])];
  verify(fleet, revisions, { status: 'blocked', code: 'NO_GLOBAL_MATCH', checked: 8 });
  for (const w of fleet.harnesses[0].wires) w.locked = true;
  verify(fleet, revisions, { status: 'blocked', code: 'LOCKED_GROUP' });
});

test('换版新增或缺失端点、可选变必接、角色缺失均停止，并定位缺失证据', () => {
  const fleet = layout([['T', 'R'], ['T', 'R']]);
  for (const nets of [['T'], ['T', 'R', 'R3']]) {
    const changed = board('B0', nets);
    const plan = verify(fleet, [changed], { status: 'blocked', code: 'TERMINALS_CHANGED' });
    assert.match(plan.reason, /B0.*J\.P[12]/);
  }
  const next = board('B0', ['T', 'R', 'R3']);
  next.connectors[0].pins[2].required = false;
  verify(fleet, [next], { status: 'blocked', code: 'TERMINALS_CHANGED' });
  fleet.boards[1] = structuredClone(next);
  next.connectors[0].pins[2].required = true;
  const missing = verify(fleet, [next], { status: 'blocked', code: 'MISSING_REQUIRED' });
  assert.match(missing.reason, /B0.*J\.P2/);
  next.connectors[0].pins[2].required = false;
  next.connectors[0].pins[0].role = 'unknown';
  const unknown = verify(fleet, [next], { status: 'blocked', code: 'ROLE_UNKNOWN' });
  assert.match(unknown.reason, /B0.*H0.*w0/);
  assert.equal(checkFleet(fleet).status, 'conflict');
});

test('拒绝未知板、重复对照、超出四块及非法对照对象', () => {
  const fleet = layout([['T'], ['R']]);
  const [a] = fleet.boards;
  for (const invalid of [null, {}, [null], [a, a], Array(5).fill(a), [board('bad', ['T'])]]) {
    assert.throws(() => planAcross(fleet, invalid), { code: 'BAD_REVISION' });
  }
  assert.throws(() => planAcross(fleet, [{ ...a, connectors: [] }]), { code: 'INVALID_CONNECTORS' });
});

test('随附六针采样示例可复现初版通过、改版多驱动和两版通用的同分解', () => {
  const read = name => JSON.parse(readFileSync(new URL('../examples/fleet/common/' + name, import.meta.url), 'utf8'));
  const fleet = read('fleet.json'), revisions = read('alternatives.json');
  const single = planFleet(fleet);
  assert.equal(single.cost, 2);
  const [current, revised] = versionMatrix(fleet, single, revisions);
  assert.equal(current.after.status, 'pass');
  assert.deepEqual(revised.after.issues.map(w => [w.id, w.code]),
    ['1', '2', '3'].map(id => [id, 'IO_MULTI_DRIVER']));
  const common = verify(fleet, revisions, { status: 'ready', cost: 4, ambiguous: true });
  assert.deepEqual(common.moves.map(m => m.id), ['1', '2', '3', '4']);
});
