import { isIdentifier, isRecord, parseJsonStrict } from '../enet.mjs';
import { ROLES, validateFleet } from './engine.mjs';

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

function fields(value, required, optional = []) {
  return isRecord(value) && required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

// Only tokens from this table can enter a prompt. Never copy a matched
// substring, prefix, part number or numeric suffix from an actual net.
const clues = [
  [/^(?:US?ART\d*)?TXD?\d*$/, 'TX', 'tx', 'TX 发送标记'],
  [/^(?:US?ART\d*)?RXD?\d*$/, 'RX', 'rx', 'RX 接收标记'],
  [/^(?:[ADPS]?GND|GND[AD])\d*$/, 'GND', 'ground', '地线标记'],
  [/^(?:I2C\d*)?SDA\d*$/, 'SDA', 'sda', 'I²C 数据标记'],
  [/^(?:I2C\d*)?SCL\d*$/, 'SCL', 'scl', 'I²C 时钟标记'],
  [/^(?:V|PWR|POWER|VBUS|VCC|VDD)IN\d*$/, 'VIN', 'power-in', '明确的受电方向标记'],
  [/^(?:V|PWR|POWER|VBUS|VCC|VDD)OUT\d*$/, 'VOUT', 'power-out', '明确的供电方向标记'],
  [/^(?:DI|DIN|INPUT|GPIOIN)\d*$/, 'DIN', 'input', '输入标记'],
  [/^(?:DO|DOUT|OUTPUT|GPIOOUT)\d*$/, 'DOUT', 'output', '输出标记'],
  // A bare direction is weaker than a dedicated digital input/output name.
  // Leave it for the optional second opinion and explicit human review.
  [/^IN\d*$/, 'IN', 'input', '仅有 IN 方向线索，需核对是否为普通信号'],
  [/^OUT\d*$/, 'OUT', 'output', '仅有 OUT 方向线索，需核对是否为普通信号']
];
const supply = /^(?:VCC|VDD|VSS|VBUS|VBAT|PWR|POWER|[0-9]+V[0-9]*)$/;

function classify(net) {
  if (!/^[A-Za-z0-9_+./-]{1,128}$/.test(net)) return;
  const words = net.toUpperCase().split(/[_+./-]+/).filter(Boolean);
  if (words.some(word => /^(?:CAN|ETH|USB|RS485|HDMI|SPI|LVDS|MIPI|I2S|JTAG|SWD)\d*$/.test(word))) return;
  const parts = words.filter(word => !/^\d+$/.test(word));
  const found = parts.map(word => clues.find(([pattern]) => pattern.test(word)));
  const item = found.at(-1);
  // E.g. TX_RX, TX_ENABLE, VOUT_SENSE and VCC have no unique terminal clue.
  if (!item || found.some(other => other && other !== item)) return;
  const rails = parts.filter(word => supply.test(word));
  if (rails.length) {
    if (rails.length !== 1 || rails[0] !== parts.at(-2) ||
        !/^(?:VCC|VDD|VBUS|PWR|POWER)$/.test(rails[0]) || !['IN', 'OUT'].includes(item[1])) return;
    return clues.find(([, hint]) => hint === 'V' + item[1]);
  }
  return item;
}

// Scope is kept on the local suggestion only. JSON tuples preserve exact
// endpoint identity even if labels contain dots, separators or "__proto__".
function pending(fleet) {
  validateFleet(fleet);
  const links = new Map();
  for (const h of fleet.harnesses) {
    for (const wire of h.wires) {
      const left = [h.left.board, h.left.ref, wire.left];
      const right = [h.right.board, h.right.ref, wire.right];
      links.set(JSON.stringify(left), [h.id, wire.id, right]);
      links.set(JSON.stringify(right), [h.id, wire.id, left]);
    }
  }
  const groups = [];
  for (const board of fleet.boards) {
    const nets = new Map();
    for (const { ref, pins } of board.connectors) {
      for (const { pin, net, role, domain, bus } of pins) {
        if (net === null || role !== 'unknown') continue;
        if (!nets.has(net)) nets.set(net, { domain, bus, members: [] });
        const link = links.get(JSON.stringify([board.id, ref, pin]));
        nets.get(net).members.push([ref, pin, link ?? null]);
      }
    }
    for (const [net, { domain, bus, members }] of nets) {
      const clue = classify(net);
      if (!clue) continue;
      const [, hint, role, label] = clue;
      const scope = JSON.stringify([board.id, net, domain ?? null, bus ?? null, members]);
      groups.push({ board: board.id, net, domain, bus, scope, hint, role, label });
    }
  }
  return groups;
}

function proposal(group, source) {
  const { board, net, scope, role, label, hint } = group;
  if (source === 'local' && (hint === 'IN' || hint === 'OUT')) return;
  const prefix = source === 'local' ? '本地网名包含' : '模型依据匿名线索建议，匹配';
  return { board, net, role, source, reason: prefix + label + '。请按本板原图确认。', scope };
}

export function suggestRoles(fleet) {
  return pending(fleet).map(group => proposal(group, 'local')).filter(Boolean);
}

// FNV-1a is a repeatable mix-up check, not a signature or an access token.
// Only the short batch label leaves the device. Individual scopes stay local.
function batchLabel(groups) {
  let hash = 0xcbf29ce484222325n;
  const bytes = new TextEncoder().encode(JSON.stringify(groups.map(group => group.scope)));
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return 'R1-' + hash.toString(16).padStart(16, '0');
}

function request(fleet) {
  const groups = pending(fleet);
  if (!groups.length) fail('ROLE_EMPTY', '没有带可用线索的待确认网络，请按原图手动填写。');
  if (groups.length > 128) fail('ROLE_LIMIT', '每次模型建议限 128 个网络，请先人工核对部分网络。');
  const items = groups.map(({ hint }, index) => ({ id: 'N' + (index + 1), hints: [hint] }));
  return { groups, payload: { batch: batchLabel(groups), items } };
}

export function rolePrompt(fleet) {
  const { payload } = request(fleet);
  return [
    '请仅根据下方匿名网名线索，建议各网络相对本板的电气角色。线索经过归类，不能据此认定真实接线。',
    '角色限 power-in（受电）、power-out（供电）、ground、tx、rx、input、output、sda、scl 或 unknown。',
    '供电方向需要明确的供电线索。IN、OUT 仅提示方向。判断不足时用 unknown，不猜电压、功能组或对端接法。',
    '只返回一个 JSON 对象，不要 Markdown、解释、工具或额外字段。原样回显 batch，每个 id 恰好出现一次。',
    '格式 {"batch":"原值","suggestions":[{"id":"匿名编号","role":"角色"}]}',
    JSON.stringify(payload)
  ].join('\n');
}

export function parseRoleReply(fleet, text) {
  const { groups, payload } = request(fleet);
  if (typeof text !== 'string' || text.length > 65536 || new TextEncoder().encode(text).length > 65536) {
    fail('ROLE_REPLY_SIZE', '请粘贴不超过 64 KiB 的 JSON 文字。');
  }
  const data = parseJsonStrict(text, '模型建议');
  if (!fields(data, ['batch', 'suggestions']) || !Array.isArray(data.suggestions)) {
    fail('ROLE_REPLY', '回复只允许 batch 与 suggestions 数组。');
  }
  if (data.batch !== payload.batch) fail('ROLE_STALE', '回复与当前待确认网络不匹配，请重新生成提示。');
  const decisions = new Map();
  for (const row of data.suggestions) {
    if (!fields(row, ['id', 'role']) || typeof row.id !== 'string' ||
        decisions.has(row.id) || !ROLES.includes(row.role)) {
      fail('ROLE_REPLY', '每项只能包含唯一的匿名编号 id 与受支持的 role。');
    }
    decisions.set(row.id, row.role);
  }
  if (decisions.size !== groups.length || payload.items.some(item => !decisions.has(item.id))) {
    fail('ROLE_COVERAGE', '回复有遗漏或未知编号，请逐项核对。');
  }
  const suggestions = [];
  for (const [i, { id }] of payload.items.entries()) {
    const role = decisions.get(id);
    if (role === 'unknown') continue;
    if (role !== groups[i].role) fail('ROLE_CONFLICT', id + ' 的建议与本地线索不符，本次回复未采用。');
    suggestions.push(proposal(groups[i], 'model'));
  }
  return suggestions;
}

// This explicit one-network operation is the only write path. A model reply
// has no fields for domain, bus, required pins, cables, or approval state.
export function confirmRole(fleet, suggestion) {
  if (!fields(suggestion, ['board', 'net', 'role', 'source', 'reason', 'scope'], ['domain', 'bus']) ||
      !['local', 'model'].includes(suggestion.source)) {
    fail('ROLE_SUGGESTION', '请逐项确认本次生成的建议。');
  }
  const { board, net, source, role } = suggestion;
  const group = pending(fleet).find(entry => entry.board === board && entry.net === net);
  if (!group || group.scope !== suggestion.scope) {
    fail('ROLE_STALE', '目标网络已确认或发生变化，请重新生成建议。');
  }
  const expected = proposal(group, source);
  if (!expected || expected.role !== role || expected.reason !== suggestion.reason) {
    fail('ROLE_CONFLICT', '建议已被修改或与原始线索不符，请按原图手动设置。');
  }
  const changes = { role };
  for (const key of ['domain', 'bus']) {
    if (!Object.hasOwn(suggestion, key)) continue;
    const value = suggestion[key];
    if (!isIdentifier(value) || (group[key] !== undefined && group[key] !== value)) {
      fail('ROLE_CONTRACT', '请填写有效的电压域和功能组，不能覆盖既有声明。');
    }
    changes[key] = value;
  }
  const next = structuredClone(fleet);
  const target = next.boards.find(item => item.id === board);
  // A caller may reuse the same connector object on different boards.
  target.connectors = target.connectors.map(socket => ({
    ...socket, pins: socket.pins.map(pin => pin.net === net ? { ...pin, ...changes } : pin)
  }));
  return validateFleet(next);
}
