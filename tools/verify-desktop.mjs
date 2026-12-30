// Read only the known public archives. A value from runs.json is never a path.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { parseJsonStrict } from '../src/enet.mjs';
import { buildPreview } from '../src/explain/mode.mjs';
import { validReply } from '../src/explain/providers.mjs';
import { verifiedHostHistory } from './verify-ai.mjs';

const cases = ['A01', 'A02', 'A03', 'A06'];
const models = {
  deepseek: 'DeepSeek V4.1 Flash',
  qwen: 'Qwen 3.8 Flash',
  glm: 'GLM 5.3 Flash'
};
const desktop = fileURLToPath(new URL('../evidence/desktop/', import.meta.url));
const guided = fileURLToPath(new URL('../evidence/guided/', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
class Mismatch extends Error {}
function requireMatch(ok, message) {
  if (!ok) throw new Mismatch(message);
}

function timestamp(value) {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString() === value ? time : NaN;
}

function verifyDesktopRun(runs, result, createdAt, recordedAt) {
  const { provider, model, caseId, replySha256 } = result;
  const rows = runs.filter(row => row?.provider === provider && row?.caseId === caseId);
  requireMatch(rows.length === 1, '总表中该厂商与案例的组合缺失或重复。');
  const { sentAt, capturedAt, usageLabel } = rows[0];
  requireMatch(rows[0].replySha256 === replySha256, '回复原文与总表中的 SHA-256 不符。');
  requireMatch(typeof usageLabel === 'string' && /^(?:免费|消耗 (?:0|[1-9]\d*)(?:\.\d+)?)$/.test(usageLabel),
    '界面消耗标签缺失或格式不符。');
  requireMatch(equal(rows[0], {
    provider, model, caseId, sentAt, capturedAt, usageLabel, reasoning: '高', replySha256
  }), '总表中的模型、界面标签或字段不符。');
  const sent = timestamp(sentAt), captured = timestamp(capturedAt);
  requireMatch(timestamp(createdAt) <= sent && sent <= captured && captured <= timestamp(recordedAt),
    '报告生成、发送、采集或归档时间无效或顺序不符。');
}

function verifyReply(dir, runs, provider, model, caseId, preview, createdAt) {
  const via = provider === 'openai' ? 'host' : 'desktop';
  const read = name => readFileSync(join(dir, provider, caseId, name));
  const reply = read('reply.txt');
  const saved = parseJsonStrict(read('explanation.json'));
  const { recordedAt, text } = saved;
  requireMatch(validReply(text) && text.isWellFormed() && reply.equals(Buffer.from(text)),
    '回复原文无效或与 explanation.json 中的正文不同。');
  requireMatch(equal(saved, {
    ...preview, provider, model, via, recordedAt, elapsedMs: null,
    state: 'received', text, usage: null, returnedModel: null
  }), '解读记录的来源、模型、字段或报告与提示摘要不符。');
  const result = { provider, model, caseId, promptSha256: preview.promptSha256, replySha256: sha(reply) };
  if (via === 'desktop') verifyDesktopRun(runs, result, createdAt, recordedAt);
  else requireMatch(timestamp(createdAt) <= timestamp(recordedAt), '报告生成或宿主归档时间无效或顺序不符。');
  return result;
}

function verifyRound(dir, withGuide) {
  // Reuse the offline netlist, trial, report, prompt and source-digest checks.
  const history = verifiedHostHistory();
  const sources = withGuide ? { ...models, openai: 'Codex GPT-6' } : models;
  let stage = '桌面总表';
  try {
    const manifest = parseJsonStrict(readFileSync(join(dir, 'runs.json')));
    const { runs } = manifest;
    requireMatch(equal(manifest, { schema: 1, runs }) && Array.isArray(runs) &&
      runs.length === cases.length * Object.keys(models).length, '总表应包含三家各四例，共 12 条记录。');
    const results = [];
    for (const caseId of cases) {
      stage = caseId;
      const original = readFileSync(new URL('../evidence/ai/' + caseId + '/report.json', import.meta.url));
      const report = parseJsonStrict(original);
      const { version, createdAt } = report;
      const standard = history[caseId].prompt;
      const prompt = withGuide ? buildPreview(report, 'guided') : standard;
      const preview = { schema: 1, version, reportSha256: sha(original), promptSha256: sha(prompt) };
      if (withGuide) {
        const archived = readFileSync(join(dir, 'prompts', caseId + '.txt'));
        requireMatch(prompt.startsWith(standard + '\n') && archived.equals(Buffer.from(prompt)),
          '引导提示与离线复算结果不一致。');
        preview.promptMode = 'guided';
      }
      for (const [provider, model] of Object.entries(sources)) {
        stage = provider + ' ' + caseId;
        results.push(verifyReply(dir, runs, provider, model, caseId, preview, createdAt));
      }
    }
    return results;
  } catch (error) {
    // Never echo reply text, unexpected labels, JSON fragments or local paths.
    throw new Error('核验失败  ' + stage + '  ' + (error instanceof Mismatch
      ? error.message : '请检查归档是否齐全、编码正确且格式有效。'));
  }
}

export function verifiedDesktopHistory(dir = desktop) {
  return verifyRound(dir, false);
}

export function verifiedGuidedHistory(dir = guided) {
  return verifyRound(dir, true);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const withGuide = args.length === 1 && args[0] === '--guided';
    if (args.length && !withGuide) throw new Error('用法  node tools/verify-desktop.mjs [--guided]');
    const results = withGuide ? verifiedGuidedHistory() : verifiedDesktopHistory();
    for (const { model, caseId, replySha256 } of results) {
      console.log('✓ ' + caseId + '  ' + model + '  回复 SHA-256 前 12 位  ' + replySha256.slice(0, 12));
    }
    const summary = withGuide ? '引导提示下的 12 条桌面记录和 4 条宿主记录' : '12 条桌面记录';
    console.log(summary + '与离线报告、提示和回复原文一致。文件核验无法确认模型身份、实际费用或解读正确性。');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
