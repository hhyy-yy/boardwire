// Check one wiring order against an independent intersection of the complete
// feasible sets. The current and alternate boards can be mixed in either order.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { planAcross } from '../src/fleet/planner.mjs';
import { versionMatrix } from '../src/fleet/matrix.mjs';
import { acceptable, fixture, optimum, permutations, verifyPlan } from './verify-fleet-oracle.mjs';

// Left current, left alternate, right current, right alternate, then the
// expected current and common costs for straight wiring with no locks.
const cases = [
  ['共网改版需多改两针', 'AAAC', 'ABBC', 'XZTY', 'YXTY', 2, 4],
  ['整套新旧都通过但混装失败', 'ABCG', 'ACBG', 'XYTG', 'XTYG', 0, null],
  ['单侧收发换位', 'PACG', 'PACG', 'VXBG', 'VBXG', 0, null],
  ['对照版角色未知', 'PACG', 'PACG', 'VXBG', 'VUBG', 0, null],
  ['对照版针脚无网', 'PACG', 'PACG', 'VXBG', 'VNBG', 0, null],
  ['对照版电压不同', 'PACG', 'PACG', 'VXBG', 'WXBG', 0, null],
  ['两路供电和共地', 'PHGG', 'PHGG', 'WVGG', 'WVGG', 2, 2],
  ['当前版共网无解', 'AAAB', 'AABB', 'XXYY', 'YYXX', null, null],
  ['两版收端分组不兼容', 'ABBA', 'AAAA', 'YXXY', 'ZZXX', 0, null],
  ['并线供电与串口改名', 'PPAC', 'PPAC', 'VVXB', 'VVXT', 0, 0],
  ['共同最优需多改一针', 'ABBC', 'BAAC', 'YXTZ', 'XXTZ', 2, 3],
  ['两侧各有解但无交集', 'ABBC', 'ABBC', 'YXTY', 'ZZTY', 4, null],
];

export function verifyAcrossOracle() {
  const totals = { fixtures: cases.length, checks: 0, ready: 0, unchanged: 0, blocked: 0, ties: 0 };
  const straight = [0, 1, 2, 3];
  const orders = [...permutations(straight)];
  for (const [title, a, a2, b, b2, singleCost, commonCost] of cases) {
    const pairs = [[a, b], [a2, b], [a, b2], [a2, b2]];
    const single = orders.filter(order => acceptable(a, b, order));
    const common = orders.filter(order => pairs.every(([x, y]) => acceptable(x, y, order)));
    assert.equal(optimum(single, straight, 0).cost, singleCost, title);
    assert.equal(optimum(common, straight, 0).cost, commonCost, title);

    // Vary both input orders. Match boards by ID and pins by label, never by offset.
    const alternatives = fixture(title, a2, b2, straight, 0).boards;
    alternatives[1].connectors[0].pins.reverse();
    alternatives.reverse();
    const backup = structuredClone(alternatives);
    for (const start of orders) {
      for (let mask = 0; mask < 16; mask++) {
        try {
          const initial = fixture(title, a, b, start, mask);
          const expected = optimum(common, start, mask);
          const plan = verifyPlan(initial, expected, input => planAcross(input, alternatives));
          assert.deepEqual(alternatives, backup, '不得修改对照版');
          assert.equal(plan.versions, 4);
          assert.equal(plan.checked % 4, 0);
          if (plan.status === 'ready') {
            const matrix = versionMatrix(initial, plan, alternatives);
            assert.equal(matrix.length, 4);
            assert.ok(matrix.every(row => row.after.status === 'pass'), '候选应在四个版次组合中均通过');
          }
          totals.checks++;
          totals[plan.status]++;
          if (plan.ambiguous) totals.ties++;
        } catch (cause) {
          throw new Error(title + '，右端顺序（从 1 起）' + start.map(i => i + 1).join(',') +
            '，锁定位掩码 ' + mask.toString(2).padStart(4, '0') + '（最低位为首线）', { cause });
        }
      }
    }
  }
  assert.equal(totals.checks, 4608);
  return totals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const t = verifyAcrossOracle();
  console.log('跨版统一线序独立核验通过。' + t.fixtures + ' 组四针场景 × 24 种线序 × 16 种锁定，共 ' +
    t.checks + ' 次对照。');
  console.log('无需改动 ' + t.unchanged + '，可重排 ' + t.ready + '（其中同分 ' + t.ties +
    '），无通用候选 ' + t.blocked + '。');
  console.log('每组取两板新旧版本四种搭配的可行线序交集，再按改动右端数求最小值。');
}
