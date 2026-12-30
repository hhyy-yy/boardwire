#!/usr/bin/env node
import {resolve} from 'node:path';
import {inspectEnet, parseEnet} from '../src/enet.mjs';
import {makeStarter} from '../src/starter.mjs';
import {issue, modeOf, readBoard, readPair, sideLabel} from '../src/inputs.mjs';
import {createNew} from '../src/output.mjs';
import {exitCodes, runCheck, summarize, version} from '../src/run.mjs';
import {EDITION} from '../src/fleet/analyze.mjs';
import {samples, sampleFiles} from '../src/samples.mjs';

const usage = `板间对线  BoardWire ${EDITION}
用法    node bin/boardwire.mjs <命令> [参数]

  fleet --help                           整机复检、跨版规划与端子复核单
  roles --help                           多板角色建议、匿名预览与模型答复导入

旧版双板报告 v${version}（schema 1）
  demo A03 [--live] [--out DIR]         运行已保存网表，--live 重新读取示例工程
  check --left FILE --right FILE --config JSON [--out DIR]
                                         检查两份 .enet 或两份 .eprj3
  inspect FILE [--ref J1] [--json]       列位号及针数，或查看一个连接器
  init --left FILE --right FILE --left-ref J1 --right-ref J2
       --config NEW.json [--same-pins]   生成待填写草稿，无默认电气角色
  explain --help                         脱敏预览、宿主记录或自选服务

${Object.entries(samples).map(([id,[name,,,state]])=>'  '+id+'    '+name+'（预期退出码 '+exitCodes[state]+'）').join('\n')}

工程输入可用 --cli 指定专业版程序。离线网表不需要安装专业版。
双板 demo 和 check 默认输出到 out/<案例号> 或 out/check。
通过 0，冲突或漏接 1，输入或运行错误 2，待确认 3。
当前报告只对所选工程、角色和线束成立，不代替通断与电气测试。`;

const specs = {
  check:['left','right','config','out','cli'],
  demo:['live','out','cli'],
  inspect:['ref','json','cli'],
  init:['left','right','left-ref','right-ref','config','same-pins','cli'],
};
const bool = new Set(['same-pins','json','live']);
function parseOptions(command,args) {
  const opts = Object.create(null);
  while(args.length) {
    const flag = args.shift();
    const name = flag.slice(2);
    if(!flag.startsWith('--') || !specs[command].includes(name) || Object.hasOwn(opts,name)) {
      throw issue('ARG_INVALID','参数无效或重复，请用 --help 查看用法。');
    }
    if(bool.has(name)) { opts[name]=true; continue; }
    const value=args.shift();
    if(!value?.trim() || value.startsWith('--')) throw issue('ARG_REQUIRED',flag+' 需要一个值。');
    opts[name] = ['left','right','config','out'].includes(name) ? resolve(value) : value;
  }
  return opts;
}

const warn = s => console.error(s);
const json = data => JSON.stringify(data,null,2) + '\n';
const required = (opts,keys) => {
  for (const k of keys) if (!opts[k]) throw issue('ARG_REQUIRED','请指定 --'+k+'。');
};

async function inspect(file, opts) {
  if (modeOf(file) === 'offline' && opts.cli) throw issue('UNUSED_CLI','离线网表请省略 --cli。');
  const {data,origin} = await readBoard(file, undefined, opts.cli, warn);
  const value = opts.ref ? parseEnet(data,opts.ref) : inspectEnet(data);
  if (opts.json) process.stdout.write(json({...value,source:origin}));
  else if (opts.ref) {
    for (const pin of value.pins) console.log(opts.ref+'.'+pin.pin+'  '+(pin.net || '未接网'));
  } else {
    for (const x of value.components) console.log(x.ref+'  '+x.pinCount+' 针'+(x.ambiguous?'  位号重复':''));
    if (value.unlabeled) console.log('未标位号  '+value.unlabeled);
  }
  return 0;
}

async function run(args) {
  const command = args.shift();
  if (command === 'fleet') return (await import('../src/fleet/cli.mjs')).runFleet(args);
  if (command === 'roles') return (await import('../src/fleet/roles-cli.mjs')).runRoles(args);
  if (command === 'explain') return (await import('../src/explain.mjs')).runExplain(args);
  if (command === '--version' || command === '-v') { console.log(EDITION); return 0; }
  if (!command || ['help','--help','-h'].includes(command) || args.includes('--help')) {
    console.log(usage); return 0;
  }
  if (!Object.hasOwn(specs,command)) throw issue('ARG_COMMAND','未知命令，请用 --help 查看命令列表。');
  if (command === 'inspect') {
    const file = args.shift();
    if (!file?.trim() || file.startsWith('--')) throw issue('ARG_REQUIRED','请指定 .eprj3 或 .enet。');
    return inspect(resolve(file),parseOptions(command,args));
  }
  let opts;
  if (command === 'demo') {
    const caseId = args.shift()?.toUpperCase();
    if (!Object.hasOwn(samples,caseId)) throw issue('ARG_CASE','请选择 A01 到 A08 之间的案例。');
    opts = parseOptions(command,args);
    Object.assign(opts, sampleFiles(caseId,opts.live), {caseId});
    opts.out ??= resolve('out',caseId);
  } else {
    opts = parseOptions(command,args);
    required(opts,['left','right','config']);
    if (command === 'init') {
      required(opts,['left-ref','right-ref']);
      if (!opts.config.toLowerCase().endsWith('.json')) throw issue('ARG_CONFIG','草稿请使用 .json 文件名。');
      const pair = await readPair({...opts,config:undefined},{},warn);
      const cfg = makeStarter(pair.left,pair.right,opts['left-ref'],opts['right-ref'],{samePins:opts['same-pins'] === true});
      await createNew(opts.config,json(cfg),{left:opts.left,right:opts.right});
      console.log('已创建配置草稿  ' + opts.config + '\n请按实际设计填写角色、电源域和线序，核对每个必接端点。');
      return 0;
    }
    opts.out ??= resolve('out/check');
  }

  const report = await runCheck(opts, warn);
  const log = report.status === 'error' ? warn : console.log;
  log(summarize(report));
  log('本次报告  ' + resolve(opts.out,'report.html'));
  return exitCodes[report.status];
}

try { process.exitCode=await run(process.argv.slice(2)); }
catch (e) {
  const named = typeof e?.code === 'string' && /^[A-Z]+(?:_[A-Z0-9]+)+$/.test(e.code);
  const place = Object.hasOwn(sideLabel,e?.side) ? sideLabel[e.side]+'  ' : '';
  warn(named ? '['+e.code+'] '+place+e.message : '[IO_ERROR] 请核对路径、文件占用和访问权限。');
  warn('本次未正常完成，没有新的有效结论。不要使用旧报告。');
  process.exitCode=2;
}
