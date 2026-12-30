import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonStrict } from '../src/enet.mjs';
import { EDITION } from '../src/fleet/analyze.mjs';
import { version as legacy } from '../src/run.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = parseJsonStrict(readFileSync(join(root, 'package.json')));
const hash = path => createHash('sha256').update(readFileSync(join(root, path))).digest('hex');
const cli = (...args) => execFileSync(process.execPath, ['bin/boardwire.mjs', ...args], {
  cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000
});

test('项目、命令行与多板工作台使用同一发布版本，帮助单列旧版报告', () => {
  assert.equal(EDITION, '2.0.0');
  assert.equal(manifest.version, EDITION);
  assert.equal(manifest.legacyWorkbench, '1.0.0');
  assert.equal(legacy, manifest.legacyWorkbench);
  for (const flag of ['--version', '-v']) assert.equal(cli(flag).trim(), EDITION);
  const help = cli('--help');
  assert.ok(help.includes('BoardWire ' + EDITION));
  assert.ok(help.includes('旧版双板报告 v' + legacy));
  assert.ok(cli('fleet', '--help').includes(EDITION));
  const html = readFileSync(join(root, 'BoardWire-2.html'), 'utf8');
  // Check the software edition, not the unrelated .enet format version.
  assert.equal(html.match(/^const EDITION\s*=\s*['"]([^'"]+)['"];/m)?.[1], EDITION);
});

test('旧版工作台和已发布 ZIP 逐字节保留 v1.0.0 的基线', () => {
  assert.equal(hash('BoardWire.html'), '2543d2737ae2bedffc188f783d77eeb3366efbdeebb474661058cd24e65e0b89');
  assert.equal(hash('downloads/BoardWire-1.0.0.zip'), '63aa18e03acb9d88e3b08c6b3e918b968ed1eda2db9b9d4fbe0ea0c7d63377c3');
});

test('新版入口分别生成双板 v1 报告与整机 v2 复核单，原报告不被后一次运行改写', t => {
  const temp = realpathSync(tmpdir());
  const dir = mkdtempSync(join(temp, 'boardwire-versions-'));
  t.after(() => {
    const actual = realpathSync(dir);
    assert.equal(dirname(actual), temp);
    assert.match(basename(actual), /^boardwire-versions-\w{6}$/);
    rmSync(actual, { recursive: true });
  });
  const old = join(dir, 'old'), current = join(dir, 'current');
  cli('demo', 'A01', '--out', old);
  const report = readFileSync(join(old, 'report.json'));
  const page = readFileSync(join(old, 'report.html'), 'utf8');
  const data = parseJsonStrict(report);
  assert.equal(data.schema, 1);
  assert.equal(data.version, legacy);
  assert.ok(page.includes('BoardWire ' + legacy));
  cli('fleet', 'demo', 'initial', '--out', current);
  assert.equal(parseJsonStrict(readFileSync(join(current, 'fleet.json'))).schema, 2);
  assert.equal(parseJsonStrict(readFileSync(join(current, 'audit.json'))).version, EDITION);
  assert.ok(readFileSync(join(current, 'sheet.html'), 'utf8').includes('v' + EDITION));
  assert.ok(readFileSync(join(old, 'report.json')).equals(report));
  assert.ok(readFileSync(join(old, 'report.html'), 'utf8') === page);
});
