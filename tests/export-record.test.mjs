import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { projectDigest } from '../src/eda/snapshot.mjs';
import { parseJsonStrict } from '../src/enet.mjs';
import { check } from '../src/engine.mjs';
import { digest } from '../src/inputs.mjs';
import { sampleFiles } from '../src/samples.mjs';

const record = parseJsonStrict(readFileSync(new URL('../evidence/export-failure.json', import.meta.url)));
const [before, failure, recovered] = record.results;
const projects = sampleFiles('A01', true), files = sampleFiles('A01');
const left = readFileSync(files.left), right = readFileSync(files.right), config = readFileSync(files.config);

// Reconstruct the five-file fingerprint in memory. Never open EDA, create a
// damaged project, or execute a command from the archived JSON.
function damagedDigest() {
  const page = 'sch/Schematic1/P1.esch2';
  const names = [basename(projects.right), 'panel/Panel1.epan2', 'pcb/PCB1.epcb2', page, 'sch/Schematic1/Schematic1.ecfg'];
  const rows = names.sort().map(name => {
    let bytes = readFileSync(join(dirname(projects.right), name));
    if (name === page) {
      const target = '"lineGroup":"dff97ebc0e1a9984","startX":492,';
      const text = bytes.toString('utf8');
      assert.equal(text.split(target).length, 2);
      bytes = text.replace(target, '"lineGroup":"dff97ebc0e1a9984",');
    }
    return JSON.stringify([name, digest(bytes)]) + '\n';
  });
  return digest(rows.join(''));
}

test('导出失败实录 · 原件未变，缺少 LINE.startX 的副本摘要可复算，恢复后与初版相同', async () => {
  const original = { host: await projectDigest(projects.left), sensor: await projectDigest(projects.right),
    left: digest(left), right: digest(right), config: digest(config) };
  assert.deepEqual(record.before, original);
  assert.deepEqual(record.after, original);
  const broken = damagedDigest();
  assert.notEqual(broken, original.sensor);
  assert.deepEqual(record.damage, { pin: 'J2.2', removed: 'LINE.startX', before: broken, after: broken, restored: original.sensor });
});

test('导出失败实录 · 同一输出目录三次独立运行，退出码 0 → 2 → 0', () => {
  assert.deepEqual(record.results.map(row => [row.stage, row.code, row.side]),
    [['before', 0, null], ['failure', 2, 'right'], ['recovered', 0, null]]);
  const out = before.command.match(/ --out (out\/verify-export-[\w-]+\/current)$/u)?.[1];
  assert.ok(out);
  assert.equal(before.command, 'node bin/boardwire.mjs demo A01 --out ' + out);
  assert.equal(recovered.command, before.command);
  const fixture = out.replace(/\/current$/u, '/sensor/BoardWire-Sensor.eprj3');
  assert.equal(failure.command, 'node bin/boardwire.mjs check --left examples/projects/host/BoardWire-Host/BoardWire-Host.eprj3' +
    ' --right ' + fixture + ' --config examples/config/straight.json --out ' + out);
  assert.equal(new Set(record.results.map(row => row.report.runId)).size, 3);
  for (const { report } of record.results) {
    assert.match(report.runId, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
    assert.equal(report.source.configHash, digest(config));
    assert.ok(Date.parse(record.started) <= Date.parse(report.createdAt) &&
      Date.parse(report.createdAt) <= Date.parse(record.completed));
  }
});

test('导出失败实录 · 左板完成导出，右板格式失败，未沿用任何成功判定', () => {
  const { status, error, source } = failure.report;
  assert.equal(status, 'error');
  assert.equal(source.mode, 'live');
  assert.equal(source.left.file, basename(projects.left));
  // The temporary live export was discarded. Only its recorded digest remains.
  assert.equal(source.left.sha256, 'df8a7ca974485123383e910eb72dcadd57f6f7b5d04f6362fe196bbb1e41fe3a');
  assert.equal(source.left.eda.netlistBytes, 9335);
  assert.equal(source.left.eda.mode, 'OFFLINE');
  assert.equal(source.left.eda.closed, true);
  assert.equal(source.left.eda.projectHashBefore, record.before.host);
  assert.equal(source.left.eda.projectHashAfter, record.after.host);
  assert.equal(Object.hasOwn(source, 'right'), false);
  assert.equal(error.side, 'right');
  assert.equal(error.code, 'EDA_PAGE_FORMAT');
  for (const field of ['left', 'right', 'counts', 'wires', 'missing', 'trial']) {
    assert.equal(Object.hasOwn(failure.report, field), false, field);
  }
});

for (const { stage, report } of [before, recovered]) {
  test('导出失败实录 · ' + stage + ' 离线 A01 全部判定与当前网表复算一致', () => {
    const result = check(parseJsonStrict(config), left, right);
    assert.equal(result.status, 'pass');
    assert.equal(result.counts.pass, 4);
    assert.deepEqual(report, {
      generator: 'boardwire', schema: 1, version: '1.0.0', sample: 'A01',
      runId: report.runId, createdAt: report.createdAt,
      source: { mode: 'offline', configHash: digest(config),
        left: { file: basename(files.left), sha256: digest(left), version: '2.0.0' },
        right: { file: basename(files.right), sha256: digest(right), version: '2.0.0' } },
      ...result,
    });
  });
}
