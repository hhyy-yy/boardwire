// Reproducible offline measurements, not a machine-dependent speed gate.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename, dirname, join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {analyze, EDITION} from '../src/fleet/analyze.mjs';
import {openScenario} from '../src/fleet/examples.mjs';
import {sheet} from '../src/fleet/sheet.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => readFileSync(join(root,name),'utf8');
const json = obj => JSON.stringify(obj,null,2) + '\n';
const digest = data => createHash('sha256').update(data).digest('hex');
const runs = {warmup:2, measured:9, cliWarmup:1, cliMeasured:5};
const asJson = process.argv.includes('--json');
const files = Object.fromEntries(['hub','radio','sensor','radio-b','sensor-b'].map(id =>
  [id,read('evidence/fleet/eda/' + id + '.enet')]));
const common = name => JSON.parse(read('examples/fleet/common/' + name + '.json'));

// One hub, shared supply and ground, independent peripheral channels.
// Every harness crosses only the first TX/RX pair of the original wiring.
function star(count, size) {
  const hub = {id:'hub',name:'主控',connectors:[]};
  const fleet = {schema:2,title:'合成多通道测试',boards:[hub],harnesses:[]};
  for (let i=1; i<=count; i++) {
    const id = 'unit' + i, left = {ref:'J' + i,pins:[]}, right = {ref:'J1',pins:[]}, wires = [];
    for (let j=1; j<=size; j++) {
      const pin = String(j);
      for (const c of [left,right]) {
        if (j === 1) {
          c.pins.push({pin,net:c===left?'VOUT':'VIN',role:c===left?'power-out':'power-in',domain:'3V3'});
        } else if (j === size) {
          c.pins.push({pin,net:'GND',role:'ground'});
        } else {
          const bus = 'UART' + Math.floor(j/2), role = (j % 2 === 0) === (c === left) ? 'tx' : 'rx';
          c.pins.push({pin,net:id + '_' + bus + '_' + role,role,domain:'3V3',bus});
        }
      }
      wires.push({id:pin,left:pin,right:j===2?'3':j===3?'2':pin,locked:j===1 || j===size});
    }
    hub.connectors.push(left);
    fleet.boards.push({id,name:'外设' + i,connectors:[right]});
    fleet.harnesses.push({id:'H' + i,name:'线束' + i,left:{board:'hub',ref:left.ref},right:{board:id,ref:right.ref},wires});
  }
  const alternatives = structuredClone(fleet.boards.slice(1,5));
  for (const board of alternatives) {
    board.name += '修订版';
    for (const p of board.connectors[0].pins) p.net += '_REV';
  }
  return {fleet,alternatives};
}

function shared() {
  const {fleet} = star(1,32);
  fleet.title = '合成共网搜索上限';
  for (const [side,board] of fleet.boards.entries()) {
    const socket = board.connectors[0];
    socket.pins = socket.pins.map(({pin}) => ({
      pin,net:side && Number(pin)<=2 ? 'RX_SHARED' : 'N' + pin,role:side?'rx':'tx',domain:'3V3'
    }));
  }
  for (const w of fleet.harnesses[0].wires) {w.locked=false; w.right=w.left;}
  return {fleet,alternatives:[]};
}

// Add exactly one valid connection beyond the chosen limit.
function oversized(single) {
  const {fleet} = star(single?1:8,128);
  const [a,b] = fleet.boards, pin = single?'129':'1';
  if (!single) {
    for (const board of [a,b]) board.connectors.push({ref:'JX',pins:[]});
    fleet.harnesses.push({id:'HX',name:'附加线',left:{board:a.id,ref:'JX'},right:{board:b.id,ref:'JX'},wires:[]});
  }
  for (const board of [a,b]) board.connectors.at(-1).pins.push({
    pin,net:'EXTRA',domain:'3V3',role:board===a?'output':'input'
  });
  fleet.harnesses.at(-1).wires.push({id:pin,left:pin,right:pin});
  return {fleet,alternatives:[]};
}

const cases = [
  {name:'change',...openScenario(files,'change'),single:4,across:'NO_COMMON_MATCH',exit:1},
  {name:'common',fleet:common('fleet'),alternatives:common('alternatives'),single:2,across:4,exit:1},
  {name:'32x32',...star(32,32),single:64,across:64,exit:1},
  {name:'8x128',...star(8,128),single:16,across:16,exit:1},
  {name:'search',...shared(),single:'SEARCH_LIMIT',across:null,exit:3},
  {name:'129',...oversized(true),single:'FLEET_LIMIT',exit:2},
  {name:'1025',...oversized(false),single:'FLEET_LIMIT',exit:2}
];

function verifyPlan(plan, expected) {
  if (expected === null) return assert.equal(plan,null);
  if (typeof expected === 'number') {
    assert.equal(plan.status,'ready');
    assert.equal(plan.moves.length,expected);
    assert.equal(plan.cost,expected);
    assert.ok(plan.candidate);
  } else {
    assert.equal(plan.status,'blocked');
    assert.equal(plan.code,expected);
    assert.equal(plan.candidate,null);
    assert.deepEqual(plan.moves,[]);
    assert.equal(plan.cost,null);
  }
}

function verify(c, audit) {
  const {report,plan,across,matrix,universal} = audit;
  verifyPlan(plan,c.single);
  verifyPlan(across,c.across);
  assert.equal(matrix.length,2 ** c.alternatives.length);
  if (plan.candidate) assert.equal(matrix[0].after.status,'pass');
  if (across?.candidate) {
    assert.equal(universal.length,matrix.length);
    assert.ok(universal.every(r => r.after.status === 'pass'));
  } else assert.equal(universal,null);
  if (c.name === 'search') {
    assert.equal(report.summary.review,2);
    assert.equal(matrix[0].after,null);
    assert.ok(plan.checked > 0);
  } else if (c.name === 'common') {
    assert.equal(across.ambiguous,true);
    assert.equal(matrix[1].after.status,'review');
  } else if (c.name === 'change') {
    assert.equal(matrix.filter(r => r.after.status === 'pass').length,1);
  } else {
    assert.equal(report.summary.total,1024);
    assert.equal(matrix.length,16);
    assert.equal(report.summary.conflict,c.single);
    assert.ok(matrix.every(r => r.after.status === 'pass'));
    for (const p of [plan,across]) {
      assert.equal(p.ambiguous,false);
      for (const h of p.candidate.harnesses) assert.ok(h.wires.every(w => w.left === w.right));
    }
  }
}

function measure(c, options) {
  const {fleet,alternatives} = c;
  if (c.exit === 2) {
    const start = performance.now();
    let error;
    try {analyze(fleet,alternatives);} catch (e) {error=e;}
    const analysis = performance.now() - start;
    assert.equal(error?.code,c.single);
    assert.throws(() => sheet(fleet,alternatives,options),{code:c.single});
    return {times:{analysis},result:{error:error.code}};
  }
  const start = performance.now();
  const audit = analyze(fleet,alternatives);
  const t1 = performance.now();
  const paper = Buffer.from(sheet(fleet,alternatives,options));
  const t2 = performance.now();
  const other = audit.across?.status === 'ready' ? Buffer.from(sheet(fleet,alternatives,{...options,common:true})) : null;
  const end = performance.now();
  // Hashing and assertions are outside every timed section.
  verify(c,audit);
  assert.ok(paper.includes('<footer>') && paper.includes(options.reference));
  if (other) assert.ok(other.includes('跨版通用候选'));
  if (c.exit === 3) {
    assert.ok(paper.includes('已达到精确搜索上限'));
    assert.ok(!paper.includes('改后线序') && !paper.includes('端子变更表'));
  }
  const brief = p => p && {code:p.code,cost:p.cost,checked:p.checked};
  const times = {analysis:t1-start,sheet:t2-t1,total:(other?end:t2)-start};
  if (other) times.commonSheet = end-t2;
  return {times,result:{plan:brief(audit.plan),across:brief(audit.across),
    paper:digest(paper),commonPaper:other && digest(other),htmlBytes:paper.length + (other?.length || 0)}};
}

// One isolated CLI invocation at a time. Never keep a batch of large reports.
function measureCli(c, expected) {
  const base = realpathSync(tmpdir());
  const dir = mkdtempSync(join(base,'boardwire-bench-'));
  const output = join(dir,'report');
  try {
    const args = ['bin/boardwire.mjs','fleet'];
    if (c.name === 'change') args.push('demo','change');
    else {
      const input = join(dir,'fleet.json'), alt = join(dir,'alternatives.json');
      writeFileSync(input,json(c.fleet),{flag:'wx'});
      args.push('check',input);
      if (c.alternatives.length) {
        writeFileSync(alt,json(c.alternatives),{flag:'wx'});
        args.push('--alternatives',alt);
      }
    }
    args.push('--out',output);
    const start = performance.now();
    const cli = spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',windowsHide:true});
    const elapsed = performance.now() - start;
    assert.equal(cli.status,c.exit,c.name + ' 的 CLI 退出码异常');
    if (c.exit === 2) {
      assert.ok(cli.stderr.includes(c.single));
      assert.ok(!existsSync(output));
    } else {
      const from = file => join(output,file);
      verify(c,JSON.parse(readFileSync(from('audit.json'),'utf8')));
      assert.equal(digest(readFileSync(from('sheet.html'))),expected.paper);
      if (expected.commonPaper) assert.equal(digest(readFileSync(from('common.html'))),expected.commonPaper);
      else assert.ok(!existsSync(from('common.html')));
      assert.equal(existsSync(from('candidate.json')),typeof c.single === 'number');
      assert.equal(existsSync(from('common.json')),typeof c.across === 'number');
    }
    return elapsed;
  } finally {
    const actual = realpathSync(dir);
    assert.equal(actual,dir);
    assert.equal(dirname(actual),base);
    assert.match(basename(actual),/^boardwire-bench-[A-Za-z0-9]{6}$/);
    rmSync(actual,{recursive:true,force:true});
  }
}

const round = n => Number(n.toFixed(3));
function statistics(samples) {
  const sorted = [...samples].sort((a,b)=>a-b);
  return {min:round(sorted[0]),median:round(sorted[(sorted.length-1)/2]),max:round(sorted.at(-1)),samples:samples.map(round)};
}

function benchmark(c) {
  const {fleet,alternatives} = c;
  const reference = digest(json({fleet,alternatives})).slice(0,16);
  const options = {reference,revisions:c.revisions};
  const series = {cli:[]};
  let expected;
  for (let i=0; i<runs.warmup+runs.measured; i++) {
    const {times,result} = measure(c,options);
    if (expected) assert.deepEqual(result,expected);
    expected = result;
    if (i>=runs.warmup) for (const [key,value] of Object.entries(times)) (series[key] ??= []).push(value);
  }
  for (let i=0; i<runs.cliWarmup+runs.cliMeasured; i++) {
    const elapsed = measureCli(c,expected);
    if (i>=runs.cliWarmup) series.cli.push(elapsed);
  }
  const timing = Object.fromEntries(Object.entries(series).map(([k,v])=>[k,statistics(v)]));
  if (!asJson) console.log([c.name,...['analysis','sheet','commonSheet','total','cli'].map(k=>timing[k]?.median??'—'),
    expected.error ?? expected.plan.code,expected.across?.code ?? '—',c.exit].join('\t'));
  return {name:c.name,boards:fleet.boards.length,harnesses:fleet.harnesses.length,
    wires:fleet.harnesses.reduce((n,h)=>n+h.wires.length,0),versions:2**alternatives.length,
    exit:c.exit,result:expected,timing};
}

const info = {edition:EDITION,node:process.version,unit:'ms',runs};
if (!asJson) {
  console.log('BoardWire',EDITION,'· Node.js',process.version,'· 中位耗时（毫秒）');
  console.log('样本\t分析\t当前单\t通用单\t同轮合计\tCLI\t当前规划\t通用规划\t退出码');
}
const results = cases.map(benchmark);
if (asJson) process.stdout.write(json({...info,results}));
