// Build an identical offline and hosted entry point. Only selected pin data,
// from the same exported boards as the CLI, is included. No analytics or CDN.
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve,dirname,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {openScenario,scenarios} from '../src/fleet/examples.mjs';
import {analyze} from '../src/fleet/analyze.mjs';
import {verifiedStudioReply} from './verify-studio-reply.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const src = resolve(root,'src');
const read = p => readFileSync(resolve(root,p),'utf8').replace(/\r\n?/g,'\n');
const get = p => JSON.parse(read(p));
const literal = obj => JSON.stringify(obj).replaceAll('<','\\u003c');
const js = [], complete = new Set(), seen = new Set();
function bundle(name) {
  if (complete.has(name)) return;
  if (seen.has(name) || name.startsWith('..') || !name.endsWith('.mjs')) throw Error('Unexpected import ' + name);
  seen.add(name);
  const exports = [];
  const source = read('src/' + name)
    .replace(/^import\s*\{([^}]+)\}\s*from\s*['"](.+?)['"];?\s*$/gm, (_,imports,path) => {
      if (!path.startsWith('.')) throw Error('External import');
      const ref = relative(src,resolve(src,dirname(name),path)).split(sep).join('/');
      bundle(ref);
      return 'const {' + imports + '} = lib[' + literal(ref) + '];\n';
    }).replace(/^export (const|class|function|async function) (\w+)/gm,(_,type,id) => {
      exports.push(id);
      return type + ' ' + id;
    });
  if (/^(import|export)\s/m.test(source)) throw Error('Unsupported module ' + name);
  js.push('lib[' + literal(name) + '] = (() => {\n' + source + '\nreturn {' + exports.join(',') + '};\n})();');
  complete.add(name);
}

const files = Object.fromEntries(['hub','radio','radio-b','sensor','sensor-b'].map(k =>
  [k,read('evidence/fleet/eda/' + k + '.enet')]));
const cases = scenarios.map(([id,title,intro]) => ({id,title,intro,...openScenario(files,id)}));
cases.find(c=>c.id==='unknown').archive=verifiedStudioReply();
cases.push({id:'common', title:'通用线序挑战',intro:'合成对照 · 单版改 2 针，跨版改 4 针',
  fleet:get('examples/fleet/common/fleet.json'),alternatives:get('examples/fleet/common/alternatives.json')});
for (const entry of cases) analyze(entry.fleet,entry.alternatives);
bundle('studio/app.mjs');
const script = '(()=>{\n"use strict";const lib=Object.create(null);\n' + js.join('\n') +
  '\nlib["studio/app.mjs"].start(' + literal(cases) + ');\n})();';
const style = read('src/studio/app.css');
const hash = s => "'sha256-" + createHash('sha256').update(s).digest('base64') + "'";
const policy = "default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; connect-src 'none'; " +
  'script-src ' + hash(script) + '; style-src ' + hash(style) + '; img-src data:';
if (/<\/script/i.test(script) || /<\/style/i.test(style)) throw Error('Closing tag in inline assets');
const html = read('src/studio/index.html').replace('@@POLICY@@',()=>policy)
  .replace('@@STYLE@@',()=>style).replace('@@SCRIPT@@',()=>script);
const out = 'BoardWire-2.html';
if (process.argv.includes('--check')) {
  if (read(out) !== html) throw Error('请重建 ' + out);
} else writeFileSync(resolve(root,out),html);
console.log(out + ' · ' + Buffer.byteLength(html) + ' bytes / ' + cases.length + ' cases');
