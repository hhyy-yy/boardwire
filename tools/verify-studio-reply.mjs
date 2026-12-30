// Fixed, read-only evidence. No paths come from an archived response.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { parseJsonStrict } from '../src/enet.mjs';
import { checkFleet } from '../src/fleet/engine.mjs';
import { openScenario } from '../src/fleet/examples.mjs';
import { confirmRole, parseRoleReply, rolePrompt } from '../src/fleet/roles.mjs';

const files = ['hub', 'radio', 'radio-b', 'sensor', 'sensor-b'];
const steps = [
  { board: 'hub', ref: 'J1', pin: '2', net: 'HUB_TX', role: 'tx', harness: 'H1', id: '2', code: 'UART_MATCH' },
  { board: 'radio', ref: 'J3', pin: '3', net: 'RADIO_TX', role: 'tx', harness: 'H1', id: '3', code: 'UART_MATCH' },
  { board: 'sensor', ref: 'J4', pin: '2', net: 'ENV_SCL', role: 'scl', harness: 'H2', id: '2', code: 'I2C_MATCH' }
];
const read = name => readFileSync(new URL('../evidence/fleet/' + name, import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
class Mismatch extends Error {}
function requireMatch(ok, message) {
  if (!ok) throw new Mismatch(message);
}

function netlists() {
  const { schema, reports } = parseJsonStrict(read('eda/runs.json'));
  requireMatch(schema === 1 && Array.isArray(reports) &&
    equal(reports.map(row => row.id).sort(), [...files].sort()), '需要完整的五份工程导出记录。');
  return Object.fromEntries(files.map(id => {
    const bytes = read('eda/' + id + '.enet');
    const { meta, netlistSha256 } = reports.find(row => row.id === id);
    requireMatch(bytes.length === meta.netlistBytes && sha(bytes) === netlistSha256 &&
      meta.mode === 'OFFLINE' && meta.closed === true && /^[a-f0-9]{64}$/.test(meta.projectHashBefore) &&
      meta.projectHashBefore === meta.projectHashAfter, id + ' 的原生网表或导出记录不符。');
    return [id, bytes];
  }));
}

function verifyStep(fleet, count) {
  const { status, summary, wires } = checkFleet(fleet);
  requireMatch(status === (count === 3 ? 'pass' : 'review') &&
    equal(summary, { total: 10, pass: 7 + count, review: 3 - count, conflict: 0, missing: 0 }),
    '逐项确认后的整机判定不符。');
  for (const [i, { harness, id, code }] of steps.entries()) {
    const wire = wires.find(w => w.harness === harness && w.id === id);
    requireMatch(wire?.code === (i < count ? code : 'ROLE_UNKNOWN'), '逐线核对结果与确认顺序不符。');
  }
}

export function verifiedStudioReply() {
  try {
    const inputs = netlists();
    // Same source set as change. Both peripherals use their A revision here.
    const { fleet, revisions } = openScenario(inputs, 'unknown');
    const initial = openScenario(inputs, 'initial');
    requireMatch(equal(revisions, initial.revisions), '角色案例应使用初版整机。');
    const expected = initial.fleet;
    expected.title = fleet.title;
    const targets = steps.map(({ board, ref, pin, net, role }) => {
      const device = expected.boards.find(b => b.id === board);
      const point = device.connectors.find(c => c.ref === ref).pins.find(p => p.pin === pin);
      requireMatch(point.net === net && point.role === role, '目标针脚与初版角色声明不符。');
      point.role = 'unknown';
      return point;
    });
    requireMatch(equal(fleet, expected), '案例只能缺少指定的三个角色。');
    const prompt = rolePrompt(fleet);
    const archived = read('roles/studio/prompt.txt');
    const raw = read('roles/studio/reply.txt');
    requireMatch(archived.equals(Buffer.from(prompt + '\n')) &&
      sha(archived) === '82928c7aac4538fd633603b468233631cc48a0481e7c7f946b4ac8fff70a442c',
      '工作台提示与原始归档不一致。');
    requireMatch(sha(raw) === 'e1e84a030b6cca0259f6fec526ac915a84da516570550e1d5d3b0f1eba93ceaf',
      '宿主回复原文字节有变化。');
    const reply = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    const suggestions = parseRoleReply(fleet, reply);
    requireMatch(suggestions.length === steps.length && equal(fleet, expected), '解析时必须保留初始角色和三项待确认建议。');
    verifyStep(fleet, 0);

    // Simulate three separate approvals on disposable copies. Never return an
    // approved configuration to the UI or mutate the original example.
    let draft = fleet;
    for (const [i, suggestion] of suggestions.entries()) {
      const { board, net, role } = steps[i];
      requireMatch(suggestion.board === board && suggestion.net === net &&
        suggestion.role === role && suggestion.source === 'model', '建议与目标网络不一致。');
      const next = confirmRole(draft, suggestion);
      requireMatch(next !== draft && equal(draft, expected), '确认时不得原地修改原配置。');
      targets[i].role = role;
      requireMatch(equal(next, expected), '确认时只能改变所选网络的角色。');
      verifyStep(next, i + 1);
      draft = next;
    }
    // The prompt's file terminator is outside the exact rolePrompt() string.
    return { prompt, reply, provider: 'openai', model: 'Codex GPT-6', via: 'host',
      promptSha256: sha(prompt), replySha256: sha(raw) };
  } catch (error) {
    throw new Error('角色回放核验失败  ' + (error instanceof Mismatch
      ? error.message : '请检查网表、提示和原答是否齐全且格式有效。'));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2) throw new Error('用法  node tools/verify-studio-reply.mjs');
    const result = verifiedStudioReply();
    console.log('已核对五份网表、匿名提示和 ' + result.model + ' 宿主归档原答。');
    console.log('仅解析时仍有 3 条待确认。逐项模拟确认后，匹配数 7 → 8 → 9 → 10。');
    console.log('仅作离线复算。回放后仍需按原图逐项人工确认，无法凭文件独立验证模型身份。');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
