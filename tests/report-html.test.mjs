import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { check } from '../src/engine.mjs';
import { trialSwap } from '../src/trial.mjs';
import { assets, renderReport } from '../src/report.mjs';
import { renderPage } from '../src/report/view.mjs';

function netlist(ref, pins) {
  const pinInfoMap = Object.fromEntries(Object.entries(pins).map(([number, net]) => [number, { number, net }]));
  return JSON.stringify({ version: '2.0.0', components: { c: { props: { Designator: ref }, pinInfoMap } } });
}

function run(change = () => {}) {
  const cfg = {
    schema: 1, title: '主控板与模块',
    left: { name: '主控板', ref: 'J1', required: ['2', '10'], roles: { T: { role: 'tx' }, R: { role: 'rx' } } },
    right: { name: '模块', ref: 'J2', required: ['A', 'B'], roles: { a: { role: 'tx' }, b: { role: 'rx' } } },
    wires: [{ id: 'a', left: '10', right: 'B' }, { id: 'b', left: '2', right: 'A' }],
  };
  change(cfg);
  const left = netlist('J1', { 10: 'R', 2: 'T' });
  const right = netlist('J2', { B: 'b', A: 'a' });
  const report = check(cfg, left, right);
  return {
    ...report, trial: trialSwap(cfg, left, right, report),
    schema: 1, version: '1.0.0', runId: 'demo-42', createdAt: '2026-12-29T02:00:00.000Z',
    source: { mode: 'offline', configHash: '0'.repeat(64),
      left: { file: '主板.enet', sha256: '1'.repeat(64), version: '2.0.0' },
      right: { file: '子板.enet', sha256: '2'.repeat(64), version: '2.0.0' } },
  };
}

function embedded(html) {
  return JSON.parse(html.match(/<script type="application\/json" id="report-data">([^<]+)<\/script>/)[1]);
}

test('原判定与候选线序分离，导出保留完整输入标识和两份结果', () => {
  const report = run();
  const saved = structuredClone(report);
  const html = renderReport(report);
  assert.deepEqual(report, saved);
  assert.deepEqual(embedded(html), saved);
  assert.match(html, /<body data-status="conflict">/);
  assert.match(html, /<h1>2 条线收发方向冲突<\/h1>/);
  assert.match(html, /<details id="trial"[\s\S]*J2.B ↔ J2.A/);
  assert.match(html, /<title>线号 a · J1.10 → J2.B · 冲突<\/title>/);
  assert.match(html, /<title>线号 b · J1.2 → J2.A · 冲突<\/title>/);
  assert.match(html, /离线网表/);
  assert.match(html, /<dd>主板\.enet<\/dd>/);
  assert.match(html, /<dd>子板\.enet<\/dd>/);
  assert.match(html, /<dd>1{64}<\/dd>/);
  assert.match(html, /<dd>2{64}<\/dd>/);
  assert.equal(html, renderReport(saved));
});

test('交叉线按针号排序画到另一侧的真实位置，配置顺序和针号不同仍能找到正确端点', () => {
  const report = run((cfg) => { cfg.wires[0].right = 'A'; cfg.wires[1].right = 'B'; });
  const html = renderReport(report);
  assert.match(html, /<body data-status="pass">/);
  assert.match(html, /<h1>2 条线全部通过<\/h1>/);
  assert.match(html, /<title>线号 b · J1.2 → J2.B · 通过<\/title>[\s\S]*d="M0 1 C42 1, 58 3, 100 3"/);
  assert.match(html, /<title>线号 a · J1.10 → J2.A · 通过<\/title>[\s\S]*d="M0 3 C42 3, 58 1, 100 1"/);
  assert.doesNotMatch(html, /<details id="trial"/);
  assert.doesNotMatch(html, /<textarea id="trial-wires"/);
});

test('候选片段仅含完整 wires 字段，保留未变连线，特殊字符按字面回读', () => {
  const tricky = `A&B "4" '</textarea><b>'`;
  const cfg = {
    schema: 1, title: '交叉两条线',
    left: { name: '主控', ref: 'P1', required: [], roles: { T: { role: 'tx' }, R: { role: 'rx' }, G: { role: 'ground' } } },
    right: { name: '模块', ref: 'P2', required: [], roles: { a: { role: 'tx' }, b: { role: 'rx' }, c: { role: 'ground' } } },
    wires: [{ id: tricky, left: '1', right: 'A' }, { id: '02', left: '2', right: 'B' }, { id: '03', left: '3', right: 'C' }],
  };
  const left = netlist('P1', { 1: 'T', 2: 'R', 3: 'G' });
  const right = netlist('P2', { A: 'a', B: 'b', C: 'c' });
  const report = check(cfg, left, right);
  report.trial = trialSwap(cfg, left, right, report);
  report.source = { mode: 'offline', left: { file: 'not-in-copy.enet' } };
  const html = renderReport(report);
  const field = html.match(/<textarea id="trial-wires"[^>]*>([^<]+)<\/textarea>/)[1];
  const value = field.replaceAll('&quot;', '"').replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  const fragment = JSON.parse(`{${value}}`);
  assert.deepEqual(fragment, {
    wires: [{ id: tricky, left: '1', right: 'B' }, { id: '02', left: '2', right: 'A' }, { id: '03', left: '3', right: 'C' }],
  });
  assert.equal(check({ ...cfg, ...fragment }, left, right).status, 'pass');
  assert.equal(check(cfg, left, right).status, 'conflict');
});

test('未接端点各自单列，绝不推断连接，零连线同样能复核', () => {
  const report = run((cfg) => { cfg.wires = []; });
  const html = renderReport(report);
  assert.match(html, /<h1>4 个必接端点漏接<\/h1>/);
  assert.equal(html.match(/<tr class="missing"/g).length, 4);
  assert.doesNotMatch(html, /<title>线号|class="halo"/);
  assert.equal(html.match(/class="trace missing"/g).length, 2);
  assert.match(html, /左端 · J1.10/);
  assert.match(html, /右端 · J2.B/);
  assert.equal(embedded(html).counts.total, 0);
  const partial = renderReport(run((cfg) => {
    cfg.wires.pop();
    cfg.wires[0].right = 'A';
    cfg.left.required = ['10'];
  }));
  assert.match(partial, /1 个必接端点漏接/);
  assert.match(partial, /可选 · 未接线/);
  assert.equal(partial.match(/class="halo"/g).length, 1);
});

test('角色缺失保留待确认结论，实时来源标明版本、图页、原件校验和会话结果', () => {
  const report = run((cfg) => {
    cfg.right.roles = {};
    cfg.wires[0].right = 'A'; cfg.wires[1].right = 'B';
  });
  report.source.mode = 'live';
  report.source.right.eda = { clientVersion: '4.1.140', page: '电源与接口', closed: true,
    projectHashBefore: 'A'.repeat(64), projectHashAfter: 'A'.repeat(64),
    warnings: ['说明文字 <TEXT> 缺少 strikeout 样式'] };
  const html = renderReport(report);
  assert.match(html, /<h1>2 条线待确认<\/h1>/);
  assert.match(html, /EDA 工程副本/);
  assert.match(html, /<dd>4.1.140<\/dd>/);
  assert.match(html, /<dd>电源与接口<\/dd>/);
  assert.match(html, /<dd>已关闭<\/dd>/);
  assert.match(html, /<b>1 项导出提示<\/b>/);
  assert.match(html, /<dd>说明文字 &lt;TEXT&gt; 缺少 strikeout 样式<\/dd>/);
  assert.match(html, /<dd>导出前后校验值一致<\/dd>/);
  assert.equal(html.match(/<dd>A{64}<\/dd>/g).length, 2);
});

test('同一调用方误带旧结果时，失败页和内嵌下载数据不保留旧线束、判定和试算', () => {
  const report = { ...run(), generator: 'boardwire', sample: 'A07', status: 'error', error: { code: 'REF_NOT_FOUND', message: '未找到 J9', side: 'right' } };
  const html = renderReport(report);
  assert.match(html, /<body data-status="error">/);
  assert.match(html, /右板 · <code>REF_NOT_FOUND<\/code>/);
  assert.match(html, /未找到 J9/);
  assert.equal(html, renderPage(report, assets));
  assert.match(html, /<meta name="generator" content="BoardWire">/);
  assert.doesNotMatch(html, /<table|<details id="trial"|<svg class="routes"|TX_TX|RX_RX/);
  const data = embedded(html);
  assert.equal(data.generator, 'boardwire');
  assert.equal(data.sample, 'A07');
  assert.match(html, /<bdi>A07 · 主控板与模块<\/bdi>/);
  for (const key of ['left', 'right', 'counts', 'wires', 'trial', 'missing']) assert.ok(!(key in data));
  assert.match(renderReport({ status: 'error', error: { message: '无法读取配置' } }), /无法读取配置/);
  const pending = renderReport({ status: 'error', error: { code: 'CHECK_INCOMPLETE', message: '本次检查尚未完成' } });
  assert.match(pending, /<h1>尚无检查结论<\/h1>/);
  assert.doesNotMatch(pending, /已停止|检查失败|<table/);
});

test('名称、线号、错误和试算文本按原文保留为数据，离线页面仅允许已知脚本和样式', () => {
  const strange = `逻辑<&"'</bdi></script><i>ABC</i>「+5V」`;
  const report = run((cfg) => {
    cfg.title = cfg.left.name = cfg.wires[0].id = strange;
  });
  report.source.left.file = strange;
  report.trial.message = strange;
  report.right.pins[0].net = strange;
  for (const value of [report, { status: 'error', error: { code: strange, message: strange } }]) {
    const html = renderReport(value);
    assert.deepEqual(embedded(html), value);
    assert.ok(!html.includes('<i>ABC</i>'));
    assert.match(html, /&lt;i&gt;ABC&lt;\/i&gt;/);
    assert.doesNotMatch(html, /<(?:script|img|iframe|link|object)\s[^>]*\b(?:src|href)=|\bunsafe-inline\b|\.innerHTML\b/);
    assert.equal(html.match(/<script/g).length, 2);
    assert.match(html, /default-src 'none'/);
    for (const name of ['script', 'style']) {
      const code = html.split(`<${name}>`)[1].split(`</${name}>`)[0];
      const digest = createHash('sha256').update(code).digest('base64');
      assert.ok(html.includes(`${name}-src 'sha256-${digest}'`));
    }
  }
});
