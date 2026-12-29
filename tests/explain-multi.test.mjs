import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/engine.mjs';
import { buildPreview } from '../src/explain/preview.mjs';

function fixture(leftNets, rightNets, leftRole = 'tx', rightRole = 'rx') {
  const required = leftNets.map((_, i) => String(i + 1));
  function side(ref, names, role) {
    const roles = Object.create(null);
    const pinInfoMap = {};
    for (const [i, name] of names.entries()) {
      const net = 'PRIVATE_' + name;
      roles[net] = role.startsWith('power-') ? { role, domain: 'PRIVATE_DOMAIN' } : { role };
      pinInfoMap[i + 1] = { number: String(i + 1), net };
    }
    return {
      board: { name: ref, ref, roles, required },
      netlist: JSON.stringify({ version: '2.0.0', components: { one: { props: { Designator: ref }, pinInfoMap } } })
    };
  }
  const a = side('PRIVATE_LEFT', leftNets, leftRole);
  const b = side('PRIVATE_RIGHT', rightNets, rightRole);
  const result = check({
    schema: 1, title: 'PRIVATE_TITLE', left: a.board, right: b.board,
    wires: required.map(id => ({ id, left: id, right: id }))
  }, a.netlist, b.netlist);
  // A real CLI report is serialized, so its wire and connector objects
  // are independent copies even when check() shared object references.
  return JSON.parse(JSON.stringify(result));
}

test('one driver may fan out and a shared pair may use multiple contacts', () => {
  for (const result of [
    fixture(['A', 'A'], ['P', 'Q']),
    fixture(['A', 'A'], ['P', 'P']),
    fixture(['A', 'A'], ['P', 'Q'], 'power-out', 'power-in'),
    fixture(['A', 'B'], ['B', 'A'])
  ]) {
    const prompt = buildPreview(result);
    assert.match(prompt, /总体通过。实际线 2 条，其中通过 2 条/);
    assert.doesNotMatch(prompt, /PRIVATE|多个不同/);
  }
});

test('shared drivers and shared supply outputs are rechecked without leaking names', () => {
  const groups = [
    [fixture(['A', 'B', 'B', 'C'], ['P', 'P', 'Q', 'R']), 3, 'UART_MULTI_DRIVER', '多个不同的 UART 发送网络'],
    [fixture(['A', 'A'], ['P', 'Q'], 'rx', 'tx'), 2, 'UART_MULTI_DRIVER', '多个不同的 UART 发送网络'],
    [fixture(['A', 'B'], ['P', 'P'], 'power-out', 'power-in'), 2, 'POWER_MULTI_SOURCE', '多个不同的供电输出网络'],
    [fixture(['A', 'A'], ['P', 'Q'], 'power-in', 'power-out'), 2, 'POWER_MULTI_SOURCE', '多个不同的供电输出网络']
  ];
  for (const [result, count, code, phrase] of groups) {
    const original = structuredClone(result);
    const prompt = buildPreview(result);
    assert.deepEqual(result, original);
    assert.equal(result.wires.filter(w => w.code === code).length, count);
    assert.match(prompt, /总体待确认/);
    assert.equal(prompt.split(phrase).length - 1, count);
    assert.doesNotMatch(prompt, /PRIVATE/);
    if (result.wires.length === 4) assert.match(prompt, /线 4.*通过，收发互补/);
  }
});

test('forged pass, stale review, forged grouping and omitted required wires cannot reuse old verdicts', () => {
  const shared = fixture(['A', 'B'], ['P', 'P']);
  const legal = fixture(['A', 'B'], ['P', 'Q']);
  for (const [base, donor] of [[shared, legal], [legal, shared]]) {
    const edited = structuredClone(base);
    edited.status = donor.status;
    edited.counts = donor.counts;
    for (const [i, w] of edited.wires.entries()) {
      w.code = donor.wires[i].code;
      w.status = donor.wires[i].status;
    }
    assert.throws(() => buildPreview(edited));
  }
  // Keep the forged wire data internally consistent but contradict the
  // independent board pin table that accompanies the published report.
  const forged = structuredClone(legal);
  forged.right = shared.right;
  assert.throws(() => buildPreview(forged));
  legal.wires.pop();
  legal.counts.pass--;
  legal.counts.total--;
  assert.throws(() => buildPreview(legal));
});
