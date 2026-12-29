import {fileURLToPath} from 'node:url';

export const samples = Object.freeze({
  A01:['初版同号直连', 'sensor-a', 'straight', 'pass'],
  A02:['电源与地线互换', 'sensor-a', 'power-reversed', 'conflict'],
  A03:['只改子板收发脚', 'sensor-b', 'straight', 'conflict'],
  A04:['子板恢复后复读', 'sensor-restored', 'straight', 'pass'],
  A05:['去掉第三根线', 'sensor-a', 'missing', 'conflict'],
  A06:['缺少接收端角色', 'sensor-a', 'unknown', 'review'],
  A07:['指定不存在的 J9', 'sensor-a', 'bad-ref', 'error'],
  A08:['改版子板与交叉线束', 'sensor-b', 'cross', 'pass'],
});

const example = path => fileURLToPath(new URL('../examples/' + path,import.meta.url));
function board(tag, live) {
  const name = tag === 'host' ? 'BoardWire-Host' : 'BoardWire-Sensor';
  return example(live ? 'projects/' + tag + '/' + name + '/' + name + '.eprj3' : 'netlists/' + tag + '.enet');
}

export function sampleFiles(id, live = false) {
  const [,right,config] = samples[id];
  return {left:board('host',live),right:board(right,live),config:example('config/' + config + '.json')};
}
