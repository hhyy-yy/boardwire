import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPreview } from '../src/explain/mode.mjs';
import { verifiedDesktopHistory, verifiedGuidedHistory } from '../tools/verify-desktop.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const json = (file, value) => writeFileSync(file, JSON.stringify(value));

// Synthetic answers only. Use the published previews as independent expected
// digests and never alter the real transcripts or depend on the current clock.
function fixture(t, withGuide = false) {
  const temp = realpathSync(tmpdir());
  const dir = mkdtempSync(join(temp, 'boardwire-desktop-'));
  t.after(() => {
    const actual = realpathSync(dir);
    assert.equal(dirname(actual), temp);
    assert.match(basename(actual), /^boardwire-desktop-\w{6}$/);
    rmSync(actual, { recursive: true });
  });
  const runs = [];
  const sources = [
    ['deepseek', 'DeepSeek V4.1 Flash', '消耗 0'],
    ['qwen', 'Qwen 3.8 Flash', '消耗 0.64'],
    ['glm', 'GLM 5.3 Flash', '免费']
  ];
  if (withGuide) {
    sources.push(['openai', 'Codex GPT-6']);
    mkdirSync(join(dir, 'prompts'));
  }
  for (const caseId of ['A01', 'A02', 'A03', 'A06']) {
    const root = new URL('../evidence/ai/' + caseId + '/', import.meta.url);
    const preview = JSON.parse(readFileSync(new URL('preview.json', root), 'utf8'));
    if (withGuide) {
      const report = JSON.parse(readFileSync(new URL('report.json', root), 'utf8'));
      const prompt = buildPreview(report, 'guided');
      writeFileSync(join(dir, 'prompts', caseId + '.txt'), prompt);
      preview.promptMode = 'guided';
      preview.promptSha256 = sha(prompt);
    }
    for (const [provider, model, usageLabel] of sources) {
      const folder = join(dir, provider, caseId);
      mkdirSync(folder, { recursive: true });
      const via = provider === 'openai' ? 'host' : 'desktop';
      const text = '测试用答复 ' + provider + ' ' + caseId + '\n';
      writeFileSync(join(folder, 'reply.txt'), text);
      json(join(folder, 'explanation.json'), {
        ...preview, provider, model, via, recordedAt: '2026-12-30T02:00:00.000Z',
        elapsedMs: null, state: 'received', text, usage: null, returnedModel: null
      });
      if (via === 'host') continue;
      runs.push({
        provider, model, caseId, sentAt: '2026-12-30T01:53:11.031Z', capturedAt: '2026-12-30T01:54:09.911Z',
        usageLabel, reasoning: '高', replySha256: sha(text)
      });
    }
  }
  const index = join(dir, 'runs.json');
  const record = join(dir, 'deepseek', 'A01', 'explanation.json');
  json(index, { schema: 1, runs });
  return {
    dir, index, runs, record, saved: JSON.parse(readFileSync(record, 'utf8')),
    reply: join(dir, 'deepseek', 'A01', 'reply.txt'),
    check: () => withGuide ? verifiedGuidedHistory(dir) : verifiedDesktopHistory(dir)
  };
}

test('三家四例按厂商和案例核验，允许总表乱序、消耗小数和免费标签', t => {
  const f = fixture(t);
  json(f.index, { schema: 1, runs: f.runs.reverse() });
  const rows = f.check();
  assert.equal(rows.length, 12);
  for (const run of f.runs) {
    const row = rows.find(x => x.provider === run.provider && x.caseId === run.caseId);
    assert.equal(row.model, run.model);
    assert.equal(row.replySha256, run.replySha256);
    assert.equal(row.promptSha256, rows.find(x => x.caseId === run.caseId).promptSha256);
  }
});

test('总表缺项、重复、未知厂商、非法界面标签或额外隐私字段都会失败', t => {
  const f = fixture(t);
  const [first, ...rest] = f.runs;
  for (const runs of [
    rest, [...f.runs, first], [rest[0], ...rest],
    ...[{ provider: '../PRIVATE' }, { caseId: 'A07' }, { model: 'PRIVATE' }, { usageLabel: '消耗 -1' },
      { reasoning: '' }, { account: 'PRIVATE' }].map(patch => [{ ...first, ...patch }, ...rest])
  ]) {
    json(f.index, { schema: 1, runs });
    assert.throws(f.check, /^Error: 核验失败  (?!.*PRIVATE)/);
  }
  writeFileSync(f.index, '{"schema":1,"schema":1,"runs":' + JSON.stringify(f.runs) + '}');
  assert.throws(f.check, /桌面总表.*格式/);
});

test('桌面记录拒绝错配的来源、报告、提示、API 回执与异常时间', t => {
  const f = fixture(t);
  for (const patch of [
    { provider: 'glm' }, { via: 'host' }, { model: '另一模型' }, { state: 'failed' }, { version: '0.1.0' },
    { reportSha256: '0'.repeat(64) }, { promptSha256: '0'.repeat(64) },
    { usage: {} }, { elapsedMs: 0 }, { returnedModel: f.saved.model }, { url: 'PRIVATE' }
  ]) {
    json(f.record, { ...f.saved, ...patch });
    assert.throws(f.check, /deepseek A01.*来源/);
  }
  json(f.record, { ...f.saved, recordedAt: f.runs[0].sentAt });
  assert.throws(f.check, /时间/);
  json(f.record, f.saved);
  for (const patch of [
    { sentAt: '2026-12-28T01:53:11.031Z' }, { capturedAt: '2026-12-30T01:52:00.000Z' },
    { sentAt: '2026-12-30' }, { capturedAt: null }
  ]) {
    json(f.index, { schema: 1, runs: [{ ...f.runs[0], ...patch }, ...f.runs.slice(1)] });
    assert.throws(f.check, /时间/);
  }
});

test('修改回复原文或同时修改解读正文都能检出，错误信息不回显内容', t => {
  const f = fixture(t);
  const text = 'PRIVATE';
  writeFileSync(f.reply, text);
  assert.throws(f.check, /deepseek A01.*正文/);
  json(f.record, { ...f.saved, text });
  assert.throws(f.check, /deepseek A01.*SHA-256/);
  writeFileSync(f.record, 'PRIVATE');
  assert.throws(f.check, /^Error: 核验失败  deepseek A01  (?!.*PRIVATE).*格式/);
});

test('引导轮四份提示由桌面和宿主共享，总表仅含 12 条桌面记录', t => {
  const f = fixture(t, true);
  const rows = f.check();
  assert.equal(rows.length, 16);
  for (const id of ['A01', 'A02', 'A03', 'A06']) {
    const group = rows.filter(row => row.caseId === id);
    assert.deepEqual(group.map(row => row.provider).sort(), ['deepseek', 'glm', 'openai', 'qwen']);
    const prompt = readFileSync(join(f.dir, 'prompts', id + '.txt'));
    assert.ok(group.every(row => row.promptSha256 === sha(prompt)));
  }
  assert.throws(() => verifiedDesktopHistory(f.dir), /deepseek A01.*来源/);
  const host = { ...f.runs[0], provider: 'openai', model: 'Codex GPT-6' };
  json(f.index, { schema: 1, runs: [...f.runs, host] });
  assert.throws(f.check, /桌面总表/);
  json(f.index, { schema: 1, runs: [host, ...f.runs.slice(1)] });
  assert.throws(f.check, /deepseek A01.*缺失/);
});

test('引导轮拒绝标准提示、提示字节变化、错误提示模式和首轮摘要', t => {
  const f = fixture(t, true);
  const file = join(f.dir, 'prompts', 'A01.txt');
  const original = readFileSync(file);
  const standard = readFileSync(new URL('../evidence/ai/A01/prompt.txt', import.meta.url));
  for (const changed of [standard, Buffer.concat([original, Buffer.from('\n')])]) {
    writeFileSync(file, changed);
    assert.throws(f.check, /A01.*引导提示/);
  }
  writeFileSync(file, original);
  for (const patch of [{ promptMode: undefined }, { promptMode: 'standard' }, { promptSha256: sha(standard) }]) {
    json(f.record, { ...f.saved, ...patch });
    assert.throws(f.check, /deepseek A01.*来源/);
  }
});

test('引导轮单独核验宿主名称、途径、提示模式、时间和原文', t => {
  const f = fixture(t, true);
  const folder = join(f.dir, 'openai', 'A01');
  const file = join(folder, 'explanation.json');
  const host = JSON.parse(readFileSync(file, 'utf8'));
  for (const patch of [
    { via: 'desktop' }, { provider: 'glm' }, { model: '其他宿主' }, { promptMode: undefined },
    { promptSha256: '0'.repeat(64) }, { returnedModel: 'Codex GPT-6' }
  ]) {
    json(file, { ...host, ...patch });
    assert.throws(f.check, /openai A01.*来源/);
  }
  json(file, { ...host, recordedAt: '2026-12-28T00:00:00.000Z' });
  assert.throws(f.check, /openai A01.*时间/);
  json(file, host);
  writeFileSync(join(folder, 'reply.txt'), '不同的正文');
  assert.throws(f.check, /openai A01.*正文/);
});

test('校验命令拒绝自定义目录、未知选项及重复的 --guided', () => {
  const file = fileURLToPath(new URL('../tools/verify-desktop.mjs', import.meta.url));
  for (const args of [['../PRIVATE'], ['--guided', '../PRIVATE'], ['--unknown'], ['--guided', '--guided']]) {
    const run = spawnSync(process.execPath, [file, ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /^用法  node tools\/verify-desktop\.mjs \[--guided\]\s*$/);
  }
});
