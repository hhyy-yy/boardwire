// Deliberately damage a disposable sensor page. Drive the public CLI three
// times against the very same report files, preserving each HTML/JSON pair.
import { spawnSync } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { projectDigest } from '../src/eda/snapshot.mjs';
import { digest } from '../src/inputs.mjs';
import { sampleFiles } from '../src/samples.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const rel = path => relative(root, path).replaceAll('\\', '/');
const live = sampleFiles('A01', true), offline = sampleFiles('A01');
class Failure extends Error {}
function verify(ok, message) {
  if (!ok) throw new Failure(message);
}

async function originals() {
  return { host: await projectDigest(live.left), sensor: await projectDigest(live.right),
    left: digest(await readFile(offline.left)), right: digest(await readFile(offline.right)),
    config: digest(await readFile(live.config)) };
}

async function verifyFailure() {
  const before = await originals();
  verify(before.host === '7e8f86ac8bebec576e5c09fcd2fa45c71e4d589de384025b243609aeae4e50f8' &&
    before.sensor === 'd6bc480518805b9e40313028d1e79a21d36bbaf1f7af8d317858b3017ed48f5a',
    '验收仅允许使用仓库原版主板和初版子板。');
  const out = join(root, 'out');
  await mkdir(out, { recursive: true });
  verify(!(await lstat(out)).isSymbolicLink(), 'out 不能是目录链接。');
  const dir = await mkdtemp(join(out, 'verify-export-'));
  const current = join(dir, 'current'), fixture = join(dir, 'sensor'), results = [];
  const right = join(fixture, basename(live.right));
  const started = new Date().toISOString();
  console.log('本轮目录  ' + rel(dir));

  async function run(stage, args, expected) {
    const command = ['bin/boardwire.mjs', ...args, '--out', rel(current)];
    const { status: code, stdout, stderr } = spawnSync(process.execPath, command,
      { cwd: root, encoding: 'utf8', windowsHide: true });
    verify(code === expected, stage + ' 退出码异常。');
    const json = await readFile(join(current, 'report.json'), 'utf8');
    const html = await readFile(join(current, 'report.html'), 'utf8');
    const report = JSON.parse(json), { runId, source, status, error } = report;
    const data = html.match(/id="report-data">([\s\S]*?)<\/script>/u)?.[1];
    verify(data && equal(JSON.parse(data), report) && runId && (stdout + stderr).includes(runId) &&
      results.every(row => !html.includes(row.report.runId)), '网页、JSON 和进程输出不一致或沿用了旧结果。');
    verify(source.configHash === before.config, '配置摘要不符。');
    if (expected === 2) {
      const eda = source.left?.eda;
      verify(status === 'error' && source.mode === 'live' && error?.side === 'right' &&
        error.code === 'EDA_PAGE_FORMAT', '没有得到预期的右板格式验证错误，请检查专业版 CLI 和当前报告。');
      verify(eda?.closed === true && eda.mode === 'OFFLINE' && eda.projectHashBefore === before.host &&
        eda.projectHashAfter === before.host && source.left.sha256 && !Object.hasOwn(source, 'right'),
        '左板实机导出或源工程校验未完成，或错误地保留了右板网表。');
      verify(['counts', 'wires', 'trial', 'missing', 'left', 'right'].every(k => !Object.hasOwn(report, k)) &&
        !html.includes('id="wire-table"') && html.includes(error.code), '失败报告中残留连线判定。');
    } else {
      verify(status === 'pass' && !error && report.sample === 'A01' && source.mode === 'offline' &&
        source.left.sha256 === before.left && source.right.sha256 === before.right &&
        report.counts.pass === 4 && equal(report.wires.map(w => w.code),
          ['POWER_MATCH', 'UART_MATCH', 'UART_MATCH', 'GROUND_MATCH']), '离线 A01 未得到预期的四条通过。');
    }
    await mkdir(join(dir, stage));
    for (const name of ['report.html', 'report.json']) {
      await copyFile(join(current, name), join(dir, stage, name), constants.COPYFILE_EXCL);
    }
    results.push({ stage, command: 'node ' + command.join(' '), code, side: error?.side ?? null, report });
    console.log(stage + '  退出码 ' + code + '  ' + (error ? '右板 ' + error.code : 'A01 四条通过'));
  }

  await run('before', ['demo', 'A01'], 0);
  const pageName = 'sch/Schematic1/P1.esch2', page = join(fixture, pageName);
  for (const name of [basename(right), 'panel/Panel1.epan2', 'pcb/PCB1.epcb2', 'sch/Schematic1/Schematic1.ecfg']) {
    await mkdir(dirname(join(fixture, name)), { recursive: true });
    await copyFile(join(dirname(live.right), name), join(fixture, name), constants.COPYFILE_EXCL);
  }
  // A nonempty valid record stream passes project inventory. Only the
  // editor's strict format validator can reject the missing LINE coordinate.
  const original = await readFile(join(dirname(live.right), pageName), 'utf8');
  const match = '"lineGroup":"dff97ebc0e1a9984","startX":492,';
  verify(original.split(match).length === 2, '内置样例的目标线段不唯一，已停止。');
  const broken = original.replace(match, '"lineGroup":"dff97ebc0e1a9984",');
  await writeFile(page, broken, { flag: 'wx' });
  const damage = { pin: 'J2.2', removed: 'LINE.startX', before: await projectDigest(right) };
  try {
    await run('failure', ['check', '--left', rel(live.left), '--right', rel(right), '--config', rel(live.config)], 2);
    damage.after = await projectDigest(right);
    verify(damage.before !== before.sensor && damage.after === damage.before &&
      equal(await originals(), before), '检查期间工程、样例或配置发生变化。');
  } finally {
    const restore = join(dir, 'restore.tmp');
    await writeFile(restore, original, { flag: 'wx' });
    await rename(restore, page);
  }
  damage.restored = await projectDigest(right);
  verify(damage.restored === before.sensor, '临时子板未恢复到初始摘要。');
  await run('recovered', ['demo', 'A01'], 0);
  const after = await originals();
  verify(equal(before, after), '内置样例发生变化。');
  const summary = { started, completed: new Date().toISOString(), node: process.version, before, damage, after, results };
  await writeFile(join(dir, 'verified.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  console.log('验收通过。三轮共用同一报告目录，退出码 0 → 2 → 0。记录位于 ' + rel(dir) + '/verified.json');
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--live') {
  try { await verifyFailure(); }
  catch (e) {
    console.error('验收失败。' + (e instanceof Failure ? e.message : '请检查专业版、仓库样例和输出目录。'));
    process.exitCode = 2;
  }
} else {
  console.log('用法  node tools/verify-export-failure.mjs --live');
  console.log('需要嘉立创 EDA 专业版。仅在 out 下的临时副本中模拟右板导出失败并恢复。');
  if (args.length && !(args.length === 1 && args[0] === '--help')) process.exitCode = 2;
}
