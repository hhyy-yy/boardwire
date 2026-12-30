import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPreview, runExplain } from '../src/explain.mjs';

const archive = fileURLToPath(new URL('../evidence/ai/', import.meta.url));
const read = (dir, file) => readFileSync(join(dir, file), 'utf8');
const sha = value => createHash('sha256').update(value).digest('hex');

function fixture(t) {
  const temp = realpathSync(tmpdir());
  const dir = mkdtempSync(join(temp, 'boardwire-guided-'));
  t.after(() => {
    const actual = realpathSync(dir);
    assert.equal(dirname(actual), temp);
    assert.match(basename(actual), /^boardwire-guided-\w{6}$/);
    rmSync(actual, { recursive: true });
  });
  const keys = [], requests = [];
  async function run(args, expected = 0) {
    const output = [], info = [];
    const code = await runExplain(args, {
      output: text => output.push(text), info: text => info.push(text),
      getKey: name => { keys.push(name); return 'offline-test-key'; },
      fetchImpl: async (_url, init) => {
        requests.push(JSON.parse(init.body));
        return Response.json({ choices: [{ message: { content: '模拟解读' } }] });
      }
    });
    assert.equal(code, expected, info.join('\n'));
    return { output, token: info.join('\n').match(/--send ([a-f0-9]{16})/)?.[1] };
  }
  return { dir, run, keys, requests };
}

test('四例默认及 standard 沿用原始字节与摘要，guided 只追加统一规则', async t => {
  const { dir, run, keys, requests } = fixture(t);
  let rules;
  for (const id of ['A01', 'A02', 'A03', 'A06']) {
    const source = join(archive, id);
    const bytes = read(source, 'report.json');
    const report = JSON.parse(bytes);
    const original = read(source, 'prompt.txt');
    const preview = read(source, 'preview.json');
    assert.equal(buildPreview(report), original);
    assert.equal(buildPreview(report, 'standard'), original);
    const guided = buildPreview(report, 'guided');
    assert.ok(guided.startsWith(original + '\n'));
    rules ??= guided.slice(original.length);
    assert.equal(guided.slice(original.length), rules);
    for (const word of ['供电域', '断电', '版本', '针序', '未接', '纸面']) assert.ok(rules.includes(word), word);
    assert.doesNotMatch(rules, /A0[1236]|J[12]\.\d/);
    assert.deepEqual(report, JSON.parse(bytes));

    for (const mode of [undefined, 'standard', 'guided']) {
      const out = join(dir, id, mode ?? 'default');
      const flags = mode ? ['--prompt', mode] : [];
      const { output } = await run(['--report', source, '--out', out, ...flags]);
      const prompt = mode === 'guided' ? guided : original;
      assert.deepEqual(output, [prompt]);
      assert.equal(read(out, 'prompt.txt'), prompt);
      const saved = read(out, 'preview.json');
      if (mode === 'guided') {
        assert.deepEqual(JSON.parse(saved), {
          ...JSON.parse(preview), promptMode: 'guided', promptSha256: sha(guided)
        });
      } else assert.equal(saved, preview);
    }
  }
  assert.deepEqual([keys, requests], [[], []]);
});

test('guided 保留匿名编号和逐线复核，不转发自由文本、网络或电源域名', () => {
  const report = JSON.parse(read(join(archive, 'A01'), 'report.json'));
  report.title = report.source.left.file = report.runId = 'PRIVATE_TITLE';
  const wire = report.wires[0];
  wire.id = wire.reason = wire.suggestion = 'PRIVATE_WIRE';
  for (const side of ['left', 'right']) {
    report[side].name = report[side].ref = 'PRIVATE_BOARD';
    for (const point of [wire[side], report[side].pins[0]]) {
      point.pin = 'PRIVATE_PIN';
      point.net = 'PRIVATE_NET_' + side;
      point.domain = 'PRIVATE_DOMAIN';
    }
  }
  const prompt = buildPreview(report, 'guided');
  assert.match(prompt, /线 W1.*J1\.P1.*J2\.P1/);
  assert.doesNotMatch(prompt, /PRIVATE|主控板|传感器板|MCU_TX|SENSOR_RX/);
  wire.status = 'conflict';
  assert.throws(() => buildPreview(report, 'guided'));
});

test('两种模式互拒错配的桌面导入，原预览仍可用于正确导入', async t => {
  const { dir, run, keys, requests } = fixture(t);
  for (const mode of ['standard', 'guided']) {
    const out = join(dir, mode);
    const args = ['--report', join(archive, 'A06'), '--out', out];
    await run([...args, '--prompt', mode]);
    const preview = read(out, 'preview.json');
    const prompt = read(out, 'prompt.txt');
    const text = '模拟原答 ' + mode + '\n';
    const reply = join(out, 'reply.txt');
    writeFileSync(reply, text);
    const manual = [...args, '--provider', 'qwen', '--model', '测试模型', '--via', 'desktop', '--reply', reply];
    await run([...manual, '--prompt', mode === 'guided' ? 'standard' : 'guided'], 2);
    if (mode === 'guided') await run(manual, 2);
    assert.deepEqual(readdirSync(out).sort(), ['preview.json', 'prompt.txt', 'reply.txt']);
    assert.equal(read(out, 'preview.json'), preview);
    assert.equal(read(out, 'prompt.txt'), prompt);
    await run(mode === 'guided' ? [...manual, '--prompt', mode] : manual);
    const record = JSON.parse(read(out, 'explanation.json'));
    for (const [key, value] of Object.entries(JSON.parse(preview))) assert.equal(record[key], value);
    assert.equal(Object.hasOwn(record, 'promptMode'), mode === 'guided');
    assert.equal(record.via, 'desktop');
    assert.equal(record.text, text);
    assert.equal(record.state, 'received');
  }
  assert.deepEqual([keys, requests], [[], []]);
});

test('确认码绑定提示模式，错误模式不读取密钥，模拟请求只发送已确认的全文', async t => {
  const { dir, run, keys, requests } = fixture(t);
  const args = ['--report', join(archive, 'A03'), '--provider', 'deepseek', '--model', 'test-1'];
  const standard = await run([...args, '--prompt', 'standard']);
  const guided = await run([...args, '--prompt', 'guided']);
  assert.equal((await run(args)).token, standard.token);
  assert.ok(standard.token && guided.token);
  assert.notEqual(standard.token, guided.token);
  const out = join(dir, 'send');
  await run([...args, '--out', out, '--send', guided.token], 2);
  await run([...args, '--out', out, '--prompt', 'guided', '--send', standard.token], 2);
  assert.deepEqual([keys, requests], [[], []]);
  await run([...args, '--out', out, '--prompt', 'guided', '--send', guided.token]);
  assert.deepEqual(keys, ['DEEPSEEK_API_KEY']);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].messages, [{ role: 'user', content: guided.output[0] }]);
  const record = JSON.parse(read(out, 'explanation.json'));
  assert.equal(record.promptMode, 'guided');
  assert.equal(record.promptSha256, sha(guided.output[0]));
  assert.equal(record.text, '模拟解读');
});

test('非法、缺失或重复的 --prompt 在输出及留证前拒绝', async t => {
  const { dir, run, keys, requests } = fixture(t);
  const report = JSON.parse(read(join(archive, 'A02'), 'report.json'));
  for (const mode of ['custom', 'GUIDED', '__proto__', '', null]) assert.throws(() => buildPreview(report, mode));
  const args = ['--report', join(archive, 'A02'), '--out', join(dir, 'invalid'), '--prompt'];
  for (const values of [[], [''], ['GUIDED'], ['guided '], ['__proto__'], ['custom'], ['standard', '--prompt', 'guided']]) {
    const { output } = await run([...args, ...values], 2);
    assert.deepEqual(output, []);
  }
  assert.deepEqual(readdirSync(dir), []);
  assert.deepEqual([keys, requests], [[], []]);
});
