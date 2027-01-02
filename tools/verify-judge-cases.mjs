// Exercise the public CLI in fresh directories. No EDA, network or model key.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
let version;
const cases = [
  // id, title, exit code, status, matches, conflicts, pending, plan
  ['initial', '初版整机', 0, 'pass', 10, 0, 0, 'ALREADY_PASS'],
  ['change', '两块外设同时换版', 1, 'conflict', 6, 4, 0, 'MINIMUM'],
  ['unknown', '角色待核对', 3, 'review', 7, 0, 3, 'ROLE_UNKNOWN'],
];

// Independent expectations for the ten straight connections, in pin order.
// The two B boards swap the nets on pins 2 and 3 of J3 and J4 respectively.
const stock = [
  ['H1', 'J1', 'J3', ['+3V3', 'HUB_TX', 'HUB_RX', 'HUB_RTS', 'HUB_CTS', 'GND'],
    ['VCC_RADIO', 'RADIO_RX', 'RADIO_TX', 'RADIO_CTS', 'RADIO_RTS', 'GND']],
  ['H2', 'J2', 'J4', ['+3V3', 'I2C_SCL', 'I2C_SDA', 'GND'],
    ['VDD_ENV', 'ENV_SCL', 'ENV_SDA', 'GND']],
];
const conflicts = {'H1/2':'TX_TX', 'H1/3':'RX_RX', 'H2/2':'I2C_LINE_MISMATCH', 'H2/3':'I2C_LINE_MISMATCH'};
const unknown = ['J1.2', 'J3.3', 'J4.2'];

function checkWires(id, wires) {
  const missingRoles = [];
  assert.equal(wires.length, 10, '逐线记录数量不符');
  for (const [h, left, right, a, b] of stock) {
    for (const [index, net] of a.entries()) {
      const n = index + 1, key = h + '/' + n;
      const w = wires.find(x => x.harness === h && x.id === String(n));
      assert.ok(w, key + ' 缺少逐线记录');
      const swapped = n === 2 || n === 3 ? 5 - n : n;
      const pin = id === 'fixed' ? swapped : n;
      const rightNet = b[(id === 'change' ? swapped : n) - 1];
      assert.deepEqual([w.left.ref, w.left.pin, w.left.net, w.right.ref, w.right.pin, w.right.net],
        [left, String(n), net, right, String(pin), rightNet], key + ' 端点或网名不符');
      const pending = unknown.includes(left + '.' + n) || unknown.includes(right + '.' + pin);
      const code = id === 'unknown' && pending ? 'ROLE_UNKNOWN' : id === 'change' && conflicts[key];
      const status = code === 'ROLE_UNKNOWN' ? 'review' : code ? 'conflict' : 'pass';
      assert.equal(w.status, status, key + ' 判定不符');
      if (code) assert.equal(w.code, code, key + ' 原因不符');
      for (const end of [w.left, w.right]) {
        if (end.role === 'unknown') missingRoles.push(end.ref + '.' + end.pin);
      }
    }
  }
  assert.deepEqual(missingRoles, id === 'unknown' ? unknown : [], '待核对的针脚不符');
}

function run(dir, args, expectedExit) {
  const r = spawnSync(process.execPath, ['bin/boardwire.mjs', 'fleet', ...args, '--out', dir],
    {cwd:root, encoding:'utf8', windowsHide:true, timeout:30000});
  if (r.error) throw r.error;
  assert.equal(r.status, expectedExit, `预期退出 ${expectedExit}，实际 ${r.status}。${r.stderr.trim()}`);
  const data = read(join(dir, 'audit.json'));
  assert.equal(data.version, version, 'CLI 报告与仓库版本不一致');
  const rows = r.stdout.split(/\r?\n/u).map(row => row.trim().replace(/\s+/gu, ' '));
  const s = data.report.summary;
  const verdict = s.conflict ? s.conflict + ' 处冲突' : s.review ? s.review + ' 条待确认' : s.pass + ' 条匹配';
  assert.ok(rows.includes('当前线序 ' + verdict), '终端与报告的判定汇总不一致');
  assert.ok(rows.some(row => row.startsWith('当前版 [' + data.plan.code + '] ')), '终端与报告的改线结论不一致');
  for (const w of data.report.wires.filter(w => w.status !== 'pass')) {
    const line = `${w.harness} / ${w.id} ${w.left.ref}.${w.left.pin} → ${w.right.ref}.${w.right.pin} [${w.code}]`;
    assert.ok(rows.some(row => row.startsWith(line)), '终端未显示 ' + line);
  }
  return data;
}

function recheck(dir, plan) {
  assert.equal(plan.cost, 4, '最少改针数不符');
  assert.deepEqual(plan.moves, ['H1','H2'].flatMap(harness => [
    {harness, id:'2', from:'2', to:'3'}, {harness, id:'3', from:'3', to:'2'},
  ]), '改线位置不符');
  // Reopen the exported candidate, not just the original report’s prediction.
  const fixed = run(join(dir, 'fixed'), ['check', join(dir, 'candidate.json'),
    '--alternatives', join(dir, 'alternatives.json')], 0);
  assert.equal(fixed.report.status, 'pass');
  assert.deepEqual(fixed.report.summary, {total:10, pass:10, conflict:0, review:0, missing:0});
  checkWires('fixed', fixed.report.wires);
  assert.deepEqual(fixed.matrix.map(r => [r.replaced, r.before.summary.conflict]), [
    [[],0], [['radio'],2], [['sensor'],2], [['radio','sensor'],4],
  ], '改线副本的四种版次复查结果不符');
  assert.equal(fixed.across.code, 'NO_COMMON_MATCH', '不应存在跨四版通用线序');
  return fixed;
}

function verify(temp, entry, index) {
  const [id, title, exit, status, pass, conflict, review, code] = entry;
  const dir = join(temp, id);
  const {sources, revisions, report, plan} = run(dir, ['demo', id], exit);
  const suffix = id === 'change' ? '-b' : '';
  assert.deepEqual(revisions, {hub:'hub', radio:'radio' + suffix, sensor:'sensor' + suffix}, '输入版次不符');
  assert.deepEqual(sources.map(s => [s.type, s.file]), ['hub','radio','sensor','radio-b','sensor-b']
    .map(n => ['offline', n + '.enet']), '离线网表来源不符');
  assert.equal(report.status, status, '整机判定不符');
  assert.deepEqual(report.summary, {total:10, pass, conflict, review, missing:0}, '判定汇总不符');
  assert.deepEqual(report.missing, [], '不应漏接必接端点');
  checkWires(id, report.wires);
  assert.equal(plan.code, code, '改线结论不符');
  assert.equal(existsSync(join(dir, 'candidate.json')), id === 'change', '改线副本输出不符');
  const fixed = id === 'change' ? recheck(dir, plan) : null;

  const s = report.summary;
  const counts = [s.pass + ' 条匹配', s.conflict && s.conflict + ' 处冲突',
    s.review && s.review + ' 条待确认'].filter(Boolean).join('，');
  console.log(`[${index+1}/3] ${id}  ${title}  |  退出 ${exit}  |  ${counts}`);
  if (fixed) {
    console.log('      H1/2 发送接发送，H1/3 接收接接收，H2/2、H2/3 时钟与数据接反');
    const oldConflicts = fixed.matrix.at(-1).before.summary.conflict;
    console.log(`      J3、J4 各交换 2、3 号针，复检 ${fixed.report.summary.pass} 条匹配，换回两块旧板有 ${oldConflicts} 处冲突`);
  }
  if (id === 'unknown') console.log('      ' + unknown.join('、') + ' 角色未确认，不生成改线副本');
}

let current = '准备';
try {
  if (process.argv.length !== 2) throw Error('用法 node tools/verify-judge-cases.mjs');
  version = read(join(root, 'package.json')).version;
  assert.ok(typeof version === 'string' && version, '无法读取仓库版本');
  const temp = mkdtempSync(resolve(tmpdir(), 'boardwire-cases-'));
  try {
    console.log(`板间对线 ${version}  /  三例离线验收  /  Node ${process.version}`);
    for (const [i, entry] of cases.entries()) {
      current = entry[0];
      verify(temp, entry, i);
    }
    current = '清理';
  } finally {
    rmSync(temp, {recursive:true, force:true, maxRetries:3});
  }
  console.log('3/3 案例符合预期，一键验收通过。');
} catch (error) {
  console.error('验收失败  ' + current + '  ' + error.message);
  process.exitCode = 1;
}
