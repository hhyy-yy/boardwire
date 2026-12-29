// Offline audit of this release's recorded runs. No command, filename or URL
// from the two reports is executed or used as a path to a local file.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { projectDigest } from '../src/eda/snapshot.mjs';
import { parseJsonStrict } from '../src/enet.mjs';
import { check } from '../src/engine.mjs';
import { sampleFiles } from '../src/samples.mjs';
import { trialSwap } from '../src/trial.mjs';

const revision = 'bc3a09296e2271e0c6a218b84379d8f72802fed4';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const match = ['POWER_MATCH', 'UART_MATCH', 'UART_MATCH', 'GROUND_MATCH'];
const cases = {
  A01: [0, match],
  A03: [1, ['POWER_MATCH', 'TX_TX', 'RX_RX', 'GROUND_MATCH']],
  A04: [0, match],
  A08: [0, match],
  A02: [1, ['POWER_GROUND', 'UART_MATCH', 'UART_MATCH', 'POWER_GROUND']],
  A05: [1, ['POWER_MATCH', 'UART_MATCH', 'GROUND_MATCH']],
  A06: [3, ['POWER_MATCH', 'ROLE_UNKNOWN', 'UART_MATCH', 'GROUND_MATCH']],
  A07: [2, 'REF_NOT_FOUND'],
  'A07-invalid': [2, 'INVALID_ENET'],
};
const ids = Object.keys(cases);
const states = ['pass', 'conflict', 'error', 'review'];
const runIds = new Set();
const liveDigests = [];
// The 16 temporary live .enet files are not bundled. Pin only the archived
// (sample, left digest, left bytes, right digest, right bytes) table, in order.
// The actual local snapshot hashes are independently recomputed below.
const liveTableHash = '6d2add2338658c3f309deb2ddb4103e554d5be1dbad1a273f80d285946a55d0f';

class Mismatch extends Error {}
function requireMatch(condition, message) {
  if (!condition) throw new Mismatch(message);
}

function readRun(mode) {
  const run = parseJsonStrict(readFileSync(new URL('../evidence/' + mode + '.json', import.meta.url)));
  requireMatch(run.mode === mode && run.revision === revision && run.node === 'v26.13.1',
    '归档模式、提交版本或 Node.js 环境不符。');
  requireMatch(Date.parse(run.started) < Date.parse(run.completed), '验收时间范围无效。');
  requireMatch(Array.isArray(run.results) && equal(run.results.map(row => row.name), ids),
    '应按验收顺序包含 A01 至 A08 和 A07-invalid 各一次。');
  return run;
}

function replay(name) {
  const invalid = name === 'A07-invalid';
  const files = sampleFiles(invalid ? 'A01' : name);
  if (invalid) files.right = fileURLToPath(new URL('../examples/invalid/unreadable.enet', import.meta.url));
  const raw = readFileSync(files.config);
  const config = parseJsonStrict(raw);
  const left = readFileSync(files.left), right = readFileSync(files.right);
  const inputs = { files, configHash: hash(raw), leftHash: hash(left), rightHash: hash(right) };
  const [exit, expected] = cases[name];
  let outcome;
  try { outcome = check(config, left, right); }
  catch (e) {
    requireMatch(exit === 2 && e.side === 'right' && e.code === expected,
      '离线复算的失败端或错误码与预期不同。');
    return { ...inputs, outcome: { title: config.title, status: 'error',
      error: { side: e.side, code: e.code, message: e.message } } };
  }
  requireMatch(outcome.status === states[exit] && equal(outcome.wires.map(w => w.code), expected),
    '离线复算的线序诊断不符合案例目标。');
  const trial = trialSwap(config, left, right, outcome);
  if (name === 'A02' || name === 'A03') {
    requireMatch(equal(trial?.ids, name === 'A02' ? ['1', '4'] : ['2', '3']) &&
      trial.counts.pass === 4 && trial.wires.every(w => w.status === 'pass'), '候选试算未消除全部冲突。');
    outcome.trial = trial;
  } else requireMatch(trial === null, '本例不应提供换线候选。');
  return { ...inputs, outcome };
}

function verifyRow(run, row, name, input) {
  const invalid = name === 'A07-invalid';
  const live = run.mode === 'live' && !invalid;
  const [exit, expected] = cases[name];
  const { generator, schema, version, sample, createdAt, runId, source, ...decision } = row.report;
  requireMatch(generator === 'boardwire' && schema === 1 && version === '1.0.0' &&
    sample === (invalid ? undefined : name), '报告版本或样例号不符。');
  requireMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(runId) && !runIds.has(runId),
    '运行编号缺失或重复。');
  runIds.add(runId);
  requireMatch(Date.parse(run.started) <= Date.parse(createdAt) && Date.parse(createdAt) <= Date.parse(run.completed) &&
    Number.isSafeInteger(row.elapsedMs) && row.elapsedMs >= 0, '本次时间或耗时无效。');
  const args = invalid ? 'check --left examples/netlists/host.enet --right examples/invalid/unreadable.enet --config examples/config/straight.json'
    : 'demo ' + name + (live ? ' --live' : '');
  const prefix = 'node bin/boardwire.mjs ' + args + ' --out out/verify-' + run.mode + '-';
  requireMatch(row.command.startsWith(prefix) && row.command.endsWith('/' + name) &&
    /^[a-f0-9]{8}$/u.test(row.command.slice(prefix.length, -name.length - 1)), '所记录的命令与案例或模式不符。');
  requireMatch(row.code === exit && equal(row.expected, expected), '记录的退出码或预期诊断不符。');
  requireMatch(source.mode === (live ? 'live' : 'offline') && source.configHash === input.configHash,
    '输入模式或配置文件的 SHA-256 不符。');
  // Exact equality also rejects stale counts, wires and trials on error pages.
  requireMatch(equal(decision, input.outcome), '端点、逐线结论、漏接清单、试算或错误信息与复算结果不符。');
  return source;
}

async function verifySources(name, source, input) {
  const live = source.mode === 'live';
  const files = live ? sampleFiles(name, true) : input.files;
  for (const side of ['left', 'right']) {
    const origin = source[side], path = files[side];
    const label = side === 'left' ? '左板' : '右板';
    requireMatch(origin.file === basename(path) &&
      origin.version === (input.outcome.status === 'error' ? undefined : '2.0.0'),
      label + '文件名或原生网表版本不符。');
    if (!live) {
      requireMatch(!Object.hasOwn(origin, 'eda') && origin.sha256 === input[side + 'Hash'],
        label + '离线网表摘要不符或混入了工程记录。');
      continue;
    }
    const eda = origin.eda;
    requireMatch(eda?.mode === 'OFFLINE' && eda.closed === true &&
      eda.clientVersion === '4.1.140.8cc86230' && eda.editorVersion === '4.1.140',
      label + '客户端版本、会话模式或关闭状态不符。');
    const digest = await projectDigest(path);
    requireMatch(eda.board === 'Board1' && eda.schematic === 'Schematic1' && eda.page === 'P1' &&
      eda.projectFileCount === 5 && eda.projectHashBefore === digest && eda.projectHashAfter === digest,
      label + '板、原理图、图页或工程前后摘要与示例不符。');
    requireMatch(/^[0-9a-f]{64}$/u.test(origin.sha256) && Number.isSafeInteger(eda.netlistBytes) &&
      eda.netlistBytes > 0, label + '工程导出网表的摘要或字节数无效。');
  }
  if (live) liveDigests.push([name, source.left.sha256, source.left.eda.netlistBytes,
    source.right.sha256, source.right.eda.netlistBytes]);
}

let stage = '验收总表';
try {
  requireMatch(process.argv.length === 2, '用法 node tools/verify-evidence.mjs');
  const runs = [readRun('offline'), readRun('live')];
  for (const [i, name] of ids.entries()) {
    stage = name + ' · 本地复算';
    const input = replay(name);
    for (const run of runs) {
      stage = name + ' · ' + run.mode;
      const source = verifyRow(run, run.results[i], name, input);
      await verifySources(name, source, input);
    }
    console.log('✓ ' + name + '  ' + input.outcome.status + '  两组记录与本地复算相符');
  }
  stage = '工程导出摘要表';
  requireMatch(liveDigests.length === 8 && hash(JSON.stringify(liveDigests)) === liveTableHash,
    '本次归档的 16 条导出网表摘要或字节数发生变化。');
  console.log('8 项验收及 1 个坏网表分支通过复核。两组共 18 条记录，A07-invalid 均为离线输入。');
  console.log('已复算工程、配置和离线网表摘要。16 份临时网表仅核对归档摘要表，重新导出请运行 node tools/verify.mjs --live。');
} catch (error) {
  console.error('核验失败  ' + stage + '  ' + (error instanceof Mismatch
    ? error.message : '请检查示例和归档是否齐全、编码正确且格式有效。'));
  process.exitCode = 1;
}
