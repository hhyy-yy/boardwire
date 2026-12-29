import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectEnet, parseEnet, parseJsonStrict } from '../src/enet.mjs';

function component(ref) {
  return {
    props: { Designator: ref, Name: 'CN2', 'Unique ID': 'gge7' },
    pinInfoMap: {
      '01': { number: '01', name: 'tx', net: '$1N9', props: { 'Pin Number': '01' } },
      C7: { number: 'C7', name: 'VCC', net: '' },
    },
  };
}
function sample(target = component('CN1')) {
  return { version: '2.0.0', components: { gge7: target } };
}
const decode = value => parseEnet(JSON.stringify(value), 'CN1');

test('位号清单按编号自然排序，重复项明确标注，未标号单列计数', () => {
  const native = sample(component('J11'));
  native.components.left = component('J2');
  native.components.right = component('J2');
  native.components.unlabeled = component('');
  const bytes = Buffer.from(JSON.stringify(native));
  assert.deepEqual(inspectEnet(bytes), {
    version: '2.0.0', unlabeled: 1,
    components: [
      { ref: 'J2', pinCount: 2, ambiguous: true },
      { ref: 'J2', pinCount: 2, ambiguous: true },
      { ref: 'J11', pinCount: 2, ambiguous: false },
    ],
  });
  assert.throws(() => parseEnet(bytes, 'J2'), { code: 'AMBIGUOUS_REF' });
  assert.equal(parseEnet(bytes, 'J11').pins.length, 2);
});

test('非目标器件的空引脚表列为零针，选作连接器时仍拒绝，也不能隐藏位号重复', () => {
  const data = sample();
  data.components.mount = { props: { Designator: 'MH1' }, pinInfoMap: {} };
  const text = JSON.stringify(data);
  assert.deepEqual(inspectEnet(text).components, [
    { ref: 'CN1', pinCount: 2, ambiguous: false },
    { ref: 'MH1', pinCount: 0, ambiguous: false },
  ]);
  assert.equal(parseEnet(text, 'CN1').pins.length, 2);
  assert.throws(() => parseEnet(text, 'MH1'), { code: 'EMPTY_PIN_MAP' });

  data.components.mount.props.Designator = 'CN1';
  const duplicate = JSON.stringify(data);
  assert.ok(inspectEnet(duplicate).components.every(entry => entry.ambiguous));
  assert.throws(() => parseEnet(duplicate, 'CN1'), { code: 'AMBIGUOUS_REF' });
});

test('清单仅接受明确的空对象，字段缺失和类型错误不能伪装成零针', () => {
  for (const pinInfoMap of [undefined, null, [], false, 0, '']) {
    const data = sample();
    data.components.mount = { props: { Designator: 'MH1' }, pinInfoMap };
    const text = JSON.stringify(data);
    assert.throws(() => inspectEnet(text), { code: 'EMPTY_PIN_MAP' });
    assert.throws(() => parseEnet(text, 'MH1'), { code: 'EMPTY_PIN_MAP' });
  }
});

test('JSON 读取器保留合法转义、内嵌标点与不同层的同名键，兼容 UTF-8 BOM', () => {
  const value = { '引号 " 与反斜杠 \\': '"}":{', steps: [{ pin: '1' }, { pin: '2', child: { pin: '3' } }] };
  const text = '\uFEFF' + JSON.stringify(value, null, 2);
  assert.deepEqual(parseJsonStrict(text), value);
  assert.deepEqual(parseJsonStrict(Buffer.from(text)), value);
});

test('重复 JSON 键不会被静默覆盖，无论所在层级及转义写法', () => {
  for (const raw of [
    '{"wires":[],"wires":[]}',
    '{"左":[{"1":"VCC","\\u0031":"GND"}]}',
    '{"a":{"\\\\":0,"\\u005c":1}}',
    '{"roles":{"GND":{"role":"tx","role":"rx"}}}',
    '{"pinInfoMap":{"A":{},"\\u0041" : {}}}',
    '{"components":{"x":{},"x":{}}}',
  ]) {
    assert.throws(() => parseJsonStrict(raw), { code: 'DUPLICATE_KEY' });
  }
});

test('损坏的 UTF-8、非法 JSON、空文档和对象输入都拒绝，异常中不得带原文', () => {
  for (const raw of [Buffer.from([34, 0xc3, 34]), '{"privateToken":?}', '', null, ['5'], {}]) {
    assert.throws(() => parseJsonStrict(raw), e => e.code === 'INVALID_JSON' && !e.message.includes('privateToken'));
  }
});

test('只按 Designator 和针号取网，支持非数字针号、自动网名和显式空网', () => {
  const native = sample();
  native.components.CN1 = component('CN10');
  native.components.CN1.pinInfoMap.C7.net = 'other';
  native.components.gge7.pinInfoMap.B0 = { number: 'B0', net: null };
  assert.deepEqual(decode(native), {
    version: '2.0.0', ref: 'CN1',
    pins: [{ pin: '01', net: '$1N9' }, { pin: 'C7', net: '' }, { pin: 'B0', net: '' }],
  });
});

test('找不到位号或多处命中均停止，不按 Name、元件 ID 或前缀近似匹配', () => {
  assert.throws(() => decode(sample(component('cn1'))), { code: 'REF_NOT_FOUND' });
  assert.throws(() => parseEnet(JSON.stringify(sample()), 'CN2'), { code: 'REF_NOT_FOUND' });
  const ambiguous = sample();
  ambiguous.components.gge8 = component('CN1');
  assert.throws(() => decode(ambiguous), { code: 'AMBIGUOUS_REF' });
});

test('别名错位、针号含控制字符、网名缺失等问题保留明确的错误类别', () => {
  for (const [patch, code] of [
    [{ number: 1 }, 'PIN_NUMBER_MISMATCH'],
    [{ number: '1' }, 'PIN_NUMBER_MISMATCH'],
    [{ number: undefined }, 'PIN_NUMBER_MISMATCH'],
    [{ props: { 'Pin Number': '02' } }, 'PIN_NUMBER_MISMATCH'],
    [{ props: false }, 'PIN_NUMBER_MISMATCH'],
    [{ net: undefined }, 'INVALID_NET'],
    [{ net: {} }, 'INVALID_NET'],
    [{ net: ' GND' }, 'INVALID_NET'],
    [{ net: 'GND\u202e' }, 'INVALID_NET'],
  ]) {
    const ref = component('CN1');
    Object.assign(ref.pinInfoMap['01'], patch);
    assert.throws(() => decode(sample(ref)), e => e.code === code && e.message.includes('CN1.01'));
  }
  const ref = component('CN1');
  ref.pinInfoMap['A\nB'] = { number: 'A\nB', net: '' };
  assert.throws(() => decode(sample(ref)), { code: 'INVALID_PIN' });
});

test('版本错误、字段类型不符或空引脚表不能当成可核对的工程', () => {
  for (const [value, code] of [
    [null, 'INVALID_ENET'], [{ components: [] }, 'INVALID_ENET'],
    [{ ...sample(), version: '3.0.0' }, 'UNSUPPORTED_ENET'],
    [sample({ props: null }), 'INVALID_COMPONENT'],
    [sample({ props: { Designator: 'CN1' }, pinInfoMap: {} }), 'EMPTY_PIN_MAP'],
    [sample({ props: { Designator: 'CN1' }, pinInfoMap: [] }), 'EMPTY_PIN_MAP'],
    [sample({ props: { Designator: 'CN1' } }), 'EMPTY_PIN_MAP'],
  ]) {
    assert.throws(() => decode(value), { code });
  }
});
