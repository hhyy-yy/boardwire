// Verify the shipped 4f605d6 demonstration without opening EDA or writing any
// files. Only fixed repository paths are read, never paths from a recording.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { projectDigest } from '../src/eda/snapshot.mjs';
import { parseEnet, parseJsonStrict } from '../src/enet.mjs';
import { check } from '../src/engine.mjs';
import { sampleFiles } from '../src/samples.mjs';
import { trialSwap } from '../src/trial.mjs';

const read = name => readFileSync(new URL('../evidence/revision/' + name, import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const stages = ['initial', 'swapped', 'restored'];
const normal = ['VCC', 'SENSOR_RX', 'SENSOR_TX', 'GND'];
const swapped = ['VCC', 'SENSOR_TX', 'SENSOR_RX', 'GND'];
const sheet = { board: 'Board1', schematic: 'Schematic1', page: 'P1', editorVersion: '4.1.140' };
// Temporary rewritten pages were discarded. Pin the archived page digests
// and write logs alongside the actual image and netlist digests for this run.
const archive = '3d2d39ec579a8b4983dd2734fe6ecde322020b0ec68dd675510818b008ab1767';

class Mismatch extends Error {}
function verify(ok, message) {
  if (!ok) throw new Mismatch(message);
}

async function project(meta, file) {
  const digest = await projectDigest(file);
  verify(meta.projectHashBefore === digest && meta.projectHashAfter === digest && meta.projectFileCount === 5,
    '工程文件数或前后摘要与仓库样本不符。');
  verify(meta.mode === 'OFFLINE' && meta.closed === true && meta.clientVersion === '4.1.140.8cc86230' &&
    Object.entries(sheet).every(([key, value]) => meta[key] === value), '会话、版本或板图页信息不符。');
}

function inputs(name, item) {
  const png = read(name + '.png');
  verify(hash(png) === item.image && png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    png.subarray(-12).toString('hex') === '0000000049454e44ae426082', 'PNG 文件不完整或摘要不符。');
  const bytes = read(name + '.enet');
  verify(hash(bytes) === item.netlist, '网表摘要不符。');
  if (name === 'host') verify(item.netlistBytes === bytes.length, '主板网表字节数不符。');
  else verify(equal(item.meta, { ...sheet, netlistBytes: bytes.length }), '子板图页或网表字节数不符。');
  return { bytes, source: { file: name + '.enet', sha256: item.netlist, version: '2.0.0' } };
}

function pins(bytes, ref, recorded, expected) {
  const actual = parseEnet(bytes, ref).pins;
  verify(equal(recorded, expected) && actual.length === 4 &&
    expected.every((net, i) => actual.find(p => p.pin === String(i + 1))?.net === net),
    ref + ' 的实读网络、记录或预期不一致。');
}

function verifyWrites(phases, projectFile) {
  const page = readFileSync(join(dirname(projectFile), 'sch', 'Schematic1', 'P1.esch2'));
  verify(phases[0].write === null && phases[0].pageHash === hash(page), '初始页与子板原件不一致。');
  verify(new Set(phases.map(p => p.pageHash)).size === 3, '换版或恢复后图页摘要未更新。');
  let previous = ['dff97ebc0e1a9984', '7e36c1a5bb3de2c7'];
  const used = new Set(previous);
  for (const { write } of phases.slice(1)) {
    verify(equal(write.removed, previous), '删除的导线 ID 未衔接上一步。');
    verify(Array.isArray(write.created) && write.created.length === 2, '应新建两条导线。');
    for (const id of write.created) {
      verify(typeof id === 'string' && /^[0-9a-f]{16}$/u.test(id) && !used.has(id), '新导线 ID 无效或重复。');
      used.add(id);
    }
    verify(Number.isSafeInteger(write.waitedMs) && write.waitedMs >= 0 && write.textStyleWarnings === 0,
      '落盘等待时间或本次图页格式检查记录不符。');
    previous = write.created;
  }
}

const runs = new Set();
function verifyReport(name, item, replay, config, left, right) {
  const report = parseJsonStrict(read(name + '/report.json'));
  const { generator, schema, version, runId, createdAt, source, ...decision } = report;
  verify(generator === 'boardwire' && schema === 1 && version === replay.version && runId === item.runId &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(runId) && !runs.has(runId) &&
    Date.parse(replay.started) <= Date.parse(createdAt) && Date.parse(createdAt) <= Date.parse(replay.completed),
    '报告版本、编号或时间不符。');
  runs.add(runId);
  verify(equal(source, { mode: 'offline', configHash: replay.configHash, left: left.source, right: right.source }),
    '报告未对应本阶段归档的两份网表和同一配置。');
  const result = check(config, left.bytes, right.bytes);
  const trial = trialSwap(config, left.bytes, right.bytes, result);
  const changed = name === 'swapped';
  const codes = ['POWER_MATCH', ...(changed ? ['TX_TX', 'RX_RX'] : ['UART_MATCH', 'UART_MATCH']), 'GROUND_MATCH'];
  verify(result.status === (changed ? 'conflict' : 'pass') && result.counts.conflict === (changed ? 2 : 0) &&
    equal(result.wires.map(w => w.code), codes) && equal(item.codes, codes) &&
    item.status === result.status && equal(item.counts, result.counts), '复算的冲突数、状态或逐线诊断不符。');
  verify(changed ? equal(trial?.ids, ['2', '3']) && trial.counts.pass === 4 : trial === null,
    '换线试算不符合预期。');
  if (trial) result.trial = trial;
  verify(equal(decision, result), '报告端点、逐线结果、漏接或试算与复算不符。');
  console.log('✓ ' + name + '  J2  ' + item.j2.join(' · ') + '    冲突 ' + result.counts.conflict);
}

let step = '换版记录';
try {
  verify(process.argv.length === 2, '用法 node tools/verify-revision.mjs');
  const replay = parseJsonStrict(read('replay.json'));
  const { host, sensor, phases } = replay;
  verify(replay.version === '1.0.0' && Date.parse(replay.started) < Date.parse(replay.completed) &&
    equal(phases.map(p => p.stage), stages), '版本、时间或阶段顺序不符。');
  const files = sampleFiles('A01', true);
  const configBytes = readFileSync(files.config);
  verify(hash(configBytes) === replay.configHash, '线束声明摘要不符。');
  const config = parseJsonStrict(configBytes);
  step = '主板';
  await project(host, files.left);
  const left = inputs('host', host);
  pins(left.bytes, 'J1', host.pins, ['+3V3', 'MCU_TX', 'MCU_RX', 'GND']);
  step = '子板与写入过程';
  await project(sensor, files.right);
  verifyWrites(phases, files.right);
  let baseline;
  for (const [i, name] of stages.entries()) {
    step = name;
    const item = phases[i], right = inputs(name, item);
    pins(right.bytes, 'J2', item.j2, name === 'swapped' ? swapped : normal);
    pins(right.bytes, 'J22', item.j22, normal);
    // Compare parsed objects so a different key order cannot hide or invent
    // an electrical change. All other fields, including projectId, must match.
    const actual = parseJsonStrict(right.bytes);
    if (i === 0) baseline = actual;
    const expected = structuredClone(baseline);
    if (name === 'swapped') {
      const map = Object.values(expected.components).find(c => c.props.Designator === 'J2').pinInfoMap;
      [map[2].net, map[3].net] = [map[3].net, map[2].net];
    }
    verify(equal(actual, expected), '除预定两条网络外还有变化，或恢复与初版不一致。');
    verifyReport(name, item, replay, config, left, right);
  }
  step = '归档摘要';
  const table = [[host.netlist, host.image], ...phases.map(p => [p.netlist, p.image, p.pageHash, p.write])];
  verify(hash(JSON.stringify(table)) === archive, '归档的网表、图像、临时图页摘要或写入记录有变化。');
  console.log('4 份网表和 4 张图像的摘要与记录相符，3 份报告均复算通过。J22 不变，冲突数 0 → 2 → 0。');
  console.log('离线复核只能验证归档一致性。临时改版图页已清理，记录本身不能证明真实执行。');
} catch (error) {
  console.error('核验失败  ' + step + '  ' + (error instanceof Mismatch
    ? error.message : '请检查项目样例、配置和归档文件是否齐全且格式有效。'));
  process.exitCode = 1;
}
