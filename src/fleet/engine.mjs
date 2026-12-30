import { ROLE_NAMES, reject, resolveFleet } from './contracts.mjs';

export const ROLES = ROLE_NAMES;

export function validateFleet(fleet) {
  resolveFleet(fleet);
  return fleet;
}

const power = new Set(['power-in', 'power-out']);
const i2c = new Set(['sda', 'scl']);
const pass = (code, reason, suggestion) => ({ status: 'pass', code, reason, suggestion });
const review = (code, reason, suggestion) => ({ status: 'review', code, reason, suggestion });
const conflict = (code, reason, suggestion) => ({ status: 'conflict', code, reason, suggestion });

const pairs = new Map([
  ['power-out', ['power-in', 'POWER_MATCH', '电源输出配输入', '另行核实额定电压、电流和实际供电方向。']],
  ['tx', ['rx', 'UART_MATCH', 'UART 发送配接收', '另行核对串口定义、逻辑电平与通信参数。']],
  ['output', ['input', 'IO_MATCH', '信号输出配输入', '另行核实信号极性、阈值和驱动能力。']],
  ['sda', ['sda', 'I2C_MATCH', 'I²C 数据线 SDA 配 SDA', '另行核对总线上拉、地址和器件负载。']],
  ['scl', ['scl', 'I2C_MATCH', 'I²C 时钟线 SCL 配 SCL', '另行核对总线上拉、时钟速率和器件负载。']],
  ['ground', ['ground', 'GROUND_MATCH', '地配地', '核对图纸上的隔离要求和实际回流路径。']],
]);

const sameDirection = new Map([
  ['power-out', ['POWER_OUT_OUT', '电源输出接电源输出']],
  ['power-in', ['POWER_IN_IN', '电源输入接电源输入']],
  ['tx', ['TX_TX', 'UART 发送接发送（TX 接 TX）']],
  ['rx', ['RX_RX', 'UART 接收接接收（RX 接 RX）']],
  ['output', ['OUTPUT_OUTPUT', '信号输出接输出']],
  ['input', ['INPUT_INPUT', '信号输入接输入']],
]);

function incompatible(a, b) {
  const hint = '保持断电，核对两板版本、针脚定义、观察面和线序。';
  if (a === b && sameDirection.has(a)) {
    const [code, reason] = sameDirection.get(a);
    return conflict(code, reason + '，方向不互补。', hint);
  }
  if ((power.has(a) && b === 'ground') || (power.has(b) && a === 'ground')) {
    return conflict('POWER_GROUND', '电源与地错接。', hint);
  }
  if (i2c.has(a) && i2c.has(b)) {
    return conflict('I2C_LINE_MISMATCH', 'I²C 时钟线 SCL 与数据线 SDA 错接。', hint);
  }
  return conflict('TYPE_MISMATCH', '两端声明的角色「' + a + '」与「' + b + '」不配对。', hint);
}

// A local verdict is also the planner's eligibility test. Passing this step
// alone says nothing about other harnesses connected to the same board nets.
export function judgePair(left, right) {
  const a = left?.role, b = right?.role;
  if (!ROLES.includes(a) || !ROLES.includes(b)) reject('INVALID_ROLE', '端点角色无效，无法核对线序。');
  if (left.net === null || right.net === null) {
    return conflict('NO_NET', '线束使用了网表中明确未接网的针脚。', '断电核对空脚用途、端子和针序。');
  }
  if (a === 'unknown' || b === 'unknown') {
    const side = a === b ? '两端' : a === 'unknown' ? '左端' : '右端';
    return review('ROLE_UNKNOWN', side + '电气角色未确认。', '查阅对应版本原图，按实际网络补全角色后再复检。');
  }
  const pair = pairs.get(a)?.[0] === b ? pairs.get(a) : pairs.get(b)?.[0] === a ? pairs.get(b) : null;
  if (!pair) return incompatible(a, b);

  // A proven mismatch takes precedence over missing optional evidence.
  if (left.domain && right.domain && left.domain !== right.domain) {
    return conflict('DOMAIN_MISMATCH', '声明的' + (a === 'ground' ? '地隔离域' : '名义电压域') +
      '「' + left.domain + '」与「' + right.domain + '」不同。', '保持断电，核对接口定义和域标注。');
  }
  if (left.bus && right.bus && left.bus !== right.bus) {
    return conflict('BUS_MISMATCH', '功能组「' + left.bus + '」与「' + right.bus + '」不同。', '核对端口用途、通道归属与接线表。');
  }
  const needsDomain = a !== 'ground' && (!left.domain || !right.domain);
  const needsBus = Boolean(left.bus) !== Boolean(right.bus);
  if (needsDomain || needsBus) {
    const missing = [needsDomain && '名义电压域', needsBus && '功能组'].filter(Boolean).join('和');
    return review(needsDomain ? 'DOMAIN_UNKNOWN' : 'BUS_UNKNOWN', pair[2] + '，' + missing + '标注不全。',
      '查阅两端图纸，确认' + missing + '后再复检。');
  }
  const domain = left.domain && right.domain ? '，两端同域「' + left.domain + '」' : '';
  const bus = left.bus ? '，功能组均为「' + left.bus + '」' : '';
  return pass(pair[1], pair[2] + domain + bus + '。', pair[3]);
}

const drivers = new Map([
  ['power-out', ['POWER_MULTI_SOURCE', '供电输出', '保持断电，核对供电隔离与并联设计。']],
  ['tx', ['UART_MULTI_DRIVER', 'UART 发送', '核对发送使能、串口通道和驱动时序。']],
  ['output', ['IO_MULTI_DRIVER', '信号输出', '核对输出类型、使能条件和驱动时序。']],
]);

function groupFinding(nodes) {
  const outputs = nodes.filter(node => drivers.has(node.role));
  if (outputs.length > 1) {
    const [code, kind, suggestion] = drivers.get(outputs[0].role);
    const evidence = outputs.slice(0, 2).map(node => '板「' + node.board + '」的「' + node.net + '」');
    return review(code, '同一连通组包含 ' + outputs.length + ' 个独立' + kind + '网络，包括' + evidence.join('、') + '。', suggestion);
  }
  // Individually acceptable ground links can bridge two explicitly distinct
  // isolation domains through one or more unlabelled ground nets.
  if (nodes[0].role === 'ground') {
    const domains = new Set(nodes.map(node => node.domain).filter(Boolean));
    if (domains.size > 1) {
      const [a, b] = domains;
      return conflict('GROUP_DOMAIN_MISMATCH', '共网地线跨接了不同的隔离域「' + a + '」与「' + b + '」。',
        '保持断电，核对各板的地隔离要求和跨线束连接。');
    }
  }
}

function relatedFinding(source) {
  const isConflict = source.status === 'conflict';
  const finding = review(isConflict ? 'SHARED_NET_CONFLICT' : 'SHARED_NET_REVIEW',
    '该线两端可配，但同一连通组中的线束「' + source.harness + '」线「' + source.id + '」' +
      (isConflict ? '有冲突' : '尚待确认') + '（' + source.code + '）。',
    '保持断电，先核对关联线与共网针脚，再对全部线束复检。');
  return { ...finding, related: { harness: source.harness, id: source.id, code: source.code } };
}

function checkGroups(wires) {
  const links = new Map(), issues = new Map();
  const key = end => JSON.stringify([end.board, end.net]);
  for (const wire of wires) {
    for (const end of [wire.left, wire.right]) {
      if (end.net === null) continue;
      const k = key(end);
      // A problematic wire affects neighbouring nets without making them
      // equivalent. Preserve its own finding and never traverse it as a link.
      if (wire.status !== 'pass') {
        if (!issues.has(k) || (issues.get(k).status === 'review' && wire.status === 'conflict')) issues.set(k, wire);
        continue;
      }
      if (!links.has(k)) links.set(k, []);
      links.get(k).push(wire);
    }
  }
  // Visit each participating net once and each edge from each side. The Set
  // iterator follows new discoveries without recursion, even for long chains.
  for (const start of wires) {
    if (start.status !== 'pass' || !links.has(key(start.left))) continue;
    const group = new Set([start]), nodes = [];
    let source;
    for (const wire of group) {
      for (const end of [wire.left, wire.right]) {
        const k = key(end), adjacent = links.get(k);
        if (!adjacent) continue;
        links.delete(k);
        nodes.push(end);
        const issue = issues.get(k);
        if (issue && (!source || (source.status === 'review' && issue.status === 'conflict'))) source = issue;
        for (const next of adjacent) group.add(next);
      }
    }
    const finding = groupFinding(nodes) ?? (source && relatedFinding(source));
    if (finding) for (const wire of group) {
      wire.pairCode = wire.code;
      Object.assign(wire, finding);
    }
  }
}

export function checkFleet(fleet) {
  const { wires, missing } = resolveFleet(fleet);
  if (!wires.length && !missing.length) reject('EMPTY_CHECK', '请至少指定一根实际线或一个必接端点。');
  for (const wire of wires) Object.assign(wire, judgePair(wire.left, wire.right));
  checkGroups(wires);
  const summary = { total: wires.length, pass: 0, review: 0, conflict: 0, missing: missing.length };
  for (const wire of wires) summary[wire.status]++;
  const status = summary.conflict || summary.missing ? 'conflict' : summary.review ? 'review' : 'pass';
  return { status, summary, wires, missing };
}
