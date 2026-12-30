import {checkFleet} from './engine.mjs';
import {planFleet, planAcross} from './planner.mjs';
import {versionMatrix, verifiedCandidate} from './matrix.mjs';

export const EDITION = '2.0.0';

export function analyze(fleet, alternatives = []) {
  const report = checkFleet(fleet);
  const plan = planFleet(fleet);
  const matrix = versionMatrix(fleet, plan, alternatives);
  const across = alternatives.length ? planAcross(fleet, alternatives) : null;
  const universal = across?.status === 'ready' ? versionMatrix(fleet, across, alternatives) : null;
  if (universal?.some(row => row.after?.status !== 'pass') ||
      (across?.status === 'unchanged' && matrix.some(row => row.before.status !== 'pass'))) {
    throw Object.assign(new Error('通用线序逐组复核失败，未输出通用候选。'), {code:'ACROSS_RECHECK'});
  }
  return {report, plan, matrix, across, universal};
}

export function chosenPlan(audit, common = false) {
  if (common && !audit.across) throw Object.assign(new Error('没有可比较的版次。'), {code:'NO_REVISIONS'});
  return common ? audit.across : audit.plan;
}

export function previewPlan(fleet, audit, common = false) {
  const plan = chosenPlan(audit, common);
  if (plan.status !== 'ready') return null;
  const candidate = verifiedCandidate(fleet, plan);
  return {candidate, after:checkFleet(candidate), moves:plan.moves};
}
