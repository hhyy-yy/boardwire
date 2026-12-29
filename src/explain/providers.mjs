// The target is never read from a project, report, CLI URL or proxy setting.
export const providers = Object.freeze({
  openai:   { key: 'OPENAI_API_KEY',    url: 'https://api.openai.com/v1/chat/completions' },
  deepseek: { key: 'DEEPSEEK_API_KEY',  url: 'https://api.deepseek.com/chat/completions' },
  qwen:     { key: 'DASHSCOPE_API_KEY', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions' },
  glm:      { key: 'ZHIPUAI_API_KEY',   url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions' },
  ernie:    { key: 'QIANFAN_API_KEY',   url: 'https://qianfan.baidubce.com/v2/chat/completions' }
});
for (const entry of Object.values(providers)) Object.freeze(entry);

export function validModel(name, manual = false) {
  if (typeof name !== 'string' || name.length > 100 || name !== name.trim() ||
      /^(?:sk-|bce-v3\/|bearer\s)/i.test(name)) return false;
  if (manual) return /^[\p{L}\p{N}][\p{L}\p{N} ._:/+()（）-]*$/u.test(name);
  return /^[A-Za-z0-9][A-Za-z0-9._:/+-]*$/.test(name);
}

// Replies are evidence, never instructions. Only retain completion text,
// numeric usage and a checked model ID. Drop request headers and raw payloads.
export function validReply(text) {
  return typeof text === 'string' && text.trim().length > 0 &&
    Buffer.byteLength(text) <= 65536 &&
    !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]/.test(text) &&
    !/(?:\bBearer\s+\S+|\bsk-[a-zA-Z0-9_-]{12,}|bce-v3\/\S+)/i.test(text);
}

function usageOf(info) {
  const usage = {};
  for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
    if (Number.isSafeInteger(info?.[key]) && info[key] >= 0) usage[key] = info[key];
  }
  return Object.keys(usage).length ? usage : null;
}

async function readBody(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 1024 * 1024) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } finally {
    reader.releaseLock();
  }
}

function failure(code, message) {
  return { state: 'failed', error: { code, message } };
}

// Called only after interactive preview-equivalent confirmation in explain.mjs.
// Do not retry automatically. Even failed requests can consume provider quota.
export async function requestExplanation({ provider, model, prompt, key, fetchImpl }) {
  const timeout = AbortSignal.timeout(90000);
  try {
    const response = await fetchImpl(providers[provider].url, {
      method: 'POST', redirect: 'error', signal: timeout,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], stream: false })
    });
    if (!response.ok || response.redirected) {
      await response.body?.cancel();
      const status = Number.isInteger(response.status) ? response.status : 0;
      const help = status === 401 || status === 403 ? '请核对授权和模型权限。'
        : status === 429 ? '请核对可用额度与限流。' : '请核对厂商服务状态和所选模型。';
      return failure('HTTP_' + status, '解读请求失败，HTTP ' + status + '。' + help);
    }
    const data = await readBody(response);
    const choice = data?.choices?.[0];
    const msg = choice?.message;
    if (!Array.isArray(data?.choices) || data.error || msg?.tool_calls?.length ||
        msg?.refusal || msg?.function_call || (msg?.role && msg.role !== 'assistant') ||
        (choice?.finish_reason && !['stop', 'normal'].includes(choice.finish_reason)) ||
        !validReply(msg?.content) || msg.content.includes(key)) {
      return failure('INCOMPLETE', '未收到可保留的完整文本，可能存在截断、拒答或敏感信息。');
    }
    return {
      state: 'received', text: msg.content, usage: usageOf(data.usage),
      returnedModel: validModel(data.model) && !data.model.includes(key) ? data.model : null
    };
  } catch (error) {
    if (timeout.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return failure('TIMEOUT', '解读请求已超时或中止。请核对服务状态和用量。');
    }
    if (error instanceof SyntaxError) return failure('INVALID_RESPONSE', '厂商未返回有效的 JSON。');
    return failure('REQUEST_FAILED', '未能获取完整解读。请检查网络和厂商服务状态。');
  }
}
