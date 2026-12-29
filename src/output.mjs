import {basename, dirname, join, relative, resolve, isAbsolute, sep} from 'node:path';
import {lstat, realpath, mkdir, readFile, open, writeFile, unlink, rename} from 'node:fs/promises';
import {renderReport} from './report.mjs';
import {modeOf, issue} from './inputs.mjs';

const abs = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const isInside = (base, path) => {
  const r = relative(abs(base), abs(path));
  return !isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep);
};

// Resolve existing parents too, e.g. a not-yet-created directory under a junction.
async function canonical(path) {
  path = resolve(path);
  const tail = [];
  for (;;) {
    try { return join(await realpath(path), ...tail); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = dirname(path);
      if (parent === path) throw error;
      tail.unshift(relative(parent, path));
      path = parent;
    }
  }
}

export async function protectOutput(out, options, files = ['report.json','report.html']) {
  const directory = await canonical(out);
  for (const file of [options.left, options.right, options.config].filter(Boolean)) {
    const original = await canonical(file);
    if (modeOf(file) === 'live' && (isInside(dirname(original), directory) ||
        isInside(dirname(file), out) || isInside(await canonical(dirname(file)), directory))) {
      throw issue('OUTPUT_INSIDE_INPUT', '请将输出放在两个源工程文件夹之外。');
    }
    for (const name of files) {
      const dest = join(directory, name);
      if (abs(original) === abs(dest) || abs(resolve(file)) === abs(join(out, name))) {
        throw issue('OUTPUT_OVERLAP', '输出文件与输入重名，请指定独立的目录。');
      }
    }
  }
}

async function existing(path) {
  try { return await lstat(path); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

async function safeReportTarget(path, type) {
  const prior = await existing(path);
  if (!prior) return;
  const collision = () => issue('OUTPUT_IN_USE', '该目录下有同名文件且无法确认为本工具的输出，请另选 --out 目录。');
  if (!prior.isFile() || prior.isSymbolicLink() || prior.nlink > 1 || prior.size > 256 * 1024 * 1024) throw collision();
  const old = await readFile(path, 'utf8');
  let json = old;
  if (type === 'html') {
    if (!old.includes('<meta name="generator" content="BoardWire">')) throw collision();
    json = old.match(/<script type="application\/json" id="report-data">([\s\S]*?)<\/script>/)?.[1];
  }
  let data;
  try { data = JSON.parse(json); } catch { throw collision(); }
  if (data?.generator !== 'boardwire' || data.schema !== 1 ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(data.runId) ||
      !/^1\.\d+\.\d+$/.test(data.version) || !Number.isFinite(Date.parse(data.createdAt)) ||
      !['pass','conflict','review','error'].includes(data.status) ||
      (data.status === 'error' ? !data.error?.code : !Array.isArray(data.wires) || !data.counts)) {
    throw collision();
  }
}

export async function createNew(file, text, inputs = {}) {
  await protectOutput(dirname(file), inputs, [basename(file)]);
  await mkdir(dirname(file), {recursive:true});
  try { await writeFile(file, text, {flag:'wx',mode:0o600}); }
  catch { throw issue('OUTPUT_EXISTS', '无法创建文件。请使用新文件名并检查目录写入权限。'); }
}

// Each file is replaced by a rename. Both carry the same runId; an old pass
// is superseded by a non-result before a long-running export starts.
export async function withOutput(options, pending, run) {
  const dir = options.out;
  await protectOutput(dir, options);
  await mkdir(dir, {recursive:true});
  await protectOutput(dir, options);
  const lock = join(dir, '.boardwire.lock');
  let fd;
  try { fd = await open(lock, 'wx', 0o600); }
  catch { throw issue('OUTPUT_LOCKED', '输出目录正在使用或不可写，请换一个 --out 目录。'); }
  const targets = {html:join(dir,'report.html'),json:join(dir,'report.json')};
  async function publish(report) {
    const contents = {html:renderReport(report),json:JSON.stringify(report, null, 2) + '\n'};
    const staging = [];
    try {
      for (const type of ['html','json']) {
        const tmp = join(dir, '.' + pending.runId + '.' + type + '.tmp');
        await writeFile(tmp, contents[type], {flag:'wx',mode:0o600});
        staging.push([tmp,targets[type]]);
      }
      for (const [tmp,dest] of staging) await rename(tmp,dest);
    } finally {
      for (const [tmp] of staging) await unlink(tmp).catch(() => {});
    }
  }
  try {
    await fd.writeFile(pending.runId + '\n');
    await safeReportTarget(targets.html, 'html');
    await safeReportTarget(targets.json, 'json');
    await publish(pending);
    const report = await run();
    await publish(report);
    return report;
  } finally {
    await fd.close();
    await unlink(lock);
  }
}
