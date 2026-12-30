// Only the selected designators leave the loader. No unselected component, path,
// or inferred role becomes part of a design. A physical pin and a net carry
// different invariants when the same board is replaced by a new revision.
import {validateFleet} from './engine.mjs';
import {inspectEnet, isIdentifier, parseEnet} from '../enet.mjs';

function problem(code, message) {
  throw Object.assign(new Error(message), {code});
}

export function extractBoard(id, name, source, refs, previous = null) {
  if (!isIdentifier(id) || !isIdentifier(name)) problem('INVALID_BOARD', '请填写板号和板名。');
  if (!Array.isArray(refs) || !refs.length || refs.length > 64 ||
      !refs.every(isIdentifier) || new Set(refs).size !== refs.length) {
    problem('INVALID_CONNECTORS', '每块板选择 1 到 64 个不重复的连接器。');
  }
  if (previous && previous.id !== id) problem('WRONG_BOARD', '不能跨板继承角色。');
  // Bound the work on dense designs. The original v1 reader validates all
  // designators, duplicates and pin identities on every selected connector.
  const size = typeof source === 'string' ? new TextEncoder().encode(source).length : source?.byteLength;
  if (!size || size > 64 * 1024 ** 2 || size * refs.length > 128 * 1024 ** 2) {
    problem('IMPORT_LIMIT', '单份网表上限 64 MiB，大小乘以选择的连接器数不得超过 128 MiB。');
  }
  const roles = new Map();
  const old = new Map();
  if (previous) {
    for (const c of previous.connectors) {
      old.set(c.ref, new Map(c.pins.map(p => [p.pin, p.required ?? true])));
      for (const p of c.pins) {
        if (!p.net) continue;
        const {role, domain, bus} = p;
        roles.set(p.net, {role, ...(domain && {domain}), ...(bus && {bus})});
      }
    }
    if (old.size !== refs.length || refs.some(ref => !old.has(ref))) {
      problem('REF_SET_CHANGED', '换版时须保留原连接器集合。换位号请重新导入。');
    }
  }
  const connectors = refs.map(ref => {
    const {pins} = parseEnet(source, ref);
    const before = old.get(ref);
    if (pins.length > 512) problem('IMPORT_LIMIT', '单个连接器最多支持 512 个引脚。');
    if (before && [...before.keys()].some(pin => !pins.some(p => p.pin === pin))) {
      problem('PIN_REMOVED', '新网表的 ' + ref + ' 有原针号消失，请重新核对线序和必接针。');
    }
    return {ref, pins:pins.map(({pin, net}) => ({
      pin, net:net || null, ...(roles.get(net) ?? {role:'unknown'}),
      required:before?.get(pin) ?? true,
    }))};
  });
  return {id, name, connectors};
}

export function availablePorts(source) {
  const data = inspectEnet(source);
  return data.components.filter(c => !c.ambiguous && c.pinCount > 0 && c.pinCount <= 512);
}

export function connectorAt(fleet, site) {
  const port = fleet.boards.find(b => b.id === site.board)?.connectors.find(c => c.ref === site.ref);
  if (!port) problem('MISSING_CONNECTOR', '找不到选定的板或连接器，请核对位号。');
  return port;
}

// Explicitly requested convenience operation. Never guess by array position.
// A missing counterpart remains a visible unconnected endpoint.
export function straightHarness(fleet, id, name, left, right) {
  const source = connectorAt(fleet, left);
  const target = new Set(connectorAt(fleet, right).pins.map(p => p.pin));
  const wires = source.pins.filter(p => target.has(p.pin))
    .map(({pin}) => ({id:pin, left:pin, right:pin}));
  if (!wires.length) problem('NO_COMMON_PIN', '两座没有同号端子，请使用手工配线。');
  return {id, name, left:{...left}, right:{...right}, wires};
}

export function swapTarget(fleet, harness, wireId, target) {
  const next = structuredClone(fleet);
  const cable = next.harnesses.find(h => h.id === harness);
  const wire = cable?.wires.find(w => w.id === wireId);
  if (!wire) problem('WIRE_NOT_FOUND', '请重新选择线号。');
  if (!connectorAt(next, cable.right).pins.some(p => p.pin === target)) {
    problem('PIN_NOT_FOUND', '目标针脚不在当前连接器中。');
  }
  const occupied = cable.wires.find(w => w.right === target);
  if (wire.locked || occupied?.locked) problem('LOCKED_CONFLICT', '有锁定的端子，请先核对锁定原因。');
  if (occupied) occupied.right = wire.right;
  wire.right = target;
  return validateFleet(next);
}

// A change to a net is made once, across all of its connector occurrences.
// Required is a property of a physical pin, so the role editor never changes it.
export function editNet(fleet, board, net, contract) {
  if (!net) problem('EMPTY_NET', '未接网端子不能指定电气角色。');
  const next = structuredClone(fleet);
  const target = next.boards.find(b => b.id === board);
  let count = 0;
  for (const c of target?.connectors ?? []) {
    for (const p of c.pins) {
      if (p.net !== net) continue;
      p.role = contract.role;
      for (const key of ['domain', 'bus']) {
        if (contract[key]) p[key] = contract[key];
        else delete p[key];
      }
      count++;
    }
  }
  if (!count) problem('NET_NOT_FOUND', '该网络已变化，请重新选择。');
  return validateFleet(next);
}
