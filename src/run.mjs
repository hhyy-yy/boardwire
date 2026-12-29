import {randomUUID} from 'node:crypto';
import {validateConfig, check} from './engine.mjs';
import {trialSwap} from './trial.mjs';
import {readConfig, readPair, modeOf, sideLabel} from './inputs.mjs';
import {withOutput} from './output.mjs';

export const version = '1.0.0';
export const exitCodes = {pass:0, conflict:1, error:2, review:3};

const inputError = (e) => {
  const known = typeof e?.code === 'string' && /^[A-Z]+(?:_[A-Z0-9]+)+$/.test(e.code);
  return {
    code:known ? e.code : 'CHECK_FAILED',
    message:known ? e.message : '本次检查未完成，请检查文件格式、目录权限和 CLI 环境。',
    ...(Object.hasOwn(sideLabel,e?.side) ? {side:e.side} : {}),
  };
};

export async function runCheck(options, progress = () => {}) {
  const source = {mode:modeOf(options.left)};
  const base = {generator:'boardwire', schema:1, version, runId:randomUUID(), createdAt:new Date().toISOString(),
    title:'板间对线', ...(options.caseId ? {sample:options.caseId} : {}), source};
  const pending = {...base, status:'error',
    error:{code:'CHECK_INCOMPLETE',message:'本次检查尚未完成，当前没有有效判定。请等待运行完成或重新执行。'}};
  return withOutput(options,pending,async () => {
    try {
      const cfg = validateConfig(await readConfig(options.config, source));
      base.title = cfg.title;
      const {left,right} = await readPair(options,source,progress);
      const result = check(cfg,left,right);
      // A successful parse has already checked both version fields.
      source.left.version = source.right.version = '2.0.0';
      const trial = trialSwap(cfg,left,right,result);
      return {...base,...result,...(trial ? {trial} : {})};
    } catch (e) {
      return {...base,status:'error',error:inputError(e)};
    }
  });
}

export function summarize(report) {
  const lines = ['板间对线  ·  ' + (report.sample ? report.sample + '  ·  ' : '') +
    (report.source?.mode === 'live' ? '工程副本' : '离线网表') + '  ·  ' + report.runId];
  if (report.status === 'error') {
    const e=report.error;
    const place = e.side && !e.message.startsWith(sideLabel[e.side]) ? sideLabel[e.side] + '  ' : '';
    lines.push('停止检查  [' + e.code + ']  ' + place + e.message);
    return lines.join('\n');
  }
  const c=report.counts;
  lines.push(({pass:'匹配',conflict:'有冲突',review:'待确认'})[report.status] +
    '  |  实际连线 ' + c.total + '  通过 ' + c.pass + '  冲突 ' + c.conflict +
    '  待确认 ' + c.review + '  漏接端点 ' + c.missing);
  const endpoint = p => p.ref + '.' + p.pin + ' ' + (p.net || '未接网');
  for (const w of report.wires) {
    lines.push('  ' + w.id + '  ' + endpoint(w.left) + ' → ' + endpoint(w.right) + '  [' + w.code + '] ' + w.reason);
  }
  for (const p of report.missing) lines.push('  漏接  ' + sideLabel[p.side] + '  ' + endpoint(p));
  if (report.trial) lines.push('  复核候选  右端互换 ' +
    report.trial.changes.map(t => report.right.ref + '.' + t.before).join(' ↔ ') +
    ' 后纸面匹配，仅供核对。');
  return lines.join('\n');
}
