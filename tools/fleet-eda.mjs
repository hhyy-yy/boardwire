// Verify fixed public samples only. Never use a path or command from an archive.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {exportProject, exportProjectHash} from '../src/eda.mjs';
import {inspectEnet, parseEnet, parseJsonStrict} from '../src/enet.mjs';

const ids = ['hub', 'radio', 'sensor', 'radio-b', 'sensor-b'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = name => readFile(new URL('../evidence/fleet/eda/' + name, import.meta.url));
const manifest = id => fileURLToPath(new URL(
  '../examples/fleet/eda/' + id + '/Fleet-' + id + '.eprj3', import.meta.url));

// The mating header on the module side must stay fixed across revisions.
// The key for a pin is its number in pinInfoMap, never its position in an array
// exported by the editor. The SHT20 has two explicitly unused terminals.
function expected(id) {
  const caps = rail => ({C1: [rail, 'GND'], C2: [rail, 'GND']});
  const i2c = ['+3V3', 'I2C_SCL', 'I2C_SDA', 'GND'];
  if (id === 'hub') return {
    J1: ['+3V3', 'HUB_TX', 'HUB_RX', 'HUB_RTS', 'HUB_CTS', 'GND'],
    J101: ['+3V3', 'CPU_TX', 'CPU_RX', 'CPU_RTS', 'CPU_CTS', 'GND'],
    J2: i2c, J102: i2c, ...caps('+3V3'),
    R1: ['CPU_TX', 'HUB_TX'], R2: ['CPU_RX', 'HUB_RX'],
    R3: ['CPU_RTS', 'HUB_RTS'], R4: ['CPU_CTS', 'HUB_CTS'],
    R5: ['+3V3', 'I2C_SCL'], R6: ['+3V3', 'I2C_SDA'],
  };
  const external = pins => id.endsWith('-b')
    ? [pins[0], pins[2], pins[1], ...pins.slice(3)] : pins;
  if (id.startsWith('radio')) {
    const pins = ['VCC_RADIO', 'RADIO_RX', 'RADIO_TX', 'RADIO_CTS', 'RADIO_RTS', 'GND'];
    return {
      J3: external(pins), J103: pins, ...caps('VCC_RADIO'),
      R1: ['VCC_RADIO', 'LED_ANODE'], D1: ['LED_ANODE', 'GND'],
    };
  }
  const pins = ['VDD_ENV', 'ENV_SCL', 'ENV_SDA', 'GND'];
  return {J4: external(pins), J104: pins, ...caps('VDD_ENV'),
    U1: ['ENV_SDA', 'GND', '', '', 'VDD_ENV', 'ENV_SCL', 'GND']};
}

class Mismatch extends Error {}
function requireMatch(condition, message) {
  if (!condition) throw new Mismatch(message);
}

function checkPins(id, bytes) {
  const wanted = expected(id);
  const {components, unlabeled} = inspectEnet(bytes);
  requireMatch(!unlabeled && equal(components.map(p => p.ref).sort(), Object.keys(wanted).sort()),
    '器件位号清单不一致。');
  let count = 0;
  for (const [ref, nets] of Object.entries(wanted)) {
    const {pins} = parseEnet(bytes, ref);
    requireMatch(pins.length === nets.length, ref + ' 的针数不符。');
    const byNumber = new Map(pins.map(p => [p.pin, p.net]));
    nets.forEach((net, i) => requireMatch(byNumber.get(String(i + 1)) === net,
      ref + '.' + (i + 1) + ' 的网络不符。'));
    count += pins.length;
  }
  return count;
}

function checkExport(meta, digest, byteLength) {
  requireMatch(meta.mode === 'OFFLINE' && meta.closed === true &&
    meta.projectFileCount === 5 && meta.netlistBytes === byteLength &&
    meta.projectHashBefore === digest && meta.projectHashAfter === digest &&
    meta.board === 'Board1' && meta.schematic === 'Schematic1' && meta.page === 'P1',
  '工程摘要、图页、导出字节数或会话状态不符。');
}

function checkValidation(validation) {
  const sheet = validation['sch/Schematic1/P1.esch2'];
  requireMatch(sheet?.error === 0 && sheet.warning === 0 &&
    validation['pcb/PCB1.epcb2']?.error === 0 && validation['panel/Panel1.epan2']?.error === 0,
  '工程记录含格式错误或原理图存在警告。');
}

// A page stream can contain library definitions and edit history. Limit this
// check to the active sheet, applying deletions before inspecting wire segments.
// This small reader is specific to the five archived 4.1.140 examples.
function records(text, type) {
  const result = new Map();
  for (const line of text.split(/\r?\n/u)) {
    if (!line.startsWith('{"type":"' + type + '",')) continue;
    const at = line.indexOf('||');
    requireMatch(at > 0, '图纸记录缺少分隔符。');
    const header = parseJsonStrict(line.slice(0, at));
    const data = line.slice(at + 2).replace(/\|$/u, '');
    const id = type === 'DOCHEAD' ? header.ticket : header.id;
    if (data) result.set(id, parseJsonStrict(data));
    else result.delete(id);
  }
  return result;
}

async function checkSheet(project, id) {
  const folder = join(dirname(project), 'sch', 'Schematic1');
  const index = parseJsonStrict(await readFile(project));
  const config = await readFile(join(folder, 'Schematic1.ecfg'), 'utf8');
  const source = await readFile(join(folder, 'P1.esch2'), 'utf8');
  const [board] = Object.values(index.profile.boards);
  const [sheet] = Object.values(index.profile.sheets);
  const [sch] = Object.values(index.profile.schematics);
  const [configHead] = records(config, 'DOCHEAD').values();
  const body = source.slice(source.lastIndexOf('{"type":"DOCHEAD",'));
  const [sheetHead] = records(body, 'DOCHEAD').values();
  requireMatch(index.name === 'Fleet-' + id && index.format === 'folder' &&
    sch.board === board.uuid && configHead.docType === 'SCH' && configHead.uuid === sch.uuid &&
    sheet.schematic_uuid === sch.uuid && sheet.uuid === sheetHead.uuid &&
    sheetHead.docType === 'SCH_PAGE' && records(body, 'META').get('META')?.schematic === sch.uuid,
  '工程清单、原理图配置和图页标识不一致。');

  const groups = records(body, 'WIRE');
  const segments = [...records(body, 'LINE').values()].map(line => {
    const {startX: x1, startY: y1, endX: x2, endY: y2} = line;
    const horizontal = y1 === y2;
    requireMatch(groups.has(line.lineGroup) && [x1, y1, x2, y2].every(Number.isFinite) &&
      horizontal !== (x1 === x2), '导线缺少所属组、长度为零或方向异常。');
    const [u, v] = horizontal ? [x1, x2] : [y1, y2];
    return {horizontal, axis: horizontal ? y1 : x1, min: Math.min(u, v), max: Math.max(u, v)};
  });
  const wanted = id === 'hub' ? 65 : 39;
  requireMatch(segments.length === wanted, '生效导线段数量与记录不符。');
  let crossings = 0;
  for (const [i, a] of segments.entries()) {
    for (const b of segments.slice(i + 1)) {
      if (a.horizontal === b.horizontal) {
        requireMatch(a.axis !== b.axis || Math.max(a.min, b.min) >= Math.min(a.max, b.max),
          '原理图存在重合的导线段。');
      } else if (a.min < b.axis && b.axis < a.max && b.min < a.axis && a.axis < b.max) {
        crossings++;
      }
    }
  }
  requireMatch(crossings === (id.endsWith('-b') ? 1 : 0), '图页交叉位置数量不符。');
  return segments.length;
}

let stage = '总表';
async function main() {
  const args = process.argv.slice(2);
  requireMatch(!args.length || (args.length === 1 && args[0] === '--live'),
    '用法  node tools/fleet-eda.mjs [--live]');
  const {schema, reports} = parseJsonStrict(await read('runs.json'));
  requireMatch(schema === 1 && Array.isArray(reports) && equal(reports.map(r => r.id), ids),
    '应包含五个工程且顺序固定。');
  const digests = new Map();
  let end = 0, count = 0, segments = 0;
  for (const r of reports) {
    stage = r.id;
    requireMatch(end <= Date.parse(r.started) && Date.parse(r.started) < Date.parse(r.finished),
      '导出记录的时间顺序不符。');
    end = Date.parse(r.finished);
    const project = manifest(stage);
    const digest = await exportProjectHash(project);
    segments += await checkSheet(project, stage);
    const [netlist, image] = await Promise.all([read(stage + '.enet'), read(stage + '.png')]);
    requireMatch(sha(netlist) === r.netlistSha256 && sha(image) === r.imageSha256 &&
      image.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', '网表或原理图图像摘要不符。');
    checkValidation(r.validation);
    requireMatch(r.meta.clientVersion === '4.1.140.8cc86230' && r.meta.editorVersion === '4.1.140',
      '记录的客户端版本与采集环境不符。');
    checkExport(r.meta, digest, netlist.length);
    const pins = checkPins(stage, netlist);
    count += pins;
    digests.set(stage, digest);
    console.log('✓ ' + stage + '  工程、图像和网表摘要一致，已核对 ' + pins + ' 个引脚。');
  }
  console.log('五份归档共核对 ' + count + ' 个引脚，包含传感器的未用引脚。' +
    segments + ' 段导线无重叠。');
  if (args.length) {
    // Each copy receives new editor-specific IDs. Compare the electrical pin maps.
    for (const id of ids) {
      stage = id;
      const {text, meta} = await exportProject(manifest(id));
      checkExport(meta, digests.get(id), Buffer.byteLength(text));
      checkPins(id, text);
      console.log('✓ ' + id + '  实机副本重新导出，针脚网络与归档相符，副本会话已关闭。');
    }
  }
}

main().catch(error => {
  const detail = error instanceof Mismatch ? error.message :
    /^EDA_[A-Z_]+$/.test(error.code) ? error.code : '请检查工程和归档文件的格式与完整性。';
  console.error('核验失败  ' + stage + '  ' + detail);
  process.exitCode = 1;
});
