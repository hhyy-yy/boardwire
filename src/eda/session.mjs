import { isAbsolute, normalize } from 'node:path';
import { parseJsonStrict } from '../enet.mjs';
import { ExportError } from './snapshot.mjs';
import { locatePage, openPage, readNetlist } from './schematic.mjs';

const issues = {
  CLIENT: '请使用支持 CLI 的专业版桌面客户端。',
  LOADING: '编辑器尚未载入工程。',
  PROJECT: '工程树未就绪，请确认副本能在专业版打开。',
  BOARDS: '仅支持恰好一块板的工程，请核对工程树。',
  DRAWINGS: '仅支持恰好一张原理图的工程，请核对工程树。',
  PAGES: '仅支持恰好一个图页的工程，请核对工程树。',
  RELATION: '板、原理图与图页未形成唯一的所属关系，请核对工程树。',
  ACTIVATION: '原理图图页无法打开或激活。',
  DOCUMENT: '原理图图页未在规定时间内就绪。',
  CONSISTENCY: '原理图画布未达到一致状态，已停止导出。',
  CHANGED: '活动文档与指定的工程或图页不一致，已停止导出。',
  EMPTY: '未取得本次原生网表，请检查原理图是否完整。',
  DEMO_REMOVE: '示例副本中未找到预期导线，已停止本次换版。',
  DEMO_ADD: '示例副本中导线创建失败，已停止本次换版。',
  DEMO_PERSIST: '副本尚未可靠落盘，不能用作换版证据。',
  DEMO_IMAGE: '无法从示例图页导出本次图像。',
};

const filled = value => typeof value === 'string' && value.trim().length > 0;
const validId = id => filled(id) || (Number.isSafeInteger(id) && id > 0);
function samePath(a, b) {
  if (!filled(a) || !isAbsolute(a)) return false;
  return process.platform === 'win32' ?
    normalize(a).toLowerCase() === normalize(b).toLowerCase() : normalize(a) === normalize(b);
}
const sessionError = () => new ExportError('EDA_SESSION', '无法确认会话属于此次后台副本，已停止操作，请检查客户端会话列表。');

async function listSessions(cli) {
  const items = await cli(['session', 'list']);
  if (!Array.isArray(items) || items.some(row => !validId(row?.sessionId))) throw sessionError();
  return items;
}

async function runInEditor(cli, sessionId, fn, data = {}) {
  const result = await cli([
    'invoke', '--session', sessionId, '--timeout', '90000',
    '--code', 'return await (' + fn.toString() + ')(eda, __CLI__.args);',
    '--args', JSON.stringify(data),
  ]);
  if (result?.ok === true) return result;
  if (typeof result?.error === 'string' && Object.hasOwn(issues, result.error)) {
    throw new ExportError('EDA_' + result.error, issues[result.error]);
  }
  throw new ExportError('EDA_RESULT', '客户端返回了未完成的操作，无法确认导出有效。');
}

// Immediately after open(), 4.1.140 may still have no project on its command
// bus. Retry only the read-only project probe, never open or export twice.
async function waitForTree(cli, id) {
  const deadline = performance.now() + 60000;
  for (let attempt = 0; attempt < 6; attempt++) {
    const timeoutMs = Math.floor(deadline - performance.now());
    if (timeoutMs <= 0) break;
    try { return await runInEditor(cli, id, locatePage, { timeoutMs }); }
    catch (error) { if (error.code !== 'EDA_LOADING') throw error; }
  }
  throw new ExportError('EDA_PROJECT', issues.PROJECT);
}

async function readSchematic(cli, id, expectedPageId, consume) {
  const { projectId, pageId, board, schematic, page, editorVersion } = await waitForTree(cli, id);
  if (![projectId, pageId, board, schematic, page, editorVersion].every(filled)) {
    throw new ExportError('EDA_TREE', '工程、板或图页标识不完整，请核对工程树。');
  }
  if (pageId !== expectedPageId) throw new ExportError('EDA_PAGE_MISMATCH', '编辑器图页与副本中的 .esch2 标识不符，已停止导出。');
  const { tabId } = await runInEditor(cli, id, openPage, { projectId, pageId });
  if (!filled(tabId)) throw new ExportError('EDA_DOCUMENT', issues.DOCUMENT);
  const target = Object.freeze({projectId, pageId, tabId, schematicName:schematic, pageName:page});
  const capture = () => captureCurrent(cli, id, target, {board, schematic, page, editorVersion});
  // Only the fixed, opt-in example replay uses the scoped callback. The main
  // checker always takes the single read-only capture route.
  if (!consume) return capture();
  const invoke = (fn, data = {}) => runInEditor(cli, id, fn, { ...data, ...target });
  return consume(Object.freeze({capture, invoke, pageId}));
}

async function captureCurrent(cli, id, target, meta) {
  const { text, bytes } = await runInEditor(cli, id, readNetlist, target);
  if (!filled(text) || !Number.isSafeInteger(bytes) || bytes <= 0) throw new ExportError('EDA_EMPTY', issues.EMPTY);
  let parsed;
  try { parsed = parseJsonStrict(text, '原生网表'); } catch { /* bad file */ }
  if (parsed?.version !== '2.0.0' || !parsed.components || Array.isArray(parsed.components) ||
      typeof parsed.components !== 'object' || !Object.keys(parsed.components).length) {
    throw new ExportError('EDA_ENET', '未获取有效的 2.0.0 原生 .enet 网表，请核对图页和器件。');
  }
  if (parsed.projectId !== target.projectId) throw new ExportError('EDA_CHANGED', issues.CHANGED);
  return { text, meta: { ...meta, netlistBytes: bytes } };
}

export async function exportCopy(copy, pagePath, command, checkpoint = () => {}) {
  return withReadyCopy(copy, pagePath, command, checkpoint);
}

// Claim only a new CLI session pointing at the exact private copy. Re-check
// immediately before closing. A pre-existing or GUI session is never ours.
export async function withReadyCopy(copy, pagePath, command, checkpoint, consume) {
  const cli = args => {
    checkpoint();
    return command(args);
  };
  const header = await cli(['--help']);
  const version = /^JLCEDA Pro\s+(\d+\.\d+\.\d+(?:\.[\w-]+)?)/imu.exec(header)?.[1];
  if (!version) throw new ExportError('EDA_CLI_VERSION', '请使用国内版嘉立创 EDA 专业版 CLI，已验证版本为 4.1.140。');
  // A broken/absent page can cause an editor to display a newly created default
  // board. Validate the saved source before opening it, then match its UUID.
  const check = await cli(['format', 'validate', '--file', pagePath.replaceAll('\\', '/'), '--max-problems', '512']);
  const pages = Array.isArray(check?.docs)
    ? check.docs.filter(doc => doc?.docType === 'SCH_PAGE' && !doc.deleted)
    : [];
  const errors = (check?.problems ?? []).filter(problem => problem.severity === 'error');
  // 4.1.140 may omit a display-only strikeout flag in its own TEXT records.
  // Never relax other fields, other record types, or a truncated list of errors.
  const textOnly = errors.length > 0 && errors.length === check.summary?.error &&
    errors.every(p => p.code === 'SCHEMA_REQUIRED' && p.docType === 'SCH_PAGE' &&
      p.type === 'TEXT' && p.field === 'strikeout');
  const valid = check?.ok === true && check.summary?.error === 0 && errors.length === 0;
  if (!(valid || textOnly) || pages.length !== 1 || !filled(pages[0].uuid)) {
    throw new ExportError('EDA_PAGE_FORMAT', '原理图 .esch2 未通过专业版格式验证，或未找到唯一的有效图页。');
  }
  const initial = await cli(['doctor']);
  if (!initial || initial.versionMatch === false) {
    throw new ExportError('EDA_VERSION_MISMATCH', '已运行的编辑器与命令行客户端版本不一致，请保存工程并重启客户端。');
  }
  const global = await cli(['mode', 'query']);
  if (!['OFFLINE', 'HALF_OFFLINE', 'ONLINE'].includes(global?.mode)) {
    throw new ExportError('EDA_MODE', '无法确认本机编辑器模式。');
  }
  const previous = new Set((await listSessions(cli)).map(row => String(row.sessionId)));
  let id, result;
  function matching(rows) {
    return rows.filter(row => !previous.has(String(row.sessionId)) &&
      row.origin === 'cli' && row.headless === true && samePath(row.path, copy) &&
      row.status !== 'closed');
  }
  try {
    const opened = await cli(['open', '--path', copy.replaceAll('\\', '/'), '--headless', '--mode', 'offline']);
    if (!validId(opened?.sessionId) || previous.has(String(opened.sessionId)) ||
        opened.headless !== true || !samePath(opened.path, copy)) throw sessionError();
    id = String(opened.sessionId);
    const own = matching(await listSessions(cli));
    if (own.length !== 1 || String(own[0].sessionId) !== id) throw sessionError();
    const health = await cli(['doctor']);
    if (!health?.connected || health.versionMatch !== true) {
      throw new ExportError('EDA_BRIDGE', '无法确认客户端与编辑器的连接及版本，请检查专业版后台状态。');
    }
    const mode = await cli(['mode', 'query', '--session', id]);
    if (String(mode?.sessionId) !== id || mode.mode !== 'OFFLINE' || opened.mode !== 'OFFLINE') {
      throw new ExportError('EDA_MODE', '后台副本未处于全离线模式，请检查 CLI 是否支持 --mode offline。');
    }
    result = await readSchematic(cli, id, pages[0].uuid, consume);
    if (textOnly) result.meta.warnings = [
      '图页有 ' + errors.length + ' 项说明文字缺少删除线样式字段 strikeout。已记录提示，未修改源文件。',
    ];
    Object.assign(result.meta, { clientVersion: version, mode: mode.mode });
  } finally {
    // Even if open failed *after* creating a renderer, the unique private path,
    // CLI origin and the pre-open inventory let us recover that session.
    // Cleanup must run even if Ctrl+C was received while open/invoke was in flight.
    const rows = await listSessions(command);
    const own = matching(rows);
    if (own.length > 1 || (id && own.length && String(own[0].sessionId) !== id)) throw sessionError();
    if (own.length === 1) {
      const closeId = String(own[0].sessionId);
      await command(['session', 'close', '--session', closeId, '--destroy']);
      const remaining = await listSessions(command);
      if (matching(remaining).length ||
          remaining.some(row => String(row.sessionId) === closeId && row.status !== 'closed')) {
        throw new ExportError('EDA_CLOSE', '后台副本会话未正常结束，请核对客户端会话列表。');
      }
    } else if (id && rows.some(row => String(row.sessionId) === id && row.status !== 'closed')) {
      throw sessionError();
    }
  }
  result.meta.closed = true;
  return result;
}
