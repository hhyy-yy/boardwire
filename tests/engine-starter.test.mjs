import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, validateConfig } from '../src/engine.mjs';
import { parseJsonStrict } from '../src/enet.mjs';
import { makeStarter } from '../src/starter.mjs';

function enet(ref, entries) {
  const pinInfoMap = Object.fromEntries(entries.map(([number, net]) => [number, { number, net }]));
  return Buffer.from(JSON.stringify({
    version: '2.0.0',
    components: {
      target: { props: { Designator: ref }, pinInfoMap },
      other: { props: { Designator: ref + '0' }, pinInfoMap: { 1: { number: '1', net: 'unrelated' } } },
    },
  }));
}

const a = enet('J1', [['1', 'GND'], ['02', 'GND'], ['S', 'TX'], ['C', '']]);
const b = enet('J2', [['S', 'RX'], ['1', '+3V3'], ['2', 'GND'], ['c', 'GND']]);

test('默认无连线，必接端点包含 NC，已选器件的非空网名去重且角色未知', () => {
  const config = makeStarter(a, b, 'J1', 'J2');
  assert.deepEqual(config.wires, []);
  assert.deepEqual(config.left.required, ['1', '02', 'S', 'C']);
  assert.deepEqual(config.left.roles, { GND: { role: 'unknown' }, TX: { role: 'unknown' } });
  assert.deepEqual(config.right.roles, {
    RX: { role: 'unknown' }, '+3V3': { role: 'unknown' }, GND: { role: 'unknown' },
  });
  assert.deepEqual(validateConfig(parseJsonStrict(JSON.stringify(config))), config);
  const result = check(config, a, b);
  assert.equal(result.status, 'conflict');
  assert.equal(result.counts.missing, 8);
  assert.equal(result.counts.total, 0);
});

test('同号线序要求明确选择，按完整针号精确匹配，保留未匹配针号', () => {
  assert.equal(makeStarter(a, b, 'J1', 'J2', { samePins: false }).wires.length, 0);
  for (const option of [{ samePins: 'false' }, { samePins: 1 }, { samepins: true }, null]) {
    assert.throws(() => makeStarter(a, b, 'J1', 'J2', option), { code: 'INVALID_OPTION', side: 'config' });
  }
  const config = makeStarter(a, b, 'J1', 'J2', { samePins: true });
  assert.deepEqual(config.wires, [
    { id: '1', left: '1', right: '1' }, { id: 'S', left: 'S', right: 'S' },
  ]);
  const result = check(config, a, b);
  assert.deepEqual(result.counts, { total: 2, pass: 0, conflict: 0, review: 2, missing: 4 });
  assert.deepEqual(result.missing.map(p => p.pin).sort(), ['02', '2', 'C', 'c']);
});

test('同名同号不能推断地或方向，修改一端角色不影响另一端，支持特殊名称', () => {
  const source = enet('J1', [['0', 'GND'], ['B', '__proto__'], ['C', 'constructor']]);
  const config = makeStarter(source, source, 'J1', 'J1', { samePins: true });
  assert.equal(check(config, source, source).status, 'review');
  for (const key of ['GND', '__proto__', 'constructor']) {
    assert.equal(Object.hasOwn(config.left.roles, key), true);
    config.left.roles[key].role = 'tx';
    assert.equal(config.right.roles[key].role, 'unknown');
    config.right.roles[key].role = 'rx';
  }
  const roundtrip = parseJsonStrict(JSON.stringify(config));
  assert.equal(check(roundtrip, source, source).counts.pass, 3);
});

test('位号及网表错误保留具体故障侧', () => {
  assert.throws(() => makeStarter(a, b, 'J9', 'J2'), { side: 'left', code: 'REF_NOT_FOUND' });
  assert.throws(() => makeStarter(a, b, 'J1', 'j2'), { side: 'right', code: 'REF_NOT_FOUND' });
  assert.throws(() => makeStarter(a, '', 'J1', 'J2'), { side: 'right', code: 'INVALID_JSON' });
  assert.throws(() => makeStarter('[]', b, 'J1', 'J2'), { side: 'left', code: 'INVALID_ENET' });
});
