import { isIdentifier } from '../enet.mjs';
import { reject, resolveFleet } from './contracts.mjs';

const columns = ['线束ID', '线号', '固定左针', '期望右针', '实测右针'];
const openCircuit = new Set(['断路', '开路', 'OPEN']);
const maxBytes = 8 * 1024 * 1024;

// The workbook label detects stale or mixed sheets. It is not a signature.
// Explicit tuples ignore object field order and normalize omitted defaults.
function sheetId(fleet) {
  const boards = fleet.boards.map(b => [b.id, b.name, b.connectors.map(c => [
    c.ref, c.pins.map(p => [p.pin, p.net, p.role, p.domain ?? null, p.bus ?? null, p.required ?? true]),
  ])]);
  const harnesses = fleet.harnesses.map(h => [
    h.id, h.name, h.left.board, h.left.ref, h.right.board, h.right.ref,
    h.wires.map(w => [w.id, w.left, w.right, w.locked ?? false]),
  ]);
  const bytes = new TextEncoder().encode(JSON.stringify([fleet.schema, fleet.title, boards, harnesses]));
  let hash = 0xcbf29ce484222325n;
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return 'M1-' + hash.toString(16).padStart(16, '0');
}

function expected(fleet) {
  const { wires } = resolveFleet(fleet);
  if (!wires.length) reject('NO_MEASURABLE_WIRES', '当前未声明实际连线，没有可对照的线号。');
  const tag = sheetId(fleet);
  // Text prefixes preserve leading zeroes and keep every exported cell
  // inert even if an ID starts with an Excel formula marker.
  return wires.map(wire => ({
    wire,
    fixed: ['H:' + wire.harness + ' [' + tag + ']', 'W:' + wire.id, 'P:' + wire.left.pin, 'P:' + wire.right.pin],
  }));
}

function quote(cell) {
  return /[",;]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
}

export function measurementTemplate(fleet) {
  const records = expected(fleet).map(({ fixed }) => fixed.map(quote).join(',') + ',');
  return '\uFEFF' + [columns.join(','), ...records].join('\r\n') + '\r\n';
}

// Identifiers reject newlines, so one record always occupies one physical
// line. Accept standard double-quoted cells and doubled embedded quotes.
function readLine(line, number) {
  function malformed() {
    reject('INVALID_MEASUREMENT_CSV', 'CSV 第 ' + number + ' 行格式错误，请保留五列并核对双引号。');
  }
  if (line.length > 80 * 1024) malformed();
  const cells = [];
  let i = 0;
  for (;;) {
    if (cells.length === columns.length) malformed();
    let value = '';
    if (line[i] === '"') {
      i++;
      for (;;) {
        const end = line.indexOf('"', i);
        if (end < 0) malformed();
        value += line.slice(i, end);
        i = end + 1;
        if (line[i] !== '"') break;
        value += '"';
        i++;
      }
    } else {
      const comma = line.indexOf(',', i);
      const end = comma === -1 ? line.length : comma;
      value = line.slice(i, end);
      if (value.includes('"')) malformed();
      i = end;
    }
    if (value.length > 32767) malformed();
    cells.push(value);
    if (i === line.length) break;
    if (line[i++] !== ',') malformed();
  }
  if (cells.length !== columns.length) malformed();
  return cells;
}

function targets(value, number) {
  const at = 'CSV 第 ' + number + ' 行';
  if (value === '') return null;
  if (openCircuit.has(value)) return [];
  if (/^\s*[=+@\-＝＋＠－]/u.test(value)) {
    reject('MEASUREMENT_FORMULA', at + ' 的实测值带公式前缀，特殊针号请使用 P: 前缀或 JSON 字符串数组。');
  }
  const invalid = () => reject('INVALID_MEASUREMENT', at + ' 的实测针号无效，请填针号、多端列表或“断路”。');
  if (!isIdentifier(value)) invalid();
  let pins;
  if (value.startsWith('[')) {
    try { pins = JSON.parse(value); } catch { invalid(); }
  } else {
    pins = value.split('|').map(pin => pin.startsWith('P:') ? pin.slice(2) : pin);
  }
  if (!Array.isArray(pins) || !pins.length || pins.length > 512 ||
      pins.some(pin => !isIdentifier(pin) || pin.length > 256)) invalid();
  if (new Set(pins).size !== pins.length) reject('DUPLICATE_MEASUREMENT_PIN', at + ' 多端列表内的实测针号重复。');
  return pins;
}

function recordsFor(fleet, rows, text) {
  if (typeof text !== 'string' || text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) {
    reject('MEASUREMENT_SIZE', '请提供不超过 8 MiB 的 UTF-8 通断记录 CSV 文本。');
  }
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/, 1027);
  if (lines.at(-1) === '') lines.pop();
  if (lines.length < 2 || lines.length > 1025 || readLine(lines[0], 1).some((cell, i) => cell !== columns[i])) {
    reject('MEASUREMENT_HEADER', '请使用五列原始模板，保留表头和 1 至 1024 条记录。');
  }
  const key = cells => JSON.stringify([cells[0], cells[1]]);
  const byId = new Map(rows.map(row => [key(row.fixed), row]));
  // A real connector might have both "1" and "P:1". In that case reading
  // "P:1" as a formatting prefix could wrongly confirm a different pin.
  const reserved = new Set();
  for (const b of fleet.boards) for (const c of b.connectors) for (const { pin } of c.pins) {
    if (pin.startsWith('P:') || pin.startsWith('[')) reserved.add(JSON.stringify([b.id, c.ref, pin]));
  }
  const records = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cells = readLine(lines[i], i + 1);
    const row = byId.get(key(cells));
    if (!row || row.fixed.some((cell, j) => cell !== cells[j])) {
      reject('MEASUREMENT_TEMPLATE_MISMATCH', 'CSV 第 ' + (i + 1) + ' 行的模板标识、线号或期望针脚与当前配置不同，请重新导出核对。');
    }
    if (records.has(row)) reject('DUPLICATE_MEASUREMENT', 'CSV 第 ' + (i + 1) + ' 行重复记录了同一线束的同一线号。');
    const { board, ref } = row.wire.right;
    if (reserved.size && reserved.has(JSON.stringify([board, ref, cells[4]]))) {
      reject('AMBIGUOUS_MEASUREMENT', 'CSV 第 ' + (i + 1) + ' 行的实测值与真实针号和格式前缀重合，请用明确的 JSON 字符串数组。');
    }
    records.set(row, { measured: cells[4], pins: targets(cells[4], i + 1) });
  }
  return records;
}

function verdict(record, right) {
  if (!record) return ['review', 'CSV 缺少本行记录。'];
  if (!record.pins) return ['review', '实测右针尚未填写。'];
  if (!record.pins.length) return ['conflict', '记录为断路，未达到预期连接。'];
  if (record.pins.length > 1) return ['conflict', '记录有多个右端导通，请复核是否存在意外短接。'];
  if (record.pins[0] !== right) return ['conflict', '实测右针与当前线序的期望右针不同。'];
  return ['pass', '所填通断记录与本行期望针脚一致。'];
}

// Compare only supplied observations. A matching record does not override
// the independent electrical report or establish that a measurement occurred.
export function checkMeasurements(fleet, csvText) {
  const sheet = expected(fleet);
  const records = recordsFor(fleet, sheet, csvText);
  const claims = new Map(), repeated = new Set();
  // Store a board and connector ID once per socket, not once per reported
  // contact. A multi-contact record may name as many as 512 targets.
  function claim(row, end, pins) {
    const key = JSON.stringify([end.board, end.ref]);
    if (!claims.has(key)) claims.set(key, new Map());
    const socket = claims.get(key);
    for (const pin of pins) {
      if (socket.has(pin)) repeated.add(socket.get(pin)).add(row);
      else socket.set(pin, row);
    }
  }
  const rows = sheet.map(item => {
    const { harness, id, left, right } = item.wire;
    const record = records.get(item);
    const [status, reason] = verdict(record, right.pin);
    const row = { harness, id, left: left.pin, right: right.pin, measured: record?.measured ?? '', status, reason };
    if (record?.pins?.length) {
      claim(row, left, [left.pin]);
      claim(row, right, record.pins);
    }
    return row;
  });
  for (const row of repeated) {
    row.reason = (row.status === 'conflict' ? row.reason : '') + '多条导通记录共用同一物理针，请复核重复落针或短接。';
    row.status = 'conflict';
  }
  const summary = { total: rows.length, pass: 0, conflict: 0, review: 0 };
  for (const row of rows) summary[row.status]++;
  const status = summary.conflict ? 'conflict' : summary.review ? 'review' : 'pass';
  return { status, summary, rows };
}
