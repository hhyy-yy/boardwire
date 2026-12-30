import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkFleet } from '../src/fleet/engine.mjs';
import { openScenario, scenarios } from '../src/fleet/examples.mjs';
import { pinDelta, verifiedCandidate, versionMatrix } from '../src/fleet/matrix.mjs';
import { planAcross, planFleet } from '../src/fleet/planner.mjs';
import { verifyAcrossOracle } from '../tools/verify-across-oracle.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const evidence = name => read('evidence/fleet/eda/' + name);

// A separately transcribed pin table. In particular J103 and J104 are NOT
// the selected external ports and do not change with J3 and J4.
const pins = {
  hub: {
    J1: ['+3V3', 'HUB_TX', 'HUB_RX', 'HUB_RTS', 'HUB_CTS', 'GND'],
    J2: ['+3V3', 'I2C_SCL', 'I2C_SDA', 'GND']
  },
  radio: { J3: ['VCC_RADIO', 'RADIO_RX', 'RADIO_TX', 'RADIO_CTS', 'RADIO_RTS', 'GND'] },
  'radio-b': { J3: ['VCC_RADIO', 'RADIO_TX', 'RADIO_RX', 'RADIO_CTS', 'RADIO_RTS', 'GND'] },
  sensor: { J4: ['VDD_ENV', 'ENV_SCL', 'ENV_SDA', 'GND'] },
  'sensor-b': { J4: ['VDD_ENV', 'ENV_SDA', 'ENV_SCL', 'GND'] }
};
const files = Object.fromEntries(Object.keys(pins).map(id => [id, evidence(id + '.enet')]));
const ports = [['H1', 'J1', 'radio', 'J3'], ['H2', 'J2', 'sensor', 'J4']];
const combinations = [[], ['radio'], ['sensor'], ['radio', 'sensor']];

test('五份归档的摘要与原生 pinInfoMap 对应，目标座每个针号和网名都与预期一致', () => {
  const { reports } = JSON.parse(evidence('runs.json'));
  for (const [design, source] of Object.entries(files)) {
    const entries = reports.filter(r => r.id === design);
    assert.equal(entries.length, 1, design);
    assert.equal(createHash('sha256').update(source).digest('hex'), entries[0].netlistSha256, design);
    const { components, version } = JSON.parse(source);
    assert.equal(version, '2.0.0');
    for (const [ref, nets] of Object.entries(pins[design])) {
      const parts = Object.values(components).filter(c => c.props.Designator === ref);
      assert.equal(parts.length, 1, design + ' / ' + ref);
      const raw = Object.entries(parts[0].pinInfoMap).map(([key, p]) => [key, p.number, p.net]);
      assert.deepEqual(raw, nets.map((net, i) => [String(i + 1), String(i + 1), net]));
    }
  }
});

function revisions(letters) {
  return { hub: 'hub', radio: letters[0] === 'A' ? 'radio' : 'radio-b',
    sensor: letters[1] === 'A' ? 'sensor' : 'sensor-b' };
}

function checkEndpoints(report, id, designs, crossed = []) {
  const wanted = [], missing = [];
  for (const [h, left, board, right] of ports) {
    for (const [i, net] of pins.hub[left].entries()) {
      const pin = String(i + 1);
      const j = crossed.includes(h) && (i === 1 || i === 2) ? 3 - i : i;
      const a = ['hub', left, pin, net], b = [board, right, String(j + 1), pins[designs[board]][right][j]];
      if (id === 'missing' && h === 'H2' && pin === '2') missing.push(a, b);
      else wanted.push([h, pin, a, b, id === 'locked' && h === 'H1' && pin === '2']);
    }
  }
  const point = p => [p.board, p.ref, p.pin, p.net];
  assert.deepEqual(report.wires.map(w => [w.harness, w.id, point(w.left), point(w.right), w.locked]), wanted);
  assert.deepEqual(report.missing.map(point), missing);
}

function tally({ status, summary, wires, missing }) {
  return {
    status, summary,
    issues: wires.filter(w => w.status !== 'pass').map(({ harness, id, code }) => ({ harness, id, code })),
    missing: missing.map(({ board, ref, pin }) => ({ board, ref, pin }))
  };
}

const uart = ['H1.2 TX_TX', 'H1.3 RX_RX'];
const i2c = ['H2.2 I2C_LINE_MISMATCH', 'H2.3 I2C_LINE_MISMATCH'];
// The first letter selects the radio revision, the second the sensor.
// Each row gives the initial findings and both planner decisions.
const cases = {
  change:  ['BB', 'conflict', [...uart, ...i2c], 'MINIMUM', 'NO_COMMON_MATCH', ['H1', 'H2']],
  initial: ['AA', 'pass', [], 'ALREADY_PASS', 'NO_COMMON_MATCH', []],
  mixed:   ['BA', 'conflict', uart, 'MINIMUM', 'NO_COMMON_MATCH', ['H1']],
  locked:  ['BB', 'conflict', [...uart, ...i2c], 'LOCKED_CONFLICT', 'LOCKED_CONFLICT'],
  voltage: ['AA', 'conflict', ['H1.1 SHARED_NET_CONFLICT', 'H2.1 DOMAIN_MISMATCH'], 'NO_MATCH', 'NO_COMMON_MATCH'],
  unknown: ['AA', 'review', ['H1.2 ROLE_UNKNOWN', 'H1.3 ROLE_UNKNOWN', 'H2.2 ROLE_UNKNOWN'], 'ROLE_UNKNOWN', 'ROLE_UNKNOWN'],
  missing: ['AA', 'conflict', [], 'MISSING_REQUIRED', 'MISSING_REQUIRED'],
  shared:  ['AA', 'review', ['H1.1 POWER_MULTI_SOURCE', 'H2.1 POWER_MULTI_SOURCE'], 'NO_GLOBAL_MATCH', 'NO_COMMON_MATCH']
};

test('内置八例齐全，未收录的案例标识不能意外回落到其他线序', () => {
  assert.deepEqual(scenarios.map(([id]) => id).sort(), Object.keys(cases).sort());
  assert.throws(() => openScenario(files, 'unlisted'), { code: 'UNKNOWN_CASE' });
});

for (const [id, [letters, status, issues, decision, refusal, crossed]] of Object.entries(cases)) {
  test(id + ' · 核对原线、锁定、拒绝依据及四格版次的每个实际端点', () => {
    const input = openScenario(files, id);
    const before = structuredClone(input);
    const { fleet, alternatives } = input;
    assert.deepEqual(input.revisions, revisions(letters));
    assert.deepEqual(alternatives.map(b => b.id), ['radio', 'sensor']);
    const initial = checkFleet(fleet);
    assert.equal(initial.status, status);
    assert.deepEqual(tally(initial).issues.map(w => w.harness + '.' + w.id + ' ' + w.code), issues);
    if (id === 'voltage') {
      assert.deepEqual(initial.wires[0].related, { harness: 'H2', id: '1', code: 'DOMAIN_MISMATCH' });
      assert.equal(initial.wires.find(w => w.harness === 'H2' && w.id === '1').right.domain, '5V');
    }
    const plan = planFleet(fleet), common = planAcross(fleet, alternatives);
    assert.equal(plan.code, decision);
    assert.equal(plan.cost, crossed ? 2 * crossed.length : null);
    assert.equal(plan.status, !crossed ? 'blocked' : crossed.length ? 'ready' : 'unchanged');
    assert.equal(plan.ambiguous, false);
    assert.equal(common.versions, 4);
    assert.equal(common.code, refusal);
    assert.equal(common.status, 'blocked');
    assert.equal(common.candidate, null);
    assert.deepEqual(common.moves, []);
    const candidate = crossed?.length ? verifiedCandidate(fleet, plan) : null;
    if (!candidate) {
      assert.equal(plan.candidate, null);
      assert.deepEqual(plan.moves, []);
    }
    const matrix = versionMatrix(fleet, plan, alternatives);
    assert.deepEqual(matrix.map(r => r.replaced), combinations);
    for (const row of matrix) {
      const current = revisions(letters);
      for (const key of row.replaced) current[key] = current[key] === key ? key + '-b' : key;
      const boards = fleet.boards.map(b => row.replaced.includes(b.id) ? alternatives.find(a => a.id === b.id) : b);
      const actual = checkFleet({ ...fleet, boards });
      checkEndpoints(actual, id, current);
      assert.deepEqual(row.before, tally(actual));
      if (candidate) {
        const after = checkFleet({ ...candidate, boards });
        checkEndpoints(after, id, current, crossed);
        assert.deepEqual(row.after, tally(after));
        assert.equal(row.after.status === 'pass', row.replaced.length === 0);
      } else assert.equal(row.after, null);
      assert.equal(row.regression, Boolean(candidate) && current.radio === 'radio' && current.sensor === 'sensor');
    }
    assert.deepEqual(input, before);
  });
}

test('把四格分别当作当前设计，含仅环境板换版，每格的最少改针精确对应换位网名', () => {
  const { fleet, alternatives } = openScenario(files, 'initial');
  for (const rev of alternatives) {
    const old = fleet.boards.find(b => b.id === rev.id);
    const ref = rev.id === 'radio' ? 'J3' : 'J4';
    const nets = pins[rev.id][ref];
    assert.deepEqual(pinDelta(old, rev), [1, 2].map(i => ({
      board: rev.id, ref, pin: String(i + 1), before: nets[i], after: nets[3 - i]
    })));
  }
  for (const selected of combinations) {
    const boards = fleet.boards.map(b => selected.includes(b.id) ? alternatives.find(a => a.id === b.id) : b);
    const design = { ...fleet, boards };
    const issues = tally(checkFleet(design)).issues.map(w => w.harness + '.' + w.id + ' ' + w.code);
    assert.deepEqual(issues, [
      ...(selected.includes('radio') ? uart : []), ...(selected.includes('sensor') ? i2c : [])
    ]);
    const plan = planFleet(design);
    const expected = ports.filter(([, , id]) => selected.includes(id)).flatMap(([harness]) =>
      ['2', '3'].map(id => ({ harness, id, from: id, to: id === '2' ? '3' : '2' })));
    assert.deepEqual(plan.moves, expected);
    assert.equal(plan.cost, expected.length);
    const fixed = selected.length ? verifiedCandidate(design, plan) : design;
    assert.equal(checkFleet(fixed).summary.pass, 10);
    if (selected.length) assert.throws(() => verifiedCandidate(fleet, plan), { code: 'INVALID_CHANGESET' });
  }
});

test('合成六针例题的六种方向可行排法，恰好两种在改版也通过', () => {
  const load = name => JSON.parse(read('examples/fleet/common/' + name + '.json'));
  const fleet = load('fleet'), alternatives = load('alternatives');
  const single = planFleet(fleet);
  assert.equal(single.cost, 2);
  const matrix = versionMatrix(fleet, single, alternatives);
  assert.deepEqual(matrix.map(r => r.after.status), ['pass', 'review']);
  const orders = ['1243', '1423', '2143', '2413', '4123', '4213'];
  const accepted = [];
  for (const order of orders) {
    const trial = structuredClone(fleet);
    for (const [i, pin] of [...order].entries()) trial.harnesses[0].wires[i].right = pin;
    const [first, next] = versionMatrix(trial, null, alternatives);
    assert.equal(first.before.status, 'pass');
    if (next.before.status === 'pass') accepted.push(order);
    else assert.deepEqual(next.before.issues.map(i => [i.id, i.code]), ['1', '2', '3'].map(i => [i, 'IO_MULTI_DRIVER']));
  }
  assert.deepEqual(accepted, ['2143', '2413']);
  const common = planAcross(fleet, alternatives);
  assert.equal(common.cost, 4);
  assert.equal(common.ambiguous, true);
  const candidate = verifiedCandidate(fleet, common);
  const order = candidate.harnesses[0].wires.map(w => w.right).join('');
  assert.ok(accepted.includes(order.slice(0, 4)));
  assert.equal(order.slice(4), '56');
  assert.ok(versionMatrix(fleet, common, alternatives).every(row => row.after.summary.pass === 6));
});

test('独立四针版本交集对照覆盖 12 组新旧搭配与全部锁定组合', () => {
  assert.deepEqual(verifyAcrossOracle(), {
    fixtures: 12, checks: 4608, ready: 240, unchanged: 128, blocked: 4240, ties: 16
  });
});
