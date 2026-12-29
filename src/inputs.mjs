import {createHash} from 'node:crypto';
import {open} from 'node:fs/promises';
import {basename, extname} from 'node:path';
import {parseJsonStrict} from './enet.mjs';
import {exportProject, exportProjectHash} from './eda.mjs';

export const digest = data => createHash('sha256').update(data).digest('hex');
export const sides = ['left', 'right'];
export const sideLabel = {left:'左板', right:'右板', config:'配置'};
export const issue = (code, message, side) => Object.assign(new Error(message), {code, side});

export function modeOf(file) {
  const ext = extname(file).toLowerCase();
  if (ext === '.eprj3') return 'live';
  if (ext === '.enet') return 'offline';
  return undefined;
}

export async function readLocal(file, side, bytes = 64 * 1024 * 1024) {
  let handle;
  try {
    handle = await open(file, 'r');
    const info = await handle.stat();
    if (!info.isFile() || !info.size || info.size > bytes) {
      throw issue('INPUT_SIZE', '请提供非空普通文件，大小不超过 ' + (bytes / 1024 / 1024) + ' MiB。', side);
    }
    const buf = await handle.readFile();
    if (buf.length !== info.size) throw issue('INPUT_CHANGED', '读取期间内容发生变化，请保存并重试。', side);
    return buf;
  } catch (e) {
    if (e.side === side && side) throw e;
    throw issue('INPUT_READ', '文件无法读取，请核对路径、权限和文件是否存在。', side);
  } finally {
    await handle?.close();
  }
}

export async function readConfig(path, source) {
  const buffer = await readLocal(path, 'config', 4 * 1024 * 1024);
  source.configHash = digest(buffer);
  try { return parseJsonStrict(buffer, '配置'); }
  catch (e) { e.side = 'config'; throw e; }
}

export async function readBoard(file, side, cliPath, progress = () => {}) {
  const mode = modeOf(file);
  if (!mode) throw issue('INPUT_TYPE', '请提供 .enet 网表或 .eprj3 工程清单文件。', side);
  let data, meta;
  if (mode === 'live') {
    progress((sideLabel[side] ?? '工程') + ' · 正在建立临时副本并通过嘉立创 EDA CLI 导出原生网表…');
    const result = await exportProject(file, {side, cliPath});
    data = result.text;
    meta = result.meta;
    if (!meta?.closed || meta.projectHashBefore !== meta.projectHashAfter) {
      throw issue('UNVERIFIED_EXPORT', '导出未完成校验，已停止本次检查。', side);
    }
    progress((sideLabel[side] ?? '工程') + ' · ' + meta.mode + ' · 校验一致，会话已关闭。');
  } else {
    data = await readLocal(file, side);
  }
  return {data, origin:{file:basename(file), sha256:digest(data), ...(meta ? {eda:meta} : {})}};
}

// Recheck the first board again after the other session has finished.
// Keeping two copies open simultaneously is unnecessary.
export async function readPair(options, source, progress) {
  const before = {};
  for (const side of sides) {
    const mode = modeOf(options[side]);
    if (!mode) throw issue('INPUT_TYPE', '仅支持 .enet 网表或 .eprj3 工程清单。', side);
    if (source.mode && mode !== source.mode) throw issue('INPUT_PAIR', '两端请同时使用 .enet 或同时使用 .eprj3。', side);
    source.mode = mode;
  }
  if (source.mode === 'offline' && options.cli) throw issue('UNUSED_CLI', '离线网表检查请省略 --cli。');
  if (source.mode === 'live') {
    for (const side of sides) before[side] = await exportProjectHash(options[side], {side});
  }
  const pair = {};
  for (const side of sides) {
    const {data, origin} = await readBoard(options[side], side, options.cli, progress);
    source[side] = origin;
    pair[side] = data;
  }
  for (const side of sides) {
    const file = options[side], info = source[side];
    if (source.mode === 'live') {
      if (before[side] !== info.eda.projectHashBefore || before[side] !== await exportProjectHash(file, {side})) {
        throw issue('EDA_PROJECT_CHANGED', '两份工程读取期间，原件发生变化。请保存后重新检查。', side);
      }
    } else if (info.sha256 !== digest(await readLocal(file, side))) {
      throw issue('INPUT_CHANGED', '两份网表读取期间输入发生变化，请重新检查。', side);
    }
  }
  if (options.config && source.configHash &&
      digest(await readLocal(options.config, 'config', 4 * 1024 * 1024)) !== source.configHash) {
    throw issue('INPUT_CHANGED', '两份输入读取期间配置发生变化，请重新检查。', 'config');
  }
  return pair;
}
