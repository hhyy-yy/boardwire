import {checkFleet, validateFleet} from './engine.mjs';
import {extractBoard} from './ports.mjs';

function stop(code, message) {
  throw Object.assign(new Error(message), {code});
}

export function reviseBoard(fleet, id, enet) {
  const original = validateFleet(fleet).boards.find(board => board.id === id);
  if (!original) stop('BAD_REVISION', '请从本次检查中选择换版的板。');
  const replacement = extractBoard(id, original.name, enet, original.connectors.map(c => c.ref), original);
  const next = structuredClone(fleet);
  next.boards[next.boards.findIndex(b => b.id === id)] = replacement;
  return validateFleet(next);
}

// Derive the candidate from its delta, not the planner's candidate object.
// This compares the same ordered inputs end to end. A mismatched, stale or
// incomplete delta never becomes a change sheet.
export function verifiedCandidate(fleet, plan) {
  validateFleet(fleet);
  const bad = () => stop('INVALID_CHANGESET', '改线记录未通过独立复算，请从当前输入重新规划。');
  if (plan?.status !== 'ready' || !Array.isArray(plan.moves) || !plan.moves.length ||
      plan.moves.length !== plan.cost) bad();
  const candidate = structuredClone(fleet);
  const used = new Set();
  for (const change of plan.moves) {
    const cable = candidate.harnesses.find(h => h.id === change?.harness);
    const wire = cable?.wires.find(w => w.id === change.id);
    if (!wire || wire.locked || used.has(wire) || wire.right !== change.from || change.from === change.to) bad();
    used.add(wire);
    wire.right = change.to;
  }
  for (const [index, h] of fleet.harnesses.entries()) {
    const original = new Set(h.wires.map(w => w.right));
    if (candidate.harnesses[index].wires.some(w => !original.has(w.right))) bad();
  }
  const after = checkFleet(candidate);
  if (after.status !== 'pass' || JSON.stringify(candidate) !== JSON.stringify(plan.candidate)) bad();
  return candidate;
}

function tally(fleet) {
  const {status, summary, wires, missing} = checkFleet(fleet);
  const issues = wires.filter(w => w.status !== 'pass').map(({harness, id, code}) => ({harness, id, code}));
  return {status, summary, issues, missing:missing.map(({board, ref, pin}) => ({board, ref, pin}))};
}

// Substitutions are boards, never alternate wiring or gain-of-information
// from another version. Every cell reruns the complete interconnect graph.
export function versionMatrix(fleet, plan, alternatives = []) {
  validateFleet(fleet);
  const candidate = plan?.status === 'ready' ? verifiedCandidate(fleet, plan) : null;
  if (!Array.isArray(alternatives) || alternatives.length > 4 ||
      new Set(alternatives.map(b => b.id)).size !== alternatives.length) {
    stop('BAD_REVISION', '每块板只可提供一个对照版，最多四块板同时对照。');
  }
  const slot = alternatives.map(b => fleet.boards.findIndex(t => t.id === b.id));
  if (slot.includes(-1)) stop('BAD_REVISION', '对照版的板号与当前设计不符。');
  const rows = [];
  for (let mask = 0; mask < 2 ** slot.length; mask++) {
    const boards = [...fleet.boards];
    const replaced = [];
    for (const [i, index] of slot.entries()) {
      if (!(mask & (1 << i))) continue;
      boards[index] = alternatives[i];
      replaced.push(alternatives[i].id);
    }
    const before = tally({...fleet, boards});
    const after = candidate ? tally({...candidate, boards}) : null;
    rows.push({replaced, before, after, regression:before.status === 'pass' && !!after && after.status !== 'pass'});
  }
  return rows;
}

export function pinDelta(a, b) {
  if (a.id !== b.id) stop('BAD_REVISION', '对照版的板号不同。');
  const events = [];
  for (const c of b.connectors) {
    const old = a.connectors.find(o => o.ref === c.ref);
    for (const p of c.pins) {
      const before = old?.pins.find(q => q.pin === p.pin);
      if (!before || before.net !== p.net) {
        events.push({board:b.id, ref:c.ref, pin:p.pin, before:before?.net ?? null, after:p.net});
      }
    }
  }
  return events;
}
