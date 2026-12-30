import { buildPreview as standardPreview } from './preview.mjs';

// One extra set of instructions for all reports. It never interpolates free text.
const reviewGuide = [
  '复核时请逐线保留针脚、角色、判定与理由。只列报告明确指出的缺项，不把未提及的信息当作缺失，不推测实物故障或目标接法。',
  '供电域仅用于电源输出和电源输入的配对。信号与地不填供电域。已有同域结论限于所示电源线。角色未知时先查原图确认实际定义，不代填。',
  '建议中明确保持断电，对照主板和子板的实际版本与图纸，统一观察面，逐针核对针序、线序和信号收发方向。',
  '按总体、逐线、未接、复核建议、纸面边界简答。每条线写一行，不添加额外假设。'
];

export function buildPreview(report, mode = 'standard') {
  if (mode !== 'standard' && mode !== 'guided') throw new Error('不支持的解读提示模式。');
  const text = standardPreview(report);
  return mode === 'guided' ? [text, ...reviewGuide].join('\n') : text;
}
