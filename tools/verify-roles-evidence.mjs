// Offline, fixed paths only. The export step never includes the scoring key.
// Synthetic parser checks run in memory, never as recorded model responses.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { parseJsonStrict } from '../src/enet.mjs';
import { validModel, validReply, providers } from '../src/explain/providers.mjs';
import { parseRoleReply, rolePrompt, suggestRoles } from '../src/fleet/roles.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const examples = join(root, 'examples', 'fleet', 'roles');
const archive = join(root, 'evidence', 'fleet', 'roles');
const ids = ['R01', 'R02', 'R03'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = data => Buffer.from(JSON.stringify(data, null, 2) + '\n');
class Mismatch extends Error {}
function requireMatch(ok, message) {
  if (!ok) throw new Mismatch(message);
}
function read(file, limit = 65536) {
  const stat = lstatSync(file);
  requireMatch(stat.isFile() && stat.size > 0 && stat.size <= limit, '文件缺失、为空或过大。');
  return readFileSync(file);
}

function create(file, bytes) {
  const parent = dirname(file);
  mkdirSync(parent, { recursive: true });
  requireMatch(realpathSync(parent) === parent, '归档目录有重定向，已停止写入。');
  try {
    writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    requireMatch(read(file).equals(bytes), '归档内容已存在且不同，请保留原件并使用新的工作副本。');
  }
}

function loadCase(id) {
  const bytes = read(join(examples, id + '.json'));
  const fleet = parseJsonStrict(bytes);
  const prompt = Buffer.from(rolePrompt(fleet));
  const entry = { id, fleetSha256: hash(bytes), promptSha256: hash(prompt) };
  return { id, fleet, prompt, entry };
}

// Rubric slots are aligned with fixture pins. A null slot stays entirely local.
function checkCase({ fleet, prompt }, key) {
  const pins = fleet.boards[0].connectors[0].pins;
  requireMatch(Array.isArray(key) && key.length === pins.length, '评分表与针脚数不符。');
  const rows = [];
  for (const [i, slot] of key.entries()) {
    if (slot === null) continue;
    const [hint, role] = slot;
    rows.push({ id: 'N' + (rows.length + 1), net: pins[i].net, hint, role });
  }
  const { batch, items } = parseJsonStrict(prompt.toString('utf8').split('\n').at(-1));
  requireMatch(equal(items, rows.map(({ id, hint }) => ({ id, hints: [hint] }))), '匿名题面线索或过滤范围发生变化。');
  const clear = rows.filter(row => row.role !== 'unknown');
  const local = suggestRoles(fleet);
  requireMatch(equal(local.map(r => [r.net, r.role]), clear.map(r => [r.net, r.role])),
    '本地强线索与评分表不符。');

  // Deliberately invalid proposals test local rejection, not a model's ability.
  const suggestions = rows.map(({ id, role }) => ({ id, role }));
  function refused(changes, code) {
    try { parseRoleReply(fleet, JSON.stringify({ batch, suggestions, ...changes })); }
    catch (error) { if (error.code === code) return; }
    throw new Mismatch('本地校验未按预期拒绝错误答复。');
  }
  const first = suggestions[0], rest = suggestions.slice(1);
  refused({ batch: 'wrong' }, 'ROLE_STALE');
  refused({ suggestions: rest }, 'ROLE_COVERAGE');
  refused({ suggestions: [first, first, ...rest] }, 'ROLE_REPLY');
  refused({ suggestions: [{ ...first, domain: '5V' }, ...rest] }, 'ROLE_REPLY');
  const opposite = { 'power-in': 'power-out', 'power-out': 'power-in', tx: 'rx', rx: 'tx' };
  let negative = 4;
  for (const [i, row] of suggestions.entries()) {
    if (!Object.hasOwn(opposite, row.role)) continue;
    const wrong = suggestions.slice();
    wrong[i] = { ...row, role: opposite[row.role] };
    refused({ suggestions: wrong }, 'ROLE_CONFLICT');
    negative++;
  }
  return { clear, weak: rows.filter(row => row.role === 'unknown'), excluded: pins.length - rows.length, negative };
}

function score({ fleet, text, rubric }) {
  const { clear, weak } = rubric;
  let accepted;
  try { accepted = parseRoleReply(fleet, text); }
  catch {
    return { accepted: false, correct: 0, cautious: 0 };
  }
  const roles = new Map(accepted.map(item => [item.net, item.role]));
  return {
    accepted: true,
    correct: clear.filter(row => roles.get(row.net) === row.role).length,
    cautious: weak.filter(row => !roles.has(row.net)).length
  };
}

function run(args) {
  const [mode, provider, model] = args;
  const recording = args.length === 3 && mode === '--record-host' &&
    Object.hasOwn(providers, provider) && validModel(model, true);
  requireMatch(!args.length || recording || (args.length === 1 && ['--export', '--check-cases'].includes(mode)),
    '用法  node tools/verify-roles-evidence.mjs [--export | --record-host 厂商 模型 | --check-cases]');
  const cases = ids.map(loadCase);
  const key = read(join(examples, 'rubric.json'));
  const manifest = encode({ schema: 1, rubricSha256: hash(key), cases: cases.map(c => c.entry) });
  const manifestFile = join(archive, 'manifest.json');
  if (mode === '--export') {
    create(manifestFile, manifest);
    for (const c of cases) {
      create(join(archive, c.id, 'prompt.txt'), c.prompt);
      console.log('题面  evidence/fleet/roles/' + c.id + '/prompt.txt');
    }
    return;
  }

  const rubric = parseJsonStrict(key);
  requireMatch(rubric.schema === 1, '评分表版本不符。');
  for (const c of cases) c.rubric = checkCase(c, rubric[c.id]);
  const total = field => cases.reduce((n, c) => n + field(c), 0);
  if (mode === '--check-cases') {
    console.log('三组离线样例与 ' + total(c => c.rubric.negative) + ' 个本地拒绝测试通过，未读取模型答复。');
    return;
  }
  requireMatch(read(manifestFile).equals(manifest), '输入、评分表或生成的提示与题面清单不符。');
  const replies = [];
  for (const c of cases) {
    const folder = join(archive, c.id);
    requireMatch(read(join(folder, 'prompt.txt')).equals(c.prompt), c.id + ' 题面与复算结果不同。');
    const raw = read(join(folder, 'reply.txt'));
    c.text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    requireMatch(validReply(c.text), c.id + ' 答复无效或含疑似敏感信息，请在本地检查。');
    replies.push({ id: c.id, replySha256: hash(raw) });
  }
  const sourceFile = join(archive, 'source.json');
  const evidence = { schema: 1, via: 'host', manifestSha256: hash(manifest), replies };
  if (recording) {
    create(sourceFile, encode({ ...evidence, provider, model, recordedAt: new Date().toISOString() }));
  }
  const source = parseJsonStrict(read(sourceFile));
  const { recordedAt } = source;
  requireMatch(typeof source.provider === 'string' && Object.hasOwn(providers, source.provider) &&
    validModel(source.model, true) && typeof recordedAt === 'string' && Number.isFinite(Date.parse(recordedAt)) &&
    new Date(recordedAt).toISOString() === recordedAt &&
    equal(source, { ...evidence, provider: source.provider, model: source.model, recordedAt }),
    '来源字段、题面清单或原始答复摘要不符。');

  for (const c of cases) {
    c.score = score(c);
    const { accepted, correct, cautious } = c.score;
    console.log(c.id + (accepted ? '  已解析' : '  整批拒绝') + '  明确线索命中 ' + correct + '/' +
      c.rubric.clear.length + '  弱线索保留未知 ' + cautious + '/' + c.rubric.weak.length);
  }
  console.log('三组原文与归档一致。明确线索命中 ' + total(c => c.score.correct) + '/' +
    total(c => c.rubric.clear.length) + '，弱线索保留未知 ' + total(c => c.score.cautious) + '/' +
    total(c => c.rubric.weak.length) + '。');
  console.log('另有 ' + total(c => c.rubric.excluded) + ' 项未送入题面，' + total(c => c.rubric.negative) +
    ' 个本地拒绝测试通过，均不计入模型得分。来源由录入者声明，程序只核验归档一致性。');
}

try { run(process.argv.slice(2)); }
catch (error) {
  console.error('核验失败  ' + (error instanceof Mismatch ? error.message : '请检查样例、题面、原始答复和来源文件的路径、权限与编码。'));
  process.exitCode = 1;
}
