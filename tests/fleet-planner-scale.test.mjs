import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planAcross } from '../src/fleet/planner.mjs';
import { versionMatrix } from '../src/fleet/matrix.mjs';

// Use only synthetic net names. Cycle has a unique solution, dense has
// many equivalent permutations, shared deliberately exhausts the budget.
function example(n, bundles, kind, count) {
  const fleet = { schema: 2, title: '规模验证', boards: [], harnesses: [] };
  const rows = Array.from({ length: n }, (_, i) => i);
  for (let h = 0; h < bundles; h++) {
    for (const side of ['L', 'R']) {
      const id = side + h;
      const pins = rows.map(i => {
        const pin = { pin: String(i), net: 'N' + i, role: side === 'L' ? 'tx' : 'rx', domain: '3V3' };
        if (kind === 'cycle') pin.bus = 'B' + (side === 'L' ? i : (i + 1) % n);
        if (kind === 'dense') pin.role = i < n / 2 ? 'tx' : 'rx';
        if (kind === 'shared' && side === 'R') pin.net = 'Q';
        return pin;
      });
      fleet.boards.push({ id, name: id, connectors: [{ ref: 'J', pins }] });
    }
    fleet.harnesses.push({
      id: 'H' + h, name: '导线', left: { board: 'L' + h, ref: 'J' }, right: { board: 'R' + h, ref: 'J' },
      wires: rows.map(i => ({ id: String(i), left: String(i), right: String(i) }))
    });
  }
  const alternatives = structuredClone(fleet.boards.slice(0, count));
  for (const b of alternatives) for (const p of b.connectors[0].pins) p.net += '-v2';
  return { fleet, alternatives };
}

const measure = process.argv.includes('--measure');
const cases = [
  [128, 8, 'cycle', 4], [32, 1, 'shared', 0]
];
if (measure) cases.unshift(
  [6, 1, 'cycle', 0], [32, 1, 'cycle', 0], [32, 1, 'dense', 0], [128, 1, 'cycle', 0],
  [128, 1, 'dense', 0], [128, 8, 'cycle', 0], [32, 2, 'cycle', 4],
  [8, 1, 'shared', 0], [128, 1, 'shared', 0], [128, 8, 'shared', 0]
);

for (const [n, bundles, kind, count] of cases) {
  const label = kind + ' · ' + bundles + ' × ' + n + ' 针 · ' + 2 ** count + ' 个版本组合';
  test(label, t => {
    const { fleet, alternatives } = example(n, bundles, kind, count);
    const times = [];
    let result;
    for (let run = 0; run < (measure ? 4 : 1); run++) {
      const start = performance.now();
      result = planAcross(fleet, alternatives);
      const ms = performance.now() - start;
      if (run) times.push(ms);
      if (kind === 'shared') {
        assert.equal(result.code, 'SEARCH_LIMIT');
        assert.equal(result.status, 'blocked');
        assert.equal(result.candidate, null);
        assert.deepEqual(result.moves, []);
        assert.ok(result.checked <= 256);
      } else {
        assert.equal(result.status, 'ready');
        assert.equal(result.cost, n * bundles);
        assert.equal(result.ambiguous, kind === 'dense');
        assert.equal(result.checked, (kind === 'dense' ? 2 : 1) * 2 ** count);
      }
    }
    if (measure) {
      const median = times.sort((a, b) => a - b)[1];
      t.diagnostic(process.version + ' · ' + label + ' · ' + result.code + ' · 复验 ' +
        result.checked + ' 次 · 中位 ' + median.toFixed(2) + ' ms');
    }
    if (result.status === 'ready') {
      const cells = versionMatrix(fleet, result, alternatives);
      assert.equal(cells.length, 2 ** count);
      assert.ok(cells.every(row => row.after.status === 'pass'));
    }
  });
}
