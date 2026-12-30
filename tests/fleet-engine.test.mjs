import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, checkFleet, judgePair, validateFleet } from '../src/fleet/engine.mjs';

function pin(role, options = {}) {
  return { pin: '01', net: '__proto__', role, domain: '3V3', ...options };
}

function fixture(a = pin('tx'), b = pin('rx')) {
  return {
    schema: 2, title: '台架',
    boards: [a, b].map((item, index) => ({
      id: index ? 'B' : 'A', name: '同名板', connectors: [{ ref: 'J1', pins: [item] }],
    })),
    harnesses: [{
      id: 'H', name: '控制线', left: { board: 'A', ref: 'J1' }, right: { board: 'B', ref: 'J1' },
      wires: [{ id: '线 1', left: '01', right: '01' }],
    }],
  };
}

test('十种角色的 100 个有向配对逐条核对，名称相同也只用本板声明', () => {
  const roles = ['power-in', 'power-out', 'ground', 'tx', 'rx', 'input', 'output', 'sda', 'scl', 'unknown'];
  assert.deepEqual(ROLES, roles);
  const ok = new Map([
    ['power-in power-out', 'POWER_MATCH'], ['ground ground', 'GROUND_MATCH'],
    ['tx rx', 'UART_MATCH'], ['input output', 'IO_MATCH'],
    ['sda sda', 'I2C_MATCH'], ['scl scl', 'I2C_MATCH'],
  ]);
  for (const a of roles) for (const b of roles) {
    const code = ok.get(a + ' ' + b) ?? ok.get(b + ' ' + a);
    const status = code ? 'pass' : [a, b].includes('unknown') ? 'review' : 'conflict';
    const cfg = fixture(pin(a), pin(b));
    const result = checkFleet(cfg), row = result.wires[0];
    const direct = judgePair(pin(a), pin(b));
    assert.equal(result.status, status, a + ' / ' + b);
    assert.equal(result.summary[status], 1);
    assert.equal(row.status, status);
    assert.equal(row.code, code ?? judgePair(pin(b), pin(a)).code);
    assert.deepEqual(direct, { status, code: row.code, reason: row.reason, suggestion: row.suggestion });
    assert.ok(direct.reason && direct.suggestion);
  }
});

test('电源、UART、通用信号和 I²C 都要同域，功能组可省略但不能只凭单侧标注通过', () => {
  for (const [a, b] of [['power-in', 'power-out'], ['tx', 'rx'], ['input', 'output'], ['scl', 'scl'], ['sda', 'sda']]) {
    const left = pin(a), right = pin(b);
    const code = () => checkFleet(fixture(left, right)).wires[0].code;
    right.domain = '3v3';
    assert.equal(code(), 'DOMAIN_MISMATCH');
    delete right.domain;
    assert.equal(code(), 'DOMAIN_UNKNOWN');
    delete left.domain;
    assert.equal(code(), 'DOMAIN_UNKNOWN');
    left.bus = 'run';
    assert.match(judgePair(left, right).reason, /电压域.*功能组/);
    right.bus = 'RUN';
    assert.equal(code(), 'BUS_MISMATCH', '已知用途冲突优先于缺失的域');
    left.domain = right.domain = '1V8';
    assert.equal(code(), 'BUS_MISMATCH');
    delete right.bus;
    assert.equal(code(), 'BUS_UNKNOWN');
    right.bus = left.bus;
    assert.equal(checkFleet(fixture(left, right)).status, 'pass');
  }
  assert.equal(judgePair(pin('sda'), pin('scl')).code, 'I2C_LINE_MISMATCH');
  assert.equal(judgePair(pin('tx'), pin('input')).code, 'TYPE_MISMATCH');
  assert.equal(judgePair(pin('power-out'), pin('ground')).code, 'POWER_GROUND');
  assert.equal(judgePair(pin('tx'), pin('tx')).code, 'TX_TX');
  assert.equal(judgePair(pin('rx'), pin('rx')).code, 'RX_RX');
});

test('地线无域、单侧域及同域可配，不同隔离域不通过', () => {
  const a = pin('ground'), b = pin('ground');
  assert.equal(judgePair(a, b).status, 'pass');
  b.domain = 'AGND';
  assert.equal(judgePair(a, b).code, 'DOMAIN_MISMATCH');
  delete a.domain;
  assert.equal(judgePair(a, b).status, 'pass');
  delete b.domain;
  assert.equal(judgePair(a, b).status, 'pass');
  a.bus = 'motor';
  assert.equal(judgePair(a, b).status, 'review');
});

test('保留待确认和显式空网，必接漏接按端点统计，未接可选针不占位', () => {
  const cfg = fixture(pin('tx'), pin('unknown', { bus: 'debug' }));
  const first = checkFleet(cfg);
  assert.equal(first.status, 'review');
  assert.equal(first.wires[0].code, 'ROLE_UNKNOWN');
  assert.equal(first.wires[0].locked, false);
  assert.equal(first.wires[0].left.required, true);
  cfg.harnesses[0].wires[0].locked = true;
  const a = cfg.boards[0].connectors[0].pins;
  a[0].net = null;
  a.push(pin('ground', { pin: '1', net: null }), pin('scl', { pin: '2', net: null, required: false }));
  const nc = checkFleet(cfg);
  assert.equal(nc.wires[0].code, 'NO_NET');
  assert.equal(nc.wires[0].locked, true);
  assert.deepEqual(nc.summary, { total: 1, pass: 0, conflict: 1, review: 0, missing: 1 });
  assert.deepEqual(nc.missing.map(p => p.pin), ['1']);
  a[0].net = 'TX';
  const mixed = checkFleet(cfg);
  assert.equal(mixed.status, 'conflict');
  assert.deepEqual(mixed.summary, { total: 1, pass: 0, conflict: 0, review: 1, missing: 1 });
  cfg.harnesses = [];
  const empty = checkFleet(cfg);
  assert.deepEqual(empty.summary, { total: 0, pass: 0, conflict: 0, review: 0, missing: 3 });
  assert.deepEqual(empty.missing.map(p => [p.board, p.pin]), [['A', '01'], ['A', '1'], ['B', '01']]);
  for (const board of cfg.boards) for (const p of board.connectors[0].pins) p.required = false;
  assert.equal(validateFleet(cfg), cfg);
  assert.throws(() => checkFleet(cfg), { code: 'EMPTY_CHECK' });
});

test('验证与复检不改配置，报告与输入互不回写', () => {
  const cfg = fixture();
  const before = structuredClone(cfg);
  const freeze = object => {
    for (const value of Object.values(object)) if (value && typeof value === 'object') freeze(value);
    Object.freeze(object);
  };
  freeze(cfg);
  assert.equal(validateFleet(cfg), cfg);
  const report = checkFleet(cfg);
  report.wires[0].left.role = 'unknown';
  report.summary.pass = 0;
  assert.deepEqual(cfg, before);
  assert.deepEqual(checkFleet(cfg), checkFleet(before));
  assert.equal(checkFleet(cfg).status, 'pass');
});

test('配置、板、座、针、线束和实际线逐级校验，定位缺失、未知字段及类型错误', () => {
  for (const [code, change] of [
    ['UNSUPPORTED_SCHEMA', c => { c.schema = '2'; }],
    ['UNKNOWN_FIELD', c => { c.extra = true; }],
    ['INVALID_IDENTIFIER', c => { c.title = ' 标题'; }],
    ['INVALID_BOARDS', c => { c.boards = []; }],
    ['INVALID_HARNESSES', c => { c.harnesses = null; }],
    ['INVALID_CONFIG', c => { c.boards[0] = new Date(); }],
    ['INVALID_IDENTIFIER', (_, b) => { b.id = 'A\u202e'; }],
    ['DUPLICATE_BOARD', (_, b) => { b.id = 'B'; }],
    ['INVALID_CONNECTORS', (_, b) => { b.connectors = []; }],
    ['DUPLICATE_REF', (_, b, s) => { b.connectors.push(s); }],
    ['INVALID_PINS', (_, b, s) => { s.pins = []; }],
    ['DUPLICATE_PIN', (_, b, s, p) => { s.pins.push(p); }],
    ['INVALID_IDENTIFIER', (_, b, s, p) => { p.pin = 1; }],
    ['INVALID_ROLE', (_, b, s, p) => { delete p.role; }],
    ['INVALID_ROLE', (_, b, s, p) => { p.role = 'TX'; }],
    ['INVALID_NET', (_, b, s, p) => { delete p.net; }],
    ['INVALID_NET', (_, b, s, p) => { p.net = ''; }],
    ['INVALID_DOMAIN', (_, b, s, p) => { p.domain = null; }],
    ['INVALID_BUS', (_, b, s, p) => { p.bus = ' '; }],
    ['INVALID_FLAG', (_, b, s, p) => { p.required = 1; }],
    ['UNKNOWN_FIELD', (_, b, s, p) => { p.volts = 3.3; }],
    ['DUPLICATE_HARNESS', (c, b, s, p, h) => { c.harnesses.push(h); }],
    ['BOARD_NOT_FOUND', (_, b, s, p, h) => { h.right.board = 'C'; }],
    ['REF_NOT_FOUND', (_, b, s, p, h) => { h.left.ref = 'J2'; }],
    ['SAME_CONNECTOR', (_, b, s, p, h) => { h.left = h.right; }],
    ['INVALID_WIRES', (_, b, s, p, h) => { h.wires = {}; }],
    ['DUPLICATE_WIRE', (_, b, s, p, h, w) => { h.wires.push(w); }],
    ['PIN_NOT_FOUND', (_, b, s, p, h, w) => { w.right = '1'; }],
    ['INVALID_FLAG', (_, b, s, p, h, w) => { w.locked = 'false'; }],
    ['UNKNOWN_FIELD', (_, b, s, p, h, w) => { w.status = 'pass'; }],
    ['FLEET_LIMIT', c => { c.title = '🌱'.repeat(129); }],
    ['FLEET_LIMIT', (_, b, s, p) => { p.bus = 'x'.repeat(257); }],
  ]) {
    const c = fixture(), b = c.boards[0], s = b.connectors[0], h = c.harnesses[0];
    change(c, b, s, s.pins[0], h, h.wires[0]);
    for (const run of [validateFleet, checkFleet]) {
      assert.throws(() => run(c), error => error instanceof Error && error.code === code && /[\u4e00-\u9fff]/u.test(error.message), code);
    }
  }
  const c = fixture();
  c.title = '🌱'.repeat(128);
  assert.equal(checkFleet(c).status, 'pass');
});
