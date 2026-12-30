import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { verifiedDesktopHistory } from '../tools/verify-desktop.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const json = (file, value) => writeFileSync(file, JSON.stringify(value));

// Synthetic answers only. Use the published previews as independent expected
// digests and never alter the real transcripts or depend on the current clock.
function fixture(t) {
  const temp = realpathSync(tmpdir());
  const dir = mkdtempSync(join(temp, 'boardwire-desktop-'));
  t.after(() => {
    const actual = realpathSync(dir);
    assert.equal(dirname(actual), temp);
    assert.match(basename(actual), /^boardwire-desktop-\w{6}$/);
    rmSync(actual, { recursive: true });
  });
  const runs = [];
  for (const [provider, model, usageLabel] of [
    ['deepseek', 'DeepSeek V4.1 Flash', '消耗 0'],
    ['qwen', 'Qwen 3.8 Flash', '消耗 0.64'],
    ['glm', 'GLM 5.3 Flash', '免费']
  ]) {
    for (const caseId of ['A01', 'A02', 'A03', 'A06']) {
      const folder = join(dir, provider, caseId);
      mkdirSync(folder, { recursive: true });
      const file = new URL('../evidence/ai/' + caseId + '/preview.json', import.meta.url);
      const preview = JSON.parse(readFileSync(file, 'utf8'));
      const text = '测试用答复 ' + provider + ' ' + caseId + '\n';
      writeFileSync(join(folder, 'reply.txt'), text);
      json(join(folder, 'explanation.json'), {
        ...preview, provider, model, via: 'desktop', recordedAt: '2026-12-30T02:00:00.000Z',
        elapsedMs: null, state: 'received', text, usage: null, returnedModel: null
      });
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
    index, runs, record, saved: JSON.parse(readFileSync(record, 'utf8')),
    reply: join(dir, 'deepseek', 'A01', 'reply.txt'), check: () => verifiedDesktopHistory(dir)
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
