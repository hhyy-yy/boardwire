import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFleet } from '../src/fleet/engine.mjs';
import { planFleet } from '../src/fleet/planner.mjs';

// No matching logic or pair filtering here. Enumerate the full Cartesian
// product of the legal right-pin permutations and check every complete fleet.
function enumerate(fleet, visit) {
  const trial = structuredClone(fleet);
  function walk(h, row) {
    if (h === trial.harnesses.length) return visit(trial);
    const { wires } = trial.harnesses[h];
    if (row === wires.length) return walk(h + 1, 0);
    const a = wires[row];
    if (a.locked) return walk(h, row + 1);
    for (let j = row; j < wires.length; j++) {
      const b = wires[j];
      if (b.locked) continue;
      [a.right, b.right] = [b.right, a.right];
      walk(h, row + 1);
      [a.right, b.right] = [b.right, a.right];
    }
  }
  walk(0, 0);
}

function rights(fleet) {
  return fleet.harnesses.flatMap(h => h.wires.map(w => w.right));
}

function compare(fleet) {
  const initial = rights(fleet);
  const optima = new Set();
  let minimum = Infinity;
  enumerate(fleet, trial => {
    if (checkFleet(trial).status !== 'pass') return;
    const pins = rights(trial);
    const cost = pins.filter((pin, i) => pin !== initial[i]).length;
    if (cost < minimum) {
      minimum = cost;
      optima.clear();
    }
    if (cost === minimum) optima.add(JSON.stringify(pins));
  });
  const result = planFleet(fleet);
  const context = JSON.stringify(fleet.harnesses);
  assert.equal(result.status, !optima.size ? 'blocked' : minimum ? 'ready' : 'unchanged', context);
  assert.notEqual(result.code, 'SEARCH_LIMIT', context);
  assert.equal(result.cost, optima.size ? minimum : null, context);
  assert.equal(result.ambiguous, optima.size > 1, context);
  if (result.status === 'ready') {
    assert.ok(optima.has(JSON.stringify(rights(result.candidate))), context);
    assert.equal(checkFleet(result.candidate).status, 'pass', context);
  } else {
    assert.equal(result.candidate, null, context);
    assert.deepEqual(result.moves, [], context);
  }
}

function fixture(...pairs) {
  const boards = ['A', 'B'].map((id, side) => ({
    id, name: id, connectors: pairs.map((pair, h) => ({
      ref: 'J' + h,
      pins: pair[side].map((p, i) => ({ pin: 'P' + i, net: 'N' + h + '.' + i, ...p }))
    }))
  }));
  const harnesses = pairs.map(([left], h) => ({
    id: h ? 'H|X' : 'H', name: '导线',
    left: { board: 'A', ref: 'J' + h }, right: { board: 'B', ref: 'J' + h },
    wires: left.map((_, i) => ({ id: (h ? '' : 'X|') + i, left: 'P' + i, right: 'P' + i }))
  }));
  return { schema: 2, title: '全排列对照', boards, harnesses };
}

function everyLockSet(fleet) {
  const copy = structuredClone(fleet);
  const wires = copy.harnesses.flatMap(h => h.wires);
  for (let mask = 0; mask < (1 << wires.length); mask++) {
    for (const [i, wire] of wires.entries()) wire.locked = Boolean(mask & (1 << i));
    compare(copy);
  }
}

const tx = net => ({ net, role: 'tx', domain: '3V3' });
const rx = net => ({ net, role: 'rx', domain: '3V3' });

test('穷举未标域地线跨接两个隔离域的线序和锁定组合，共 384 个输入', () => {
  const at = domain => ({ role: 'ground', domain });
  const unlabelled = net => ({ role: 'ground', net });
  enumerate(fixture([
    [at('A'), at('B'), at('B'), at('A')],
    [unlabelled('Q'), unlabelled('Q'), unlabelled('R'), unlabelled('R')]
  ]), everyLockSet);
});

test('穷举双线束共网的排列乘积和锁定组合，包含分隔符冲突，共 384 个输入', () => {
  enumerate(fixture(
    [[tx('P'), tx('Q'), tx('P')], [rx('R'), rx('S'), rx('T')]],
    [[tx('P'), tx('Q')], [rx('R'), rx('S')]]
  ), everyLockSet);
});
