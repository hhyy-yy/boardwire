// Read only the shipped entry. Parse the final literal strictly as data and
// syntax-check the inline script without executing code from an HTML file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnet, parseJsonStrict } from '../src/enet.mjs';
import { analyze } from '../src/fleet/analyze.mjs';
import { checkMeasurements, measurementTemplate } from '../src/fleet/continuity.mjs';
import { checkFleet, judgePair } from '../src/fleet/engine.mjs';
import { openScenario, scenarios } from '../src/fleet/examples.mjs';
import { verifiedCandidate } from '../src/fleet/matrix.mjs';
import { planAcross, planFleet } from '../src/fleet/planner.mjs';
import { extractBoard } from '../src/fleet/ports.mjs';
import { confirmRole, parseRoleReply, rolePrompt, suggestRoles } from '../src/fleet/roles.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const lf = text => text.replace(/\r\n?/g, '\n');
const integrity = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const filename = 'BoardWire-2.html';
const original = read(filename);
const html = lf(original);
const script = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(script, '多板工作台缺少内联脚本');
const withoutScript = html.replace(script[0], '');
const style = withoutScript.match(/<style>([\s\S]*?)<\/style>/);
assert.ok(style, '多板工作台缺少内联样式');
const shell = withoutScript.replace(style[0], '');
const start = script[1].match(/\nlib\["studio\/app\.mjs"\]\.start\((\[[^\n]*\])\);\n\}\)\(\);$/);
assert.ok(start, '无法定位多板工作台的启动数据');
const program = script[1].slice(0, start.index);
const cases = parseJsonStrict(start[1], '内置案例');
const files = Object.fromEntries(['hub', 'radio', 'radio-b', 'sensor', 'sensor-b'].map(key =>
  [key, readFileSync(new URL('evidence/fleet/eda/' + key + '.enet', root))]));

test('多板单文件可只读重建，作为普通浏览器脚本语法有效，重建不改交付文件', () => {
  const opts = { cwd: fileURLToPath(root), windowsHide: true, timeout: 30000, encoding: 'utf8' };
  execFileSync(process.execPath, ['tools/build-fleet.mjs', '--check'], opts);
  execFileSync(process.execPath, ['--check', '--input-type=commonjs'], { ...opts, input: script[1] });
  assert.ok(read(filename) === original, '--check 不应改写工作台');
  assert.ok(!start[1].includes('<'), '嵌入数据时应转义标签起始字符');
  assert.ok(style[1] === lf(read('src/studio/app.css')), '样式应与源码一致');
});

test('离线入口的 CSP 只允许这份脚本、样式和内嵌图片，不加载 CDN 或网络模块', () => {
  const policies = [...shell.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/g)];
  assert.equal(policies.length, 1);
  assert.equal(policies[0][1], "default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; connect-src 'none'; " +
    'script-src ' + integrity(script[1]) + '; style-src ' + integrity(style[1]) + '; img-src data:');
  assert.ok(html.indexOf(policies[0][0]) < html.indexOf(style[0]), 'CSP 必须先于内联资源生效');
  assert.doesNotMatch(shell, /<(?:script|style|iframe|object|embed|base)\b|\s(?:on\w+|src|srcset|action)\s*=|@@\w+@@/i);
  for (const href of shell.matchAll(/\shref\s*=\s*"([^"]+)"/gi)) assert.match(href[1], /^data:image\//i);
  assert.doesNotMatch(style[1], /@import\b|url\((?!['"]?(?:data:|#))/i);
  const dynamic = /\b(?:eval|Function|fetch|XMLHttpRequest|WebSocket|WebTransport|EventSource|sendBeacon|Worker|SharedWorker|import|importScripts)\s*\(/;
  assert.ok(!dynamic.test(program), '不能通过动态代码、外部模块或网络请求补全离线入口');
  assert.ok(!/(?:["']node:|navigator\s*\.\s*serviceWorker|\b(?:src|srcset)\s*=\s*["'](?:https?:)?\/\/)/i.test(program));
  const modules = [...program.matchAll(/^lib\["([^"]+)"\] = \(\(\) => \{/gm)].map(match => match[1]);
  assert.ok(modules.includes('studio/app.mjs') && modules.includes('fleet/engine.mjs'));
  assert.equal(new Set(modules).size, modules.length);
  for (const name of modules) {
    assert.match(name, /^(?:enet|(?:studio|fleet)\/[\w-]+)\.mjs$/);
    assert.doesNotMatch(name, /(?:^|[-/])cli\.mjs$/);
  }
});

test('工作台复用网表、判定、单版与跨版规划、角色审批及通断对照源码', () => {
  for (const fn of [parseJsonStrict, parseEnet, extractBoard, judgePair, checkFleet, analyze, planFleet,
    planAcross, verifiedCandidate, suggestRoles, rolePrompt, parseRoleReply, confirmRole, measurementTemplate, checkMeasurements]) {
    assert.ok(program.includes(lf(fn.toString())), fn.name + ' 与运行时源码不一致');
  }
});

test('五份源网表与实机导出记录的摘要、字节数和工程校验一一对应', () => {
  const { schema, reports } = parseJsonStrict(read('evidence/fleet/eda/runs.json'));
  assert.equal(schema, 1);
  assert.deepEqual(reports.map(r => r.id).sort(), Object.keys(files).sort());
  for (const { id, netlistSha256, meta } of reports) {
    assert.equal(createHash('sha256').update(files[id]).digest('hex'), netlistSha256, id);
    assert.equal(files[id].length, meta.netlistBytes, id);
    assert.equal(meta.closed, true, id);
    assert.match(meta.projectHashBefore, /^[a-f0-9]{64}$/);
    assert.equal(meta.projectHashBefore, meta.projectHashAfter, id);
  }
});

test('内置 8 个网表案例和 1 个合成案例，逐针与五份原生导出、换版配置核对', () => {
  assert.deepEqual(cases.map(entry => entry.id), ['change', 'initial', 'mixed', 'locked', 'voltage', 'unknown', 'missing', 'shared', 'common']);
  assert.deepEqual(cases[0].revisions, { hub: 'hub', radio: 'radio-b', sensor: 'sensor-b' });
  const refs = { hub: ['J1', 'J2'], radio: ['J3'], sensor: ['J4'] };
  const seen = new Set();
  for (const [index, [id, title, intro]] of scenarios.entries()) {
    const entry = cases[index];
    const {archive, ...base} = entry;
    assert.deepEqual(base, { id, title, intro, ...openScenario(files, id) });
    if (id === 'unknown') {
      assert.equal(archive.prompt, rolePrompt(entry.fleet));
      assert.equal(archive.reply, read('evidence/fleet/roles/studio/reply.txt'));
      assert.equal(parseRoleReply(entry.fleet, archive.reply).length, 3);
      assert.equal(archive.via, 'host');
    } else assert.equal(archive, undefined);
    for (const board of [...entry.fleet.boards, ...entry.alternatives]) {
      const current = entry.revisions[board.id];
      const file = entry.alternatives.includes(board)
        ? board.id + (current.endsWith('-b') ? '' : '-b') : current;
      seen.add(file);
      assert.deepEqual(board.connectors.map(c => c.ref), refs[board.id]);
      for (const connector of board.connectors) {
        const raw = parseEnet(files[file], connector.ref);
        assert.deepEqual(connector.pins.map(({ pin, net }) => ({ pin, net })), raw.pins, id + ' / ' + file + ' / ' + connector.ref);
      }
    }
  }
  assert.deepEqual([...seen].sort(), Object.keys(files).sort());
  const common = cases.at(-1);
  for (const key of ['fleet', 'alternatives']) {
    assert.deepEqual(common[key], parseJsonStrict(read('examples/fleet/common/' + key + '.json')));
  }
});

test('入口数据不携带原生网表的工程标识、元件属性表或未选网络', () => {
  assert.ok(!/"(?:projectId|components|props|pinInfoMap|altLibs|Device|Supplier Part|Manufacturer Part|Unique ID)"\s*:/.test(start[1]));
  for (const bytes of Object.values(files)) {
    const source = parseJsonStrict(bytes);
    assert.ok(source.projectId && !html.includes(source.projectId), '工作台意外包含工程标识');
    for (const component of Object.values(source.components)) {
      for (const key of ['Device', 'Symbol', 'Footprint', '3D Model']) {
        const value = component.props[key];
        if (typeof value === 'string' && value.length >= 12) assert.ok(!html.includes(value), '工作台意外包含元件库标识');
      }
    }
  }
  assert.ok(!/"(?:CPU_TX|CPU_RX|LED_ANODE|J10[1-4])"/.test(start[1]), '只应嵌入选定的连接器及其网络');
});

test('离线首屏四条错线和其余八例均能复算，锁定、共网、缺线与同分解不被掩盖', () => {
  // Each tuple fixes pass, conflict, review, missing endpoints and single-version cost.
  const expected = {
    change: [6, 4, 0, 0, 4], initial: [10, 0, 0, 0, 0], mixed: [8, 2, 0, 0, 2],
    locked: [6, 4, 0, 0, null], voltage: [8, 1, 1, 0, null], unknown: [7, 0, 3, 0, null],
    missing: [9, 0, 0, 2, null], shared: [8, 0, 2, 0, null], common: [3, 2, 1, 0, 2],
  };
  for (const { id, fleet, alternatives } of cases) {
    const { report, plan, matrix, across, universal } = analyze(fleet, alternatives);
    const { pass, conflict, review, missing } = report.summary;
    assert.deepEqual([pass, conflict, review, missing, plan.cost], expected[id], id);
    assert.equal(matrix.length, id === 'common' ? 2 : 4);
    if (id === 'change') {
      assert.deepEqual(report.wires.filter(w => w.status !== 'pass').map(w => [w.harness, w.id, w.code]), [
        ['H1', '2', 'TX_TX'], ['H1', '3', 'RX_RX'], ['H2', '2', 'I2C_LINE_MISMATCH'], ['H2', '3', 'I2C_LINE_MISMATCH'],
      ]);
      assert.equal(checkFleet(verifiedCandidate(fleet, plan)).summary.pass, 10);
    }
    if (id === 'common') {
      assert.equal(across.cost, 4);
      assert.equal(across.ambiguous, true);
      assert.deepEqual(universal.map(r => r.after.summary.pass), [6, 6]);
    } else {
      assert.equal(across.status, 'blocked', id);
    }
  }
});
