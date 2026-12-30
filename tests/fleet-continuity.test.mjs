import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFleet } from '../src/fleet/engine.mjs';
import { measurementTemplate, checkMeasurements } from '../src/fleet/continuity.mjs';

const connector = (ref, pins) => ({ ref, pins: pins.map(pin => ({ pin, net: 'GND', role: 'ground' })) });
const site = (board, ref) => ({ board, ref });

function fixture(pins = ['01', '1', 'A']) {
  return {
    schema: 2, title: '断电对照',
    boards: [
      { id: 'L', name: '同名', connectors: [connector('J1', pins)] },
      { id: 'R', name: '同名', connectors: [connector('J1', pins)] },
    ],
    harnesses: [{
      id: 'H1', name: '成品线', left: site('L', 'J1'), right: site('R', 'J1'),
      wires: pins.map((p, i) => ({ id: String(i + 1), left: p, right: p })),
    }],
  };
}

const csvCell = x => '"' + x.replaceAll('"', '""') + '"';
function lines(fleet) {
  return measurementTemplate(fleet).trimEnd().split('\r\n');
}
function fill(fleet, answers, eol = '\n') {
  const [head, ...records] = lines(fleet);
  return [head, ...records.map((row, i) => row + csvCell(answers[i] ?? ''))].join(eol);
}

test('模板使用 UTF-8 BOM、五列与 CRLF，默认全部留空，导入允许有无 BOM 及换行格式变化', () => {
  const fleet = fixture();
  const before = structuredClone(fleet);
  const template = measurementTemplate(fleet);
  assert.ok(template.startsWith('\uFEFF线束ID,线号,固定左针,期望右针,实测右针\r\n'));
  assert.match(template, /H:H1 \[M1-[0-9a-f]{16}\],W:1,P:01,P:01,\r\n/);
  assert.ok(template.endsWith(',\r\n'));
  const empty = checkMeasurements(fleet, template);
  assert.equal(empty.status, 'review');
  assert.deepEqual(empty.summary, { total: 3, pass: 0, conflict: 0, review: 3 });
  assert.ok(empty.rows.every(row => row.measured === '' && row.status === 'review'));
  for (const eol of ['\r\n', '\n', '\r']) {
    const csv = fill(fleet, ['P:01', '1', 'A'], eol).slice(1);
    const result = checkMeasurements(fleet, csv);
    assert.equal(result.status, 'pass');
    assert.deepEqual(result.summary, { total: 3, pass: 3, conflict: 0, review: 0 });
    assert.deepEqual(result.rows.map(r => [r.harness, r.id, r.left, r.right, r.measured]),
      [['H1', '1', '01', '01', 'P:01'], ['H1', '2', '1', '1', '1'], ['H1', '3', 'A', 'A', 'A']]);
  }
  assert.deepEqual(fleet, before);
});

test('重排行不改变判定，漏行和空值分别待确认，重复行和越界行拒绝', () => {
  const f = fixture();
  const [head, first, second, third] = lines(f);
  const csv = [head, third + 'A', first + '01', second + '1'].join('\n');
  const sorted = checkMeasurements(f, csv);
  assert.equal(sorted.status, 'pass');
  assert.deepEqual(sorted.rows.map(row => row.id), ['1', '2', '3']);
  const partial = checkMeasurements(f, [head, third + 'A', first].join('\n'));
  assert.deepEqual(partial.summary, { total: 3, pass: 1, conflict: 0, review: 2 });
  assert.match(partial.rows[0].reason, /尚未填写/);
  assert.match(partial.rows[1].reason, /缺少/);
  assert.throws(() => checkMeasurements(f, csv + '\n' + first + '1'), { code: 'DUPLICATE_MEASUREMENT' });
  assert.throws(() => checkMeasurements(f, csv.replace('W:1', 'W:9')), { code: 'MEASUREMENT_TEMPLATE_MISMATCH' });
});

test('明确断路、错针、多端和重复落针均报冲突，重复落针不能让先填的行保持通过', () => {
  const f = fixture();
  for (const word of ['OPEN', '断路', '开路']) {
    const r = checkMeasurements(f, fill(f, [word, '1', '']));
    assert.equal(r.status, 'conflict');
    assert.deepEqual(r.summary, { total: 3, pass: 1, conflict: 1, review: 1 });
    assert.match(r.rows[0].reason, /断路/);
  }
  const crossed = checkMeasurements(f, fill(f, ['1', '01', 'A']));
  assert.equal(crossed.summary.conflict, 2);
  const repeated = checkMeasurements(f, fill(f, ['01', '01', 'A']));
  assert.equal(repeated.summary.conflict, 2);
  assert.match(repeated.rows[0].reason, /重复落针/);
  const all = checkMeasurements(f, fill(f, ['01', '1|01|A', 'A']));
  assert.equal(all.summary.conflict, 3);
  assert.match(all.rows[1].reason, /多个右端/);
  assert.match(all.rows[2].reason, /重复落针/);
  const mixed = checkMeasurements(f, fill(f, ['01', 'P:1|P:01', '未列针号']));
  assert.equal(mixed.summary.conflict, 3);
  const ambiguous = checkMeasurements(f, fill(f, ['01', '["1","A"]', 'A']));
  assert.equal(ambiguous.summary.conflict, 2);
  assert.throws(() => checkMeasurements(f, fill(f, ['01|P:01'])), { code: 'DUPLICATE_MEASUREMENT_PIN' });
});

test('跨线束检查同一物理针及正反方向复用，板号或位号不同的同名针不碰撞', () => {
  const f = fixture(['01', '1']);
  const [a] = f.harnesses;
  f.harnesses.push({ ...a, id: 'H2', wires: [{ ...a.wires.pop(), id: '1' }] });
  assert.equal(checkMeasurements(f, fill(f, ['01', '1'])).status, 'pass');
  assert.equal(checkMeasurements(f, fill(f, ['01', '01'])).summary.conflict, 2);
  const second = f.harnesses[1];
  [second.left, second.right] = [second.right, second.left];
  assert.equal(checkMeasurements(f, fill(f, ['1', '1'])).summary.conflict, 2);
  const other = fixture(['01']);
  for (const b of other.boards) b.connectors.push(connector('J2', ['01']));
  other.harnesses.push({ ...other.harnesses[0], id: 'H2', left: site('L', 'J2'), right: site('R', 'J2') });
  assert.equal(checkMeasurements(other, fill(other, ['01', '01'])).status, 'pass');
  other.boards.push({ id: 'R2', name: '同名', connectors: [connector('J1', ['01'])] });
  other.harnesses[1].right = site('R2', 'J1');
  assert.equal(checkMeasurements(other, fill(other, ['01', '01'])).status, 'pass');
});

test('按整份设计绑定模板，拒绝同名不同板、旧线序、旧行拼接和被改写的期望针号', () => {
  const original = fixture();
  const old = fill(original, ['01', '1', 'A']);
  for (const change of [
    f => { f.boards[0].id = 'L2'; f.harnesses[0].left.board = 'L2'; },
    f => { f.boards[1].connectors[0].ref = 'J2'; f.harnesses[0].right.ref = 'J2'; },
    f => { f.boards[0].connectors[0].pins[1].net = 'RETURN'; },
    f => { f.harnesses[0].wires[1].locked = true; },
    f => { f.harnesses[0].wires[1].right = 'A'; f.harnesses[0].wires[2].right = '1'; },
  ]) {
    const fresh = fixture();
    change(fresh);
    assert.throws(() => checkMeasurements(fresh, old), { code: 'MEASUREMENT_TEMPLATE_MISMATCH' });
    const mixed = lines(fresh);
    mixed[1] = old.split('\n')[1];
    assert.throws(() => checkMeasurements(fresh, mixed.join('\n')), { code: 'MEASUREMENT_TEMPLATE_MISMATCH' });
  }
  for (const broken of ['P:1,P:01', 'P:01,P:1']) {
    assert.throws(() => checkMeasurements(original, old.replace('P:01,P:01', broken)), { code: 'MEASUREMENT_TEMPLATE_MISMATCH' });
  }
  const equivalent = fixture();
  equivalent.harnesses[0].wires[0] = { locked: false, right: '01', id: '1', left: '01' };
  equivalent.boards[1].connectors[0].pins[0].required = true;
  assert.equal(checkMeasurements(equivalent, old).status, 'pass');
});

test('CSV 文字前缀保护标识，引号和逗号可往返，特殊针号允许用 JSON 数组逐字填写', () => {
  const names = ['=A1', '+B1', '-2', '@命名', 'A|B', '断路', 'P:02', '针,"名"', '["外"]'];
  const f = fixture(names);
  f.harnesses[0].id = '=核对,"H"';
  f.harnesses[0].wires[0].id = '+1,2';
  const csv = measurementTemplate(f);
  assert.match(csv, /"H:=核对,""H"" \[M1-[a-f0-9]{16}\]","W:\+1,2",P:=A1,P:=A1,/);
  assert.ok(!/(?:^|,)"?[=+@-]/m.test(csv));
  const raw = names.map(pin => JSON.stringify([pin]));
  const result = checkMeasurements(f, fill(f, raw));
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.rows.map(x => x.measured), raw);
  assert.deepEqual(result.rows.map(x => x.left), names);
  for (const value of ['=A1', '+B1', '-2', '@命名', '  =2', '＝2']) {
    assert.throws(() => checkMeasurements(f, fill(f, [value])), { code: 'MEASUREMENT_FORMULA' });
  }
  assert.equal(checkMeasurements(f, fill(f, ['P:=A1', 'P:+B1', 'P:-2', 'P:@命名'])).summary.pass, 4);
});

test('拒绝坏表头、空文件、畸形引号、无效单元格和超限记录，空线束没有可比较项', () => {
  const f = fixture(), [head, first] = lines(f);
  const bad = data => assert.throws(() => checkMeasurements(f, data), e => Boolean(e.code && e.message));
  for (const text of [
    null, '', head, head + '\n', 'X\n' + first, head + '\n' + first.slice(0, -1),
    head + '\n' + first + '"01"x', head + '\n' + first + '"01', head + '\n' + first + '0"1',
    head + '\n' + first + '01,2', head + '\n' + first + '"01\n1"',
    'x'.repeat(8 * 1024 * 1024 + 1), head + '\n' + Array(1025).fill(first).join('\n'),
  ]) bad(text);
  for (const value of [' ', 'P:', '01||1', '01|', '[]', '[1]', '[null]', '[""]', '[oops', '01\t', '0\u202e1', 'x'.repeat(257)]) {
    assert.throws(() => checkMeasurements(f, fill(f, [value])), { code: 'INVALID_MEASUREMENT' });
  }
  f.harnesses = [];
  assert.throws(() => measurementTemplate(f), { code: 'NO_MEASURABLE_WIRES' });
  for (const b of f.boards) for (const p of b.connectors[0].pins) p.required = false;
  assert.throws(() => measurementTemplate(f), { code: 'NO_MEASURABLE_WIRES' });
});

test('前缀或 JSON 表达式本身恰好是真实针号时，禁止把字面针号误读成其他针脚', () => {
  const f = fixture(['1', 'P:1', '["1"]']);
  for (const value of ['P:1', '["1"]']) {
    assert.throws(() => checkMeasurements(f, fill(f, [value])), { code: 'AMBIGUOUS_MEASUREMENT' });
  }
  const csv = fill(f, ['1', '["P:1"]', JSON.stringify(['["1"]'])]);
  assert.equal(checkMeasurements(f, csv).status, 'pass');
});

test('纸面判定和手填记录独立，通断一致不能覆盖缺项或电气冲突', () => {
  const f = fixture(['1', '2']);
  f.harnesses[0].wires.pop();
  f.boards[0].connectors[0].pins[0] = { pin: '1', net: 'VBUS', role: 'power-out', domain: '5V' };
  const before = checkFleet(f);
  assert.equal(before.summary.missing, 2);
  assert.equal(before.wires[0].code, 'POWER_GROUND');
  const result = checkMeasurements(f, fill(f, ['1']));
  assert.equal(result.status, 'pass');
  assert.equal(result.summary.total, 1);
  assert.deepEqual(checkFleet(f), before);
});

test('1024 行模板可往返，512 端观测只影响同一座的记录，拒绝第 513 端', () => {
  const fleet = fixture();
  for (const b of fleet.boards) b.connectors = [];
  fleet.harnesses = [];
  const pins = Array.from({ length: 512 }, (_, i) => String(i));
  for (let i = 0; i < 8; i++) {
    const ref = 'J' + i;
    for (const b of fleet.boards) b.connectors.push(connector(ref, pins));
    fleet.harnesses.push({
      id: '线束' + i, name: '多座', left: site('L', ref), right: site('R', ref),
      wires: pins.slice(0, 128).map(id => ({ id, left: id, right: id })),
    });
  }
  const answers = Array.from({ length: 1024 }, (_, i) => String(i % 128));
  assert.equal(checkMeasurements(fleet, fill(fleet, answers, '\r\n') + '\r\n').summary.pass, 1024);
  answers[0] = pins.join('|');
  assert.deepEqual(checkMeasurements(fleet, fill(fleet, answers)).summary,
    { total: 1024, pass: 896, review: 0, conflict: 128 });
  answers[0] += '|extra';
  assert.throws(() => checkMeasurements(fleet, fill(fleet, answers)), { code: 'INVALID_MEASUREMENT' });
});
