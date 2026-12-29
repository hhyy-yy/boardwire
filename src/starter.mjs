import { isRecord, parseEnet } from './enet.mjs';
import { validateConfig } from './engine.mjs';

function board(text, ref, side) {
  const name = side === 'left' ? '左板' : '右板';
  let pins;
  try {
    ({ pins } = parseEnet(text, ref));
  } catch (error) {
    throw Object.assign(new Error(name + ' ' + error.message), {
      side, code: error.code ?? 'INVALID_ENET',
    });
  }
  const required = pins.map(p => p.pin);
  const nets = new Set(pins.map(p => p.net).filter(Boolean));
  // Own properties, including a possible network literally named "__proto__".
  const roles = Object.fromEntries(Array.from(nets, net => [net, { role: 'unknown' }]));
  return { name, ref, required, roles };
}

// Conservative by default. A matching pair of pin labels provides no evidence
// that the physical cable actually runs between them.
export function makeStarter(leftText, rightText, leftRef, rightRef, options = {}) {
  if (!isRecord(options) || Object.keys(options).some(k => k !== 'samePins') ||
      (Object.hasOwn(options, 'samePins') && typeof options.samePins !== 'boolean')) {
    throw Object.assign(new Error('创建配置只接受布尔选项 samePins。'), { code: 'INVALID_OPTION', side: 'config' });
  }
  const left = board(leftText, leftRef, 'left');
  const right = board(rightText, rightRef, 'right');
  const wires = [];
  if (Object.hasOwn(options, 'samePins') && options.samePins === true) {
    const rightPins = new Set(right.required);
    for (const pin of left.required) {
      if (rightPins.has(pin)) wires.push({ id: pin, left: pin, right: pin });
    }
  }
  return validateConfig({ schema: 1, title: '双板线束核对', left, right, wires });
}
