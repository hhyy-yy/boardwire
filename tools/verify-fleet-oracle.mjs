// Independent finite reference for a fixed left side and a permutation of the
// existing right terminals. No application rule is used to compute the optimum.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { checkFleet } from '../src/fleet/engine.mjs';
import { planFleet } from '../src/fleet/planner.mjs';

// Each letter identifies one board-local net. A repeated letter means two
// physical contacts on that net. N is an explicitly disconnected contact.
const contacts = {
  A: ['tx', '3V3'], B: ['tx', '3V3'], T: ['tx', '3V3'],
  C: ['rx', '3V3'], X: ['rx', '3V3'], Y: ['rx', '3V3'], Z: ['rx', '3V3'],
  P: ['power-out', '3V3'], V: ['power-in', '3V3'],
  H: ['power-out', '5V'], W: ['power-in', '5V'],
  G: ['ground'], D: ['power-in'], U: ['unknown'], N: ['unknown'],
};
const labels = ['02', '2', '|', 'J.1', '__proto__', '6'];

// Expected cost and number of optima below are for straight wiring, no locks.
// All other starting orders and lock subsets use explicit enumeration.
const cases = [
  ['直连', 'PACG', 'VXBG', 0, 1],
  ['收发互换', 'PACG', 'VBXG', 2, 1],
  ['三针轮换', 'PACG', 'XBVG', 3, 1],
  ['四针轮换', 'PACG', 'XBGV', 4, 1],
  ['收端共网', 'ABBC', 'YXTY', 4, 2],
  ['两源并入同网', 'AB', 'XX', null, 0],
  ['单源扇出', 'AA', 'XY', 0, 1],
  ['同网并线', 'AA', 'XX', 0, 1],
  ['角色未知', 'PACG', 'VUBG', null, 0],
  ['针脚无网', 'PACG', 'VNBG', null, 0],
  ['缺少电压域', 'PACG', 'DXBG', null, 0],
  ['电压域冲突', 'PACG', 'WXBG', null, 0],
  ['两路供电互换', 'PH', 'WV', 2, 1],
  ['六针含两根地线', 'PHACGG', 'WXBGVG', 5, 1],
];

export function* permutations(indices) {
  if (!indices.length) { yield []; return; }
  for (const [i, value] of indices.entries()) {
    const rest = [...indices.slice(0, i), ...indices.slice(i + 1)];
    for (const suffix of permutations(rest)) yield [value, ...suffix];
  }
}

// The fixtures have power outputs only on the left. For the directed signal
// pairs a shared receiver may have only one distinct driver. This suffices for
// these fixtures: any path joining two sources would have a shared receiver.
export function acceptable(left, right, order) {
  const drivers = new Map();
  for (const [i, j] of order.entries()) {
    const a = left[i], b = right[j];
    if (a === 'G' && b === 'G') continue;
    const forward = ('AB'.includes(a) && 'XYZ'.includes(b)) ||
      (a === 'P' && b === 'V') || (a === 'H' && b === 'W');
    if (!forward && !(a === 'C' && (b === 'B' || b === 'T'))) return false;
    const sink = forward ? 'R' + b : 'L' + a;
    const source = forward ? 'L' + a : 'R' + b;
    if (drivers.has(sink) && drivers.get(sink) !== source) return false;
    drivers.set(sink, source);
  }
  return true;
}

export function optimum(eligible, start, mask) {
  let cost = null;
  const best = [];
  for (const order of eligible) {
    if (order.some((pin, i) => (mask & (1 << i)) && pin !== start[i])) continue;
    const count = order.filter((pin, i) => pin !== start[i]).length;
    if (cost === null || count < cost) {
      cost = count;
      best.length = 0;
    }
    if (count === cost) best.push(order);
  }
  return { cost, best };
}

function board(id, letters) {
  const pins = [...letters].map((net, i) => {
    const [role, domain] = contacts[net];
    return { pin: labels[i], net: net === 'N' ? null : net, role, ...(domain && { domain }) };
  });
  return { id, name: '同名板', connectors: [{ ref: 'CN.1', pins }] };
}

export function fixture(title, left, right, start, mask) {
  const wires = start.map((j, i) => ({
    id: 'W|' + labels[i], left: labels[i], right: labels[j], ...((mask & (1 << i)) && { locked: true }),
  }));
  return {
    schema: 2, title, boards: [board('L', left), board('R', right)],
    harnesses: [{
      id: 'H', name: '核验线束', left: { board: 'L', ref: 'CN.1' },
      right: { board: 'R', ref: 'CN.1' }, wires,
    }],
  };
}

export function verifyPlan(fleet, expected, solve = planFleet) {
  const copy = structuredClone(fleet);
  const plan = solve(fleet);
  assert.deepEqual(fleet, copy, '规划不得修改输入');
  const { cost, best } = expected;
  assert.equal(plan.status, cost === null ? 'blocked' : cost === 0 ? 'unchanged' : 'ready');
  assert.equal(plan.cost, cost);
  assert.equal(plan.ambiguous, best.length > 1, '最优解是否唯一');
  assert.equal(plan.moves.length, cost ?? 0);
  if (!cost) {
    assert.equal(plan.candidate, null);
    assert.notEqual(plan.code, 'SEARCH_LIMIT', '小样例必须完成求解');
    return plan;
  }

  // Replay only the declared changes. No other pin, lock, or role may change.
  const harness = copy.harnesses[0];
  const changed = new Set();
  for (const move of plan.moves) {
    assert.equal(move.harness, harness.id);
    const wire = harness.wires.find(w => w.id === move.id);
    assert.ok(wire && !wire.locked && !changed.has(wire), '不得改动锁定线或重复改线');
    assert.equal(wire.right, move.from);
    assert.notEqual(move.from, move.to);
    changed.add(wire);
    wire.right = move.to;
  }
  assert.deepEqual(plan.candidate, copy, '候选与改针清单不一致');
  const actual = harness.wires.map(wire => labels.indexOf(wire.right));
  assert.ok(best.some(order => order.every((pin, i) => pin === actual[i])), '候选不在穷举最优解中');
  assert.equal(checkFleet(plan.candidate).status, 'pass', '整组复检未通过');
  return plan;
}

export function verifyFleetOracle() {
  const totals = { fixtures: cases.length, orders: 0, checks: 0, ready: 0, unchanged: 0, blocked: 0, ties: 0 };
  for (const [title, left, right, cost, count] of cases) {
    const straight = Array.from(left, (_, i) => i);
    const orders = [...permutations(straight)];
    const eligible = orders.filter(order => acceptable(left, right, order));
    const baseline = optimum(eligible, straight, 0);
    assert.deepEqual([baseline.cost, baseline.best.length], [cost, count], title);
    // Every lock subset for 2 and 4 contacts. All 720 orders without locks for 6.
    const masks = left.length <= 4 ? 2 ** left.length : 1;
    for (const start of orders) {
      totals.orders++;
      for (let mask = 0; mask < masks; mask++) {
        try {
          const fleet = fixture(title, left, right, start, mask);
          const expected = optimum(eligible, start, mask);
          if (!mask) assert.equal(checkFleet(fleet).status === 'pass', expected.cost === 0);
          const plan = verifyPlan(fleet, expected);
          totals.checks++;
          totals[plan.status]++;
          if (plan.ambiguous) totals.ties++;
        } catch (cause) {
          throw new Error(title + '，右端顺序（从 1 起）' + start.map(i => i + 1).join(',') +
            '，锁定位掩码 ' + mask.toString(2).padStart(left.length, '0') + '（最低位为首线）', { cause });
        }
      }
    }
  }
  assert.equal(totals.orders, 944);
  assert.equal(totals.checks, 4208);
  return totals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const t = verifyFleetOracle();
  console.log('最小改针独立核验通过。' + t.fixtures + ' 组单线束样例，' + t.orders +
    ' 种初始线序，含锁定组合共 ' + t.checks + ' 次对照。');
  console.log('无需改动 ' + t.unchanged + '，可重排 ' + t.ready + '（其中同分 ' + t.ties +
    '），无可用候选 ' + t.blocked + '。');
  console.log('固定左端，重排已用右端。二针、四针穷举所有锁定组合，六针只测未锁定线序。');
}
