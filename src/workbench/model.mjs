import { check } from '../engine.mjs';

function editError(code, message, side = 'config') {
  throw Object.assign(new Error(message), { code, side });
}

function freshId(pin, used) {
  let id = pin;
  for (let suffix = 2; used.has(id); suffix++) id = pin + '-' + suffix;
  used.add(id);
  return id;
}

// One controller owns one immutable pair of netlists. To select other
// connectors or load a different revision, construct a new controller.
export function createModel(leftText, rightText, config) {
  let committed = structuredClone(config);
  let result = check(committed, leftText, rightText);
  const pins = {};
  const nets = {};
  for (const side of ['left', 'right']) {
    pins[side] = new Set(result[side].pins.map(p => p.pin));
    nets[side] = new Set(result[side].pins.map(p => p.net).filter(Boolean));
  }

  function requireSide(side) {
    if (side !== 'left' && side !== 'right') editError('INVALID_SIDE', '请选择左板或右板。');
  }

  function requirePin(side, pin) {
    requireSide(side);
    if (!pins[side].has(pin)) {
      editError('PIN_NOT_FOUND', committed[side].name + ' 的连接器中没有这个针号。', side);
    }
  }

  function edit(change) {
    const draft = structuredClone(committed);
    change(draft);
    // Commit only after complete revalidation. An empty drawing is a valid
    // editing state, but it must never display a previous check's conclusion.
    let report;
    try {
      report = check(draft, leftText, rightText);
    } catch (error) {
      if (error?.code !== 'EMPTY_CHECK') throw error;
      const { code, message, side } = error;
      report = { status: 'error', title: draft.title, error: { code, message, side } };
    }
    committed = draft;
    result = report;
  }

  function setRole(side, net, role, domain) {
    requireSide(side);
    if (!nets[side].has(net)) {
      editError('NET_NOT_FOUND', committed[side].name + ' 的连接器中没有这个网络。', side);
    }
    edit(draft => {
      const entry = { role };
      if (domain !== undefined && domain !== null && domain !== '') entry.domain = domain;
      // Computed properties also handle a network named "__proto__".
      draft[side].roles = { ...draft[side].roles, [net]: entry };
    });
  }

  function setRequired(side, pin, required) {
    requirePin(side, pin);
    if (typeof required !== 'boolean') editError('INVALID_REQUIRED', '必接标记必须是布尔值。', side);
    edit(draft => {
      const list = new Set(draft[side].required);
      if (required) list.add(pin);
      else list.delete(pin);
      draft[side].required = [...list];
    });
  }

  function setName(side, name) {
    requireSide(side);
    edit(draft => { draft[side].name = name; });
  }

  function connect(leftPin, rightPin) {
    requirePin('left', leftPin);
    if (rightPin !== null) requirePin('right', rightPin);
    edit(draft => {
      const source = draft.wires.find(w => w.left === leftPin);
      if (rightPin === null) {
        draft.wires = draft.wires.filter(w => w.left !== leftPin);
        return;
      }
      const occupied = draft.wires.find(w => w.right === rightPin);
      if (source) {
        if (occupied) occupied.right = source.right;
        source.right = rightPin;
      } else {
        if (occupied) {
          editError('REUSED_PIN', '右端 ' + draft.right.ref + '.' + rightPin +
            ' 已由线号「' + occupied.id + '」占用，请先移除该连线。', 'right');
        }
        const id = freshId(leftPin, new Set(draft.wires.map(w => w.id)));
        draft.wires.push({ id, left: leftPin, right: rightPin });
      }
    });
  }

  function samePins() {
    edit(draft => {
      const both = [...pins.left].filter(pin => pins.right.has(pin));
      const previous = new Map(draft.wires.map(w => [w.left, w.id]));
      const used = new Set(both.filter(pin => previous.has(pin)).map(pin => previous.get(pin)));
      draft.wires = both.map(pin => ({
        id: previous.get(pin) ?? freshId(pin, used), left: pin, right: pin,
      }));
    });
  }

  function disconnectAll() {
    edit(draft => { draft.wires = []; });
  }

  function view() {
    return structuredClone({ config: committed, report: result });
  }

  return { view, setRole, setRequired, setName, connect, samePins, disconnectAll };
}
