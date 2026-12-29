import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { withProjectCopy } from '../src/eda/snapshot.mjs';
import { exportProject, exportProjectHash } from '../src/eda.mjs';

async function fixture(t) {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, 'boardwire-fixture-'));
  t.after(async () => {
    assert.equal(dirname(await realpath(root)), parent);
    assert.ok(basename(root).startsWith('boardwire-fixture-'));
    await rm(root, { recursive: true, maxRetries: 3 });
  });
  const path = join(root, '板卡 A.eprj3');
  const sch = join(root, 'sch', '原理图');
  const sheet = join(sch, '图纸1.esch2');
  await mkdir(sch, { recursive: true });
  await mkdir(join(root, 'pcb'));
  await writeFile(path, JSON.stringify({ name: '板卡 A', format: 'folder' }));
  await writeFile(sheet, 'snapshot test placeholder');
  await writeFile(join(root, 'private.txt'), 'not a project file');
  return { root, path, sch, sheet };
}

test('EDA · 副本独立、原始文件与其他目录未改、重复运行摘要一致', async t => {
  const { path, sheet } = await fixture(t);
  const run = async copy => {
    assert.notEqual(copy, path);
    assert.equal(basename(copy), basename(path));
    assert.deepEqual((await readdir(dirname(copy))).sort(), ['pcb', 'sch', '板卡 A.eprj3']);
    const target = join(dirname(copy), 'sch', '原理图', '图纸1.esch2');
    assert.equal(await readFile(target, 'utf8'), 'snapshot test placeholder');
    await writeFile(target, 'editor may change the copy');
    return { meta: {}, copy };
  };
  const first = await withProjectCopy(path, run);
  const again = await withProjectCopy(path, run);
  assert.notEqual(first.copy, again.copy);
  await assert.rejects(stat(first.copy), { code: 'ENOENT' });
  assert.equal(first.meta.projectFileCount, 2);
  assert.match(first.meta.projectHashBefore, /^[0-9a-f]{64}$/u);
  assert.equal(first.meta.projectHashAfter, first.meta.projectHashBefore);
  assert.equal(await exportProjectHash(path, { side: 'left' }), first.meta.projectHashBefore);
  assert.equal(first.meta.projectHashAfter, again.meta.projectHashBefore);
  assert.equal(await readFile(sheet, 'utf8'), 'snapshot test placeholder');
});

test('EDA · 用户在导出过程中另存图纸导致本次结果作废', async t => {
  const { path, sheet } = await fixture(t);
  let snapshot;
  await assert.rejects(withProjectCopy(path, async copy => {
    snapshot = copy;
    await writeFile(sheet, 'user change');
    return { meta: {} };
  }), { code: 'EDA_PROJECT_CHANGED' });
  await assert.rejects(stat(snapshot), { code: 'ENOENT' });
  assert.equal(await readFile(sheet, 'utf8'), 'user change');
});

test('EDA · 多清单、多图页、损坏清单及目录链接全部拒绝', async t => {
  const { root, path, sch } = await fixture(t);
  const second = join(root, 'another.eprj3');
  await writeFile(second, '{}');
  await assert.rejects(withProjectCopy(path, assert.fail), { code: 'EDA_MANIFEST' });
  await rm(second);
  const page = join(sch, '另外.esch2');
  await writeFile(page, '');
  await assert.rejects(withProjectCopy(path, assert.fail), { code: 'EDA_PAGE_COUNT' });
  await rm(page);
  await writeFile(path, '{ sensitive invalid input');
  await assert.rejects(withProjectCopy(path, assert.fail), { code: 'EDA_MANIFEST' });
  await symlink(join(root, 'pcb'), join(root, 'panel'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(withProjectCopy(path, assert.fail), { code: 'EDA_LINK' });
});

test('EDA · 缺少 CLI 与缺少工程都指明失败侧且不泄露本机路径', async t => {
  const { path, root } = await fixture(t);
  for (const [file, code] of [[path, 'EDA_CLI_NOT_FOUND'], [join(root, 'missing.eprj3'), 'EDA_PROJECT_READ']]) {
    await assert.rejects(exportProject(file, { side: 'right', cliPath: join(root, 'no-cli') }), error => {
      assert.equal(error.side, 'right');
      assert.equal(error.code, code);
      assert.equal(error.message.includes(root), false);
      return true;
    });
  }
});

test('EDA · 缺失图页和零字节图页在打开前就被拒绝', async t => {
  const { path, sheet } = await fixture(t);
  const before = await exportProjectHash(path);
  await writeFile(sheet, 'new design');
  assert.notEqual(await exportProjectHash(path), before);
  await writeFile(sheet, '');
  await assert.rejects(exportProjectHash(path, { side: 'right' }), { code: 'EDA_PAGE_FORMAT', side: 'right' });
  await rm(sheet);
  await assert.rejects(exportProjectHash(path, { side: 'left' }), { code: 'EDA_PAGE_COUNT', side: 'left' });
});
