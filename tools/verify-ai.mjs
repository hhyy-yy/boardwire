// Rebuild the four bundled host prompts from local files only. This verifier
// never imports a provider, reads credentials, writes evidence or contacts EDA.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { parseJsonStrict } from '../src/enet.mjs';
import { check } from '../src/engine.mjs';
import { sampleFiles, samples } from '../src/samples.mjs';
import { trialSwap } from '../src/trial.mjs';
import { buildPreview } from '../src/explain/preview.mjs';

const cases = ['A01', 'A02', 'A03', 'A06'];
const sha = data => createHash('sha256').update(data).digest('hex');
const evidence = path => readFileSync(new URL('../evidence/' + path, import.meta.url));
const requireMatch = (ok, message) => { if (!ok) throw new Mismatch(message); };
class Mismatch extends Error {}

function verifyCase(id, offline, version) {
  const read = name => evidence('ai/' + id + '/' + name);
  const original = read('report.json');
  const report = parseJsonStrict(original);
  const rows = offline.results.filter(row => row.name === id);
  requireMatch(rows.length === 1 && equal(report, rows[0].report),
    'report.json 与 offline.json 中的同编号报告不一致或编号不唯一。');
  requireMatch(report.generator === 'boardwire' && report.schema === 1 && report.version === version &&
    report.sample === id && report.source.mode === 'offline' && report.status === samples[id][3] &&
    rows[0].code === { pass: 0, conflict: 1, review: 3 }[report.status] &&
    equal(rows[0].expected, report.wires.map(wire => wire.code)), '报告标识、退出码或预期结果不符。');

  // Never use untrusted paths contained in an archived report.
  const files = sampleFiles(id);
  const configBytes = readFileSync(files.config);
  const left = readFileSync(files.left);
  const right = readFileSync(files.right);
  requireMatch(report.source.configHash === sha(configBytes) &&
    report.source.left.sha256 === sha(left) && report.source.right.sha256 === sha(right),
    '样例配置或网表的字节与归档不同。');
  const config = parseJsonStrict(configBytes);
  const current = check(config, left, right);
  requireMatch(Object.entries(current).every(([field, value]) => equal(value, report[field])) &&
    equal(trialSwap(config, left, right, current), report.trial ?? null), '本次离线复算与归档报告不同。');

  const prompt = read('prompt.txt');
  requireMatch(prompt.equals(Buffer.from(buildPreview(report))), 'prompt.txt 与脱敏预览不一致。');
  const preview = { schema: 1, version, reportSha256: sha(original), promptSha256: sha(prompt) };
  requireMatch(equal(parseJsonStrict(read('preview.json')), preview), 'preview.json 的版本或校验值不符。');

  const saved = parseJsonStrict(read('explanation.json'));
  const reply = read('reply.txt');
  requireMatch(reply.length <= 65536 && typeof saved.text === 'string' && saved.text.trim() &&
    reply.equals(Buffer.from(saved.text)), 'reply.txt 与 explanation.json 中的正文不一致或回复无效。');
  requireMatch(Object.entries(preview).every(([k, value]) => saved[k] === value) &&
    saved.state === 'received' && saved.via === 'host' && saved.provider === 'openai' &&
    typeof saved.model === 'string' && saved.model.trim() &&
    saved.elapsedMs === null && saved.usage === null && saved.returnedModel === null &&
    Date.parse(saved.recordedAt) >= Date.parse(report.createdAt), '宿主记录的来源、时间或摘要标识不符。');
  // Only these validated fields enter the distributable HTML. In particular,
  // never spread a report source: future versions may include local paths.
  const { configHash, left: a, right: b } = report.source;
  return {
    model: saved.model, text: saved.text, prompt: prompt.toString('utf8'),
    source: { configHash, left: { sha256: a.sha256 }, right: { sha256: b.sha256 } }
  };
}

// Both the verifier CLI and the workbench builder use the exact same checks.
export function verifiedHostHistory() {
  let stage = '总表';
  try {
    const offline = parseJsonStrict(evidence('offline.json'));
    const { legacyWorkbench: version } = parseJsonStrict(readFileSync(new URL('../package.json', import.meta.url)));
    requireMatch(version === '1.0.0', '双板宿主记录的历史版本必须为 1.0.0。');
    requireMatch(offline.mode === 'offline' && Array.isArray(offline.results), 'offline.json 缺少离线案例。');
    const history = {};
    let model;
    for (const id of cases) {
      stage = id;
      const result = verifyCase(id, offline, version);
      model ??= result.model;
      requireMatch(model === result.model, '四例的宿主模型标签不一致。');
      history[id] = result;
    }
    return history;
  } catch (error) {
    // Avoid echoing untrusted content or local paths in a public build log.
    throw new Error('核验失败  ' + stage + '  ' + (error instanceof Mismatch
      ? error.message : '请检查所需文件是否齐全、编码正确且格式有效。'));
  }
}

// import.meta.main is unavailable on the minimum supported Node 22.13.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    for (const [id, { prompt }] of Object.entries(verifiedHostHistory())) {
      console.log('✓ ' + id + '  离线报告、提示与回复原文一致  ' + sha(prompt).slice(0, 12));
    }
    console.log('四例归档一致。仅核验文件对应关系，宿主身份与回复正确性仍需人工核对。');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
