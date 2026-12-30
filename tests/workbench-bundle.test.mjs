import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, judge, judgeWires } from '../src/engine.mjs';
import { parseEnet, parseJsonStrict } from '../src/enet.mjs';
import { buildPreview } from '../src/explain/preview.mjs';
import { assets } from '../src/report.mjs';
import { sampleFiles, samples } from '../src/samples.mjs';
import { makeStarter } from '../src/starter.mjs';
import { trialSwap } from '../src/trial.mjs';
import { compareRight } from '../src/compare.mjs';
import { renderComparison } from '../src/workbench/compare-view.mjs';
import { comparisonPage } from '../src/workbench/compare-dialog.mjs';
import { createModel } from '../src/workbench/model.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const options = { cwd: fileURLToPath(root), windowsHide: true, timeout: 30000, encoding: 'utf8' };
const digest = (text, encoding = 'hex') => createHash('sha256').update(text).digest(encoding);
const hashSource = text => "'sha256-" + digest(text, 'base64') + "'";
const html = read('BoardWire.html');

// Only the outer closing tag is literal. The report template in the script
// also contains opening tags. Parse the final argument strictly as JSON;
// never run generated JS or turn a value from the archive into a filename.
const boot = html.match(/<script>([\s\S]*)<\/script>/)?.[1];
assert.ok(boot, '缺少内嵌的工作台程序');
const shell = html.replace('<script>' + boot + '</script>', '');
const style = shell.match(/<style>([\s\S]*?)<\/style>/)[1];
const call = boot.match(/\nmodules\["workbench\/app\.mjs"\]\.start\(([\s\S]+)\);\n\}\)\(\);$/);
assert.ok(call, '找不到工作台入口与数据对象');
const code = boot.slice(0, call.index);
const data = parseJsonStrict(call[1]);

test('工作台单文件可以只读重建核验，内联程序语法有效', () => {
  execFileSync(process.execPath, ['tools/build-workbench.mjs', '--check'], options);
  // --check parses stdin as a classic script without executing it.
  execFileSync(process.execPath, ['--check', '--input-type=commonjs'], { ...options, input: boot });
  assert.equal(digest(read('BoardWire.html')), digest(html));
  const { legacyWorkbench } = parseJsonStrict(read('package.json'));
  assert.equal(legacyWorkbench, '1.0.0');
  assert.equal(data.version, legacyWorkbench);
  assert.ok(!call[1].includes('<'), '样例和历史解读中的小于号应在打包前转义');
  assert.ok(!/<script\b|\s(?:src|srcdoc|on\w+)\s*=/i.test(shell), '页面不能依赖外部脚本或内联事件');
});

test('入口接入仓库的编辑、核对、试算和预览实现，浏览器端无需网络或动态执行', () => {
  for (const fn of [createModel, makeStarter, parseEnet, check, judge, judgeWires, trialSwap, buildPreview, compareRight, renderComparison, comparisonPage]) {
    assert.ok(code.includes(fn.toString().replace(/\r\n?/g, '\n')), fn.name + ' 必须与当前源码一致');
  }
  assert.ok(/const\s+\{\s*createModel\s*\}\s*=\s*modules\["workbench\/model\.mjs"\]/.test(code));
  assert.ok(/const\s+\{\s*check\s*\}\s*=\s*modules\["engine\.mjs"\]/.test(code));
  assert.ok(/\bmodel\s*=\s*createModel\(/.test(code));
  assert.ok(/\bviewer\.srcdoc\s*=\s*renderPage\(/.test(code));
  const external = /\b(?:eval|Function|import|fetch|WebSocket|XMLHttpRequest|EventSource|sendBeacon)\s*\(/;
  assert.ok(!external.test(code + '\n' + data.assets.script));
  assert.ok(!/@import\b|url\s*\(/i.test(style + data.frameAssets.css));
});

test('工作台、内嵌报告与独立下载分别限定脚本样式摘要，保持 iframe 隔离', () => {
  const policy = shell.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1];
  const { frameAssets } = data;
  assert.equal(digest(JSON.stringify(data.assets)), digest(JSON.stringify(assets)));
  assert.equal(frameAssets.script, assets.script);
  assert.ok(frameAssets.css.startsWith(assets.css));
  const sheet = name => read('src/workbench/' + name + '.css').replace(/\r\n?/g, '\n');
  const sharedCSS = sheet('compare') + sheet('compare-source');
  assert.equal(digest(style), digest(sheet('app') + sharedCSS));
  const printable = sheet('compare-print') + sharedCSS;
  assert.equal(data.comparisonAssets.css, printable);
  assert.equal(data.comparisonAssets.policy, "default-src 'none'; style-src " + hashSource(printable) +
    "; base-uri 'none'; form-action 'none'");
  assert.equal(policy, "default-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'self'; " +
    'style-src ' + hashSource(style) + ' ' + hashSource(frameAssets.css) +
    '; script-src ' + hashSource(boot) + ' ' + hashSource(assets.script));
  for (const page of [assets, frameAssets]) {
    assert.equal(page.policy, "default-src 'none'; style-src " + hashSource(page.css) +
      '; script-src ' + hashSource(page.script) + "; base-uri 'none'; form-action 'none'");
  }
  const sandbox = shell.match(/<iframe\b[^>]*sandbox="([^"]*)"/)[1];
  assert.deepEqual(sandbox.split(/\s+/).sort(), ['allow-downloads', 'allow-modals', 'allow-scripts']);
});

function rerun(id) {
  const row = data.entries[id];
  const cfg = parseJsonStrict(data.files[row.config]);
  return createModel(data.files[row.left], data.files[row.right], cfg).view().report;
}

test('离线入口只打包八组约定输入，逐字核对本机文件并用真实模块逐例复算', () => {
  const ids = ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08'];
  assert.deepEqual(Object.keys(data.entries), ids);
  const expected = new Set();
  for (const id of ids) {
    const entry = data.entries[id];
    assert.equal(entry.title, samples[id][0]);
    for (const [key, file] of Object.entries(sampleFiles(id))) {
      const name = basename(file);
      expected.add(name);
      assert.equal(entry[key], name);
      assert.equal(digest(data.files[name]), digest(readFileSync(file)), id + ' ' + name);
    }
    if (id === 'A07') assert.throws(() => rerun(id), { code: 'REF_NOT_FOUND', side: 'right' });
    else assert.equal(rerun(id).status, samples[id][3], id);
  }
  assert.deepEqual(Object.keys(data.files).sort(), [...expected].sort());
});

test('四条宿主记录与仓库原文、提示、输入摘要逐项一致，不能拿历史回答解释改动后的输入', () => {
  const ids = ['A01', 'A02', 'A03', 'A06'];
  assert.deepEqual(Object.keys(data.history).sort(), ids);
  for (const id of ids) {
    const archive = path => read('evidence/ai/' + id + '/' + path);
    const reply = parseJsonStrict(archive('explanation.json'));
    const { source } = parseJsonStrict(archive('report.json'));
    const prompt = buildPreview(rerun(id));
    const row = data.entries[id];
    assert.equal(reply.via, 'host');
    assert.equal(reply.provider, 'openai');
    assert.equal(reply.text, archive('reply.txt'));
    assert.equal(prompt, archive('prompt.txt'));
    assert.equal(digest(prompt), reply.promptSha256);
    assert.equal(digest(data.files[row.config]), source.configHash);
    for (const side of ['left', 'right']) assert.equal(digest(data.files[row[side]]), source[side].sha256);
    assert.deepEqual(data.history[id], {
      model: reply.model, text: reply.text, prompt,
      source: {
        configHash: source.configHash,
        left: { sha256: source.left.sha256 }, right: { sha256: source.right.sha256 },
      },
    });
  }
  assert.ok(/!shown\.modified\s*&&\s*old\.prompt\s*===\s*prompt/.test(code));
  assert.ok(/old\.source\.configHash\s*===\s*report\.source\.configHash/.test(code));
  assert.ok(/old\.source\[side\]\.sha256\s*===\s*report\.source\[side\]\.sha256/.test(code));
});
