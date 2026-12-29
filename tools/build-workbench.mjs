// Single local file, no server, CDN, third-party runtime or eval. Bundle the
// actual modules, so the CLI and browser necessarily run the same rules.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {assets} from '../src/report.mjs';
import {samples, sampleFiles} from '../src/samples.mjs';
import {version} from '../src/run.mjs';
import {verifiedHostHistory} from './verify-ai.mjs';
import {fileURLToPath} from 'node:url';
import {basename, relative, dirname, resolve, sep} from 'node:path';

const base = fileURLToPath(new URL('../',import.meta.url));
const src = resolve(base,'src');
const read = path => readFileSync(path,'utf8');
const file = path => read(resolve(src,path)).replace(/\r\n?/g,'\n');
const stable = obj => JSON.stringify(obj).replace(/</g,'\\u003c');
const js = [];
const seen = new Set();
function bundle(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const exported = [];
  let tpl = file(name).replace(/^import\s*\{([^}]+)\}\s*from\s*['"](.+?)['"];?\s*$/gm,(_,bindings,ref)=>{
    if(!ref.startsWith('.')) throw Error('Browser entry must be local');
    const id = relative(src,resolve(src,dirname(name),ref)).split(sep).join('/');
    if(id.startsWith('..'))throw Error('Module outside src');
    bundle(id);
    return 'const {' + bindings + '} = modules[' + stable(id) + '];\n';
  }).replace(/^export (function|const|class|async function) (\w+)/gm, (_,type,id)=>{
    exported.push(id); return type+' '+id;
  });
  if (/^(?:import|export) /m.test(tpl)) throw Error('Unsupported syntax '+name);
  js.push('modules['+stable(name)+']=(()=>{\n'+tpl+'\nreturn {'+exported.join(',')+'};\n})();');
}
bundle('workbench/app.mjs');
const files = {}, entries = {};
for (const [id,[title]] of Object.entries(samples)) {
  const data = sampleFiles(id);
  const paths = {};
  for (const [side,path] of Object.entries(data)) {
    const key=basename(path);
    if (files[key] && files[key] !== read(path)) throw Error('Duplicate fixture filename');
    files[key] = read(path); paths[side] = key;
  }
  entries[id] = {title, ...paths};
}
const sha = text => "'sha256-"+createHash('sha256').update(text).digest('base64')+"'";
const frameCSS = assets.css + '\n@media screen{.top{display:none}.wrap{max-width:1320px;width:calc(100% - 52px)}.summary{margin-top:20px}}@media screen and (max-width:690px){.wrap{width:calc(100% - 26px)}}';
const frameAssets = {...assets,css:frameCSS,policy:assets.policy.replace(sha(assets.css),sha(frameCSS))};
const history = verifiedHostHistory();
const sharedCSS = file('workbench/compare.css') + file('workbench/compare-source.css');
const printCSS = file('workbench/compare-print.css') + sharedCSS;
const comparisonAssets = {css:printCSS,
  policy:"default-src 'none'; style-src " + sha(printCSS) + "; base-uri 'none'; form-action 'none'"};
const data = {version,assets,frameAssets,comparisonAssets,files,entries,history};
const boot = '(()=>{\n"use strict";const modules=Object.create(null);\n'+
  js.join('\n')+'\nmodules["workbench/app.mjs"].start('+stable(data)+');\n})();';
const css = file('workbench/app.css') + sharedCSS;
if (/<\/script/i.test(boot) || /<\/style/i.test(css)) throw Error('raw closing tag');
const policy = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'self'; " +
  'style-src '+sha(css)+' '+sha(frameCSS)+'; script-src '+sha(boot)+' '+sha(assets.script);
const html = file('workbench/index.html').replace('@@POLICY@@',()=>policy)
  .replace('@@CSS@@',()=>css).replace('@@JS@@',()=>boot);
const out = resolve(base,'BoardWire.html');
const check = process.argv.includes('--check');
if (check && read(out)!==html) throw Error('Please rebuild BoardWire.html with node tools/build-workbench.mjs');
if (!check) writeFileSync(out,html);
console.log(check ? 'BoardWire.html 一致' : '已构建 BoardWire.html',Buffer.byteLength(html),'bytes');
