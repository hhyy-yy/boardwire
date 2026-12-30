import { isIdentifier, isRecord } from '../enet.mjs';

export const ROLE_NAMES = Object.freeze([
  'power-in', 'power-out', 'ground', 'tx', 'rx', 'input', 'output', 'sda', 'scl', 'unknown',
]);

export function reject(code, message) {
  throw Object.assign(new Error(message), { code });
}

function fields(value, path, names) {
  if (!isRecord(value)) reject('INVALID_CONFIG', path + ' 必须是 JSON 对象。');
  const extra = Object.keys(value).find(key => !names.includes(key));
  if (extra !== undefined) reject('UNKNOWN_FIELD', path + ' 含未知字段「' + extra.slice(0, 256) + '」。');
}

function list(value, path, code, minimum = 0, maximum = Infinity) {
  if (!Array.isArray(value) || value.length < minimum) {
    reject(code, path + ' 必须是' + (minimum ? '非空' : '') + '数组。');
  }
  if (value.length > maximum) reject('FLEET_LIMIT', path + ' 不得超过 ' + maximum + ' 项。');
}

function label(value, path, code = 'INVALID_IDENTIFIER') {
  if (typeof value === 'string' && value.length > 256) reject('FLEET_LIMIT', path + ' 长度不得超过 256 个 UTF-16 码元。');
  if (!isIdentifier(value)) reject(code, path + ' 必须是非空字符串，不能带首尾空格或控制字符。');
}

function unique(index, id, path, code) {
  label(id, path);
  if (index.has(id)) reject(code, path + '「' + id + '」重复。');
}

function flag(record, key, fallback, path) {
  if (!Object.hasOwn(record, key)) return fallback;
  if (typeof record[key] !== 'boolean') reject('INVALID_FLAG', path + ' 的 ' + key + ' 必须是布尔值。');
  return record[key];
}

function readPin(data, board, ref, pins, nets) {
  const path = '板「' + board + '」的 ' + ref;
  fields(data, path + ' 引脚', ['pin', 'net', 'role', 'domain', 'bus', 'required']);
  unique(pins, data.pin, path + ' 针号', 'DUPLICATE_PIN');
  const at = path + '.' + data.pin;
  if (data.net !== null) label(data.net, at + ' 的 net（无网用 null）', 'INVALID_NET');
  if (!ROLE_NAMES.includes(data.role)) reject('INVALID_ROLE', at + ' 缺少有效的角色，请选用 ' + ROLE_NAMES.join('、') + '。');
  const end = { board, ref, pin: data.pin, net: data.net, role: data.role, required: flag(data, 'required', true, at) };
  for (const key of ['domain', 'bus']) {
    if (!Object.hasOwn(data, key)) continue;
    label(data[key], at + ' 的 ' + key, key === 'domain' ? 'INVALID_DOMAIN' : 'INVALID_BUS');
    end[key] = data[key];
  }
  // Pins sharing a board-local net may differ in requiredness, never in
  // electrical meaning. Unconnected pads do not constitute a common net.
  if (end.net !== null) {
    const first = nets.get(end.net);
    if (first && (first.role !== end.role || first.domain !== end.domain || first.bus !== end.bus)) {
      reject('NET_CONTRACT_MISMATCH', at + ' 与 ' + first.ref + '.' + first.pin +
        ' 在同一网络「' + end.net + '」，请统一角色、电压域与功能组。');
    }
    nets.set(end.net, end);
  }
  pins.set(end.pin, end);
  return end;
}

function readBoards(boards, endpoints) {
  list(boards, '板清单 boards', 'INVALID_BOARDS', 1);
  const index = new Map();
  for (const board of boards) {
    fields(board, '板', ['id', 'name', 'connectors']);
    unique(index, board.id, '板标识 id', 'DUPLICATE_BOARD');
    label(board.name, '板名 name');
    const connectors = new Map(), nets = new Map();
    index.set(board.id, connectors);
    list(board.connectors, '板「' + board.id + '」连接器清单', 'INVALID_CONNECTORS', 1, 64);
    for (const socket of board.connectors) {
      fields(socket, '连接器', ['ref', 'pins']);
      unique(connectors, socket.ref, '板「' + board.id + '」位号', 'DUPLICATE_REF');
      list(socket.pins, socket.ref + ' 针脚清单', 'INVALID_PINS', 1, 512);
      if (endpoints.length + socket.pins.length > 8192) reject('FLEET_LIMIT', '全组针脚不得超过 8192 个。');
      const pins = new Map();
      connectors.set(socket.ref, pins);
      for (const data of socket.pins) endpoints.push(readPin(data, board.id, socket.ref, pins, nets));
    }
  }
  return index;
}

function lookupSocket(index, side, path) {
  fields(side, path, ['board', 'ref']);
  label(side.board, path + ' 的 board');
  label(side.ref, path + ' 的 ref');
  const connectors = index.get(side.board);
  if (!connectors) reject('BOARD_NOT_FOUND', path + ' 引用了不存在的板「' + side.board + '」。');
  const pins = connectors.get(side.ref);
  if (!pins) reject('REF_NOT_FOUND', path + ' 引用了板「' + side.board + '」上不存在的位号 ' + side.ref + '。');
  return pins;
}

function takePin(pins, pin, path, used) {
  label(pin, path + ' 针号');
  const end = pins.get(pin);
  if (!end) reject('PIN_NOT_FOUND', path + ' 引用了不存在的针号「' + pin + '」。');
  if (used.has(end)) reject('REUSED_PIN', path + ' 重复分配了板「' + end.board + '」的 ' + end.ref + '.' + pin + '。');
  used.add(end);
  return end;
}

// Resolve each physical pad once. Canonical endpoint objects are safe Set
// keys even when board IDs, references or pin names contain separators.
export function resolveFleet(fleet) {
  fields(fleet, '配置', ['schema', 'title', 'boards', 'harnesses']);
  if (fleet.schema !== 2) reject('UNSUPPORTED_SCHEMA', '多板配置 schema 必须为数字 2。');
  label(fleet.title, '标题 title');
  const endpoints = [], wires = [];
  const index = readBoards(fleet.boards, endpoints);
  const harnesses = new Set(), used = new Set();
  list(fleet.harnesses, '线束清单 harnesses', 'INVALID_HARNESSES');
  for (const harness of fleet.harnesses) {
    fields(harness, '线束', ['id', 'name', 'left', 'right', 'wires']);
    unique(harnesses, harness.id, '线束标识 id', 'DUPLICATE_HARNESS');
    harnesses.add(harness.id);
    const path = '线束「' + harness.id + '」';
    label(harness.name, path + ' 名称 name');
    const left = lookupSocket(index, harness.left, path + ' 左端');
    const right = lookupSocket(index, harness.right, path + ' 右端');
    if (left === right) reject('SAME_CONNECTOR', path + ' 两端必须是不同的连接器。');
    list(harness.wires, path + ' 的 wires', 'INVALID_WIRES', 0, 128);
    if (wires.length + harness.wires.length > 1024) reject('FLEET_LIMIT', '全组实际连线不得超过 1024 条。');
    const ids = new Set();
    for (const wire of harness.wires) {
      fields(wire, path + ' 的连线', ['id', 'left', 'right', 'locked']);
      unique(ids, wire.id, path + ' 线号', 'DUPLICATE_WIRE');
      ids.add(wire.id);
      const at = path + ' 线「' + wire.id + '」';
      wires.push({
        harness: harness.id, id: wire.id,
        left: takePin(left, wire.left, at + ' 左端', used),
        right: takePin(right, wire.right, at + ' 右端', used),
        locked: flag(wire, 'locked', false, at),
      });
    }
  }
  return { wires, missing: endpoints.filter(end => end.required && !used.has(end)) };
}
