import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digest, readLocal } from '../inputs.mjs';
import { parseJsonStrict } from '../enet.mjs';
import { providers, requestExplanation, validModel } from '../explain/providers.mjs';
import { parseRoleReply, rolePrompt, suggestRoles } from './roles.mjs';

const usage = [
  '用法  node bin/boardwire.mjs roles --fleet FILE [选项]',
  '默认仅打印本地角色建议，包含本地标识。任何模式都不会写回配置。',
  '  --out DIR                      保存 local.json、prompt.txt 与 preview.json，终端只输出匿名提示',
  '  --reply FILE                   用原预览目录导入模型 JSON，保存 suggestions.json',
  '  --provider NAME --model ID     为指定 API 预览，厂商可选 openai、deepseek、qwen、glm、ernie',
  '  --send CODE                    在同一预览目录发起一次请求，可能计费',
  '  --via host|desktop             配合 --reply、--provider、--model 标注人工来源',
  '只把 prompt.txt 交给模型。确认前请逐项对照原图，详见 docs/roles.md。'
].join('\n');

const json = data => JSON.stringify(data, null, 2) + '\n';
class UsageError extends Error {}
function fail(message) { throw new UsageError(message); }

function options(argv) {
  const opts = Object.create(null);
  const names = ['fleet', 'out', 'reply', 'provider', 'model', 'send', 'via'];
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].slice(2), value = argv[i + 1];
    if (!argv[i].startsWith('--') || !names.includes(key) || Object.hasOwn(opts, key) ||
        !value?.trim() || value.startsWith('--')) fail('参数无效或重复，请查看 roles --help。');
    opts[key] = value;
  }
  if (!opts.fleet) fail('请使用 --fleet 指定多板 JSON 配置。');
  if (!opts.out && argv.length !== 2) fail('模型预览、发送与导入都需要独立的 --out 目录。');
  if (opts.reply && opts.send) fail('--reply 与 --send 不能同时使用。');
  if (opts.via && (!opts.reply || !['host', 'desktop'].includes(opts.via))) {
    fail('人工来源需指定 --reply 与 --via host 或 --via desktop。');
  }
  if (opts.provider || opts.model || opts.send || opts.via) {
    if (!Object.hasOwn(providers, opts.provider) || !validModel(opts.model, !!opts.reply)) {
      fail('请核对 --provider 厂商与 --model 模型标识。');
    }
    if (opts.reply && !opts.via) fail('人工标注厂商与模型时请补充 --via host 或 --via desktop。');
  }
  return opts;
}

async function retain(out, entries, importing) {
  if (!importing) await mkdir(out, { recursive: true });
  for (const [name, text] of entries) {
    const path = join(out, name);
    if (!importing) {
      try {
        await writeFile(path, text, { flag: 'wx', mode: 0o600 });
        continue;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    const expected = Buffer.from(text);
    const bytes = await readLocal(path, 'preview', expected.length).catch(() => null);
    if (!bytes?.equals(expected)) fail('预览不存在或内容已变化，请换目录重新预览。');
  }
}

function parseAnswer(fleet, text) {
  try {
    return { state: 'received', replySha256: digest(text), suggestions: parseRoleReply(fleet, text) };
  } catch {
    // Never put untrusted model output, JSON fragments or private labels in logs.
    fail('回复格式、匿名编号、批次或角色不符，未采用任何建议。');
  }
}

async function send(opts, meta, fleet, prompt, getKey, fetchImpl) {
  const { provider, model, out } = opts;
  const key = getKey(providers[provider].key);
  if (typeof key !== 'string' || !/^[!-~]{1,4096}$/.test(key) || model.includes(key)) {
    fail('请检查所选厂商的密钥配置与模型标识。');
  }
  // Reserve the result before sending so retries cannot spend twice here.
  const handle = await open(join(out, 'suggestions.json'), 'wx', 0o600);
  try {
    const result = await requestExplanation({ provider, model, prompt, key, fetchImpl });
    const header = { ...meta, via: 'api', recordedAt: new Date().toISOString() };
    if (result.state === 'failed') {
      await handle.writeFile(json({ ...header, state: 'failed', code: result.error.code }));
      fail(result.error.message + ' 未采用任何建议。');
    }
    let answer;
    try { answer = parseAnswer(fleet, result.text); }
    catch (error) {
      await handle.writeFile(json({ ...header, state: 'failed', code: 'INVALID_ROLE_REPLY' }));
      throw error;
    }
    await handle.writeFile(json({ ...header, ...answer, returnedModel: result.returnedModel, usage: result.usage }));
  } finally {
    await handle.close();
  }
}

export async function runRoles(argv, {
  output = console.log, info = console.error, getKey = name => process.env[name], fetchImpl = globalThis.fetch
} = {}) {
  try {
    if (argv.length === 1 && argv[0] === '--help') { output(usage); return 0; }
    const opts = options(argv);
    const { out, provider, model, reply, via } = opts;
    const bytes = await readLocal(opts.fleet, 'fleet', 16 * 1024 * 1024);
    const fleet = parseJsonStrict(bytes);
    const local = suggestRoles(fleet);
    if (!out) { output(json(local)); return 0; }
    const prompt = rolePrompt(fleet);
    const meta = { schema: 1, fleetSha256: digest(bytes), promptSha256: digest(prompt) };
    if (provider && !reply) Object.assign(meta, { provider, model, endpoint: providers[provider].url });
    const token = digest(json(meta)).slice(0, 16);
    if (opts.send && token !== opts.send) fail('确认码不匹配，请核对配置、提示、厂商与模型并重新预览。');
    await retain(out, [['preview.json', json(meta)], ['prompt.txt', prompt], ['local.json', json(local)]],
      !!(reply || opts.send));
    if (!reply && !opts.send) {
      output(prompt);
      info('仅完成本地预览。外发前请核对匿名提示，只提供 prompt.txt。');
      if (provider) info('目标 ' + meta.endpoint + '，模型 ' + model + '。发送可能计费，确认后追加 --send ' + token);
      return 0;
    }
    if (reply) {
      const data = await readLocal(reply, 'reply', 65536);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
      const answer = parseAnswer(fleet, text);
      const record = { ...meta, provider, model, via: via ?? 'manual', recordedAt: new Date().toISOString(), ...answer };
      await writeFile(join(out, 'suggestions.json'), json(record), { flag: 'wx', mode: 0o600 });
    } else {
      await send(opts, meta, fleet, prompt, getKey, fetchImpl);
    }
    info('建议已保存到 suggestions.json。请逐项核对，原多板配置没有修改。');
    return 0;
  } catch (error) {
    if (error instanceof UsageError || ['ROLE_EMPTY', 'ROLE_LIMIT'].includes(error?.code)) info(error.message);
    else if (error?.code === 'EEXIST') info('留证记录已存在，请另选目录重新预览。');
    else info('未完成角色建议，请检查多板配置、文件大小、UTF-8 编码与路径权限。');
    return 2;
  }
}
