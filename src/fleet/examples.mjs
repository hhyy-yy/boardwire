import {extractBoard, straightHarness} from './ports.mjs';
import {validateFleet} from './engine.mjs';
import {reviseBoard} from './matrix.mjs';

export const scenarios = [
  ['change', '两块外设同时换版', '串口和 I²C 各有两线换位'],
  ['initial', '初版整机', '两条线束保持库存线序'],
  ['mixed', '只换通信板', '环境板仍用初版'],
  ['locked', '端子锁定', '通信板第 2 线被锁定'],
  ['voltage', '电压域不一致', '环境板的电源域改为 5V'],
  ['unknown', '角色待核对', '三个网络缺少角色声明'],
  ['missing', '缺少一根线', '移除环境板的时钟线'],
  ['shared', '跨线束共网', '两路电源输出接到同一输入网'],
];

const spec = {
  hub: ['主控板', ['J1','J2'], {
    '+3V3':['power-out'], GND:['ground'], HUB_TX:['tx','UART'], HUB_RX:['rx','UART'],
    HUB_RTS:['output','RTS'], HUB_CTS:['input','CTS'], I2C_SCL:['scl','I2C'], I2C_SDA:['sda','I2C'],
  }],
  radio: ['通信板', ['J3'], {
    VCC_RADIO:['power-in'], RADIO_RX:['rx','UART'], RADIO_TX:['tx','UART'],
    RADIO_CTS:['input','RTS'], RADIO_RTS:['output','CTS'], GND:['ground'],
  }],
  sensor: ['环境板', ['J4'], {
    VDD_ENV:['power-in'], ENV_SCL:['scl','I2C'], ENV_SDA:['sda','I2C'], GND:['ground'],
  }],
};

function annotatedBoard(id, source) {
  const [name, refs, roles] = spec[id];
  const board = extractBoard(id, name, source, refs);
  const seen = new Set();
  for (const c of board.connectors) for (const p of c.pins) {
    if (!Object.hasOwn(roles, p.net)) throw new Error('样例网名偏离约定，请核对 ' + id + ' ' + c.ref + '.' + p.pin);
    seen.add(p.net);
    const [role,bus] = roles[p.net];
    p.role = role;
    if (role !== 'ground') p.domain = '3V3';
    if (bus) p.bus = bus;
  }
  if (seen.size !== Object.keys(roles).length) throw new Error('样例缺少目标网络。');
  return board;
}

export function openScenario(files, id = 'change') {
  const meta = scenarios.find(x => x[0] === id);
  if (!meta) throw Object.assign(new Error('未知多板示例。'), {code:'UNKNOWN_CASE'});
  const revisions = {
    hub:'hub',
    radio:['change','mixed','locked'].includes(id) ? 'radio-b' : 'radio',
    sensor:['change','locked'].includes(id) ? 'sensor-b' : 'sensor',
  };
  const boards = Object.keys(spec).map(b => annotatedBoard(b, files[revisions[b]]));
  const fleet = {schema:2, title:meta[1], boards, harnesses:[]};
  const [hub, radio, sensor] = boards;
  const [j1, j2] = hub.connectors;
  const [j3] = radio.connectors;
  const [j4] = sensor.connectors;
  const p = (socket, n) => socket.pins.find(x => x.pin === String(n));

  // These variants change requirements or assembly only, never the raw export.
  if (id === 'voltage') p(j4,1).domain = '5V';
  if (id === 'unknown') {
    for (const item of [p(j1,2), p(j3,3), p(j4,2)]) item.role = 'unknown';
  }
  if (id === 'shared') {
    p(j1,1).role = p(j2,1).role = 'power-in';
    p(j3,1).role = p(j4,1).role = 'power-out';
  }
  const first = straightHarness(fleet, 'H1', '串口与握手', {board:'hub',ref:'J1'}, {board:'radio',ref:'J3'});
  const second = straightHarness(fleet, 'H2', '环境采集', {board:'hub',ref:'J2'}, {board:'sensor',ref:'J4'});
  if (id === 'locked') first.wires.find(w => w.id === '2').locked = true;
  if (id === 'missing') second.wires = second.wires.filter(w => w.id !== '2');
  fleet.harnesses.push(first, second);
  validateFleet(fleet);
  const alternatives = ['radio','sensor'].map((board, i) => {
    const alt = files[revisions[board] === board ? board + '-b' : board];
    return reviseBoard(fleet, board, alt).boards[i + 1];
  });
  return {fleet, alternatives, revisions};
}
