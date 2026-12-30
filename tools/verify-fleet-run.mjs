// Offline replay of the recorded "fleet demo change --live" audit.
// The original command retained hashes, not its temporary exports. The five
// .enet files below were captured separately from the same project snapshots.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {projectDigest} from '../src/eda/snapshot.mjs';
import {parseJsonStrict} from '../src/enet.mjs';
import {openScenario} from '../src/fleet/examples.mjs';
import {analyze, EDITION} from '../src/fleet/analyze.mjs';
import {checkFleet} from '../src/fleet/engine.mjs';

// These are only reference values for identifying this historical run.
// Never open a filename from a downloaded JSON document.
const recorded = [
  ['hub', 'cffa99b6657d8d9414ab515280927ec229b7663a85f861574952a1d1f861385a'],
  ['radio', '14291bc5982ca3e2f8c20c382695c7b5a5243e97424f5617fb9fe243ceb3e81d'],
  ['sensor', 'd56f81c5480f2ea4aa6a1fed1bcebdd72d74479d85d75279d7c618fd46f7142f'],
  ['radio-b', '35c2bdb554dafdbaf42b50eeff5ca92b8cb45285fe4fffc6fdebc6d17a39c663'],
  ['sensor-b', '2c8874b7d56ce02f4c04a336886a93331aa94adc24c03a22d423c9db303bb31f'],
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = name => readFile(new URL('../evidence/fleet/' + name, import.meta.url));
const manifest = id => fileURLToPath(new URL(
  '../examples/fleet/eda/' + id + '/Fleet-' + id + '.eprj3', import.meta.url));

class Mismatch extends Error {}
function verify(condition, message) {
  if (!condition) throw new Mismatch(message);
}

let stage = '归档';
async function main() {
  verify(process.argv.length === 2, '用法  node tools/verify-fleet-run.mjs');
  const original = await read('live-change.json');
  const saved = parseJsonStrict(original);
  const {schema, reports} = parseJsonStrict(await read('eda/runs.json'));
  verify(schema === 1 && Array.isArray(reports) && reports.length === recorded.length &&
    Array.isArray(saved.sources) && saved.sources.length === recorded.length, '应有五份独立工程记录。');
  // Pin the separate capture as well, so changing the files and their adjacent
  // checksums together cannot silently substitute a different set of inputs.
  const table = reports.map(r => [r.id, r.meta.projectHashBefore, r.netlistSha256, r.imageSha256]);
  verify(sha(JSON.stringify(table)) === '62856eb81a43fe9f31aab7802f080c1a4e63b36fa3afc644b71bed0db946c352',
    '归档工程、网表及图像的摘要表与原记录不一致。');
  const files = {}, sources = [];
  for (const [i, [design, sha256]] of recorded.entries()) {
    stage = design;
    const r = reports[i];
    const [digest, netlist, png] = await Promise.all([
      projectDigest(manifest(design)), read('eda/' + design + '.enet'), read('eda/' + design + '.png'),
    ]);
    verify(r.id === design && r.netlistSha256 === sha(netlist) && r.imageSha256 === sha(png),
      '独立归档的工程标识、网表或图像摘要有变化。');
    const eda = {
      board:'Board1', schematic:'Schematic1', page:'P1', editorVersion:'4.1.140',
      netlistBytes:netlist.length, clientVersion:'4.1.140.8cc86230', mode:'OFFLINE', closed:true,
      projectHashBefore:digest, projectHashAfter:digest, projectFileCount:5,
    };
    verify(equal(r.meta, eda), '实际工程摘要、会话状态或导出环境与独立归档不符。');
    const source = {
      type:'live', file:'Fleet-' + design + '.eprj3', sha256, eda,
      bindings:[{kind:'example', board:design.replace(/-b$/u, ''), design}],
    };
    verify(equal(source, saved.sources[i]), '实机来源、绑定、临时网表摘要或工程记录不符。');
    files[design] = netlist;
    sources.push(source);
    console.log('✓ ' + design + '  工程摘要、输入绑定、归档网表与图像通过核对');
  }
  stage = '输入';
  const {fleet, alternatives, revisions} = openScenario(files, 'change');
  const reference = sha(JSON.stringify({fleet, alternatives}, null, 2) + '\n').slice(0, 16);
  verify(reference === 'b583b952df816087' && reference === saved.reference &&
    equal(revisions, saved.revisions) && saved.version === EDITION, '版本、输入引用或板卡版次有变化。');
  const actual = analyze(fleet, alternatives);
  const {report, plan, matrix, across} = actual;
  stage = '当前线束';
  verify(equal(report, saved.report) && report.status === 'conflict' &&
    equal(report.summary, {total:10, pass:6, conflict:4, review:0, missing:0}),
  '十条线的端点、判定、说明或汇总与复算不同。');
  const conflicts = report.wires.filter(w => w.status === 'conflict').map(w => [w.harness, w.id, w.code]);
  verify(equal(conflicts, [['H1','2','TX_TX'], ['H1','3','RX_RX'],
    ['H2','2','I2C_LINE_MISMATCH'], ['H2','3','I2C_LINE_MISMATCH']]), '四条冲突的定位发生变化。');
  stage = '候选线序';
  const moves = ['H1','H2'].flatMap(harness => [
    {harness, id:'2', from:'2', to:'3'}, {harness, id:'3', from:'3', to:'2'},
  ]);
  verify(equal(plan, saved.plan) && plan.status === 'ready' && plan.code === 'MINIMUM' &&
    plan.cost === 4 && !plan.ambiguous && equal(plan.moves, moves), '最少变更数、换位或候选与复算不同。');
  const after = checkFleet(plan.candidate);
  verify(after.status === 'pass' && after.summary.pass === 10, '候选重新核对未达到十线匹配。');
  stage = '版次对照';
  const changes = matrix.map(row => [row.replaced, row.before.summary.conflict,
    row.after.summary.conflict, row.regression]);
  verify(equal(matrix, saved.matrix) && equal(changes, [
    [[],4,0,false], [['radio'],2,2,false], [['sensor'],2,2,false], [['radio','sensor'],0,4,true],
  ]), '四种版次组合的逐线问题、数量或回归标记不符。');
  verify(equal(across, saved.across) && across.status === 'blocked' &&
    across.code === 'NO_COMMON_MATCH' && across.versions === 4 && actual.universal === null,
  '跨版本共用候选的核验结果不同。');
  stage = '完整性';
  verify(equal(saved, {version:EDITION, reference, revisions, sources, ...actual, measurement:null}),
    '存在多余字段、缺项或未经记录的实测数据。');
  verify(sha(original) === '89b69fb69fa3b8ea7a091f9865613272461ec727473b661c4652c689bfcf3277',
    '实机审计文件与原始字节不一致。');
  console.log('✓ ' + reference + '  四条冲突，候选变更四个右端后十条匹配。初版组合出现四条冲突，四组无共用解。');
  console.log('实机临时网表只保留了原摘要。本次按同源工程另行归档的五份网表复算，未启动 EDA。');
}

main().catch(error => {
  console.error('核验失败  ' + stage + '  ' + (error instanceof Mismatch
    ? error.message : '请检查所需文件、格式与编码。'));
  process.exitCode = 1;
});
