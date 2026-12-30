import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { runRoles } from '../src/fleet/roles-cli.mjs';
import { confirmRole, rolePrompt, suggestRoles } from '../src/fleet/roles.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const read = file => readFileSync(file, 'utf8');
const parse = file => JSON.parse(read(file));
const fake = 'test-only-value-123';

function fixture(t) {
  const temp = realpathSync(tmpdir());
  const dir = mkdtempSync(join(temp, 'boardwire-roles-'));
  t.after(() => {
    const actual = realpathSync(dir);
    assert.equal(dirname(actual), temp);
    assert.match(basename(actual), /^boardwire-roles-\w{6}$/);
    rmSync(actual, { recursive: true });
  });
  const fleet = {
    schema: 2, title: 'PRIVATE_TITLE', boards: [{
      id: 'PRIVATE_A', name: 'PRIVATE_BOARD', connectors: [{ ref: 'PRIVATE_J', pins: [
        { pin: 'PRIVATE_1', net: 'PRIVATE_TX', domain: 'PRIVATE_DOMAIN', role: 'unknown' },
        { pin: '2', net: 'PRIVATE_GND', role: 'unknown' }
      ] }]
    }], harnesses: []
  };
  const path = join(dir, 'PRIVATE source.json'), out = join(dir, '预览输出');
  const reply = join(dir, 'reply.json');
  const original = JSON.stringify(fleet);
  writeFileSync(path, original);
  const args = ['--fleet', path, '--out', out];
  const prompt = rolePrompt(fleet);
  const { batch } = JSON.parse(prompt.split('\n').at(-1));
  const answer = JSON.stringify({ batch, suggestions: [{ id: 'N1', role: 'tx' }, { id: 'N2', role: 'ground' }] });
  const requests = [], keys = [];
  async function run(flags, status, respond, key = fake) {
    const output = [], info = [];
    const result = await runRoles(flags, {
      output: line => output.push(line), info: line => info.push(line),
      getKey: name => { keys.push(name); return key; },
      fetchImpl: async (url, init) => {
        requests.push({ url, init });
        return respond ? respond() : Response.json({
          model: 'resolved-model', choices: [{ message: { content: answer } }], usage: { total_tokens: 42 }
        });
      }
    });
    assert.equal(result, status, info.join('\n'));
    assert.ok(![...info, ...output].join('\n').includes(fake));
    assert.doesNotMatch(info.join('\n'), /PRIVATE/);
    return { output, info, token: info.join('\n').match(/--send ([a-f0-9]{16})/)?.[1] };
  }
  return { dir, path, original, fleet, out, args, run, requests, keys, prompt, reply, answer,
    record: join(out, 'suggestions.json') };
}

test('roles 默认只在本地给出建议，预览仅输出限制过的提示，支持已标注来源的离线导入', async t => {
  const f = fixture(t);
  const local = suggestRoles(f.fleet);
  const run = await f.run(['--fleet', f.path], 0);
  assert.deepEqual(JSON.parse(run.output[0]), local);
  assert.deepEqual(readdirSync(f.dir), [basename(f.path)]);
  const manual = [...f.args, '--reply', f.reply, '--via', 'desktop', '--provider', 'glm', '--model', '匿名 示例'];
  writeFileSync(f.reply, f.answer);
  await f.run(manual, 2);
  const preview = await f.run(f.args, 0);
  assert.deepEqual(preview.output, [f.prompt]);
  assert.doesNotMatch(f.prompt, /PRIVATE/);
  assert.equal(read(join(f.out, 'prompt.txt')), f.prompt);
  assert.deepEqual(parse(join(f.out, 'preview.json')), { schema: 1, fleetSha256: sha(f.original), promptSha256: sha(f.prompt) });
  assert.deepEqual(parse(join(f.out, 'local.json')), local);
  await f.run(manual, 0);
  const record = parse(f.record);
  assert.deepEqual([record.via, record.provider, record.model, record.replySha256], ['desktop', 'glm', '匿名 示例', sha(f.answer)]);
  assert.deepEqual(record.suggestions.map(x => x.source), ['model', 'model']);
  assert.equal(confirmRole(f.fleet, record.suggestions[0]).boards[0].connectors[0].pins[0].role, 'tx');
  await f.run(manual, 2);
  assert.deepEqual(parse(f.record), record);
  assert.equal(read(f.path), f.original);
  assert.deepEqual([f.requests, f.keys], [[], []]);
});

test('手工录入拒绝越权、敏感文字、重复键、编码错误及过期预览，拒绝后仍可导入正确答复', async t => {
  const f = fixture(t);
  const args = [...f.args, '--reply', f.reply];
  await f.run(f.args, 0);
  for (const invalid of [
    f.answer.replace('"tx"', '"rx"'), f.answer.replace('"tx"', '"tx","domain":"PRIVATE"'),
    f.answer.replace('"tx"', '"PRIVATE","role":"tx"'), 'PRIVATE', Buffer.from([255]), 'x'.repeat(65537)
  ]) {
    writeFileSync(f.reply, invalid);
    await f.run(args, 2);
  }
  writeFileSync(f.reply, f.answer);
  writeFileSync(f.path, f.original + ' ');
  await f.run(args, 2);
  writeFileSync(f.path, f.original);
  const promptFile = join(f.out, 'prompt.txt');
  writeFileSync(promptFile, f.prompt + '\n');
  await f.run(args, 2);
  writeFileSync(promptFile, f.prompt);
  await f.run(args, 0);
  assert.equal(parse(f.record).via, 'manual');
  assert.deepEqual([f.requests, f.keys], [[], []]);
});

test('确认码与原目录、输入、模型和厂商匹配前禁止取密钥或请求，拒绝混用参数', async t => {
  const f = fixture(t);
  const api = ['--provider', 'qwen', '--model', 'model'];
  const args = [...f.args, ...api];
  const { token } = await f.run(args, 0);
  assert.ok(token);
  const send = ['--send', token];
  for (const flags of [
    ['--help', '--send', token], [...args, '--send', 'bad'], [...f.args, ...send],
    [...args, '--via', 'host', ...send], [...args, '--reply', f.reply, ...send],
    [...args, '--provider', 'glm', ...send], [...args, '--base-url', 'https://example.invalid'],
    [...args.slice(0, -1), 'different', ...send], [...f.args, '--provider', 'glm', '--model', 'model', ...send],
    [...f.args, '--provider', '__proto__', '--model', 'model'], [...args.slice(0, -1), 'sk-private'],
    ['--fleet', f.path, '--out', join(f.dir, 'fresh'), ...api, ...send], ['--fleet', f.path, ...api, ...send]
  ]) await f.run(flags, 2);
  writeFileSync(f.path, f.original + '\n');
  await f.run([...args, ...send], 2);
  writeFileSync(f.path, f.original);
  writeFileSync(join(f.out, 'prompt.txt'), 'PRIVATE');
  await f.run([...args, ...send], 2);
  assert.deepEqual([f.requests, f.keys], [[], []]);
});

for (const [provider, hostname] of Object.entries({
  openai: 'api.openai.com', deepseek: 'api.deepseek.com', qwen: 'dashscope.aliyuncs.com',
  glm: 'open.bigmodel.cn', ernie: 'qianfan.baidubce.com'
})) {
  test('模拟 ' + provider + ' 只发一次已确认提示，实际回复只形成待确认建议', async t => {
    const f = fixture(t);
    const args = [...f.args, '--provider', provider, '--model', 'test-model'];
    const { token } = await f.run(args, 0);
    const send = [...args, '--send', token];
    await f.run(send, 0);
    assert.equal(f.requests.length, 1);
    const { url, init } = f.requests[0];
    assert.equal(new URL(url).origin, 'https://' + hostname);
    assert.equal(init.redirect, 'error');
    assert.deepEqual(JSON.parse(init.body), { model: 'test-model', messages: [{ role: 'user', content: f.prompt }], stream: false });
    assert.doesNotMatch(init.body, /PRIVATE/);
    const saved = parse(f.record);
    assert.deepEqual([saved.provider, saved.via, saved.state, saved.returnedModel, saved.usage.total_tokens],
      [provider, 'api', 'received', 'resolved-model', 42]);
    assert.deepEqual(saved.suggestions.map(x => x.role), ['tx', 'ground']);
    assert.ok(!read(f.record).includes(fake));
    await f.run(send, 2);
    assert.equal(f.requests.length, 1);
    assert.equal(read(f.path), f.original);
  });
}

test('模拟请求失败或返回越权内容时不存原答，不重试也不修改配置', async t => {
  for (const [code, respond] of [
    ['HTTP_403', () => new Response('PRIVATE', { status: 403 })],
    ['INVALID_ROLE_REPLY', () => Response.json({ choices: [{ message: { content: '{"command":"PRIVATE"}' } }] })],
    ['INCOMPLETE', () => Response.json({ choices: [{ message: { content: fake } }] })]
  ]) {
    const f = fixture(t);
    const args = [...f.args, '--provider', 'qwen', '--model', 'test-model'];
    const { token } = await f.run(args, 0);
    const send = [...args, '--send', token];
    await f.run(send, 2, respond, '');
    assert.equal(f.requests.length, 0);
    await f.run(send, 2, respond);
    await f.run(send, 2, respond);
    assert.equal(f.requests.length, 1);
    const saved = parse(f.record);
    assert.deepEqual([saved.state, saved.code, saved.suggestions], ['failed', code, undefined]);
    assert.doesNotMatch(read(f.record), /PRIVATE|test-only-value/);
    assert.equal(read(f.path), f.original);
  }
});
