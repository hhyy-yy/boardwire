import { isIdentifier, isRecord, parseEnet } from './enet.mjs';

const SIDES = ['left', 'right'];
const SIDE_NAME = { left: '左板', right: '右板' };
const POWER = new Set(['power-in', 'power-out']);
const ROLES = new Set([...POWER, 'tx', 'rx', 'ground', 'unknown']);

function reject(code, message, side = 'config') {
  throw Object.assign(new Error(message), { code, side });
}

function requireFields(record, path, allowed) {
  if (!isRecord(record)) reject('INVALID_CONFIG', path + ' 必须是 JSON 对象。');
  if (Object.keys(record).some(key => !allowed.includes(key))) {
    reject('UNKNOWN_FIELD', path + ' 有未知字段，允许的字段为 ' + allowed.join('、') + '。');
  }
}

function requireLabel(id, path) {
  if (!isIdentifier(id)) {
    reject('INVALID_IDENTIFIER', path + ' 必须是非空字符串，不能带首尾空格或控制字符。');
  }
}

function requireUnique(set, id, path, code) {
  requireLabel(id, path);
  if (set.has(id)) reject(code, path + ' 中的「' + id + '」重复。每个端点只能分配一次。');
  set.add(id);
}

function validateBoard(board, side) {
  const label = SIDE_NAME[side];
  requireFields(board, label, ['name', 'ref', 'required', 'roles']);
  requireLabel(board.name, label + '名称 name');
  requireLabel(board.ref, label + '位号 ref');
  if (!Array.isArray(board.required)) reject('INVALID_REQUIRED', label + '必接针号 required 必须是数组。');
  const required = new Set();
  for (const pin of board.required) requireUnique(required, pin, label + '必接针号', 'DUPLICATE_REQUIRED');

  if (!isRecord(board.roles)) reject('INVALID_ROLES', label + '的 roles 必须是按网名索引的对象。未知角色可使用空表 {}。');
  for (const [net, definition] of Object.entries(board.roles)) {
    requireLabel(net, label + '网络名');
    const path = label + '网络「' + net + '」';
    requireFields(definition, path, ['role', 'domain']);
    if (!ROLES.has(definition.role)) {
      reject('INVALID_ROLE', path + ' 的 role 不受支持，请选用 ' + [...ROLES].join('、') + '。');
    }
    if (Object.hasOwn(definition, 'domain') && definition.domain !== null) {
      if (!POWER.has(definition.role)) reject('INVALID_DOMAIN', path + ' 不是电源网络，请移除 domain。');
      requireLabel(definition.domain, path + '的电源域 domain');
    }
  }
}

export function validateConfig(config) {
  requireFields(config, '配置', ['schema', 'title', ...SIDES, 'wires']);
  if (config.schema !== 1) reject('UNSUPPORTED_SCHEMA', '配置 schema 必须为数字 1。');
  requireLabel(config.title, '标题 title');
  for (const side of SIDES) validateBoard(config[side], side);
  if (!Array.isArray(config.wires)) reject('INVALID_WIRES', '线束 wires 必须是数组。');
  if (!config.wires.length && SIDES.every(side => !config[side].required.length)) {
    reject('EMPTY_CHECK', '未提供线序或必接端点，请至少指定一根线或一个必接端点。');
  }

  const used = { left: new Set(), right: new Set() };
  const ids = new Set();
  for (const [index, wire] of config.wires.entries()) {
    const path = '线束第 ' + (index + 1) + ' 项';
    requireFields(wire, path, ['id', ...SIDES]);
    requireUnique(ids, wire.id, path + '的线号 id', 'DUPLICATE_WIRE');
    for (const side of SIDES) {
      requireUnique(used[side], wire[side], path + '的' + SIDE_NAME[side] + '针号', 'REUSED_PIN');
    }
  }
  return config;
}

// Resolve the connector once and join annotations by exact, board-local net name.
// The join must be repeated for every revision, even if pin numbers are unchanged.
function resolveBoard(config, side, text) {
  const { name, ref, required, roles } = config[side];
  const label = SIDE_NAME[side] + '「' + name + '」';
  let parsed;
  try {
    parsed = parseEnet(text, ref);
  } catch (error) {
    reject(error.code ?? 'INVALID_ENET', label + ' ' + error.message, side);
  }
  const requiredPins = new Set(required);
  const pins = parsed.pins.map(({ pin, net }) => {
    const role = Object.hasOwn(roles, net) ? roles[net] : null;
    return {
      board: name, ref, pin, net, role: role?.role ?? 'unknown',
      domain: role?.domain ?? null, required: requiredPins.has(pin),
    };
  });
  const byPin = new Map(pins.map(p => [p.pin, p]));
  const used = new Set(config.wires.map(w => w[side]));
  for (const pin of [...requiredPins, ...used]) {
    if (!byPin.has(pin)) {
      reject('PIN_NOT_FOUND', label + ' 的 ' + ref + ' 没有针号 ' + pin + '，请核对必接列表、线序和网表。', side);
    }
  }
  const missing = pins.filter(p => p.required && !used.has(p.pin)).map(p => ({ side, ...p }));
  return { board: { name, ref, pins }, byPin, missing };
}

const pass = (code, reason, suggestion) => ({ status: 'pass', code, reason, suggestion });
const review = (code, reason, suggestion) => ({ status: 'review', code, reason, suggestion });
const conflict = (code, reason, suggestion) => ({ status: 'conflict', code, reason, suggestion });

function describe(p) {
  return p.board + ' ' + p.ref + '.' + p.pin + (p.net ? '「' + p.net + '」' : '');
}

// Call only after validating both endpoints. Shared by check and the
// optional explanation preview so no independent rule table can drift.
export function judge(a, b) {
  if (!ROLES.has(a.role) || !ROLES.has(b.role)) {
    reject('INVALID_ROLE', '端点角色无效，无法核对线序。');
  }
  if (!a.net || !b.net) {
    const nc = [a, b].filter(p => !p.net).map(describe).join('、');
    return conflict('NO_NET', nc + ' 在原理图中未接网，线束仍使用了该针。', '核对原理图中的空脚和线束端子，确认实际用途。');
  }
  if (a.role === 'unknown' || b.role === 'unknown') {
    const unknown = [a, b].filter(p => p.role === 'unknown').map(describe).join('、');
    return review('ROLE_UNKNOWN', unknown + ' 的电气角色尚未确认。', '查阅该板原理图，按实际网络补充角色后复检。');
  }

  const leftPower = POWER.has(a.role);
  const rightPower = POWER.has(b.role);
  if (leftPower && rightPower) {
    if (a.role === b.role) {
      return a.role === 'power-out'
        ? conflict('POWER_OUT_OUT', '电源输出接电源输出，两个供电端相连。', '断电核对供电方向和接线，确认哪一端应当受电。')
        : conflict('POWER_IN_IN', '电源输入接电源输入，这条配对缺少供电端。', '核对供电来源及两端的电源方向标注。');
    }
    if (!a.domain || !b.domain) {
      const unknown = [a, b].filter(p => !p.domain).map(describe).join('、');
      return review('POWER_DOMAIN_UNKNOWN', '电源方向相符，' + unknown + ' 尚未声明电源域。', '核对双方供电要求，确认并填写电源域后复检。');
    }
    if (a.domain !== b.domain) {
      return conflict('POWER_DOMAIN_MISMATCH', '电源方向互补，声明的电源域「' + a.domain + '」与「' + b.domain + '」不同。', '断电核对电源域和接口额定值，检查是否接错电源。');
    }
    return pass('POWER_MATCH', '电源输出与输入配对，两端均已声明电源域「' + a.domain + '」。', '另行核实供电电压、电流和接口额定值。');
  }

  if (a.role === 'ground' && b.role === 'ground') {
    return pass('GROUND_MATCH', '两端均标注为地。', '核对两板是否允许共地。');
  }
  if (a.role === 'ground' || b.role === 'ground') {
    if (leftPower || rightPower) {
      const power = leftPower ? a : b;
      const ground = leftPower ? b : a;
      const direction = power.role === 'power-out' ? '电源输出' : '电源输入';
      return conflict('POWER_GROUND', describe(power) + ' 的' + direction + ' 与 ' + describe(ground) + ' 的地相连。', '保持断电，核对两端针号、插接方向及线束顺序。');
    }
    return conflict('TYPE_MISMATCH', 'UART 信号接到地，收发角色不匹配。', '核对信号端和地端的位置，检查线束方向。');
  }
  if (leftPower || rightPower) {
    return conflict('TYPE_MISMATCH', 'UART 信号接到电源端，角色不匹配。', '保持断电，核对供电和信号端的位置。');
  }

  if (a.role === b.role && (a.role === 'tx' || a.role === 'rx')) {
    const hint = '核对子板版本、两端收发定义及对应线序。';
    return a.role === 'tx'
      ? conflict('TX_TX', 'UART 发送接发送（TX 接 TX），两端同为发送端。', hint)
      : conflict('RX_RX', 'UART 接收接接收（RX 接 RX），两端同为接收端。', hint);
  }
  if ((a.role === 'tx' && b.role === 'rx') || (a.role === 'rx' && b.role === 'tx')) {
    return pass('UART_MATCH', 'UART 发送与接收配对，方向互补。', '另行确认电平标准和串口参数。');
  }
  reject('INVALID_ROLE', '缺少可用的角色配对规则。');
}

// A graph vertex is one board-local network, never just a pin label. Only
// eligible edges enter this graph. Unconfirmed or conflicting wires cannot
// change another wire's verdict by providing a speculative path.
function reviewSharedOutputs(wires, results, matchCode, outputRole) {
  const links = { left: new Map(), right: new Map() };
  for (const [i, result] of results.entries()) {
    if (result.code !== matchCode) continue;
    for (const side of SIDES) {
      const { net } = wires[i][side];
      if (!links[side].has(net)) links[side].set(net, []);
      links[side].get(net).push(i);
    }
  }

  for (const [start, result] of results.entries()) {
    if (result.code !== matchCode || !links.left.has(wires[start].left.net)) continue;
    const group = new Set([start]);
    const examples = [];
    let sources = 0;
    // Set iteration also visits newly added indices. Consume each adjacency
    // list once so parallel wires, loops and long chains all take linear work.
    for (const i of group) {
      for (const side of SIDES) {
        const { net, role } = wires[i][side];
        const neighbors = links[side].get(net);
        if (!neighbors) continue;
        links[side].delete(net);
        if (role === outputRole) {
          sources++;
          if (examples.length < 2) examples.push(SIDE_NAME[side] + '「' + net + '」');
        }
        for (const next of neighbors) group.add(next);
      }
    }
    if (sources < 2) continue;
    const evidence = '，包括' + examples.join('、') + '。';
    const finding = outputRole === 'tx'
      ? review('UART_MULTI_DRIVER', '同一组连线接入 ' + sources + ' 个不同的 UART 发送网络' + evidence,
        '核对共网引脚、发送使能和驱动时序，确认能否共享线路。')
      : review('POWER_MULTI_SOURCE', '同一组连线接入 ' + sources + ' 个不同的供电输出网络' + evidence,
        '保持断电，核对共网引脚、电源隔离和并联供电设计。');
    for (const i of group) results[i] = { ...finding };
  }
}

// Preserve input order and recompute from the endpoints. A caller may pass
// existing report rows, whose status, reason and other fields are not trusted.
export function judgeWires(wires) {
  const results = wires.map(({ left, right }) => judge(left, right));
  reviewSharedOutputs(wires, results, 'UART_MATCH', 'tx');
  reviewSharedOutputs(wires, results, 'POWER_MATCH', 'power-out');
  return results;
}

export function check(config, leftText, rightText) {
  validateConfig(config);
  const left = resolveBoard(config, 'left', leftText);
  const right = resolveBoard(config, 'right', rightText);
  const missing = [...left.missing, ...right.missing];
  const counts = { pass: 0, conflict: 0, review: 0, missing: missing.length, total: config.wires.length };
  const pairs = config.wires.map(wire => ({
    id: wire.id, left: left.byPin.get(wire.left), right: right.byPin.get(wire.right),
  }));
  const results = judgeWires(pairs);
  const wires = pairs.map((pair, i) => {
    counts[results[i].status]++;
    return { ...pair, ...results[i] };
  });
  const status = counts.conflict || counts.missing ? 'conflict' : counts.review ? 'review' : 'pass';
  return { status, title: config.title, counts, left: left.board, right: right.board, wires, missing };
}
