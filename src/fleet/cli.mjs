import {mkdir, writeFile, realpath, lstat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {basename, dirname, isAbsolute, join, relative, resolve, sep} from 'node:path';
import {digest, issue, modeOf, readBoard, readLocal} from '../inputs.mjs';
import {exportProjectHash} from '../eda.mjs';
import {parseJsonStrict} from '../enet.mjs';
import {extractBoard, straightHarness} from './ports.mjs';
import {openScenario, scenarios} from './examples.mjs';
import {reviseBoard} from './matrix.mjs';
import {checkMeasurements, measurementTemplate} from './continuity.mjs';
import {analyze, EDITION} from './analyze.mjs';
import {sheet, verdictText} from './sheet.mjs';
import {validateFleet} from './engine.mjs';
import {designText, MAX_DESIGN_BYTES} from './storage.mjs';

const usage = [
  '板间对线 · 整机复检 ' + EDITION,
  'node bin/boardwire.mjs fleet demo [change] [--live] [--out 新目录]',
  'node bin/boardwire.mjs fleet check 文件.json [--bind 板号 网表或工程] [--alt 板号 网表或工程]',
  '    [--alternatives 对照板数组.json] [--measure 实测.csv] [--out 新目录]',
  'node bin/boardwire.mjs fleet init --board 板号 文件 J1,J2 --board 板号 文件 J3',
  '    [--link 线束号 左板号 左位号 右板号 右位号] [--title 名称] [--out 新目录]',
  '可重复提供 --board、--link、--bind、--alt。工程为已保存的 .eprj3，可加 --cli 可执行文件。',
  '换版时保留原配置标题。请核对终端列出的当前绑定、对照板号和来源文件。',
  'init 仅生成未知角色的草稿。--link 明确要求两座按同针号接线，实际压接顺序仍须核对。',
  '只在指定 --out 时写出文件。每次选择新目录，按当前版判定返回 0 匹配、1 冲突、3 待确认，错误返回 2。',
  '若带 --measure，实测和设计取较严重结果。纸面匹配不表示实物安全。',
  ...scenarios.map(([key,title]) => '  ' + key + '  ' + title),
].join('\n');

function fail(message) { throw issue('FLEET_USAGE', message + ' 请查看 fleet --help。'); }
const json = data => JSON.stringify(data, null, 2) + '\n';
const root = fileURLToPath(new URL('../../', import.meta.url));

function parse(args) {
  const action = args.shift();
  const shapes = {demo:['live'], check:['bind','alt','alternatives','measure'], init:['board','link','title']};
  if (!Object.hasOwn(shapes,action)) fail('请选择 demo、check 或 init。');
  const take = () => {
    const v = args.shift();
    if (!v?.trim() || v.startsWith('--')) fail('选项缺少参数。');
    return v;
  };
  const opts = {action, board:[], link:[], bind:[], alt:[]};
  if (action === 'check') opts.path = take();
  if (action === 'demo') opts.id = args.length && !args[0].startsWith('--') ? take() : 'change';
  const multi = {board:3,link:5,bind:2,alt:2};
  while (args.length) {
    const flag = args.shift();
    const key = flag.slice(2);
    if (!flag.startsWith('--') || ![...shapes[action], 'cli','out'].includes(key)) fail('多板参数不受支持。');
    if (Object.hasOwn(multi,key)) opts[key].push(Array.from({length:multi[key]},take));
    else if (Object.hasOwn(opts,key)) fail('同一选项重复出现。');
    else opts[key] = key === 'live' ? true : take();
  }
  if (action === 'init' && !opts.board.length) fail('至少指定一个 --board。');
  if (action === 'demo' && !scenarios.some(s => s[0] === opts.id)) fail('未知示例。');
  if (opts.alt.length && opts.alternatives) fail('--alt 与 --alternatives 只选一种。');
  if (opts.alt.length > 4) fail('最多同时对照四块板。');
  for (const key of Object.keys(multi)) {
    if (new Set(opts[key].map(x => x[0])).size !== opts[key].length) fail('--' + key + ' 标识符有重复。');
  }
  return opts;
}

const inside = (root,path) => {
  const part = relative(root,path);
  return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
};

async function futurePath(path) {
  let head = resolve(path);
  const rest = [];
  for (;;) {
    try { return resolve(await realpath(head), ...rest); }
    catch (e) {
      if (e.code !== 'ENOENT' || head === dirname(head)) throw e;
      // Do not walk through a dangling symlink/junction.
      const entry = await lstat(head).catch(err => {
        if (err.code !== 'ENOENT') throw err;
      });
      if (entry) throw issue('OUTPUT_PATH','请改用无链接的新报告目录。');
      rest.unshift(basename(head));
      head = dirname(head);
    }
  }
}

async function newOutput(dir, boardPaths) {
  const dest = await futurePath(dir);
  for (const path of boardPaths) {
    if (modeOf(path) === 'live' && inside(await realpath(dirname(resolve(path))), dest)) {
      throw issue('OUTPUT_LOCATION','请把报告放在所有 .eprj3 工程目录外。');
    }
  }
  await mkdir(dirname(dest), {recursive:true});
  try { await mkdir(dest); }
  catch (e) {
    if (e.code === 'EEXIST') throw issue('OUTPUT_EXISTS','目标目录已存在，请为本次复检指定新目录。');
    throw e;
  }
  return dest;
}

// Paths are supplied explicitly by the operator. A downloaded JSON cannot
// instruct BoardWire to open any other project or run a program.
function sources(opts) {
  if (opts.action !== 'demo') return [...opts.board,...opts.bind,...opts.alt].map(row => resolve(row[1]));
  return ['hub','radio','sensor','radio-b','sensor-b'].map(id => opts.live ?
    join(root,'examples/fleet/eda/',id,'Fleet-' + id + '.eprj3') :
    join(root,'evidence/fleet/eda/',id + '.enet'));
}

async function begin(opts, boardPaths) {
  const paths = [...new Set(boardPaths)];
  if (paths.some(file => !modeOf(file))) fail('只接受 .enet 或 .eprj3 工程清单。');
  if (opts.cli && !paths.some(file => modeOf(file) === 'live')) fail('没有工程输入，请省略 --cli。');
  const records = [], guards = [], known = new Map();
  const add = async (file, label, data) => {
    const sha256 = digest(data);
    records.push({type:label,file:basename(file), sha256});
    guards.push(async () => sha256 === digest(await readLocal(file, 'config')));
  };
  const documents = {};
  for (const key of ['path','alternatives','measure']) {
    if (!opts[key]) continue;
    const data = await readLocal(opts[key], 'config', MAX_DESIGN_BYTES);
    if (key === 'measure') {
      try { documents.csv = new TextDecoder('utf-8',{fatal:true}).decode(data); }
      catch { throw issue('INVALID_CSV','通断表须使用 UTF-8。'); }
    } else documents[key] = parseJsonStrict(data,'多板配置');
    await add(opts[key],key,data);
  }
  if (documents.path) validateFleet(documents.path);
  // Snapshot all inputs before opening the first project, then read them
  // sequentially, closing each temporary EDA session before the next.
  for (const file of paths) {
    const hash = () => modeOf(file) === 'live' ? exportProjectHash(file) :
      readLocal(file, 'config').then(digest);
    const value = await hash();
    known.set(file,value);
    guards.push(async () => value === await hash());
  }
  const bindings = opts.action === 'demo'
    ? ['hub','radio','sensor','radio-b','sensor-b'].map((design,i) => ({
      file:boardPaths[i], use:{kind:'example', board:design.replace(/-b$/, ''), design},
    }))
    : ['board','bind','alt'].flatMap(kind => opts[kind].map(([board,path,refs]) => ({
      file:resolve(path), use:{kind, board, ...(refs && {refs:refs.split(',')})},
    })));
  const raw = new Map();
  for (const file of paths) {
    const {data,origin} = await readBoard(file, undefined, opts.cli, s => console.error(s));
    if (known.get(file) !== (origin.eda?.projectHashBefore ?? origin.sha256)) {
      throw issue('INPUT_CHANGED','读取前后输入不一致，请保存工程并重新检查。');
    }
    records.push({type:modeOf(file), ...origin, bindings:bindings.filter(b => b.file === file).map(b => b.use)});
    raw.set(file,data);
  }
  return {records, documents, read:file => raw.get(resolve(file)), confirm:async () => {
    for (const ok of guards) if (!await ok()) throw issue('INPUT_CHANGED','本次读取期间源文件发生变化，请重新运行。');
  }};
}
function resolveDesign(opts, boardPaths, input) {
  const {read, documents} = input;
  if (opts.action === 'demo') {
    const refs = ['hub','radio','sensor','radio-b','sensor-b'];
    return openScenario(Object.fromEntries(refs.map((key,i) => [key, read(boardPaths[i])])), opts.id);
  }
  if (opts.action === 'init') {
    const boards = opts.board.map(([id,file,refs]) => extractBoard(id,id,read(file),refs.split(',')));
    const fleet = {schema:2,title:opts.title ?? '新建线束核查',boards,harnesses:[]};
    for (const [id,a,refA,b,refB] of opts.link) {
      fleet.harnesses.push(straightHarness(fleet,id,id,{board:a,ref:refA},{board:b,ref:refB}));
    }
    return {fleet:validateFleet(fleet), alternatives:[]};
  }
  let fleet = documents.path;
  for (const [board, file] of opts.bind) fleet = reviseBoard(fleet,board,read(file));
  const alternatives = opts.alternatives ? documents.alternatives : opts.alt.map(([board,file]) =>
    reviseBoard(fleet,board,read(file)).boards.find(b => b.id === board));
  if (!Array.isArray(alternatives) || alternatives.some(b => !b || typeof b.id !== 'string')) {
    fail('对照板文件必须是板对象的数组。');
  }
  return {fleet,alternatives};
}

// Escape the display only. The audit, replayable design and continuity
// template must keep their original file names, title and content hashes.
function quoted(value) {
  return JSON.stringify(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    ch => '\\u{' + ch.codePointAt(0).toString(16) + '}');
}

function bindingNotes(opts, records, alternatives) {
  if (!opts.bind.length && !opts.alt.length && !opts.alternatives) return [];
  const source = r => quoted(r.file) + '  ' + (r.type === 'live' ? '导出网表' : '文件') +
    '摘要前 12 位 ' + r.sha256.slice(0,12);
  const lines = ['原配置  ' + source(records.find(r => r.type === 'path')) + '  未重新绑定的板沿用原配置快照。'];
  for (const kind of ['bind','alt']) {
    for (const record of records) {
      for (const binding of record.bindings ?? []) {
        if (binding.kind !== kind) continue;
        const label = kind === 'bind' ? '当前绑定 --bind' : '对照版 --alt';
        lines.push(label + '  板号 ' + quoted(binding.board) + ' / ' + source(record));
      }
    }
  }
  const array = records.find(r => r.type === 'alternatives');
  if (array) {
    const ids = alternatives.map(board => quoted(board.id)).join('、');
    lines.push('对照板数组 --alternatives  ' + (ids ? '板号 ' + ids : '空数组') + ' / ' + source(array));
  }
  return lines;
}

export async function runFleet(args) {
  if (!args.length || args.includes('--help') || args.includes('-h')) { console.log(usage); return 0; }
  const opts = parse([...args]);
  const paths = sources(opts);
  const inputs = await begin(opts,paths);
  const {fleet,alternatives,revisions} = resolveDesign(opts,paths,inputs);
  const files = new Map([['fleet.json', designText(fleet)]]);
  const messages = [];
  let code = 0;
  if (opts.action === 'init') {
    if (!opts.out) {
      await inputs.confirm();
      process.stdout.write(designText(fleet));
      return 0;
    }
    messages.push('已生成待确认配置。请按实物核对角色、域、必接针和线序。');
    files.set('sources.json',json(inputs.records));
  } else {
    const audit = analyze(fleet,alternatives);
    const {report,plan,across} = audit;
    const measurement = opts.measure ? checkMeasurements(fleet, inputs.documents.csv) : null;
    const statuses = [report.status,measurement?.status];
    code = statuses.includes('conflict') ? 1 : statuses.includes('review') ? 3 : 0;
    const notes = bindingNotes(opts, inputs.records, alternatives);
    const label = notes.length ? '原配置标题 ' + quoted(fleet.title) : fleet.title;
    messages.push('板间对线  ' + label + '  /  ' + fleet.boards.length + ' 块板  ' +
      fleet.harnesses.length + ' 条线束  ' + report.summary.total + ' 根线');
    messages.push(...notes);
    messages.push('当前线序  ' + verdictText(report));
    for (const w of report.wires) {
      if (w.status === 'pass') continue;
      messages.push('  ' + w.harness + ' / ' + w.id + '  ' + w.left.ref + '.' + w.left.pin + ' → ' +
        w.right.ref + '.' + w.right.pin + '  [' + w.code + '] ' + w.reason);
    }
    for (const e of report.missing) messages.push('  漏接  ' + e.board + ' ' + e.ref + '.' + e.pin);
    for (const [label,p] of [['当前版',plan],['通用',across]]) {
      if (!p) continue;
      messages.push(label + '  [' + p.code + '] ' + p.reason);
      if (p.status === 'ready') messages.push('  最少变更 ' + p.cost + ' 个右端位置  ' +
        p.moves.map(m => m.harness + '/' + m.id + ' ' + m.from + '→' + m.to).join('，'));
    }
    if (measurement) messages.push('通断记录  匹配 ' + measurement.summary.pass +
      '  冲突 ' + measurement.summary.conflict + '  待确认 ' + measurement.summary.review);
    if (opts.out) {
      const ref = digest(json({fleet,alternatives})).slice(0,16);
      if (alternatives.length) files.set('alternatives.json',designText(alternatives));
      files.set('sheet.html',sheet(fleet,alternatives,{reference:ref,revisions,csv:inputs.documents.csv}));
      if (across?.status === 'ready') files.set('common.html',sheet(fleet,alternatives,{common:true,reference:ref,revisions,csv:inputs.documents.csv}));
      if (report.wires.length) files.set('continuity.csv',measurementTemplate(fleet));
      for (const [label,p] of [['candidate',plan],['common',across]]) {
        if (p?.status !== 'ready') continue;
        files.set(label + '.json',designText(p.candidate));
        files.set(label + '-continuity.csv',measurementTemplate(p.candidate));
      }
      if (measurement) files.set('measurement.json',json(measurement));
      files.set('audit.json',json({version:EDITION, reference:ref, revisions, sources:inputs.records,
        ...audit, measurement}));
    }
  }
  await inputs.confirm();
  if (opts.out) {
    const target = await newOutput(opts.out,paths);
    for (const [name, text] of files) {
      await writeFile(join(target,name),text,{flag:'wx', mode:0o600});
    }
    messages.push('新建 ' + files.size + ' 个文件  输出目录 ' + quoted(isAbsolute(opts.out) ? basename(target) : opts.out));
  }
  console.log(messages.join('\n'));
  return code;
}
