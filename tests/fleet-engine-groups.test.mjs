import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFleet, judgePair, validateFleet } from '../src/fleet/engine.mjs';

const end = (board, ref) => ({ board, ref });
const site = (ref, ...pins) => ({ ref, pins });
const board = (id, ...connectors) => ({ id, name: '同名板', connectors });
const pad = (pin, net, role, domain = '3V3') => ({ pin, net, role, domain });
const cable = (id, left, right, ...pins) => ({
  id, name: '线束', left, right,
  wires: pins.map(([left, right], i) => ({ id: String(i), left, right })),
});
const fleet = (boards, harnesses) => ({ schema: 2, title: '共网', boards, harnesses });
const codes = r => r.wires.map(w => w.code);

function fan(out = 'tx', input = 'rx') {
  // A and C share a network name, not a driver. B has one electrical
  // receiver on two connectors. A third branch from A leads to D.
  return fleet([
    board('A', site('J1', pad('1', 'N', out), pad('2', 'N', out))),
    board('B', site('J1', pad('1', 'N', input)), site('J2', pad('1', 'N', input))),
    board('C', site('J1', pad('1', 'N', out))),
    board('D', site('J1', pad('1', 'N', input))),
  ], [
    cable('AB', end('A', 'J1'), end('B', 'J1'), ['1', '1']),
    cable('BC', end('B', 'J2'), end('C', 'J1'), ['1', '1']),
    cable('AD', end('A', 'J1'), end('D', 'J1'), ['2', '1']),
  ]);
}

test('多板、多座、跨线束共网时将多源风险传到整组，两侧方向和数组顺序不影响判定', () => {
  for (const [from, to, risk, local] of [
    ['tx', 'rx', 'UART_MULTI_DRIVER', 'UART_MATCH'],
    ['output', 'input', 'IO_MULTI_DRIVER', 'IO_MATCH'],
    ['power-out', 'power-in', 'POWER_MULTI_SOURCE', 'POWER_MATCH'],
  ]) {
    const cfg = fan(from, to);
    const report = checkFleet(cfg);
    assert.equal(report.status, 'review');
    assert.deepEqual(report.summary, { total: 3, pass: 0, conflict: 0, review: 3, missing: 0 });
    assert.deepEqual(codes(report), Array(3).fill(risk));
    for (const w of report.wires) {
      assert.equal(w.pairCode, local);
      assert.equal(judgePair(w.left, w.right).status, 'pass');
      assert.match(w.reason, /2 个独立/);
    }
    cfg.harnesses.reverse();
    for (const h of cfg.harnesses) {
      [h.left, h.right] = [h.right, h.left];
      for (const w of h.wires) [w.left, w.right] = [w.right, w.left];
    }
    const reversed = checkFleet(cfg);
    assert.deepEqual(codes(reversed), codes(report));
    assert.deepEqual(reversed.wires.map(w => w.harness), ['AD', 'BC', 'AB']);
    assert.deepEqual(reversed.wires.map(w => w.id), ['0', '0', '0']);
  }
});

test('同一输出网多针扇出仍算一源，I²C 同类多端和地线不误报多源', () => {
  for (const [out, input] of [['output', 'input'], ['power-out', 'power-in'], ['tx', 'rx']]) {
    const cfg = fan(out, input);
    cfg.boards.splice(2, 1);
    cfg.boards[1].connectors[1].pins[0].required = false;
    cfg.harnesses.splice(1, 1);
    assert.equal(checkFleet(cfg).status, 'pass');
    cfg.boards[0].connectors.push(site('J2', pad('3', 'N', out)));
    cfg.harnesses.push(cable('BA', end('B', 'J2'), end('A', 'J2'), ['1', '3']));
    assert.equal(checkFleet(cfg).status, 'pass');
  }
  for (const role of ['sda', 'scl', 'ground']) assert.equal(checkFleet(fan(role, role)).status, 'pass');
});

test('只传播共网风险，不改冲突和待确认依据，也不制造额外的连通关系', () => {
  const cfg = fan('power-out', 'power-in');
  const c = cfg.boards[2].connectors[0].pins[0];
  c.domain = '5V';
  const report = checkFleet(cfg);
  assert.deepEqual(codes(report), ['SHARED_NET_CONFLICT', 'DOMAIN_MISMATCH', 'SHARED_NET_CONFLICT']);
  assert.deepEqual(report.summary, { total: 3, pass: 0, conflict: 1, review: 2, missing: 0 });
  assert.equal(report.status, 'conflict');
  for (const i of [0, 2]) {
    assert.equal(report.wires[i].pairCode, 'POWER_MATCH');
    assert.deepEqual(report.wires[i].related, { harness: 'BC', id: '0', code: 'DOMAIN_MISMATCH' });
  }
  delete c.domain;
  const unconfirmed = checkFleet(cfg);
  assert.deepEqual(codes(unconfirmed), ['SHARED_NET_REVIEW', 'DOMAIN_UNKNOWN', 'SHARED_NET_REVIEW']);
  assert.equal(unconfirmed.status, 'review');
  // A separate, known mismatch takes precedence over the shared unknown.
  cfg.boards[1].connectors.push(site('J3', pad('1', 'N', 'power-in')));
  cfg.boards.push(board('E', site('J1', pad('1', 'N', 'ground'))));
  cfg.harnesses.push(cable('BE', end('B', 'J3'), end('E', 'J1'), ['1', '1']));
  const more = checkFleet(cfg);
  assert.deepEqual(codes(more), ['SHARED_NET_CONFLICT', 'DOMAIN_UNKNOWN', 'SHARED_NET_CONFLICT', 'POWER_GROUND']);
  assert.deepEqual(more.wires[0].related, { harness: 'BE', id: '0', code: 'POWER_GROUND' });
});

test('多段未声明域的地网桥接两个明确不同的隔离域，整组冲突', () => {
  const cfg = fan('ground', 'ground');
  for (const board of cfg.boards) for (const port of board.connectors) for (const p of port.pins) delete p.domain;
  cfg.boards[2].connectors[0].pins[0].domain = '模拟地';
  cfg.boards[3].connectors[0].pins[0].domain = '隔离地';
  const r = checkFleet(cfg);
  assert.deepEqual(codes(r), Array(3).fill('GROUP_DOMAIN_MISMATCH'));
  assert.ok(r.wires.every(w => w.pairCode === 'GROUND_MATCH' && w.status === 'conflict'));
  assert.equal(r.status, 'conflict');
  cfg.boards[3].connectors[0].pins[0].domain = '模拟地';
  assert.equal(checkFleet(cfg).status, 'pass');
});

test('同板同网必须有一致定义，必接属性按物理针定义，跨线束两侧复用均拒绝', () => {
  for (const patch of [{ role: 'unknown' }, { domain: '5V' }, { bus: 'debug' }]) {
    const cfg = fan();
    Object.assign(cfg.boards[1].connectors[1].pins[0], patch);
    assert.throws(() => checkFleet(cfg), { code: 'NET_CONTRACT_MISMATCH' });
  }
  const cfg = fan();
  cfg.boards[1].connectors[1].pins[0].required = false;
  assert.equal(validateFleet(cfg), cfg);
  cfg.harnesses[1].left.ref = 'J1';
  assert.throws(() => checkFleet(cfg), { code: 'REUSED_PIN' });
  cfg.harnesses[1].left.ref = 'J2';
  cfg.harnesses[2].wires[0].left = '1';
  assert.throws(() => checkFleet(cfg), { code: 'REUSED_PIN' });
});

test('板号、网名、位号可含分隔符和原型属性名，避免把两个同名接收网当成一个', () => {
  for (const sep of ['|', '.', ':', '/', '", "']) {
    const a = '__proto__' + sep + 'x', b = '__proto__';
    const u = 'x' + sep + 'constructor', v = 'constructor';
    const cfg = fleet([
      board(a, site(v, pad('1', v, 'rx'))), board(b, site(u, pad('1', u, 'rx'))),
      board('S', site('J', pad('1', 't1', 'tx'), pad('2', 't2', 'tx'))),
    ], [
      cable('constructor', end(a, v), end('S', 'J'), ['1', '1']),
      cable('__proto__', end(b, u), end('S', 'J'), ['1', '2']),
    ]);
    assert.equal(checkFleet(cfg).status, 'pass');
  }
});

test('单板跨座允许，同网跨针不等于必接针已接线', () => {
  const cfg = fleet([board('A', site('J1', pad('1', 'R', 'rx'), pad('2', 'R', 'rx')), site('J2', pad('1', 'T', 'tx')))],
    [cable('回环', end('A', 'J1'), end('A', 'J2'), ['1', '1'])]);
  const r = checkFleet(cfg);
  assert.equal(r.status, 'conflict');
  assert.equal(r.wires[0].status, 'pass');
  assert.deepEqual(r.missing.map(x => [x.board, x.ref, x.pin]), [['A', 'J1', '2']]);
});

test('穷举三发三收经九条线束连通的 512 种组合，与独立扇出判据比对', () => {
  const cfg = fleet([board('T'), board('R')], []);
  for (let n = 0; n < 9; n++) {
    const ref = 'J' + n;
    cfg.boards[0].connectors.push(site(ref, { ...pad('1', 'T' + Math.floor(n / 3), 'tx'), required: false }));
    cfg.boards[1].connectors.push(site(ref, { ...pad('1', 'R' + (n % 3), 'rx'), required: false }));
    cfg.harnesses.push(cable(String(n), end('T', ref), end('R', ref), ['1', '1']));
  }
  for (let mask = 0; mask < 512; mask++) {
    const chosen = cfg.harnesses.filter((_, i) => mask & (1 << i));
    const sample = { ...cfg, harnesses: chosen };
    if (!mask) {
      assert.throws(() => checkFleet(sample), { code: 'EMPTY_CHECK' });
      continue;
    }
    const seen = chosen.map(h => Number(h.id));
    const expected = seen.map(n => seen.some(m => Math.floor(m / 3) === Math.floor(n / 3) &&
      seen.some(k => k !== m && k % 3 === m % 3)) ? 'UART_MULTI_DRIVER' : 'UART_MATCH');
    assert.deepEqual(codes(checkFleet(sample)), expected, '连线组合 ' + mask);
  }
});

test('支持每座 512 针、每板 64 座、每线束 128 线、总计 8192 针与 1024 线，超限显式拒绝', () => {
  const makePins = n => Array.from({ length: n }, (_, i) => ({ ...pad(String(i), 'G', 'ground'), required: false }));
  const many = fleet([board('S', ...Array.from({ length: 64 }, (_, i) => site('J' + i, ...makePins(1))))], []);
  assert.equal(validateFleet(many), many);
  many.boards[0].connectors.push(site('extra', ...makePins(1)));
  assert.throws(() => validateFleet(many), { code: 'FLEET_LIMIT' });
  const cfg = fleet([board('L'), board('R')], []);
  for (let i = 0; i < 8; i++) {
    const ref = 'J' + i;
    for (const b of cfg.boards) b.connectors.push(site(ref, ...makePins(512)));
    cfg.harnesses.push(cable('H' + i, end('L', ref), end('R', ref),
      ...Array.from({ length: 128 }, (_, n) => [String(n), String(n)])));
  }
  assert.deepEqual(checkFleet(cfg).summary, { total: 1024, pass: 1024, conflict: 0, review: 0, missing: 0 });
  cfg.harnesses.push(cable('H8', end('L', 'J0'), end('R', 'J0'), ['128', '128']));
  assert.throws(() => checkFleet(cfg), { code: 'FLEET_LIMIT' });
  cfg.harnesses.pop();
  cfg.harnesses[0].wires.push({ id: '128', left: '128', right: '128' });
  assert.throws(() => checkFleet(cfg), { code: 'FLEET_LIMIT' });
  cfg.harnesses[0].wires.pop();
  cfg.boards[0].connectors.push(site('J8', ...makePins(1)));
  assert.throws(() => checkFleet(cfg), { code: 'FLEET_LIMIT' });
  cfg.boards[0].connectors.pop();
  cfg.boards[0].connectors[0].pins = makePins(513);
  assert.throws(() => checkFleet(cfg), { code: 'FLEET_LIMIT' });
});
