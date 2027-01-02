import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const script = 'tools/verify-judge-cases.mjs';

// Mutate only isolated inputs, leaving the actual CLI, validator and original data intact.
function fixture(t) {
  const copy = mkdtempSync(resolve(tmpdir(), 'boardwire 复测-'));
  t.after(() => rmSync(copy, {recursive:true, force:true, maxRetries:3}));
  for (const path of ['bin', 'src', 'package.json', script]) {
    cpSync(join(root, path), join(copy, path), {recursive:true});
  }
  const inputs = 'evidence/fleet/eda';
  const enet = id => join(copy, inputs, id + '.enet');
  mkdirSync(join(copy, inputs), {recursive:true});
  for (const id of ['hub', 'radio', 'sensor', 'radio-b', 'sensor-b']) {
    copyFileSync(join(root, inputs, id + '.enet'), enet(id));
  }
  const work = join(copy, 'temp');
  mkdirSync(work);
  function run() {
    const result = spawnSync(process.execPath, [join(copy, script)], {
      cwd:work, encoding:'utf8', windowsHide:true, timeout:60000,
      env:{...process.env, TMPDIR:work, TMP:work, TEMP:work},
    });
    assert.ifError(result.error);
    assert.deepEqual(readdirSync(work), [], '验收不应留下报告或覆盖工作目录');
    return result;
  }
  return {enet, run};
}

test('三例离线验收从含空格的独立源码副本运行，退出码 0、1、3 均按预期计入', t => {
  const {status, stdout, stderr} = fixture(t).run();
  assert.equal(status, 0, stderr);
  assert.match(stdout, /initial.*退出 0.*10 条匹配/);
  assert.match(stdout, /change.*退出 1.*4 处冲突/);
  assert.match(stdout, /复检 10 条匹配.*旧板有 4 处冲突/);
  assert.match(stdout, /unknown.*退出 3.*3 条待确认/);
  assert.match(stdout, /3\/3 案例符合预期/);
});

test('通信板误用初版仍会退出 1，验收须识别只剩环境板的两处冲突', t => {
  const {enet, run} = fixture(t);
  copyFileSync(enet('radio'), enet('radio-b'));
  const {status, stdout, stderr} = run();
  assert.equal(status, 1);
  assert.doesNotMatch(stdout, /一键验收通过/);
  assert.match(stderr, /验收失败.*change.*判定汇总不符/);
});

test('损坏网表导致 CLI 退出 2，验收立即失败并标出案例', t => {
  const {enet, run} = fixture(t);
  writeFileSync(enet('hub'), '{');
  const {status, stdout, stderr} = run();
  assert.equal(status, 1);
  assert.doesNotMatch(stdout, /一键验收通过/);
  assert.match(stderr, /验收失败.*initial.*实际 2/);
});
