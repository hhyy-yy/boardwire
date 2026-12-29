// Run as an external user would. No EDA installation, account or network required.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const bin = join(root, 'bin', 'boardwire.mjs');
const inputs = {
  config: '测试 线序.json', left: '输入 甲.enet', right: '输入 乙.enet', out: '共享 报告'
};
const opts = Object.entries(inputs).flatMap(([name, file]) => ['--' + name, file]);
const hash = data => createHash('sha256').update(data).digest('hex');
const plan = {
  schema: 1, title: '甲 & 乙 <复核>',
  left: { name: '板一', ref: 'P1', required: ['01', 'B'], roles: {
    'A<B': { role: 'tx' }, '0V': { role: 'ground' }
  } },
  right: { name: '板二', ref: 'P2', required: ['B', '01'], roles: {
    'A<B': { role: 'rx' }, '0V': { role: 'ground' }
  } },
  wires: [{ id: 'RX', left: '01', right: 'B' }, { id: '地', left: 'B', right: '01' }]
};

function enet(ref, first, second) {
  return JSON.stringify({
    version: '2.0.0',
    components: {
      p: {
        props: { Designator: ref, Description: '不应出现在结果中的元件备注' },
        pinInfoMap: { B: { number: 'B', net: second }, '01': { number: '01', net: first } }
      }
    }
  });
}

function session(t) {
  const scratch = join(root, '.qa-tmp');
  mkdirSync(scratch, { recursive: true });
  const cwd = mkdtempSync(join(scratch, '含空格 复核-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(cwd)), realpathSync(scratch));
    rmSync(cwd, { recursive: true, force: true });
  });
  const load = key => readFileSync(join(cwd, inputs[key]));
  const put = (key, bytes) => writeFileSync(join(cwd, inputs[key]), bytes);
  const digest = () => ['config', 'left', 'right'].map(k => hash(load(k)));
  const ids = new Set();
  const output = name => readFileSync(join(cwd, inputs.out, name), 'utf8');
  const run = (code, ...args) => {
    const child = spawnSync(process.execPath, [bin, ...args], {
      cwd, encoding: 'utf8', windowsHide: true, timeout: 12_000
    });
    assert.ifError(child.error);
    assert.equal(child.status, code, child.stdout + child.stderr);
    return child.stdout + child.stderr;
  };
  const execute = (status, side, ...args) => {
    const before = digest();
    const stdout = run({ pass: 0, conflict: 1, error: 2, review: 3 }[status],
      ...(args.length ? args : ['check', ...opts]));
    assert.deepEqual(digest(), before, '源配置和网表应保持原样');
    const jsonText = output('report.json');
    const data = JSON.parse(jsonText);
    const html = output('report.html');
    assert.equal(data.status, status, stdout);
    assert.equal(data.schema, 1);
    assert.ok(data.runId && !ids.has(data.runId), '本次编号必须唯一');
    ids.add(data.runId);
    assert.ok(stdout.includes(data.runId), '终端、网页与文件应来自同一次运行');
    assert.ok(Number.isFinite(Date.parse(data.createdAt)));
    assert.match(html, new RegExp('<body[^>]*data-status="' + status + '"'));
    const embedded = html.match(/<script [^>]*\bid="report-data"[^>]*>([\s\S]*?)<\/script>/);
    assert.ok(embedded, '网页应带本次可下载的报告');
    assert.deepEqual(JSON.parse(embedded[1]), data, '网页内嵌 JSON 与文件应一致');
    assert.ok(!html.includes('<复核>'));
    assert.doesNotMatch(html, /<(?:script|img|iframe|link)\b[^>]*\b(?:src|href)=["']https?:/i);
    for (const value of [stdout, html, jsonText]) {
      assert.ok(!value.includes('不应出现在结果中的元件备注'));
    }
    if (status === 'error') {
      assert.ok(data.error?.code && data.error.message?.trim());
      if (side) assert.equal(data.error.side, side, data.error.message);
      assert.ok(!data.wires?.length && !data.counts?.pass);
      assert.doesNotMatch(html, /<table[^>]*id=["']wire-table["']/);
    } else {
      assert.equal(data.source.mode, 'offline');
      assert.equal(data.source.left.sha256, before[1]);
      assert.equal(data.source.right.sha256, before[2]);
      assert.ok(data.counts && data.wires.length && !data.error);
    }
    return data;
  };
  put('config', JSON.stringify(plan));
  put('left', enet('P1', 'A<B', '0V'));
  put('right', enet('P2', '0V', 'A<B'));
  return { execute, put, cwd, run, digest };
}

test('CLI · 同一中文路径下成功、换版、漏线、未知、位号错误、坏网表与恢复互不污染', t => {
  const { execute, put } = session(t);
  const baseline = execute('pass');
  assert.deepEqual(baseline.counts, { pass: 2, conflict: 0, review: 0, missing: 0, total: 2 });
  put('right', enet('P2', 'A<B', '0V'));
  const revised = execute('conflict');
  assert.equal(revised.counts.conflict, 2);
  assert.notEqual(revised.source.right.sha256, baseline.source.right.sha256);
  assert.equal(revised.source.left.sha256, baseline.source.left.sha256);
  put('right', enet('P2', '0V', 'A<B'));
  put('config', JSON.stringify({ ...plan, wires: plan.wires.slice(0, 1) }));
  const missing = execute('conflict');
  assert.equal(missing.counts.missing, 2);
  assert.equal(missing.counts.total, 1);
  const uncertain = structuredClone(plan);
  delete uncertain.right.roles['A<B'];
  put('config', JSON.stringify(uncertain));
  assert.equal(execute('review').counts.review, 1);
  put('config', JSON.stringify(plan));
  execute('pass');
  put('right', enet('P9', '0V', 'A<B'));
  assert.equal(execute('error', 'right').error.code, 'REF_NOT_FOUND');
  put('right', '{}');
  execute('error', 'right');
  put('right', enet('P2', '0V', 'A<B'));
  const again = execute('pass');
  assert.deepEqual(again.wires, baseline.wires);
});

test('CLI · 拒绝含歧义的数据，重复键按解码后的名称比较', t => {
  const { execute, put } = session(t);
  const good = JSON.stringify(plan);
  put('config', good.replace('"schema":1', '"schema":2,"sche\\u006da":1'));
  execute('error');
  const repeated = structuredClone(plan);
  repeated.wires[1].left = repeated.wires[0].left;
  put('config', JSON.stringify(repeated));
  execute('error');
  put('config', good);
  const input = JSON.parse(enet('P1', 'A<B', '0V'));
  input.components.q = structuredClone(input.components.p);
  put('left', JSON.stringify(input));
  execute('error', 'left');
  delete input.components.q;
  input.components.p.pinInfoMap.B.number = '01';
  put('left', JSON.stringify(input));
  execute('error', 'left');
});

test('CLI · init 默认空线束，同号连接须显式指定，拒绝覆盖原稿', t => {
  const { cwd, run, digest } = session(t);
  const before = digest();
  const draft = ['init', '--left', inputs.left, '--right', inputs.right,
    '--left-ref', 'P1', '--right-ref', 'P2', '--config'];
  const first = '原稿.json';
  const second = '同号 线束.json';
  run(0, ...draft, first);
  const original = readFileSync(join(cwd, first), 'utf8');
  const empty = JSON.parse(original);
  assert.deepEqual(empty.wires, []);
  assert.deepEqual(empty.left.required.sort(), ['01', 'B']);
  assert.deepEqual(empty.right.required.sort(), ['01', 'B']);
  for (const board of [empty.left, empty.right]) {
    assert.deepEqual(Object.keys(board.roles).sort(), ['0V', 'A<B']);
    assert.ok(Object.values(board.roles).every(info => info.role === 'unknown'));
  }
  run(2, ...draft, first, '--same-pins');
  assert.equal(readFileSync(join(cwd, first), 'utf8'), original);
  run(0, ...draft, second, '--same-pins');
  const same = JSON.parse(readFileSync(join(cwd, second), 'utf8'));
  assert.deepEqual(same.wires.map(w => [w.left, w.right]).sort(), [['01', '01'], ['B', 'B']]);
  assert.deepEqual(digest(), before);
});

test('CLI · 已有锁和其他应用的同名文件须原样保留', t => {
  const { cwd, run, digest } = session(t);
  const before = digest();
  const cases = [
    ['锁', '.boardwire.lock', '其他检查仍在运行'],
    ['页面', 'report.html', '<html>BOARDWIRE <p id="report-data">备注</p></html>'],
    ['记录', 'report.json', JSON.stringify({
      schema: 1, version: '9.1', runId: 'test', status: 'done', createdAt: '2026-01-01', value: '外部数据'
    })]
  ];
  for (const [dir, name, text] of cases) {
    const file = join(cwd, dir, name);
    mkdirSync(dirname(file));
    writeFileSync(file, text);
    run(2, 'check', ...opts.slice(0, -1), dir);
    assert.equal(readFileSync(file, 'utf8'), text);
    assert.deepEqual(readdirSync(dirname(file)), [name]);
  }
  assert.deepEqual(digest(), before);
});

test('CLI · 输出与配置重名或位于工程子目录时先拒写', t => {
  const { cwd, run, digest } = session(t);
  const before = digest();
  const file = join(cwd, 'report.json');
  writeFileSync(file, JSON.stringify(plan));
  const args = ['check', '--left', inputs.left, '--right', inputs.right];
  assert.match(run(2, ...args, '--config', file, '--out', '.'), /OUTPUT_OVERLAP/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), plan);
  // Deliberately invalid placeholders. An overlapping path must be rejected
  // before any attempt to read an EDA project or contact a client.
  const demo = join(cwd, '示例工程');
  mkdirSync(demo);
  const stub = join(demo, '占位.eprj3');
  writeFileSync(stub, '{}');
  const log = run(2, 'check', '--config', inputs.config, '--left', stub, '--right', stub,
    '--out', join(demo, '报告'), '--cli', join(cwd, 'not-installed'));
  assert.match(log, /OUTPUT_INSIDE_INPUT/);
  assert.deepEqual(readdirSync(demo), ['占位.eprj3']);
  assert.equal(readFileSync(stub, 'utf8'), '{}');
  assert.deepEqual(digest(), before);
});

test('CLI · A07 的错误页和下载文件保留本次案例编号', t => {
  const { execute } = session(t);
  const result = execute('error', 'right', 'demo', 'A07', '--out', inputs.out);
  assert.equal(result.sample, 'A07');
  assert.equal(result.error.code, 'REF_NOT_FOUND');
});
