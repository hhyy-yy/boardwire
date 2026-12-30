import { createHash } from 'node:crypto';
import { mkdir, stat, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJsonStrict } from './enet.mjs';
import { buildPreview } from './explain/mode.mjs';
import { providers, requestExplanation, validModel, validReply } from './explain/providers.mjs';

export { buildPreview };

const help = `用法　node bin/boardwire.mjs explain --report 报告目录或JSON文件 [选项]

默认只向终端输出脱敏提示，不联网。--out 指定单独的留证目录。
  --out DIR                         保存 prompt.txt 和 preview.json
  --prompt standard|guided          默认 standard，guided 追加通用复核要求
  --provider 厂商 --model 模型ID      预览目标和确认码
  --send 确认码                      允许向所选厂商发送一次，需指定 --out
  --via host|desktop --reply 文件    录入人工取得的回复，需指定厂商、模型和原预览目录

厂商可选 openai、deepseek、qwen、glm、ernie。仅 API 发送时读取对应环境变量。
解读另存为 explanation.json，不覆盖既有记录。发送可能计费，完整示例见 docs/ai.md。`;

const fail = message => { throw new ExplainError(message); };
class ExplainError extends Error {}
const digest = value => createHash('sha256').update(value).digest('hex');
const json = obj => JSON.stringify(obj, null, 2) + '\n';

function parseOptions(args) {
  const opts = Object.create(null);
  const allowed = ['report', 'out', 'provider', 'model', 'send', 'via', 'reply', 'prompt'];
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const key = flag.slice(2);
    const value = args[i + 1];
    if (!flag.startsWith('--') || !allowed.includes(key) || Object.hasOwn(opts, key) ||
        !value?.trim() || value.startsWith('--')) fail('参数无效或重复，使用 explain --help 查看用法。');
    opts[key] = value;
  }
  if (!opts.report) fail('请指定 --report 报告目录或 JSON 文件。');
  if (opts.prompt && !['standard', 'guided'].includes(opts.prompt)) {
    fail('--prompt 只能选择 standard 或 guided。');
  }
  if (opts.via || opts.reply) {
    if (opts.send || !opts.reply || !['host', 'desktop'].includes(opts.via)) {
      fail('人工录入需要 --via host 或 --via desktop 及 --reply，不能同时指定 --send。');
    }
  }
  if (opts.provider || opts.model || opts.send || opts.reply) {
    if (!Object.hasOwn(providers, opts.provider)) fail('请选择有效的 --provider 厂商。');
    if (!validModel(opts.model, !!opts.reply)) fail('请用 --model 指定模型标识，API 模型 ID 请勿使用空格。');
  }
  if ((opts.send || opts.reply) && !opts.out) fail('请指定独立的 --out 解读留证目录。');
  return opts;
}

async function readLimited(file, max) {
  const info = await stat(file);
  if (!info.isFile() || info.size > max) fail('输入必须是大小符合要求的普通文件。');
  const handle = await open(file, 'r');
  try {
    const data = await handle.readFile();
    if (data.length > max) fail('文件过大，已停止解读。');
    return data;
  } finally {
    await handle.close();
  }
}

async function loadReport(path, mode) {
  const file = (await stat(path)).isDirectory() ? join(path, 'report.json') : path;
  const bytes = await readLimited(file, 16 * 1024 * 1024);
  try {
    const report = parseJsonStrict(bytes);
    if (report.schema !== 1 || typeof report.version !== 'string' ||
        !/^\d+\.\d+\.\d+$/.test(report.version)) fail('需要版本有效的 BoardWire 1.0 报告。');
    const prompt = buildPreview(report, mode);
    const preview = { schema: 1, version: report.version, reportSha256: digest(bytes), promptSha256: digest(prompt) };
    if (mode === 'guided') preview.promptMode = mode;
    return { prompt, preview };
  } catch {
    fail('报告不可用。请检查版本、输入和原始错误，解读上限为实际线与未接端点合计 128 项。');
  }
}

async function retain(dir, prompt, preview, existingOnly) {
  if (!existingOnly) await mkdir(dir, { recursive: true });
  for (const [name, data] of [['prompt.txt', prompt], ['preview.json', json(preview)]]) {
    const file = join(dir, name);
    if (!existingOnly) {
      try {
        await writeFile(file, data, { flag: 'wx', mode: 0o600 });
        continue;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    if (!(await readLimited(file, 128 * 1024)).equals(Buffer.from(data))) {
      fail('留证目录中的提示或报告已变更，请另选目录重新预览。');
    }
  }
}

async function getManualReply(path) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await readLimited(path, 65536));
  if (!validReply(text)) fail('回复为空、含异常控制符或疑似密钥。请先检查并脱敏。');
  return { state: 'received', text, elapsedMs: null, usage: null, returnedModel: null };
}

// IO injection keeps tests offline and avoids reading key material in preview.
export async function runExplain(argv, {
  output = console.log, info = console.error, getKey = name => process.env[name],
  fetchImpl = globalThis.fetch
} = {}) {
  try {
    if (argv.length === 1 && argv[0] === '--help') { output(help); return 0; }
    const opts = parseOptions(argv);
    const { prompt, preview } = await loadReport(opts.report, opts.prompt);
    const { provider, model, out, via } = opts;
    const target = providers[provider];
    output(prompt);
    if (target && !via) {
      const token = digest(json([preview, provider, model, target.url])).slice(0, 16);
      if (!opts.send) {
        info('尚未发送。目标 ' + target.url + '，模型 ' + model + '。');
        info('复核上方脱敏提示及计费规则后，如要请求一次，在同一命令追加 --send ' + token + ' 并指定 --out。');
      } else if (opts.send !== token) {
        fail('确认码不匹配。请移除 --send，重新预览本次报告、厂商和模型。');
      }
    }
    if (out) await retain(out, prompt, preview, !!via);
    if (!opts.send && !via) {
      if (out) info('已保留脱敏提示 prompt.txt 和预览标识 preview.json。');
      return 0;
    }

    let key;
    if (!via) {
      key = getKey(target.key);
      if (typeof key !== 'string' || !/^[!-~]{1,4096}$/.test(key)) {
        fail('请安全配置环境变量 ' + target.key + '，再执行解读。');
      }
      if (model.includes(key)) fail('模型标识不应包含密钥。');
    }
    const manual = via ? await getManualReply(opts.reply) : null;
    // Reserve before contacting a provider. A repeat run cannot spend twice
    // against this record, even when a previous process stopped mid-request.
    const file = await open(join(out, 'explanation.json'), 'wx', 0o600);
    try {
      const start = Date.now();
      const result = manual ?? await requestExplanation({ provider, model, prompt, key, fetchImpl });
      const evidence = {
        ...preview, provider, model, via: via ?? 'api',
        recordedAt: new Date().toISOString(), elapsedMs: via ? null : Date.now() - start,
        ...result
      };
      await file.writeFile(json(evidence));
      if (result.state === 'failed') fail(result.error.message + ' 已单独记录，未改动本地判定。');
    } finally {
      await file.close();
    }
    info('解读已单独保存到 explanation.json，需人工复核。原报告没有改动。');
    return 0;
  } catch (error) {
    if (error instanceof ExplainError) info(error.message);
    else if (error?.code === 'EEXIST') info('解读记录已存在。请另选目录重新预览，不会覆盖。');
    else info('无法完成解读，请核对文件、编码、目录和权限。本地检查报告保持原样。');
    return 2;
  }
}
