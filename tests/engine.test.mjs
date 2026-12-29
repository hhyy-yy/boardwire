import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, validateConfig } from '../src/engine.mjs';

function native(net = 'S') {
  return JSON.stringify({ version: '2.0.0', components: { x: {
    props: { Designator: 'J1' }, pinInfoMap: {
      '0': { number: '0', net }, SH: { number: 'SH', net: '' },
    },
  } } });
}
const text = native();
const evaluate = config => check(config, text, text);
function board(name, role) {
  const entry = role.startsWith('power-') ? { role, domain: 'V33' } : { role };
  return { name, ref: 'J1', required: ['0'], roles: { S: entry } };
}
function fixture(a = 'tx', b = 'rx') {
  return {
    schema: 1, title: '单线',
    left: board('主板', a), right: board('模块', b),
    wires: [{ id: 'D', left: '0', right: '0' }],
  };
}

test('两侧网络同名也逐侧解释，穷举全部 36 种角色组合', () => {
  const keys = ['power-out', 'power-in', 'ground', 'tx', 'rx', 'unknown'];
  // Lower triangle, with both orientations checked independently.
  const expected = [
    ['POWER_OUT_OUT'],
    ['POWER_MATCH', 'POWER_IN_IN'],
    ['POWER_GROUND', 'POWER_GROUND', 'GROUND_MATCH'],
    ['TYPE_MISMATCH', 'TYPE_MISMATCH', 'TYPE_MISMATCH', 'TX_TX'],
    ['TYPE_MISMATCH', 'TYPE_MISMATCH', 'TYPE_MISMATCH', 'UART_MATCH', 'RX_RX'],
    Array(6).fill('ROLE_UNKNOWN'),
  ];
  for (const [i, a] of keys.entries()) {
    for (const [j, b] of keys.entries()) {
      const result = evaluate(fixture(a, b));
      const code = expected[Math.max(i, j)][Math.min(i, j)];
      const expectedStatus = code.endsWith('_MATCH') ? 'pass' : code === 'ROLE_UNKNOWN' ? 'review' : 'conflict';
      assert.equal(result.wires[0].code, code, a + ' / ' + b);
      assert.equal(result.wires[0].status, expectedStatus);
      assert.equal(result.status, expectedStatus);
      assert.equal(result.counts[expectedStatus], 1);
      assert.deepEqual([result.wires[0].left.role, result.wires[0].right.role], [a, b]);
      assert.deepEqual(result.missing, []);
    }
  }
});

test('同域须显式声明，缺少一个或两个域时均待确认，域名大小写不同视为冲突', () => {
  const cfg = fixture('power-in', 'power-out');
  cfg.right.roles.S.domain = 'v33';
  assert.equal(evaluate(cfg).wires[0].code, 'POWER_DOMAIN_MISMATCH');
  cfg.left.roles.S.domain = null;
  assert.equal(evaluate(cfg).wires[0].code, 'POWER_DOMAIN_UNKNOWN');
  delete cfg.right.roles.S.domain;
  const result = evaluate(cfg);
  assert.equal(result.status, 'review');
  assert.equal(result.wires[0].right.domain, null);
});

test('空网有线时优先报 NO_NET，未接线但必接的端点只进入 missing', () => {
  const cfg = fixture('unknown', 'rx');
  const wired = check(cfg, native(''), text);
  assert.equal(wired.status, 'conflict');
  assert.equal(wired.wires[0].code, 'NO_NET');
  assert.equal(wired.counts.missing, 0);

  cfg.left.required.push('SH');
  const required = evaluate(cfg);
  assert.equal(required.status, 'conflict');
  assert.deepEqual(required.counts, { pass: 0, conflict: 0, review: 1, missing: 1, total: 1 });
  assert.deepEqual(required.missing, [{
    side: 'left', board: '主板', ref: 'J1', pin: 'SH', net: '', role: 'unknown', domain: null, required: true,
  }]);
});

test('空线束在有必接端点时照常列出缺失，无端点且无连线的检查拒绝运行', () => {
  const cfg = fixture();
  cfg.wires = [];
  const absent = evaluate(cfg);
  assert.deepEqual(absent.counts, { pass: 0, conflict: 0, review: 0, missing: 2, total: 0 });
  assert.equal(absent.status, 'conflict');
  cfg.left.required = cfg.right.required = [];
  assert.throws(() => evaluate(cfg), { code: 'EMPTY_CHECK', side: 'config' });
});

test('按网络名精确查找自有角色，不能从原型或大小写近似键中借用', () => {
  const cfg = fixture();
  for (const net of ['__proto__', 'constructor', 'toString', 's']) {
    const unconfirmed = check(cfg, native(net), text);
    assert.equal(unconfirmed.wires[0].code, 'ROLE_UNKNOWN');
    assert.equal(unconfirmed.wires[0].left.role, 'unknown');
    const marked = fixture();
    marked.left.roles = { [net]: { role: 'tx' } };
    assert.equal(check(marked, native(net), text).status, 'pass');
  }
});

test('缺失必接针或任一实际线端均定位到故障侧，失败不会借用上次结果', () => {
  const cfg = fixture();
  assert.equal(evaluate(cfg).status, 'pass');
  cfg.left.required.push('7');
  assert.throws(() => evaluate(cfg), { code: 'PIN_NOT_FOUND', side: 'left' });
  cfg.left.required.pop();
  cfg.wires[0].right = 'a';
  assert.throws(() => evaluate(cfg), { code: 'PIN_NOT_FOUND', side: 'right' });
  cfg.wires[0].right = '0';
  cfg.right.ref = 'J9';
  assert.throws(() => evaluate(cfg), e => e.code === 'REF_NOT_FOUND' && e.side === 'right' && e.message.includes('J9'));
  assert.throws(() => check(cfg, text, ''), { code: 'INVALID_JSON', side: 'right' });
  cfg.right.ref = 'J1';
  assert.equal(evaluate(cfg).status, 'pass');
});

test('线号、必接针和线束端点均唯一，拒绝一对多和多对一', () => {
  for (const side of ['left', 'right']) {
    const cfg = fixture();
    const wire = { id: 'x', left: 'SH', right: 'SH', [side]: '0' };
    cfg.wires.push(wire);
    assert.throws(() => evaluate(cfg), { code: 'REUSED_PIN' });
    cfg.wires.pop();
    cfg[side].required.push('0');
    assert.throws(() => evaluate(cfg), { code: 'DUPLICATE_REQUIRED' });
  }
  const cfg = fixture();
  cfg.wires.push({ id: 'D', left: 'SH', right: 'SH' });
  assert.throws(() => evaluate(cfg), { code: 'DUPLICATE_WIRE' });
});

test('配置校验拒绝手误、空白标识、误用数值和多余字段，不悄悄丢失用户意图', () => {
  const cfg = fixture();
  assert.equal(validateConfig(cfg), cfg);
  for (const [change, code] of [
    [c => { c.schema = '1'; }, 'UNSUPPORTED_SCHEMA'],
    [c => { c.title = '   '; }, 'INVALID_IDENTIFIER'],
    [c => { c.wires[0].left = 0; }, 'INVALID_IDENTIFIER'],
    [c => { c.wires[0].id = 'A\u0007'; }, 'INVALID_IDENTIFIER'],
    [c => { c.right.ref = 'J1\n'; }, 'INVALID_IDENTIFIER'],
    [c => { c.right.required = 0; }, 'INVALID_REQUIRED'],
    [c => { c.left.roles = []; }, 'INVALID_ROLES'],
    [c => { c.left.roles.S = { role: 'TX' }; }, 'INVALID_ROLE'],
    [c => { c.left.roles.S.domain = 'V1'; }, 'INVALID_DOMAIN'],
    [c => { c.right.roles.S.rol = 'tx'; }, 'UNKNOWN_FIELD'],
    [c => { c.right.require = ['SH']; }, 'UNKNOWN_FIELD'],
    [c => { c.wires = {}; }, 'INVALID_WIRES'],
    [c => { c.wires[0] = null; }, 'INVALID_CONFIG'],
  ]) {
    const changed = fixture();
    change(changed);
    assert.throws(() => validateConfig(changed), { code, side: 'config' });
  }
});
