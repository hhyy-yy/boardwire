import { check } from './engine.mjs';

// Only compare JSON-shaped fields produced by check. Object key order does
// not matter, but array order, extra properties and primitive types do.
function sameEvidence(actual, supplied) {
  if (Object.is(actual, supplied)) return true;
  if (!actual || !supplied || typeof actual !== 'object' || typeof supplied !== 'object') return false;
  if (Object.getPrototypeOf(actual) !== Object.getPrototypeOf(supplied)) return false;
  const keys = Reflect.ownKeys(actual);
  return keys.length === Reflect.ownKeys(supplied).length &&
    keys.every(k => Object.hasOwn(supplied, k) && sameEvidence(actual[k], supplied[k]));
}

// A candidate is supplementary evidence. Never turn the original conflict
// into a pass, edit the supplied configuration, or infer any missing wires.
export function trialSwap(config, leftText, rightText, report) {
  const counts = report?.counts;
  if (report?.status !== 'conflict' || counts?.conflict !== 2 || counts.missing !== 0 || counts.review !== 0) {
    return null;
  }

  // Recreate the baseline from the exact inputs. Metadata added by the CLI
  // may differ, but a stale or hand-edited finding cannot justify a swap.
  const current = check(config, leftText, rightText);
  if (!Object.entries(current).every(([key, value]) => Object.hasOwn(report, key) && sameEvidence(value, report[key]))) return null;
  const [a, b] = current.wires.filter(w => w.status === 'conflict');
  const changes = [
    { id: a.id, left: a.left.pin, before: a.right.pin, after: b.right.pin },
    { id: b.id, left: b.left.pin, before: b.right.pin, after: a.right.pin },
  ];
  const wires = config.wires.map(wire => {
    const change = changes.find(candidate => candidate.id === wire.id);
    return change ? { ...wire, right: change.after } : wire;
  });

  // Re-run all wires, both netlists and all required pins in the same engine.
  const after = check({ ...config, wires }, leftText, rightText);
  if (after.status !== 'pass' || after.counts.pass !== wires.length) return null;
  return {
    ids: [a.id, b.id], changes, counts: after.counts, wires: after.wires,
    message: '仅在本次两份网表和已声明的角色下试算，交换这两条线的右端针号后，' +
      after.counts.pass + ' 条线全部通过。此候选仅供纸面复核，未改动工程和线束，不能据此判断实物可上电。',
  };
}
