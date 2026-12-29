// Drive the public CLI, including real exit codes. Does not call the rule engine.
import {spawnSync} from 'node:child_process';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const root = fileURLToPath(new URL('../',import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || args.some(a=>a !== '--live')) throw Error('用法 node tools/verify.mjs [--live]');
const live = args.includes('--live');
const mode = live ? 'live' : 'offline';
const git = spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',windowsHide:true});
const run = {mode, revision:git.status===0 ? git.stdout.trim() : null, node:process.version, started:new Date().toISOString(),results:[]};
const runDir = 'out/verify-' + mode + '-' + randomUUID().slice(0,8);
await mkdir(join(root,runDir),{recursive:true});
const cases = {
  A01:[0,[4,0,0,0],['POWER_MATCH','UART_MATCH','UART_MATCH','GROUND_MATCH']],
  A03:[1,[2,2,0,0],['POWER_MATCH','TX_TX','RX_RX','GROUND_MATCH']],
  A04:[0,[4,0,0,0],['POWER_MATCH','UART_MATCH','UART_MATCH','GROUND_MATCH']],
  A08:[0,[4,0,0,0],['POWER_MATCH','UART_MATCH','UART_MATCH','GROUND_MATCH']],
  A02:[1,[2,2,0,0],['POWER_GROUND','UART_MATCH','UART_MATCH','POWER_GROUND']],
  A05:[1,[3,0,0,2],['POWER_MATCH','UART_MATCH','GROUND_MATCH']],
  A06:[3,[3,0,1,0],['POWER_MATCH','ROLE_UNKNOWN','UART_MATCH','GROUND_MATCH']],
  A07:[2,null,'REF_NOT_FOUND'],
  'A07-invalid':[2,null,'INVALID_ENET'],
};
const reports = {};
for (const [name,[exit,counts,diagnosis]] of Object.entries(cases)) {
  // An intentionally unusable .enet is checked offline in both suites.
  const invalid = name === 'A07-invalid';
  const opts = invalid ? ['check','--left','examples/netlists/host.enet','--right',
    'examples/invalid/unreadable.enet','--config','examples/config/straight.json'] :
    ['demo',name,...(live ? ['--live'] : [])];
  const dir = runDir + '/' + name;
  const cli=['bin/boardwire.mjs',...opts,'--out',dir];
  const start = Date.now();
  console.log('▶ node ' + cli.join(' '));
  const res = spawnSync(process.execPath,cli,{cwd:root,encoding:'utf8',windowsHide:true});
  if (res.status !== exit) console.error(res.stderr || res.error || res.stdout);
  assert.equal(res.status,exit,name+' 退出码不符');
  const r=JSON.parse(await readFile(join(root,dir,'report.json'),'utf8'));
  const html=await readFile(join(root,dir,'report.html'),'utf8');
  const embedded=html.match(/id="report-data">([\s\S]*?)<\/script>/);
  assert.deepEqual(JSON.parse(embedded[1]),r,'JSON 与网页不一致');
  assert.equal(r.status,['pass','conflict','error','review'][exit]);
  assert.equal(r.source.mode,invalid ? 'offline' : mode);
  if (counts) {
    assert.deepEqual(['pass','conflict','review','missing'].map(k=>r.counts[k]),counts);
    assert.deepEqual(r.wires.map(w=>w.code),diagnosis);
    assert.deepEqual(r.wires.map(w=>[w.left.pin,w.right.pin].join('→')),({
      A02:['1→4','2→2','3→3','4→1'],A08:['1→1','2→3','3→2','4→4'],A05:['1→1','2→2','4→4']
    })[name] ?? ['1→1','2→2','3→3','4→4']);
    if (name==='A05') assert.deepEqual(r.missing.map(p=>p.ref+'.'+p.pin),['J1.3','J2.3']);
    if (name==='A02'||name==='A03') {
      assert.equal(r.trial.counts.pass,4);
      assert.deepEqual(r.trial.ids,name==='A02'?['1','4']:['2','3']);
    } else assert.ok(!r.trial);
  } else {
    assert.equal(r.error.side,'right'); assert.equal(r.error.code,diagnosis);
    assert.ok(!r.wires && !r.counts && !r.trial);
  }
  if (live && !invalid) {
    for (const side of ['left','right']) {
      const e=r.source[side].eda;
      assert.equal(e.closed,true);
      assert.equal(e.mode,'OFFLINE');
      assert.equal(e.projectHashBefore,e.projectHashAfter);
      assert.match(e.projectHashBefore,/^[0-9a-f]{64}$/);
    }
  }
  reports[name]=r;
  run.results.push({name,command:'node '+cli.join(' '),code:exit,expected:diagnosis,elapsedMs:Date.now()-start,report:r});
  console.log('  ✓ ' + name + '   ' + r.status + '   ' + (Date.now()-start) + ' ms');
}
const {A01:a,A03:b,A04:c,A08:d}=reports;
assert.deepEqual(a.left,b.left);
assert.deepEqual(a.right,c.right);
assert.deepEqual(b.right,d.right);
assert.deepEqual(b.left,d.left);
assert.equal(a.source.configHash,b.source.configHash);
assert.equal(b.source.configHash,c.source.configHash);
assert.notEqual(b.source.configHash,d.source.configHash);
if (live) {
  assert.equal(a.source.left.eda.projectHashBefore,b.source.left.eda.projectHashBefore);
  assert.equal(b.source.right.eda.projectHashBefore,d.source.right.eda.projectHashBefore);
}
run.completed = new Date().toISOString();
await writeFile(join(root,runDir,'verified.json'),JSON.stringify(run,null,2)+'\n',{flag:'wx'});
console.log('全部 8 项和 1 个额外失败分支通过。记录位于 ' + runDir + '/verified.json');
