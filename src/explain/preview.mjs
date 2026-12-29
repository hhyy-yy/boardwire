import { isIdentifier, isRecord } from '../enet.mjs';
import { judgeWires } from '../engine.mjs';

// Generate new text from a closed vocabulary. Never interpolate a board, net,
// domain, path, run ID, raw reason or arbitrary identifier into the prompt.
const roles = {
  'power-out': '电源输出', 'power-in': '电源输入', ground: '地',
  tx: 'TX 发送', rx: 'RX 接收', unknown: '角色未知'
};
const verdicts = {
  pass: {
    POWER_MATCH: '同一供电域已确认，输出配输入',
    GROUND_MATCH: '地配地',
    UART_MATCH: '收发互补'
  },
  review: {
    ROLE_UNKNOWN: '缺少角色标注',
    POWER_DOMAIN_UNKNOWN: '供电域未确认',
    UART_MULTI_DRIVER: '同一连通组包含多个不同的 UART 发送网络，请核对驱动方式',
    POWER_MULTI_SOURCE: '同一连通组包含多个不同的供电输出网络，请核对供电关系'
  },
  conflict: {
    POWER_GROUND: '电源与地错接',
    TX_TX: 'TX 接 TX',
    RX_RX: 'RX 接 RX',
    POWER_OUT_OUT: '两个电源输出相连',
    POWER_IN_IN: '两个电源输入相连',
    POWER_DOMAIN_MISMATCH: '供电域不同',
    TYPE_MISMATCH: '端点角色不匹配',
    NO_NET: '引脚缺少网络'
  }
};
const labels = { pass: '通过', review: '待确认', conflict: '冲突' };

function requireKnown(ok) {
  if (!ok) throw new Error('需要完整的本地检查报告。请先处理读取错误或重新运行检查。');
}

// Per-side aliases, assigned in wire order then missing-endpoint order.
// A numeric-only ID can never collide with an alias (W1, P1, …).
function labeler(prefix) {
  const seen = new Set();
  let index = 0;
  return (id) => {
    requireKnown(isIdentifier(id) && !seen.has(id));
    seen.add(id);
    return /^[0-9]{1,4}$/.test(id) ? id : prefix + (++index);
  };
}

// JSON serialization duplicates endpoint data. A forged net on a single wire
// must not split a shared net, and omitting a required contact must fail.
function pinTable(board) {
  requireKnown(isRecord(board) && Array.isArray(board.pins));
  const pins = new Map();
  const networks = new Map();
  for (const point of board.pins) {
    requireKnown(isRecord(point) && isIdentifier(point.pin) && !pins.has(point.pin) &&
      typeof point.required === 'boolean');
    if (point.net) {
      const previous = networks.get(point.net);
      requireKnown(!previous || (previous.role === point.role && previous.domain === point.domain));
      networks.set(point.net, point);
    }
    pins.set(point.pin, point);
  }
  return pins;
}

export function buildPreview(report) {
  requireKnown(isRecord(report) && Object.hasOwn(labels, report.status) &&
    Array.isArray(report.wires) && Array.isArray(report.missing) && isRecord(report.counts));
  const { wires, missing, counts } = report;
  requireKnown(wires.length + missing.length > 0);
  if (wires.length + missing.length > 128) {
    throw new Error('解读限 128 条线和未接端点合计。请直接查阅完整的本地报告。');
  }
  const lineId = labeler('W');
  const pins = { left: labeler('P'), right: labeler('P') };
  const remaining = { left: pinTable(report.left), right: pinTable(report.right) };
  function endpoint(side, point) {
    requireKnown(isRecord(point) && Object.hasOwn(pins, side) &&
      typeof point.role === 'string' && Object.hasOwn(roles, point.role) &&
      (isIdentifier(point.net) || (point.role === 'unknown' && (point.net === '' || point.net === null))) &&
      (point.domain === null || (point.role.startsWith('power-') && isIdentifier(point.domain))));
    const boardPin = remaining[side].get(point.pin);
    requireKnown(boardPin && boardPin.role === point.role && boardPin.net === point.net &&
      boardPin.domain === point.domain && boardPin.required === point.required);
    remaining[side].delete(point.pin);
    const name = (side === 'left' ? 'J1.' : 'J2.') + pins[side](point.pin);
    const role = point.net === '' || point.net === null ? '未接网络' : roles[point.role];
    return name + '（' + role + '）';
  }
  const totals = { total: wires.length, missing: missing.length, pass: 0, review: 0, conflict: 0 };
  const entries = [];
  for (const wire of wires) {
    requireKnown(isRecord(wire) && typeof wire.status === 'string' && Object.hasOwn(labels, wire.status) &&
      typeof wire.code === 'string' && Object.hasOwn(verdicts[wire.status], wire.code));
    const left = endpoint('left', wire.left);
    const right = endpoint('right', wire.right);
    totals[wire.status]++;
    entries.push('线 ' + lineId(wire.id) + '　' + left + ' → ' + right + '　' +
      labels[wire.status] + '，' + verdicts[wire.status][wire.code]);
  }
  for (const point of missing) {
    requireKnown(isRecord(point) && typeof point.side === 'string' && point.required === true);
    entries.push('必接端点未接线　' + endpoint(point.side, point));
  }
  for (const table of Object.values(remaining)) {
    for (const point of table.values()) requireKnown(!point.required);
  }
  // A pair can match in isolation while sharing drivers with another pair.
  const actual = judgeWires(wires);
  requireKnown(actual.length === wires.length && actual.every((item, i) =>
    item.code === wires[i].code && item.status === wires[i].status));
  const expected = totals.conflict || totals.missing ? 'conflict' : totals.review ? 'review' : 'pass';
  requireKnown(report.status === expected && Object.keys(totals).every(k => totals[k] === counts[k]));

  return [
    '请仅根据以下本地检查结果，用简短中文说明受影响的线号、两端针脚、问题原因及复核建议。保留原判定。',
    '角色或供电域未知时说明缺少的信息。未接端点单独列出，不推断缺少的连线。全部通过时写清结论边界。',
    '仅作纸面复核，禁止声称已验证实物或可安全上电。不要猜测电压、直接给出改线指令、使用工具或访问文件。',
    'J1 和 J2 分别代指左端和右端。W 开头的线号和 P 开头的针号是脱敏代号，不能按实物编号使用。',
    '总体' + labels[expected] + '。实际线 ' + totals.total + ' 条，其中通过 ' + totals.pass +
      ' 条、冲突 ' + totals.conflict + ' 条、待确认 ' + totals.review + ' 条。未接必接端点 ' + totals.missing + ' 个。',
    ...entries
  ].join('\n');
}
