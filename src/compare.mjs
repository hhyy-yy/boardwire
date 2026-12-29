import { check } from './engine.mjs';

// Hold the harness and left board fixed. Both revisions must stand on their
// own, including the checks on required pins and groups of shared networks.
export function compareRight(config, leftText, beforeText, currentText) {
  function evaluate(rightText, phase) {
    try {
      return check(config, leftText, rightText);
    } catch (error) {
      error.phase = phase;
      throw error;
    }
  }

  const before = evaluate(beforeText, 'before');
  const current = evaluate(currentText, 'current');
  const previousLines = new Map(before.wires.map(wire => [wire.id, wire]));
  const lines = current.wires.map(wire => {
    const old = previousLines.get(wire.id);
    return {
      id: wire.id, before: old, current: wire,
      netChanged: old.right.net !== wire.right.net,
      verdictChanged: old.status !== wire.status || old.code !== wire.code,
    };
  });

  // Unwired pins have no wire ID. Match by physical pin number and retain
  // the old board's ordering for pins no longer present on the current board.
  const remaining = new Map(before.right.pins.map(p => [p.pin, p]));
  const pins = current.right.pins.map(p => {
    const old = remaining.get(p.pin) ?? null;
    remaining.delete(p.pin);
    return { pin: p.pin, before: old, current: p, changed: old === null || old.net !== p.net };
  });
  for (const [pin, old] of remaining) {
    pins.push({ pin, before: old, current: null, changed: true });
  }

  return { before, current, lines, pins };
}
