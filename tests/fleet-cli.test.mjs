import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,existsSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {wireDrawing} from '../src/fleet/drawing.mjs';
import {sheet} from '../src/fleet/sheet.mjs';
import {checkFleet} from '../src/fleet/engine.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = 'examples/fleet/common/';
const config = base + 'fleet.json', other = base + 'alternatives.json';
const read = path => readFileSync(path, 'utf8');
const data = path => JSON.parse(read(path));
function run(args, status) {
  const r = spawnSync(process.execPath, ['bin/boardwire.mjs','fleet',...args],
    {cwd:root, encoding:'utf8', windowsHide:true, timeout:25000});
  assert.equal(r.status,status,r.stderr + r.stdout);
  return r;
}

function work(t) {
  const place = mkdtempSync(join(tmpdir(),'bw-fleet-test-'));
  t.after(() => rmSync(place,{recursive:true,force:true}));
  return key => join(place,key);
}

test('多板命令生成完整当前版、通用版、图纸、通断表及证据摘要，重复运行不覆盖', t => {
  const dir = work(t);
  const args = ['check',config,'--alternatives',other,'--out',dir('a')];
  const r = run(args,1);
  assert.match(r.stdout,/最少变更 4/);
  const a = data(dir('a/audit.json'));
  assert.equal(a.plan.cost,2);
  assert.equal(a.across.cost,4);
  assert.equal(a.universal[1].after.status,'pass');
  assert.equal(a.matrix[1].after.status,'review');
  assert.equal(a.sources.length,2);
  assert.equal(checkFleet(data(dir('a/common.json'))).status,'pass');
  assert.equal(checkFleet(data(dir('a/candidate.json'))).status,'pass');
  assert.ok(read(dir('a/sheet.html')).includes(a.reference));
  assert.ok(read(dir('a/sheet.html')).includes(data(resolve(root,other))[0].name));
  assert.ok(read(dir('a/common.html')).includes('改变 4 个右端'));
  assert.ok(read(dir('a/common-continuity.csv')).includes('实测右针'));
  assert.match(run(args,2).stderr,/OUTPUT_EXISTS/);
  assert.deepEqual(data(dir('a/audit.json')), a);
});

test('通断导入独立判定，空白保持待确认，错用模板无新报告', t => {
  const dir = work(t);
  run(['check', config, '--out',dir('base')],1);
  const p = dir('base/candidate.json');
  const file = dir('base/candidate-continuity.csv');
  run(['check',p],0);
  run(['check',p,'--measure',file],3);
  run(['check',p,'--measure',dir('base/continuity.csv'),'--out',dir('stale')],2);
  assert.equal(existsSync(dir('stale')),false);
  const lines = read(file).split('\r\n').filter(Boolean);
  writeFileSync(dir('values.csv'), lines.map((s,i) => i ? s + s.split(',')[3] : s).join('\r\n'));
  run(['check',p,'--measure',dir('values.csv'),'--out',dir('ok')],0);
  assert.equal(data(dir('ok/measurement.json')).status,'pass');
  writeFileSync(dir('values.csv'),lines.map((s,i) => i ? s + '断路' : s).join('\r\n'));
  run(['check',p,'--measure',dir('values.csv'),'--out',dir('open')],1);
  const physical = read(dir('open/sheet.html'));
  assert.match(physical,/断路/);
  assert.match(physical,/6 条冲突/);
  assert.ok(read(dir('base/sheet.html')).includes('未附通断记录'));
});

test('独立网表 init 只给未知角色，替换与对照使用显式路径', t => {
  const dir = work(t);
  const master = 'examples/netlists/host.enet', sensor = 'examples/netlists/sensor-a.enet';
  const next = 'examples/netlists/sensor-b.enet';
  const args = ['init','--board','hub',master,'J1','--board','sensor',sensor,'J2',
    '--link','H1','hub','J1','sensor','J2'];
  const draft = JSON.parse(run(args,0).stdout);
  assert.equal(draft.boards[0].connectors[0].pins[0].role,'unknown');
  assert.equal(draft.harnesses[0].wires.length,4);
  run([...args,'--out',dir('init')],0);
  run(['check',dir('init/fleet.json'),'--bind','sensor',next,'--alt','sensor',sensor,'--out',dir('check')],3);
  const audit = data(dir('check/audit.json'));
  assert.equal(audit.report.wires[1].right.net,'SENSOR_TX');
  assert.equal(audit.matrix.length,2);
  assert.deepEqual(audit.sources[1].bindings,[{kind:'bind',board:'sensor'}]);
  assert.deepEqual(audit.sources[2].bindings,[{kind:'alt',board:'sensor'}]);
  assert.equal(audit.plan.status,'blocked');
  assert.ok(!existsSync(dir('check/candidate.json')));
  assert.ok(!read(dir('check/sheet.html')).includes('端子变更表'));
  assert.match(run([...args,'--board','hub',master,'J1'],2).stderr,/FLEET_USAGE/);
});

test('换版终端保留原配置标题，用板号、用途和摘要区分同名网表，报告与候选可原样重放', t => {
  const dir = work(t), alt = work(t);
  run(['demo','initial','--out',dir('initial')],0);
  const input = dir('initial/fleet.json');
  const title = data(input).title;
  const file = '通信板.enet';
  writeFileSync(dir(file),readFileSync(resolve(root,'evidence/fleet/eda/radio-b.enet')));
  writeFileSync(alt(file),readFileSync(resolve(root,'evidence/fleet/eda/radio.enet')));
  const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex').slice(0,12);
  const flags = ['--bind','radio',dir(file),'--alt','radio',alt(file)];
  const result = run(['check',input,...flags,'--out',dir('bound')],1);
  assert.ok(result.stdout.includes('原配置标题 "' + title + '"'));
  assert.ok(result.stdout.includes('当前绑定 --bind  板号 "radio" / "通信板.enet"  文件摘要前 12 位 ' + hash(dir(file))));
  assert.ok(result.stdout.includes('对照版 --alt  板号 "radio" / "通信板.enet"  文件摘要前 12 位 ' + hash(alt(file))));
  assert.ok(result.stdout.includes('未重新绑定的板沿用原配置快照'));
  assert.ok(!result.stdout.includes(dir('')) && !result.stdout.includes(alt('')));
  assert.equal(data(dir('bound/fleet.json')).title,title);
  const after = data(dir('bound/audit.json'));
  assert.equal(after.report.summary.conflict,2);
  assert.equal(after.report.wires[1].right.net,'RADIO_TX');
  run(['check',dir('bound/fleet.json'),'--alternatives',dir('bound/alternatives.json'),'--out',dir('replay')],1);
  assert.equal(data(dir('replay/audit.json')).reference,after.reference);
  for (const name of ['fleet.json','candidate.json','continuity.csv','candidate-continuity.csv','sheet.html']) {
    assert.ok(readFileSync(dir('bound/' + name)).equals(readFileSync(dir('replay/' + name))),name);
  }
});

test('单独提供对照板或数组也标明来源，显示时转义控制符，原始文件名不变', t => {
  const dir = work(t);
  const suffix = process.platform === 'win32' ? '' : '\x1b[31m\n';
  const file = '对照\u202e\u0085\u2028' + suffix + '.json';
  writeFileSync(dir(file),readFileSync(resolve(root,other)));
  const report = run(['check',config,'--alternatives',dir(file),'--out',dir('report')],1);
  assert.ok(report.stdout.includes('原配置标题 "' + data(resolve(root,config)).title + '"'));
  assert.ok(report.stdout.includes('对照板数组 --alternatives  板号 "B" / "对照\\u{202e}\\u{85}\\u{2028}'));
  assert.doesNotMatch(report.stdout,/[\u202e\u0085\u2028\u001b]/u);
  assert.ok(!report.stdout.includes(dir('')));
  assert.equal(data(dir('report/audit.json')).sources.find(s => s.type === 'alternatives').file,file);
  const result = run(['check',dir('report/fleet.json')],1);
  assert.doesNotMatch(result.stdout,/原配置标题|当前绑定|对照板数组/);
  run(['demo','initial','--out',dir('initial')],0);
  const alone = run(['check',dir('initial/fleet.json'),'--alt','sensor','evidence/fleet/eda/sensor-b.enet'],0);
  assert.match(alone.stdout,/原配置标题 "初版整机"/);
  assert.match(alone.stdout,/对照版 --alt  板号 "sensor" \/ "sensor-b\.enet"/);
  assert.doesNotMatch(alone.stdout,/当前绑定 --bind/);
  const current = run(['check',dir('initial/fleet.json'),'--bind','sensor','evidence/fleet/eda/sensor-b.enet'],1);
  assert.match(current.stdout,/原配置标题 "初版整机"/);
  assert.match(current.stdout,/当前绑定 --bind  板号 "sensor" \/ "sensor-b\.enet"/);
  assert.doesNotMatch(current.stdout,/对照版 --alt|对照板数组/);
});

test('无歧义输入、白名单选项和异常文件均有退出码，CLI 不能由配置注入', t => {
  const dir = work(t);
  writeFileSync(dir('bad.json'), '{"schema":2,"schema":2}');
  assert.match(run(['check',dir('bad.json')],2).stderr,/DUPLICATE_KEY/);
  run(['init','--board','A','examples/netlists/host.enet','J1','--cli','other'],2);
  run(['check',config,'--alt','A','wrong.enet','--alternatives',other],2);
  run(['check',config,'--out','--live'],2);
  run(['demo','bogus'],2);
  run(['--help'],0);
  writeFileSync(dir('bad.json'),JSON.stringify({...data(resolve(root,config)),cli:'other'}));
  assert.match(run(['check',dir('bad.json')],2).stderr,/UNKNOWN_FIELD/);
});

test('复核图保留同名板的 ID，打印页不插入外部内容或脚本', () => {
  const f = data(resolve(root,config));
  const payload = '<script>bad</script>&"<img src=x>';
  f.title = payload;
  for (const b of f.boards) b.name = '同名';
  f.harnesses[0].wires[0].id = payload;
  f.harnesses[0].name = payload;
  const html = sheet(f);
  const svg = wireDrawing(f,checkFleet(f),f.harnesses[0],{small:true});
  assert.ok(html.includes('同名 [A]') && html.includes('同名 [B]'));
  for (const s of [html,svg]) {
    assert.doesNotMatch(s,/<script|<img|onclick=|<iframe/i);
    assert.match(s,/&lt;script&gt;/);
  }
  assert.match(html,/default-src 'none'/);
  assert.match(html,/未改写任何 EDA/);
});
