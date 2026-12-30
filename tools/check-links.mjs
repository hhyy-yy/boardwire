// Offline check for the repository's Markdown files. Compare every component
// against actual directory entries even on a case-insensitive Windows volume.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const listings = new Map();
function entries(folder) {
  if (!listings.has(folder)) {
    const files = readdirSync(folder, { withFileTypes: true });
    listings.set(folder, new Map(files.map(file => [file.name, file])));
  }
  return listings.get(folder);
}

function* documents(folder) {
  for (const [name, item] of entries(join(root, folder))) {
    const path = folder + '/' + name;
    if (item.isDirectory()) yield* documents(path);
    else if (item.isFile() && /\.md$/i.test(name)) yield path;
  }
}

const blank = text => text.replace(/[^\n]/g, ' ');

function prose(text) {
  // Preserve offsets for diagnostics. A fence can be quoted and the closing
  // run must use the same character and at least the opening fence's length.
  let fence;
  const visible = text.split('\n').map(line => {
    const body = line.replace(/^(?: {0,3}> ?)+/, '').replace(/^ {0,3}(?:[-+*]|\d+[.)]) +(?=[`~]{3})/, '');
    const run = body.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (run && run[1][0] === fence[0] && run[1].length >= fence.length && !run[2].trim()) fence = null;
      return blank(line);
    }
    if (run) { fence = run[1]; return blank(line); }
    return /^(?: {4}|\t)/.test(body) ? blank(line) : line;
  }).join('\n');
  // Match whichever opens first. A literal HTML comment token inside a
  // code span cannot hide the rest of the document.
  return visible.replace(/<!--[\s\S]*?(?:-->|$)|<(pre|code|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|(?<![`\\])(`+)(?!`)[\s\S]*?(?<!`)\2(?!`)/gi, blank);
}

// Read angle-bracket destinations (including spaces) or Markdown paths with
// balanced parentheses. A following quoted title is not part of the filename.
function destination(text, start) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i++;
  if (text[i] === '<') {
    const end = text.indexOf('>', i + 1);
    if (end !== -1) return text.slice(i + 1, end);
  }
  let depth = 0;
  const first = i;
  for (; i < text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) { i++; continue; }
    if (/\s/.test(text[i])) break;
    if (text[i] === '(') depth++;
    if (text[i] === ')') {
      if (!depth) break;
      depth--;
    }
  }
  return text.slice(first, i);
}

function* links(text) {
  const content = prose(text);
  const brackets = [];
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '\\') { i++; continue; }
    if (content[i] === '[') brackets.push(i);
    if (content[i] !== ']' || !brackets.length) continue;
    const start = brackets.pop();
    if (content[i + 1] === '(') yield [start, destination(content, i + 2)];
  }
  // Reference links share one destination. Count their definition once.
  for (const m of content.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*/gm)) {
    yield [m.index, destination(content, m.index + m[0].length)];
  }
  for (const tag of content.matchAll(/<(?:a|img|video|audio|source|iframe|link)\b[^>]*>/gi)) {
    for (const m of tag[0].matchAll(/\s(?:src|href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      yield [tag.index, m[1] ?? m[2] ?? m[3]];
    }
  }
}

function checkPath(file, raw) {
  let path;
  try { path = decodeURIComponent(raw); }
  catch { return 'URL 编码无效'; }
  if (/[\\\x00-\x1f:]/.test(path)) return '请使用仓库内路径和正斜杠';
  const parts = path.startsWith('/') ? [] : file.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return '路径越出仓库';
      parts.pop();
    } else parts.push(part);
  }
  let folder = root;
  for (const part of parts) {
    const names = entries(folder);
    const item = names.get(part);
    if (!item) {
      const other = [...names.keys()].find(name => name.toLowerCase() === part.toLowerCase());
      return other ? '大小写不符，实际名称为 ' + other : '目标不存在';
    }
    folder = join(folder, part);
    if (item.isSymbolicLink()) {
      const rel = relative(root, realpathSync(folder));
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) return '符号链接越出仓库';
    }
  }
  if (path.endsWith('/') && !statSync(folder).isDirectory()) return '目标不是目录';
}

function main() {
  let files = 0, paths = 0, failed = 0;
  for (const file of ['README.md', ...documents('docs')]) {
    files++;
    const text = readFileSync(join(root, file), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    for (const [index, raw] of links(text)) {
      const target = raw.replace(/\\([!-/:-@[-`{-~])/g, '$1').trim();
      if (/^\/\//.test(target) || (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^(?:file:|[a-z]:[\\/])/i.test(target))) continue;
      const path = target.split(/[?#]/, 1)[0];
      if (!path) continue;
      paths++;
      let issue;
      try { issue = checkPath(file, path); }
      catch { issue = '路径无法读取或中间层不是目录'; }
      if (issue) {
        failed++;
        const line = text.slice(0, index).split('\n').length;
        console.error(file + ' 第 ' + line + ' 行  ' + JSON.stringify(path) + '  ' + issue);
      }
    }
  }
  console.log('已检查 ' + files + ' 份 Markdown 文档，' + paths + ' 个本地链接，' + failed + ' 项失败。');
  if (failed) process.exitCode = 1;
}

try { main(); }
catch {
  console.error('核验失败，请检查 README.md 和 docs/ 是否齐全且可读。');
  process.exitCode = 1;
}
