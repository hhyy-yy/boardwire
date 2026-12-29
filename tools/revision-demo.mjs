// One real design, three states. Only the two original, pinned example
// projects are accepted. Never open the original or a user-provided project.
import {readFile, writeFile, mkdir, mkdtemp} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {join, relative} from 'node:path';
import {sampleFiles} from '../src/samples.mjs';
import {makeClient} from '../src/eda/cli.mjs';
import {withInterruptGuard} from '../src/eda/interrupt.mjs';
import {projectDigest, withProjectCopy} from '../src/eda/snapshot.mjs';
import {withReadyCopy} from '../src/eda/session.mjs';
import {parseEnet, parseJsonStrict} from '../src/enet.mjs';
import {check} from '../src/engine.mjs';
import {runCheck,version} from '../src/run.mjs';
import {revisePair,exportImage} from './revision-actions.mjs';

const source = sampleFiles('A01',true);
const expected = {
  left:'7e8f86ac8bebec576e5c09fcd2fa45c71e4d589de384025b243609aeae4e50f8',
  right:'d6bc480518805b9e40313028d1e79a21d36bbaf1f7af8d317858b3017ed48f5a',
};
const ids = ['dff97ebc0e1a9984','7e36c1a5bb3de2c7'];
const lines = [
  [[492,444],[290,444],[290,420],[210,420]],
  [[492,386],[290,386],[290,410],[210,410]],
];
const normal = ['VCC','SENSOR_RX','SENSOR_TX','GND'];
const changed = ['VCC','SENSOR_TX','SENSOR_RX','GND'];
const host = ['+3V3','MCU_TX','MCU_RX','GND'];
const names = ['initial','swapped','restored'];
const sha = x => createHash('sha256').update(x).digest('hex');
const requireOk = (truth,message) => { if (!truth) throw Error(message); };
const nets = (text,ref) => {
  const parsed = parseEnet(text,ref).pins;
  requireOk(parsed.length === 4,ref + ' 的针脚数量不符。');
  return ['1','2','3','4'].map(pin => parsed.find(p => p.pin === pin)?.net);
};

async function verifySources() {
  for (const side of ['left','right']) {
    requireOk((await projectDigest(source[side])) === expected[side],
      '演示只允许使用仓库原版的主板和初版子板。请在干净的解压目录重试。');
  }
}

async function simulate(cli, checkpoint) {
  await verifySources();
  const bytes = await readFile(source.config);
  const config = parseJsonStrict(bytes);
  const useCopy = (side,task) => withProjectCopy(source[side], async (copy,page) => {
    requireOk(await projectDigest(copy) === expected[side],'临时副本与示例不符。');
    return withReadyCopy(copy,page,cli,checkpoint,ctx => task(ctx,page));
  });
  console.log('01  读取主控板 J1 · 独立离线副本');
  const left = await useCopy('left', async ({capture,invoke}) => {
    const {text,meta} = await capture();
    const pins = nets(text,'J1');
    requireOk(equal(pins,host),'主控板网表变化。');
    const png = Buffer.from((await invoke(exportImage)).data,'base64');
    return {text,meta,pins,png};
  });
  console.log('    J1  ' + left.pins.join('  ·  '));
  console.log('02  打开初版子板 · 在同一个临时副本中切换网络');
  const right = await useCopy('right', async ({capture,invoke,pageId},page) => {
    const phases = [];
    let old = ids;
    for (const stage of names) {
      checkpoint();
      const target = stage === 'swapped' ? changed : normal;
      let write = null;
      if (phases.length) {
        const pair = lines.map((line,i) => ({line,net:target[i+1]}));
        console.log('    Source API  J2.2 → ' + pair[0].net + '    J2.3 → ' + pair[1].net);
        const updated = await invoke(revisePair,{old,pair});
        write = {removed:old,created:updated.next,waitedMs:updated.waitedMs};
        old = updated.next;
        checkpoint();
        const validation = await cli(['format','validate','--file',page.replaceAll('\\','/'),'--max-problems','512']);
        const pages = validation.docs?.filter(d => !d.deleted && d.docType === 'SCH_PAGE');
        const issues = validation.problems?.filter(p => p.severity === 'error') ?? [];
        const displayOnly = issues.length > 0 && issues.length === validation.summary?.error &&
          issues.every(p => p.code === 'SCHEMA_REQUIRED' && p.docType === 'SCH_PAGE' &&
            p.type === 'TEXT' && p.field === 'strikeout');
        requireOk(pages?.length === 1 && pages[0].uuid === pageId &&
          ((validation.ok === true && validation.summary?.error === 0 && !issues.length) || displayOnly),
          '副本写后格式检查未通过。');
        write.textStyleWarnings = issues.length;
      }
      const pageHash = sha(await readFile(page));
      if (phases.length) requireOk(pageHash !== phases.at(-1).pageHash,'图页未更新。');
      const {text,meta} = await capture();
      const j2 = nets(text,'J2'), j22 = nets(text,'J22');
      requireOk(equal(j2,target) && equal(j22,normal),'实际导出与目标针脚不符，已停止演示。');
      const png = Buffer.from((await invoke(exportImage)).data,'base64');
      const result = check(config,left.text,text);
      console.log('    J2  ' + j2.join('  ·  ') + '    冲突 ' + result.counts.conflict);
      phases.push({stage,write,pageHash,j2,j22,text,meta,png,status:result.status,counts:result.counts,
        codes:result.wires.map(w => w.code)});
    }
    const {board,schematic,page:sheet,editorVersion} = phases[0].meta;
    return {meta:{board,schematic,page:sheet,editorVersion},phases};
  });
  await verifySources();
  requireOk(sha(bytes) === sha(await readFile(source.config)),'运行期间线束声明发生变化。');
  for (const board of [left,right]) {
    requireOk(board.meta.closed && board.meta.projectHashBefore === board.meta.projectHashAfter,
      '没有确认临时会话回收和源工程一致性。');
  }
  const good = ['POWER_MATCH','UART_MATCH','UART_MATCH','GROUND_MATCH'];
  requireOk(equal(right.phases.map(p => p.codes),
    [good,['POWER_MATCH','TX_TX','RX_RX','GROUND_MATCH'],good]),'实际诊断未通过回归检查。');
  return {left,right,configHash:sha(bytes)};
}

async function record({left,right,configHash}, started) {
  await mkdir('out',{recursive:true});
  const folder = await mkdtemp(join('out','revision-'));
  const save = async (name,data) => writeFile(join(folder,name), data, {flag:'wx'});
  const input = async (key,text,png) => {
    requireOk(png.subarray(0,8).toString('hex') === '89504e470d0a1a0a','图像未完整导出。');
    await save(key + '.enet',text);
    await save(key + '.png',png);
    return {netlist:sha(text),image:sha(png)};
  };
  const summary = {version,started,configHash,
    host:{...left.meta,pins:left.pins,...await input('host',left.text,left.png)},
    sensor:right.meta,phases:[]};
  for (const {text,png,...phase} of right.phases) {
    const key = phase.stage;
    const files = await input(key,text,png);
    const report = await runCheck({config:source.config,left:join(folder,'host.enet'),
      right:join(folder,key+'.enet'),out:join(folder,key)});
    requireOk(report.status === phase.status && report.source.configHash === configHash &&
      equal(report.counts,phase.counts) && equal(report.wires.map(w => w.code),phase.codes),
      '导出的网表复核失败。');
    summary.phases.push({...phase,...files,runId:report.runId});
  }
  summary.completed = new Date().toISOString();
  await save('replay.json',JSON.stringify(summary,null,2)+'\n');
  console.log('03  复检通过 · 冲突数 0 → 2 → 0，J22 始终不变');
  console.log('    原工程摘要一致，两个临时会话都已关闭。');
  console.log('    本次记录  ' + relative(process.cwd(),join(folder,'replay.json')).replaceAll('\\','/'));
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--live') {
  try {
    const started = new Date().toISOString();
    const cli = await makeClient();
    const result = await withInterruptGuard(checkpoint => simulate(cli,checkpoint));
    await record(result,started);
  } catch (error) {
    console.error('未完成演示。' + (error?.code ? '[' + error.code + '] ' : '') +
      (error?.name === 'Error' && !error?.code ? error.message : error?.code?.startsWith('EDA_') ? error.message :
        '请核对客户端、工程和本地目录。'));
    process.exitCode = 2;
  }
} else {
  console.log('node tools/revision-demo.mjs --live');
  console.log('只对仓库初版子板的临时副本换网、复读和恢复。需要嘉立创 EDA 专业版及 lceda-pro。');
  if (args.length && args[0] !== '--help') process.exitCode = 2;
}
