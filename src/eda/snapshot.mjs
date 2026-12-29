import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { parseJsonStrict } from '../enet.mjs';

export class ExportError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function outside(root, dir) {
  const diff = relative(root, dir);
  return diff === '..' || diff.startsWith('..' + sep) || isAbsolute(diff);
}

async function ordinary(path, directory = false) {
  const stat = await lstat(path);
  if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())) {
    throw new ExportError('EDA_LINK', '工程包含链接或非常规文件，请改用独立保存的本地工程。');
  }
}

// Include the manifest and the document trees, never the other contents of an
// arbitrary parent directory (which may also contain .git, credentials or logs).
async function inventory(root, manifest) {
  await ordinary(root, true);
  const items = await readdir(root);
  const manifests = items.filter(name => /\.eprj3$/iu.test(name));
  if (manifests.length !== 1 || manifests[0] !== manifest) {
    throw new ExportError('EDA_MANIFEST', '请指定单独工程目录内唯一的 .eprj3 文件。');
  }
  const files = [manifest], dirs = [];
  async function visit(rel) {
    const path = join(root, rel);
    await ordinary(path, true);
    dirs.push(rel);
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = rel + '/' + entry.name;
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile()) files.push(child);
      else throw new ExportError('EDA_LINK', '工程文档中发现链接或非常规文件，已停止复制。');
    }
  }
  for (const dir of items.filter(name => /^(sch|pcb|panel)$/iu.test(name))) await visit(dir);
  const pages = files.filter(path => /^sch\/.*\.esch2$/iu.test(path));
  if (pages.length !== 1) {
    throw new ExportError('EDA_PAGE_COUNT', '仅支持单图页工程。请核对 sch 目录及其中的 .esch2 文件数量。');
  }
  if ((await lstat(join(root, pages[0]))).size === 0) {
    throw new ExportError('EDA_PAGE_FORMAT', '工程图页为空，请重新保存原理图。');
  }
  return { files: files.sort(), dirs: dirs.sort(), page: pages[0] };
}

async function fingerprint(root, files) {
  const total = createHash('sha256');
  for (const file of files) {
    const path = join(root, file);
    await ordinary(path);
    const part = createHash('sha256');
    for await (const data of createReadStream(path)) part.update(data);
    total.update(JSON.stringify([file, part.digest('hex')]) + '\n', 'utf8');
  }
  return total.digest('hex');
}

async function inspect(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || !/\.eprj3$/iu.test(path) ||
      ['', '.', '..'].includes(basename(path, extname(path)))) {
    throw new ExportError('EDA_PATH', '请提供本地 .eprj3 清单文件的绝对路径。');
  }
  await ordinary(path);
  await ordinary(dirname(path), true);
  const source = await realpath(path);
  const manifest = basename(source), root = dirname(source);
  const inventoryData = await inventory(root, manifest);
  const hash = await fingerprint(root, inventoryData.files);
  return { root, manifest, ...inventoryData, hash };
}

export async function projectDigest(path) {
  try { return (await inspect(path)).hash; }
  catch (error) {
    if (error instanceof ExportError) throw error;
    throw new ExportError('EDA_PROJECT_READ', '无法读取工程，请核对 .eprj3 路径和文件权限。');
  }
}

async function copyProject(source, copyDir) {
  const { root, manifest, files, dirs, hash } = source;
  await mkdir(copyDir);
  for (const dir of dirs) await mkdir(join(copyDir, dir));
  for (const file of files) {
    const src = join(root, file);
    await ordinary(src);
    await copyFile(src, join(copyDir, file), constants.COPYFILE_EXCL);
  }
  if (await fingerprint(copyDir, files) !== hash) {
    throw new ExportError('EDA_COPY_CHANGED', '副本与源工程不一致，请保存工程并暂停修改后再试。');
  }
  const path = join(copyDir, manifest);
  let index;
  try { index = parseJsonStrict(await readFile(path)); } catch { /* report only the artifact type */ }
  if (index?.format !== 'folder') {
    throw new ExportError('EDA_MANIFEST', '清单不是有效的文件夹化 .eprj3 工程，请从专业版重新保存。');
  }
  return path;
}

// Neither source nor its parent is ever passed to a write/remove operation.
async function removeTemporary(parent, scratch) {
  if (dirname(scratch) !== parent || !basename(scratch).startsWith('boardwire-') ||
      await realpath(scratch) !== scratch || !(await lstat(scratch)).isDirectory()) {
    throw new ExportError('EDA_CLEANUP', '临时目录身份已变化，已停止清理。');
  }
  await rm(scratch, { recursive: true, maxRetries: 5, retryDelay: 160 });
}

export async function withProjectCopy(path, run) {
  let source, parent;
  try {
    source = await inspect(path);
    parent = await realpath(tmpdir());
  } catch (e) {
    if (e instanceof ExportError) throw e;
    throw new ExportError('EDA_PROJECT_READ', '无法读取工程，请核对 .eprj3 路径、文件权限与本机临时目录。');
  }
  if (!outside(source.root, parent)) {
    throw new ExportError('EDA_TEMP', '系统临时目录位于源工程内，请将两者分开。');
  }
  const scratch = await mkdtemp(join(parent, 'boardwire-'));
  const copyDir = join(scratch, basename(source.manifest, extname(source.manifest)));
  let result;
  try {
    const copy = await copyProject(source, copyDir);
    result = await run(copy, join(copyDir, source.page));
  } finally {
    try { await removeTemporary(parent, scratch); }
    catch { throw new ExportError('EDA_CLEANUP', '临时副本清理失败，请核对系统临时目录下的 boardwire- 文件夹。'); }
    let after;
    try { after = (await inspect(path)).hash; } catch { /* missing or unreadable also invalidates the run */ }
    if (after !== source.hash) {
      throw new ExportError('EDA_PROJECT_CHANGED', '导出期间源工程发生变化或无法重新读取。本次结果已作废，请保存后重试。');
    }
    if (result) Object.assign(result.meta, {
      projectHashBefore: source.hash, projectHashAfter: after, projectFileCount: source.files.length,
    });
  }
  return result;
}
