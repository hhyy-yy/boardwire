// Independent, offline checks with deliberately nonnumeric, unordered pin IDs.
// Expected pairs are fixed by the fixture. Do not derive them from engine rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/engine.mjs';
import { trialSwap } from '../src/trial.mjs';

const L = ['A', '02', '2', 'P4'];
const R = ['A', '02', '2', 'P4'];
const primary = ['feed', 'D0', 'D1', 'return'];
const secondary = ['feed-in', 'D0', 'D1', 'return'];
const config = {
  schema: 1, title: '双板 · 复核',
  left: { name: '主控', ref: 'CN3', required: L,
    roles: { feed: { role: 'power-out', domain: 'logic' }, D0: { role: 'tx' }, D1: { role: 'rx' }, return: { role: 'ground' } } },
  right: { name: '外设', ref: 'CN3', required: R,
    roles: { 'feed-in': { role: 'power-in', domain: 'logic' }, D0: { role: 'rx' }, D1: { role: 'tx' }, return: { role: 'ground' } } }
};

function enet(pins, nets) {
  const pinInfoMap = Object.fromEntries(pins.map((pin, i) => [pin, {
    number: pin, name: 'Passive', net: nets[i], props: { 'Pin Number': pin }
  }]).reverse());
  return JSON.stringify({ version: '2.0.0', components: {
    other: { props: { Designator: 'CN30' }, pinInfoMap: { A: { number: 'A', net: '' } } },
    target: { props: { Designator: 'CN3' }, pinInfoMap }
  } });
}

// For each left pin choose "not connected" or any unused right pin.
// A missing endpoint can't establish that any particular replacement wire exists.
function* harnesses(index = 0, used = new Set(), wires = []) {
  if (index === L.length) {
    yield wires;
    return;
  }
  yield* harnesses(index + 1, used, wires);
  for (const pin of R) {
    if (used.has(pin)) continue;
    const next = { id: 'W-' + L[index], left: L[index], right: pin };
    yield* harnesses(index + 1, new Set([...used, pin]), [next, ...wires]);
  }
}

for (const [version, nets, expected] of [
  ['初版', secondary, ['A', '02', '2', 'P4']],
  ['改版', ['feed-in', 'D1', 'D0', 'return'], ['A', '2', '02', 'P4']]
]) {
  test(version + ' · 穷举 209 种完整及部分线序，交换两端复核并验证重排候选', () => {
    const tally = [0, 0, 0, 0, 0];
    const lengths = [0, 0, 0, 0, 0];
    let candidates = 0;
    const left = enet(L, primary);
    const right = enet(R, nets);
    for (const wires of harnesses()) {
      const input = structuredClone({ ...config, wires });
      const result = check(input, left, right);
      assert.deepEqual(input, { ...config, wires }, '判定过程不得改写输入');
      const fault = wires.filter(w => w.right !== expected[L.indexOf(w.left)]);
      const missing = [
        ...L.filter(p => !wires.some(w => w.left === p)).map(p => 'left:' + p),
        ...R.filter(p => !wires.some(w => w.right === p)).map(p => 'right:' + p)
      ];
      const trace = JSON.stringify(wires);
      assert.deepEqual(result.counts, {
        pass: wires.length - fault.length, conflict: fault.length,
        review: 0, missing: missing.length, total: wires.length
      }, trace);
      assert.equal(result.status, fault.length || missing.length ? 'conflict' : 'pass', trace);
      assert.deepEqual(result.missing.map(x => x.side + ':' + x.pin).sort(), missing.sort(), trace);
      assert.equal(result.wires.length, wires.length);
      for (const w of wires) {
        const row = result.wires.find(r => r.id === w.id);
        assert.ok(row, trace);
        assert.equal(row.status, fault.includes(w) ? 'conflict' : 'pass');
        assert.deepEqual([row.left.pin, row.right.pin, row.left.net, row.right.net],
          [w.left, w.right, primary[L.indexOf(w.left)], nets[R.indexOf(w.right)]]);
        assert.ok(row.reason?.trim().length && row.suggestion?.trim().length);
      }
      const mirrored = check({
        ...config, left: config.right, right: config.left,
        wires: wires.map(w => ({ id: w.id, right: w.left, left: w.right }))
      }, right, left);
      assert.deepEqual(mirrored.counts, result.counts, trace);
      assert.equal(mirrored.status, result.status, trace);

      // A transposition can repair exactly two displaced endpoints when
      // the four complementary roles are distinct and all pins are required.
      const swap = trialSwap(input, left, right, result);
      if (!missing.length && fault.length === 2) {
        assert.ok(swap, trace);
        assert.deepEqual(swap.ids.slice().sort(), fault.map(w => w.id).sort(), trace);
        assert.equal(swap.counts.pass, L.length, trace);
        assert.equal(swap.wires.length, L.length);
        for (const row of swap.wires) {
          assert.equal(row.right.pin, expected[L.indexOf(row.left.pin)], trace);
        }
        candidates++;
      } else {
        assert.equal(swap, null, trace);
      }
      lengths[wires.length]++;
      if (wires.length === 4) tally[result.counts.conflict]++;
    }
    assert.deepEqual(lengths, [1, 16, 72, 96, 24]);
    assert.deepEqual(tally, [1, 0, 6, 8, 9]);
    assert.equal(candidates, 6);
  });
}

test('改动网络角色时，未知、待核实电源域和已知冲突逐线区分', () => {
  const direct = structuredClone({ ...config, wires: L.map((pin, i) => ({ id: pin, left: pin, right: R[i] })) });
  const left = enet(L, primary);
  const right = enet(R, secondary);
  delete direct.right.roles.D0;
  delete direct.left.roles.feed.domain;
  const review = check(direct, left, right);
  assert.equal(review.status, 'review');
  assert.deepEqual(review.counts, { total: 4, pass: 2, conflict: 0, review: 2, missing: 0 });
  assert.deepEqual(review.wires.filter(w => w.status === 'review').map(w => w.left.pin).sort(), ['02', 'A']);
  direct.left.roles.feed.domain = 'another-domain';
  const conflict = check(direct, left, right);
  assert.equal(conflict.status, 'conflict');
  assert.deepEqual(conflict.counts, { total: 4, pass: 2, conflict: 1, review: 1, missing: 0 });
});
