import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import test from 'node:test';
import { exportCopy } from '../src/eda/session.mjs';
import { withInterruptGuard } from '../src/eda/interrupt.mjs';
import { locatePage, openPage, readNetlist } from '../src/eda/schematic.mjs';

const path = resolve('测试项目 1', '测试项目 1.eprj3');
const pagePath = resolve('测试项目 1', 'sch', '原理图', '接口.esch2');
const text = JSON.stringify({ version: '2.0.0', projectId: 'P', components: { c1: { props: { Designator: 'J1' } } } });

// Exercise the very functions serialized to the CLI, without opening a real
// session or evaluating a string as code on the host.
function fakeClient(changes = {}) {
  const trace = [];
  const page = { name: '接口', uuid: 'D', parentSchematicUuid: 'S' };
  const drawing = { name: '主图', uuid: 'S', parentProjectUuid: 'P', page: [page] };
  const board = { name: '主板', parentProjectUuid: 'P', schematic: drawing };
  const eda = {
    sys_Environment: { isClient: () => true, getEditorCurrentVersion: () => '4.1.140' },
    dmt_Project: {
      getReadyState: () => 'failed',
      waitForReady: () => { trace.push('project'); return true; },
      getCurrentProjectInfo: () => ({ uuid: 'P' }),
    },
    dmt_Board: { getAllBoardsInfo: () => [board] },
    dmt_Schematic: { getAllSchematicsInfo: () => [drawing], getAllSchematicPagesInfo: () => [page] },
    dmt_EditorControl: {
      openDocument: id => { assert.equal(id, 'D'); trace.push('page'); return 'T'; },
      activateDocument: id => { assert.equal(id, 'T'); trace.push('activate'); return true; },
      waitForDocumentReady: id => { assert.equal(id, 'T'); trace.push('ready'); return true; },
    },
    dmt_SelectControl: { getCurrentDocumentInfo: () => ({ uuid: 'D', tabId: 'T', parentProjectUuid: 'P' }) },
    sch_Document: { waitForAllDocsConsistent: () => { trace.push('barrier'); return { ok: true, timeout: false }; } },
    sch_ManufactureData: {
      getNetlistFile: (name, format) => {
        assert.equal(format, 'JLCEDA');
        trace.push('file');
        return new Blob([text]);
      },
    },
  };
  const existing = [
    { origin: 'user', sessionId: 'user', headless: false, path, status: 'alive' },
    { origin: 'cli', sessionId: 'old', headless: true, path, status: 'alive' },
  ];
  let current;
  const cli = async args => {
    const arg = flag => args[args.indexOf(flag) + 1];
    if (args[0] === '--help') return 'JLCEDA Pro 4.1.140.test';
    if (args[0] === 'format') {
      assert.equal(args[1], 'validate');
      assert.equal(arg('--file'), pagePath.replaceAll('\\', '/'));
      return { ok: true, summary: { error: 0, warning: 2 }, docs: [
        { docType: 'SYMBOL', uuid: 'Q' }, { docType: 'SCH_PAGE', uuid: 'D' },
      ], ...changes.validation };
    }
    if (args[0] === 'doctor') return { connected: !!current, versionMatch: current ? true : null };
    if (args[0] === 'mode') {
      return current ? { sessionId: current.sessionId, mode: current.mode } : { mode: 'HALF_OFFLINE' };
    }
    if (args[0] === 'session' && args[1] === 'list') {
      return current ? [...existing, current] : existing;
    }
    if (args[0] === 'open') {
      assert.equal(arg('--path'), path.replaceAll('\\', '/'));
      assert.equal(arg('--mode'), 'offline');
      assert.ok(args.includes('--headless'));
      current = { origin: 'cli', sessionId: 'new', path, headless: true, mode: 'OFFLINE', ...changes.session };
      if (changes.failOpen) throw new Error('open timeout');
      return current;
    }
    if (args[0] === 'invoke') {
      assert.equal(arg('--session'), 'new');
      const fn = [locatePage, openPage, readNetlist].find(f => arg('--code').includes(f.toString()));
      assert.ok(fn);
      return fn(eda, JSON.parse(arg('--args')));
    }
    assert.deepEqual(args, ['session', 'close', '--session', 'new', '--destroy']);
    trace.push('close');
    if (!changes.stuck) current = changes.afterClose;
    return { status: 'closed' };
  };
  return { cli, eda, trace };
}

test('EDA · 全离线新会话只读取当前图页，等待各阶段并检查会话回收', async () => {
  const { cli, trace } = fakeClient();
  const result = await exportCopy(path, pagePath, cli);
  assert.equal(result.text, text);
  assert.deepEqual(trace, ['project', 'page', 'activate', 'ready', 'barrier', 'file', 'close']);
  assert.equal(result.meta.board, '主板');
  assert.equal(result.meta.mode, 'OFFLINE');
  assert.equal(result.meta.closed, true);
  assert.ok(!JSON.stringify(result.meta).includes('测试项目'));
});

const failures = [
  ['工程树未就绪', 'EDA_PROJECT', eda => { eda.dmt_Project.waitForReady = () => false; }],
  ['多板', 'EDA_BOARDS', eda => { eda.dmt_Board.getAllBoardsInfo = () => [{}, {}]; }],
  ['无原理图', 'EDA_DRAWINGS', eda => { eda.dmt_Schematic.getAllSchematicsInfo = () => []; }],
  ['多图页', 'EDA_PAGES', eda => { eda.dmt_Schematic.getAllSchematicPagesInfo = () => [{}, {}]; }],
  ['图页归属异常', 'EDA_RELATION', eda => { eda.dmt_Schematic.getAllSchematicPagesInfo()[0].parentSchematicUuid = 'wrong'; }],
  ['激活失败', 'EDA_ACTIVATION', eda => { eda.dmt_EditorControl.activateDocument = () => false; }],
  ['文档未就绪', 'EDA_DOCUMENT', eda => { eda.dmt_EditorControl.waitForDocumentReady = () => false; }],
  ['激活页被换', 'EDA_CHANGED', eda => { eda.dmt_SelectControl.getCurrentDocumentInfo = () => ({ uuid: 'D', tabId: 'other' }); }],
  ['画布不可用', 'EDA_CONSISTENCY', eda => { eda.sch_Document.waitForAllDocsConsistent = () => ({ ok: false, timeout: false }); }],
  ['画布超时', 'EDA_CONSISTENCY', eda => { eda.sch_Document.waitForAllDocsConsistent = () => ({ ok: false, timeout: true }); }],
  ['无本次网表', 'EDA_EMPTY', eda => { eda.sch_ManufactureData.getNetlistFile = () => undefined; }],
  ['损坏网表', 'EDA_ENET', eda => { eda.sch_ManufactureData.getNetlistFile = () => new Blob(['oops']); }],
  ['跨工程网表', 'EDA_CHANGED', eda => { eda.sch_ManufactureData.getNetlistFile = () => new Blob([text.replace('"P"', '"other"')]); }],
];
for (const [label, code, inject] of failures) {
  test('EDA · ' + label + '时必须失败并清理副本会话', async () => {
    const { cli, eda, trace } = fakeClient();
    inject(eda);
    await assert.rejects(exportCopy(path, pagePath, cli), { code });
    assert.equal(trace.at(-1), 'close');
    assert.ok(!trace.includes('file'));
  });
}

test('EDA · 不关闭用户、旧会话、可见会话或非本次路径的会话', async () => {
  for (const session of [{ origin: 'user' }, { sessionId: 'old' }, { headless: false }, { path: path + '-other' }]) {
    const { cli, trace } = fakeClient({ session });
    await assert.rejects(exportCopy(path, pagePath, cli), { code: 'EDA_SESSION' });
    assert.deepEqual(trace, []);
  }
});

test('EDA · open 返回异常但已留下唯一的后台临时副本时仍清理', async () => {
  const { cli, trace } = fakeClient({ failOpen: true });
  await assert.rejects(exportCopy(path, pagePath, cli), /open timeout/u);
  assert.deepEqual(trace, ['close']);
});

test('EDA · 若没有进入离线模式或会话仍残留，不能交付网表', async () => {
  const { cli, trace } = fakeClient({ session: { mode: 'HALF_OFFLINE' } });
  await assert.rejects(exportCopy(path, pagePath, cli), { code: 'EDA_MODE' });
  assert.deepEqual(trace, ['close']);
  await assert.rejects(exportCopy(path, pagePath, fakeClient({ stuck: true }).cli), { code: 'EDA_CLOSE' });
});

test('EDA · 关闭后路径消失仍须核对状态，只接受 closed 或会话不再存在', async () => {
  const afterClose = { sessionId: 'new', path: null, status: 'alive', origin: 'cli', headless: true };
  await assert.rejects(exportCopy(path, pagePath, fakeClient({ afterClose }).cli), { code: 'EDA_CLOSE' });
  afterClose.status = 'closed';
  const result = await exportCopy(path, pagePath, fakeClient({ afterClose }).cli);
  assert.equal(result.meta.closed, true);
});

for (const stage of ['open', 'invoke', 'close']) {
  test('EDA · ' + stage + ' 期间中断，回收新会话且不给出旧结论', async () => {
    const host = new EventEmitter();
    const { cli, trace } = fakeClient();
    const interrupted = async args => {
      if (args[0] === stage || args[1] === stage) host.emit(stage === 'invoke' ? 'SIGTERM' : 'SIGINT');
      return cli(args);
    };
    await assert.rejects(withInterruptGuard(
      check => exportCopy(path, pagePath, interrupted, check), host,
    ), { code: 'EDA_INTERRUPTED' });
    assert.equal(trace.filter(s => s === 'close').length, 1);
    if (stage !== 'close') assert.ok(!trace.includes('file'));
    assert.deepEqual(host.eventNames(), []);
  });
}

test('EDA · 宿主已有的中断处理器保持不变', async () => {
  const host = new EventEmitter();
  const original = () => {};
  host.on('SIGINT', original);
  await withInterruptGuard(async () => {
    assert.deepEqual(host.listeners('SIGINT'), [original]);
  }, host);
  assert.deepEqual(host.listeners('SIGINT'), [original]);
  assert.deepEqual(host.eventNames(), ['SIGINT']);
});

test('EDA · 格式验证不接受有 ERROR、无图页、已删除页或多个活动源图页', async () => {
  const page = { docType: 'SCH_PAGE', uuid: 'D' };
  for (const validation of [
    { ok: false }, { summary: { error: 1 } }, { docs: [] },
    { docs: [{ ...page, deleted: true }] }, { docs: [page, page] },
  ]) {
    const { cli, trace } = fakeClient({ validation });
    await assert.rejects(exportCopy(path, pagePath, cli), { code: 'EDA_PAGE_FORMAT' });
    assert.deepEqual(trace, []);
  }
});

test('EDA · 编辑器自动补出的同名默认页无法冒充原有图页', async () => {
  const { cli, trace } = fakeClient({ validation: { docs: [{ docType: 'SCH_PAGE', uuid: 'old' }] } });
  await assert.rejects(exportCopy(path, pagePath, cli), { code: 'EDA_PAGE_MISMATCH' });
  assert.deepEqual(trace, ['project', 'close']);
});

test('EDA · 工程总线首次不可用时重新核对就绪状态，不重复启动、导出或关闭', async () => {
  const { cli, eda, trace } = fakeClient();
  let probes = 0;
  eda.dmt_Project.waitForReady = () => ++probes > 1;
  eda.dmt_Project.getReadyState = () => 'notLoaded';
  await exportCopy(path, pagePath, cli);
  assert.equal(probes, 2);
  assert.deepEqual(trace, ['page', 'activate', 'ready', 'barrier', 'file', 'close']);
});

test('EDA · 就绪接口持续返回未载入时重试有上限', async () => {
  const { cli, eda, trace } = fakeClient();
  let probes = 0;
  eda.dmt_Project.waitForReady = () => { probes++; return false; };
  eda.dmt_Project.getReadyState = () => 'loading';
  await assert.rejects(exportCopy(path, pagePath, cli), { code: 'EDA_PROJECT' });
  assert.equal(probes, 6);
  assert.deepEqual(trace, ['close']);
});

test('EDA · 仅说明文字缺少 strikeout 可带提示通过，其他缺失或截断仍阻断', async () => {
  const style = { severity: 'error', docType: 'SCH_PAGE', type: 'TEXT', code: 'SCHEMA_REQUIRED', field: 'strikeout' };
  const validation = { ok: false, summary: { error: 1 }, problems: [style] };
  const { cli } = fakeClient({ validation });
  const { meta } = await exportCopy(path, pagePath, cli);
  assert.match(meta.warnings[0], /strikeout/u);
  for (const variation of [
    { summary: { error: 2 } },
    { problems: [{ ...style, type: 'WIRE' }] },
    { problems: [{ ...style, field: 'partId' }] },
    { summary: { error: 2 }, problems: [style, { ...style, field: 'value' }] },
  ]) {
    const invalid = fakeClient({ validation: { ...validation, ...variation } });
    await assert.rejects(exportCopy(path, pagePath, invalid.cli), { code: 'EDA_PAGE_FORMAT' });
    assert.deepEqual(invalid.trace, []);
  }
});
