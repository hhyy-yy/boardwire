import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {availablePorts, editNet, extractBoard, straightHarness, swapTarget} from '../src/fleet/ports.mjs';
import {checkFleet, validateFleet} from '../src/fleet/engine.mjs';
import {planFleet} from '../src/fleet/planner.mjs';
import {pinDelta, reviseBoard, verifiedCandidate, versionMatrix} from '../src/fleet/matrix.mjs';

const net = key => readFileSync(new URL('../examples/netlists/' + key + '.enet', import.meta.url));
const roles = new Map([['+3V3','power-out'],['VCC','power-in'],['MCU_TX','tx'],['MCU_RX','rx'],
  ['GND','ground'],['SENSOR_TX','tx'],['SENSOR_RX','rx']]);
function sample() {
  let f = {schema:2, title:'双板回归', boards:[
    extractBoard('m', '主板', net('host'), ['J1']), extractBoard('s', '子板', net('sensor-b'), ['J2']),
  ], harnesses:[]};
  f.harnesses.push(straightHarness(f, 'h', '主线', {board:'m', ref:'J1'}, {board:'s', ref:'J2'}));
  for (const b of f.boards) for (const p of b.connectors[0].pins) {
    const role = roles.get(p.net);
    f = editNet(f, b.id, p.net, {role, domain:role === 'ground' ? '' : '3V3'});
  }
  return validateFleet(f);
}

test('导入原生网表只保留选定连接器，角色默认待确认', () => {
  const source = net('host');
  assert.ok(availablePorts(source).some(c => c.ref === 'J1'));
  const {connectors} = extractBoard('m', '主板', source, ['J1']);
  assert.equal(connectors.length, 1);
  assert.ok(connectors[0].pins.every(p => p.role === 'unknown' && p.required));
  assert.throws(() => extractBoard('m','主板',source,['J1','J1']), {code:'INVALID_CONNECTORS'});
  assert.throws(() => extractBoard('m','主板',source,['J6']), {code:'REF_NOT_FOUND'});
  assert.throws(() => extractBoard('m','主板','{"version":2,"version":3}', ['J1']), {code:'DUPLICATE_KEY'});
});

test('换版角色跟随网名，必接和线序保持针号，旧输入不改动', () => {
  const f = sample();
  f.boards[1].connectors[0].pins.find(p => p.pin === '2').required = false;
  const before = JSON.stringify(f);
  const next = reviseBoard(f, 's', net('sensor-a'));
  assert.equal(checkFleet(f).summary.conflict, 2);
  assert.equal(checkFleet(next).status, 'pass');
  assert.equal(next.boards[1].connectors[0].pins.find(p => p.pin === '2').required, false);
  assert.deepEqual(pinDelta(f.boards[1], next.boards[1]).map(d => d.pin), ['2', '3']);
  assert.equal(JSON.stringify(f), before);
  assert.throws(() => reviseBoard(f, 'm', net('sensor-a')), {code:'REF_NOT_FOUND'});
  const changed = reviseBoard(f, 's', net('sensor-a').toString().replaceAll('SENSOR_TX', 'other'));
  assert.equal(checkFleet(changed).status, 'review');
});

test('实际旧版和改版分别复算，候选不能套用到旧板', () => {
  const f = sample();
  const plan = planFleet(f);
  assert.equal(plan.cost, 2);
  const old = reviseBoard(f, 's', net('sensor-a')).boards[1];
  const rows = versionMatrix(f, plan, [old]);
  assert.deepEqual(rows.map(r => [r.before.status, r.after.status, r.regression]),
    [['conflict','pass',false],['pass','conflict',true]]);
  assert.throws(() => versionMatrix(f, plan, [old, old]), {code:'BAD_REVISION'});
  assert.equal(versionMatrix(f, null)[0].after, null);
});

test('拒绝过期、锁定和被篡改的候选', () => {
  const f = sample();
  const plan = planFleet(f);
  assert.deepEqual(verifiedCandidate(f, plan), swapTarget(f,'h','2','3'));
  const locked = structuredClone(f);
  locked.harnesses[0].wires[1].locked = true;
  assert.throws(() => swapTarget(locked,'h','3','2'), {code:'LOCKED_CONFLICT'});
  assert.throws(() => verifiedCandidate(locked, plan), {code:'INVALID_CHANGESET'});
  assert.throws(() => verifiedCandidate(f, {...plan, moves:plan.moves.slice(1)}), {code:'INVALID_CHANGESET'});
  assert.throws(() => verifiedCandidate(f, {...plan, moves:Array(2).fill(plan.moves[0])}), {code:'INVALID_CHANGESET'});
  plan.candidate.boards[0].name = '伪造版本';
  assert.throws(() => verifiedCandidate(f, plan), {code:'INVALID_CHANGESET'});
});

test('不同板上的同名网独立，板内跨座同网只改一次', () => {
  const f = sample();
  const extension = {ref:'J9',pins:[{net:'GND',pin:'7',role:'ground',required:false}]};
  f.boards[0].connectors.push(extension);
  const next = editNet(f, 'm', 'GND', {role:'ground',domain:'AGND'});
  validateFleet(next);
  assert.equal(next.boards[0].connectors[1].pins[0].domain, 'AGND');
  assert.equal(next.boards[1].connectors[0].pins.find(p => p.net === 'GND').domain, undefined);
  assert.throws(() => editNet(f, 'm', null, {role:'tx'}), {code:'EMPTY_NET'});
  assert.throws(() => swapTarget(f, 'h', '6','1'), {code:'WIRE_NOT_FOUND'});
  assert.throws(() => swapTarget(f, 'h', '2','5'), {code:'PIN_NOT_FOUND'});
});

test('另一线束占用的端子不可跨束交换', () => {
  const f = sample();
  const h = f.harnesses[0];
  f.harnesses.push({...h, id:'k', wires:[h.wires.pop()]});
  validateFleet(f);
  assert.throws(() => swapTarget(f,'h','2','4'), {code:'REUSED_PIN'});
  assert.equal(f.harnesses[0].wires[1].right, '2');
});
