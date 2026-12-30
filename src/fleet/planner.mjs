import { checkFleet, judgePair, validateFleet } from './engine.mjs';

// Bounded exact search. A limit is never a proof of infeasibility or uniqueness.
const LIMIT = Symbol('planner limit');
const MAX_MATCHES = 1024;
const MAX_COLUMNS = 32_000_000;
const MAX_CHECKS = 256;
const MAX_CHECKED_WIRES = 65_536;

function blocked(code, reason, checked = 0) {
  return { status: 'blocked', code, reason, moves: [], cost: null, ambiguous: false, candidate: null, checked };
}

function prerequisites(report) {
  if (report.summary.missing) {
    const p = report.missing[0];
    return blocked('MISSING_REQUIRED', '板「' + p.board + '」' + p.ref + '.' + p.pin +
      ' 等必接端点未接。只重排已用右端无法补线，请先核对完整线束。');
  }
  for (const wire of report.wires) {
    const label = '线束「' + wire.harness + '」线「' + wire.id + '」';
    for (const pin of [wire.left, wire.right]) {
      if (!pin.net) return blocked('NO_NET', label + '用到未接网的针脚，请先核对原理图。');
      if (pin.role === 'unknown') return blocked('ROLE_UNKNOWN', label + '的端点角色未知，请先确认角色。');
      if (pin.role !== 'ground' && !pin.domain) {
        return blocked('DOMAIN_UNKNOWN', label + '的端点缺少电压域，请先核对并补充。');
      }
    }
    if (wire.locked) {
      const verdict = judgePair(wire.left, wire.right);
      if (verdict.code === 'BUS_UNKNOWN') return blocked('BUS_UNKNOWN', label + '已锁定且只有一端声明功能组。');
      if (verdict.status !== 'pass') {
        return blocked('LOCKED_CONFLICT', label + '已锁定且当前两端不匹配。保留该锁时无法通过。');
      }
    }
  }
  return null;
}

// Hungarian shortest augmenting paths. Column j is the right pin originally
// owned by row j, so each non-diagonal edge costs exactly one changed wire.
// Forbidden edges never enter the slack calculation. Equal slacks keep input order.
function match(allowed, budget) {
  if (++budget.matches > MAX_MATCHES) throw LIMIT;
  const n = allowed.length;
  const owner = new Int32Array(n + 1), previous = new Int32Array(n + 1);
  const u = new Int32Array(n + 1), v = new Int32Array(n + 1);
  for (let row = 1; row <= n; row++) {
    owner[0] = row;
    let j = 0;
    const seen = new Uint8Array(n + 1);
    const slack = new Float64Array(n + 1).fill(Infinity);
    do {
      budget.columns += n;
      if (budget.columns > MAX_COLUMNS) throw LIMIT;
      seen[j] = 1;
      const i = owner[j];
      let delta = Infinity, next = 0;
      for (let k = 1; k <= n; k++) {
        if (seen[k]) continue;
        if (allowed[i - 1][k - 1]) {
          const reduced = (i === k ? 0 : 1) - u[i] - v[k];
          if (reduced < slack[k]) {
            slack[k] = reduced;
            previous[k] = j;
          }
        }
        if (slack[k] < delta) {
          delta = slack[k];
          next = k;
        }
      }
      if (delta === Infinity) return null;
      for (let k = 0; k <= n; k++) {
        if (seen[k]) {
          u[owner[k]] += delta;
          v[k] -= delta;
        } else slack[k] -= delta;
      }
      j = next;
    } while (owner[j]);
    do {
      const k = previous[j];
      owner[j] = owner[k];
      j = k;
    } while (j);
  }
  const to = new Int32Array(n);
  let cost = 0;
  for (let j = 1; j <= n; j++) {
    to[owner[j] - 1] = j - 1;
    if (owner[j] !== j) cost++;
  }
  return { allowed, to, cost };
}

// Each child differs at the first specified row where it departs from this
// assignment. Its predecessors are fixed. These disjoint subproblems share
// every unaffected harness and all unmodified matrix rows.
function* branches(node, rows, budget) {
  const prefix = node.parts.slice();
  for (const [h, i] of rows) {
    const part = prefix[h], j = part.to[i];
    const options = part.allowed[i];
    if (!options.some((ok, k) => ok && k !== j)) continue;
    const allowed = part.allowed.slice();
    allowed[i] = options.slice();
    allowed[i][j] = 0;
    const alternate = match(allowed, budget);
    if (!alternate) continue;
    const parts = prefix.slice();
    parts[h] = alternate;
    yield { parts, cost: node.cost - part.cost + alternate.cost };
    const fixed = part.allowed.slice();
    fixed[i] = new Uint8Array(options.length);
    fixed[i][j] = 1;
    prefix[h] = { ...part, allowed: fixed };
  }
}

function materialize(fleet, parts) {
  // Two harnesses may reuse the same JS array as a template. Give each row
  // its own record even in that case, just as a serialized fleet would.
  const harnesses = fleet.harnesses.map(h => ({ ...h, wires: h.wires.map(w => ({ ...w })) }));
  const candidate = structuredClone({ ...fleet, harnesses });
  const moves = [], changed = [];
  for (const [h, harness] of fleet.harnesses.entries()) {
    for (const [i, wire] of harness.wires.entries()) {
      const j = parts[h].to[i];
      if (i === j) continue;
      const to = harness.wires[j].right;
      candidate.harnesses[h].wires[i].right = to;
      moves.push({ harness: harness.id, id: wire.id, from: wire.right, to });
      changed.push([h, i]);
    }
  }
  return { candidate, moves, changed };
}

function ready(best, ambiguous, checked) {
  const reason = '整机复检通过，最少需变更 ' + best.moves.length + ' 条线的右端。' +
    (ambiguous ? '存在同样少改的其他排法，只展示其中一种。' : '') +
    '仅供纸面复核，请保持断电，核对实际版本、观察面和针序。';
  return {
    status: 'ready', code: ambiguous ? 'MULTIPLE_MINIMA' : 'MINIMUM', reason,
    cost: best.moves.length, moves: best.moves, ambiguous, candidate: best.candidate, checked
  };
}

function noMatch(label, wires, free, across) {
  if (!across) return blocked('NO_MATCH', label + '的已用右端无法与左端一一匹配，请核对版本和端点定义。');
  const i = free.findIndex(row => !row.some(Boolean));
  const j = wires.findIndex((_, col) => !free.some(row => row[col]));
  const detail = i !== -1 ? '线「' + wires[i].id + '」的左针「' + wires[i].left.pin + '」没有各版都匹配的已用右针。'
    : j !== -1 ? '右针「' + wires[j].right.pin + '」没有各版都匹配的左针。'
    : '的已用端点无法在所有版次中同时一一匹配。';
  return blocked('NO_COMMON_MATCH', label + detail + '请核对各版针脚定义，必要时按版本区分线束。');
}

function search(fleet, versions, budget) {
  const total = versions[0].report.summary.total;
  const tables = versions.map(({ report, replaced }) => {
    const rows = new Map(fleet.harnesses.map(h => [h.id, new Map()]));
    for (const wire of report.wires) rows.get(wire.harness).set(wire.id, wire);
    return { rows, replaced };
  });
  const positions = new Map();
  const parts = [];
  for (const [h, harness] of fleet.harnesses.entries()) {
    positions.set(harness.id, new Map(harness.wires.map((wire, i) => [wire.id, [h, i]])));
    // At most four distinct endpoint pairs per harness. Substitutions on
    // other boards can still affect global connectivity, checked below.
    const variants = tables.filter(t => t.replaced.every(id => id === harness.left.board || id === harness.right.board))
      .map(t => harness.wires.map(w => t.rows.get(harness.id).get(w.id)));
    const wires = variants[0];
    // A crossed pair may appear to lack bus labels, yet reordering can
    // reunite two labelled pins and two intentionally unlabelled pins.
    const label = '线束「' + harness.id + '」';
    if (variants.some(v => v.filter(w => w.left.bus).length !== v.filter(w => w.right.bus).length)) {
      return blocked('BUS_UNKNOWN', label + '两端声明功能组的针数不一致，请先核对两侧标注。');
    }
    const free = wires.map((_, i) => Uint8Array.from(wires, (_, j) =>
      variants.every(v => judgePair(v[i].left, v[j].right).status === 'pass')));
    const locked = wires.some(w => w.locked);
    const allowed = locked ? free.map((row, i) => row.map((ok, j) =>
      ok && (i === j || (!wires[i].locked && !wires[j].locked)))) : free;
    const part = match(allowed, budget);
    if (!part) {
      if (locked && match(free, budget)) {
        return blocked('LOCKED_CONFLICT', label + '受锁定限制，不能完成逐线匹配。解除限制后仍需整机复核。');
      }
      return noMatch(label, wires, free, versions.length > 1);
    }
    parts.push(part);
  }

  // A branch iterator has its parent's cost as a lower bound. Expand lazily
  // so a second verified optimum can stop even a very large family of ties.
  const queue = [{ parts, cost: parts.reduce((sum, p) => sum + p.cost, 0) }];
  let best = null;
  while (queue.length) {
    let first = queue.length - 1;
    for (let k = first - 1; k >= 0; k--) if (queue[k].cost < queue[first].cost) first = k;
    const [node] = queue.splice(first, 1);
    if (best && node.cost > best.moves.length) break;
    if (node.expand) {
      const item = node.expand.next();
      if (!item.done) queue.push(node, item.value);
      continue;
    }
    const next = budget.checked + versions.length;
    if (next > MAX_CHECKS || next * total > MAX_CHECKED_WIRES) throw LIMIT;
    const trial = materialize(fleet, node.parts);
    let failed = null;
    for (const { boards, replaced } of versions) {
      const input = replaced.length ? { ...trial.candidate, boards } : trial.candidate;
      const after = checkFleet(input);
      budget.checked++;
      if (after.status !== 'pass' || after.summary.pass !== total || after.summary.review ||
          after.summary.conflict || after.summary.missing) failed ??= after;
    }
    if (!failed) {
      if (best) return ready(best, true, budget.checked);
      best = trial;
      // A different assignment retaining every changed row would cost more.
      queue.push({ cost: node.cost, expand: branches(node, trial.changed, budget) });
    } else {
      // A connected group containing multiple drivers or incompatible domains
      // stays invalid while all its edges remain. At least one must change.
      const bad = failed.wires.filter(w => w.status !== 'pass');
      if (!bad.length) return blocked('RECHECK_FAILED', '整机复核未通过，无法确认可行排法。', budget.checked);
      const movable = bad.filter(w => !w.locked).map(w => positions.get(w.harness).get(w.id));
      if (!movable.length) {
        const w = bad[0];
        return blocked('LOCKED_GROUP', '线束「' + w.harness + '」线「' + w.id +
          '」所在的异常共网组已锁定，保留锁定无法通过整机复核。', budget.checked);
      }
      queue.push({ cost: node.cost, expand: branches(node, movable, budget) });
    }
  }
  if (best) return ready(best, false, budget.checked);
  const hint = versions.length > 1 ? '请核对各版共网关系，必要时按版本区分线束。' : '';
  return blocked('NO_GLOBAL_MATCH', '保留各线束的已用右端与锁定条件时，没有能通过整机共网复核的排法。' +
    hint, budget.checked);
}

function differentPins(original, revision) {
  for (const [from, to, event] of [[original, revision, '缺少'], [revision, original, '新增']]) {
    const sockets = new Map(to.connectors.map(c => [c.ref, new Set(c.pins.map(p => p.pin))]));
    for (const { ref, pins } of from.connectors) {
      const other = sockets.get(ref);
      for (const p of pins) {
        if (!other?.has(p.pin)) {
          const kind = p.required === false ? '可选' : '必接';
          return blocked('TERMINALS_CHANGED', '板「' + original.id + '」对照版' + event + kind + '端点 ' +
            ref + '.' + p.pin + '。端子集合不同，请先核对接口或按版本区分线束。');
        }
      }
    }
  }
  return null;
}

function solve(fleet, alternatives) {
  const current = checkFleet(fleet);
  const slots = alternatives.map(a => fleet.boards.findIndex(b => b.id === a?.id));
  if (slots.includes(-1) || new Set(slots).size !== slots.length) {
    throw Object.assign(new Error('每块对照板须对应不同的当前板号。'), { code: 'BAD_REVISION' });
  }
  if (alternatives.length) {
    validateFleet({ ...fleet, boards: alternatives, harnesses: [] });
    for (const [i, board] of alternatives.entries()) {
      const problem = differentPins(fleet.boards[slots[i]], board);
      if (problem) return problem;
    }
  }
  const versions = [];
  for (let mask = 0; mask < 2 ** alternatives.length; mask++) {
    const boards = fleet.boards.slice(), replaced = [];
    for (const [i, slot] of slots.entries()) {
      if (mask & (1 << i)) {
        boards[slot] = alternatives[i];
        replaced.push(boards[slot].id);
      }
    }
    const report = mask ? checkFleet({ ...fleet, boards }) : current;
    const problem = prerequisites(report);
    if (problem) {
      if (mask) problem.reason = '换用「' + replaced.join('、') + '」对照版时，' + problem.reason;
      return problem;
    }
    versions.push({ boards, replaced, report });
  }
  if (versions.every(v => v.report.status === 'pass')) {
    return { status: 'unchanged', code: 'ALREADY_PASS', reason: '原接法已通过纸面检查，无需重排。',
      cost: 0, moves: [], ambiguous: false, candidate: null, checked: 0 };
  }
  const budget = { matches: 0, columns: 0, checked: 0 };
  try {
    return search(fleet, versions, budget);
  } catch (error) {
    if (error !== LIMIT) throw error;
    return blocked('SEARCH_LIMIT', '已达到精确搜索上限，无法确认最少改动或同分情况。此次未提供方案，不能据此判断无解。', budget.checked);
  }
}

export function planAcross(fleet, alternatives = []) {
  if (!Array.isArray(alternatives) || alternatives.length > 4) {
    throw Object.assign(new Error('对照版须为数组，最多同时对照四块板。'), { code: 'BAD_REVISION' });
  }
  const result = solve(fleet, alternatives);
  result.versions = 2 ** alternatives.length;
  if (alternatives.length && result.status !== 'blocked') {
    result.reason = result.versions + ' 个版本组合均已核对。' + result.reason;
  }
  return result;
}

export function planFleet(fleet) {
  return planAcross(fleet);
}
