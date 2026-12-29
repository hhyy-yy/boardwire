import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { ExportError } from './snapshot.mjs';

const run = promisify(execFile);
const noCli = () => new ExportError('EDA_CLI_NOT_FOUND', '找不到嘉立创 EDA 专业版命令行客户端，请检查 PATH 或使用 --cli 指定可执行文件。');

async function executable(name) {
  if (typeof name !== 'string' || !name.trim() || name.includes('\0')) throw noCli();
  const windows = process.platform === 'win32';
  const file = windows && !/\.exe$/iu.test(name) ? name + '.exe' : name;
  // Unlike spawning by basename on Windows, this never implicitly searches the
  // current project for an executable. Explicit relative paths remain possible.
  const candidates = /[/\\]/u.test(file) ? [resolve(file)] :
    (process.env.PATH ?? '').split(delimiter).map(dir => dir.replace(/^"|"$/gu, ''))
      .filter(isAbsolute).map(dir => join(dir, file));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      if ((await stat(candidate)).isFile()) return await realpath(candidate);
    } catch { /* missing PATH entry */ }
  }
  throw noCli();
}

export async function makeClient(cliPath = 'lceda-pro') {
  const cli = await executable(cliPath);
  return async function cliCommand(args) {
    const action = args[0];
    let stdout, failed;
    try {
      ({ stdout } = await run(cli, args, {
        shell: false, windowsHide: true, encoding: 'utf8',
        timeout: action === 'invoke' ? 110000 : 90000,
        maxBuffer: 64 * 1024 * 1024,
      }));
    } catch (e) {
      if (e.code === 'ENOENT') throw noCli();
      if (e.killed) throw new ExportError('EDA_TIMEOUT', '等待专业版响应超时，请检查后台客户端状态后重试。');
      if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
        throw new ExportError('EDA_SIZE', '客户端返回内容超过 64 MiB，请精简工程或使用已导出的原生网表。');
      }
      stdout = e.stdout ?? '';
      failed = true;
    }
    if (action === '--help' && !failed) return stdout.trim();
    let response;
    try { response = JSON.parse(stdout.trim()); } catch { /* don't relay raw output */ }
    if (!failed && response?.ok === true) return response.value;
    if (action === 'format' && response?.ok === true && response.value?.ok === false) {
      return response.value; // inspect every nested validation error at the call site
    }
    // CLI diagnostics may echo a path, source data, or the entire command.
    const code = response?.error?.code;
    if (action === 'format' && code === 'VALIDATION_ERROR') {
      throw new ExportError('EDA_PAGE_FORMAT', '原理图 .esch2 文件未通过专业版格式验证，请核对原工程。');
    }
    if (code === 'REQUEST_TIMEOUT') {
      throw new ExportError('EDA_TIMEOUT', '客户端等待图页或导出网表超时，请核对工程是否能单独打开。');
    }
    const hint = ['INVALID_ARGS', 'SESSION_NOT_FOUND', 'SESSION_RELOADING', 'VALIDATION_ERROR']
      .includes(code) ? '（' + code + '）' : '';
    throw new ExportError('EDA_COMMAND', '专业版 CLI ' + action + ' 调用失败' + hint +
      '，请核对客户端版本、工程完整性和编辑器状态。');
  };
}
