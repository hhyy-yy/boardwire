// A miniature Source backend. Geometry determines which pin each new wire
// reaches. A canvas capture cannot see the new labels until both barriers run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { revisePair, exportImage } from '../tools/revision-actions.mjs';
import { withReadyCopy } from '../src/eda/session.mjs';
import { locatePage, openPage, readNetlist } from '../src/eda/schematic.mjs';
import { check } from '../src/engine.mjs';

const address = { projectId: 'copy-id', schematicName: '子板图', pageName: '接口' };
const identity = { ...address, tabId: 'tab-id', pageId: 'page-id' };
const active = { tabId: identity.tabId, uuid: identity.pageId, parentProjectUuid: address.projectId };
const old = ['dff97ebc0e1a9984', '7e36c1a5bb3de2c7'];
const initial = [
  { line: [[492,444],[290,444],[290,420],[210,420]], net: 'SENSOR_RX' },
  { line: [[492,386],[290,386],[290,410],[210,410]], net: 'SENSOR_TX' },
];
const swapped = initial.map((wire, i) => ({ line: wire.line, net: initial[1 - i].net }));
const change = { ...identity, old, pair: swapped };
const writeOrder = ['remove', 'remove', 'add', 'add', 'persist'];

function source({ failAt, failure } = {}) {
  let serial = 0, busy = false, dirty = false, canvasReady = false;
  const events = [], removed = [];
  const wires = new Map(old.map((id, i) => [id, initial[i]]));
  function step(label, act) {
    return async options => {
      assert.equal(busy, false, 'Source operations must be awaited in order');
      busy = true;
      events.push(label);
      await nextTurn();
      busy = false;
      if (events.length === failAt) return failure;
      return act(options);
    };
  }
  function pins(ref, nets) {
    const pinInfoMap = {};
    for (const [i, net] of nets.entries()) pinInfoMap[i + 1] = { number: String(i + 1), net };
    return { props: { Designator: ref }, pinInfoMap };
  }
  const eda = {
    dmt_SelectControl: { getCurrentDocumentInfo: async () => active },
    dmt_Project: { getCurrentProjectInfo: async () => ({ uuid: address.projectId }) },
    sch_SourcePrimitiveWire: {
      remove: step('remove', ({ primitiveId, ...where }) => {
        assert.deepEqual(where, address);
        assert.equal(wires.delete(primitiveId), true, 'never delete a stale or unrelated wire');
        removed.push(primitiveId);
        dirty = true;
        canvasReady = false;
        return { ok: true, value: { primitiveId } };
      }),
      add: step('add', ({ line, net, ...where }) => {
        assert.deepEqual(where, address);
        const primitiveId = String(++serial).padStart(16, '0');
        wires.set(primitiveId, { line, net });
        return { ok: true, value: { primitiveId, net } };
      }),
    },
    sch_SourceDocument: {
      waitForPersistReady: step('persist', ({ projectId, timeoutMs }) => {
        assert.equal(projectId, address.projectId);
        assert.ok(timeoutMs > 0 && timeoutMs < 90000);
        assert.equal(wires.size, 2);
        dirty = false;
        return { ok: true, value: { pendingDocs: [], waitedMs: 0 } };
      }),
    },
    sch_Document: {
      waitForAllDocsConsistent: step('canvas', () => {
        assert.equal(dirty, false, 'must persist before capturing');
        canvasReady = true;
        return { ok: true, timeout: false };
      }),
    },
    sch_ManufactureData: {
      getNetlistFile: step('netlist', () => {
        assert.ok(canvasReady && !dirty);
        canvasReady = false;
        const other = ['VCC', 'SENSOR_RX', 'SENSOR_TX', 'GND'];
        const j2 = [...other];
        for (const { line, net } of wires.values()) {
          const index = initial.findIndex(wire => JSON.stringify(wire.line) === JSON.stringify(line));
          assert.notEqual(index, -1);
          j2[index + 1] = net;
        }
        return new Blob([JSON.stringify({
          version: '2.0.0', projectId: address.projectId,
          components: { a: pins('J2', j2), b: pins('J22', other) },
        })]);
      }),
    },
  };
  return { events, removed, eda, wires };
}

// No shell or actual editor. The bridge dispatches only known local functions.
function replay(mock, task) {
  const path = resolve('换版副本', '子板.eprj3');
  const item = { path, sessionId: 'ours', mode: 'OFFLINE', origin: 'cli', headless: true };
  let open = false;
  const cli = async args => {
    const arg = name => args[args.indexOf(name) + 1];
    if (args[0] === '--help') return 'JLCEDA Pro 4.1.140.test';
    if (args[0] === 'format') return {
      ok: true, summary: { error: 0 }, docs: [{ docType: 'SCH_PAGE', uuid: identity.pageId }],
    };
    if (args[0] === 'doctor') return { connected: open, versionMatch: open || null };
    if (args[0] === 'mode') return open ? item : { mode: 'HALF_OFFLINE' };
    if (args[0] === 'open') { assert.equal(open, false); open = true; return item; }
    if (args[0] === 'session' && args[1] === 'list') return open ? [item] : [];
    if (args[0] === 'invoke') {
      assert.equal(open, true);
      assert.equal(arg('--session'), item.sessionId);
      const fn = [locatePage, openPage, readNetlist, revisePair].find(f => arg('--code').includes(f.toString()));
      assert.ok(fn);
      if (fn === locatePage) return {
        ok: true, projectId: address.projectId, pageId: identity.pageId, board: '板卡',
        schematic: address.schematicName, page: address.pageName, editorVersion: '4.1.140',
      };
      if (fn === openPage) return { ok: true, tabId: identity.tabId };
      return fn(mock.eda, JSON.parse(arg('--args')));
    }
    assert.deepEqual(args, ['session', 'close', '--session', 'ours', '--destroy']);
    open = false;
    mock.events.push('close');
  };
  return withReadyCopy(path, resolve('换版副本', 'sch', '接口.esch2'), cli, () => {}, task);
}

test('换版 · 同一会话内按几何改线，落盘后核对，恢复使用新增 ID，原 J22 不变', async () => {
  const mock = source();
  const host = readFileSync(new URL('../examples/netlists/host.enet', import.meta.url));
  const config = JSON.parse(readFileSync(new URL('../examples/config/straight.json', import.meta.url)));
  const result = await replay(mock, async ctx => {
    assert.ok(Object.isFrozen(ctx));
    const states = [];
    let ids = old;
    for (const pair of [null, swapped, initial]) {
      if (pair) {
        // Spoofed identity fields must be overridden by the bound session.
        const update = await ctx.invoke(revisePair, {
          old: ids, pair, projectId: 'other', pageName: 'other', pageId: 'other', tabId: 'other',
        });
        assert.equal(update.waitedMs, 0);
        assert.equal(new Set(update.next).size, 2);
        ids = update.next;
      }
      const { text } = await ctx.capture();
      const other = JSON.parse(text).components.b.pinInfoMap;
      assert.deepEqual(Object.values(other).map(pin => pin.net), ['VCC', 'SENSOR_RX', 'SENSOR_TX', 'GND']);
      states.push(check(config, host, text));
    }
    return { meta: {}, states };
  });
  const read = ['canvas', 'netlist'];
  assert.deepEqual(mock.events, [...read, ...writeOrder, ...read, ...writeOrder, ...read, 'close']);
  assert.deepEqual(mock.removed, [...old, '0000000000000001', '0000000000000002']);
  assert.deepEqual([...mock.wires.values()], initial);
  assert.equal(result.meta.closed, true);
  assert.deepEqual(result.states.map(s => s.counts.conflict), [0, 2, 0]);
  assert.deepEqual(result.states[0], result.states[2]);
  assert.deepEqual(result.states[1].wires.map(w => w.code), ['POWER_MATCH', 'TX_TX', 'RX_RX', 'GROUND_MATCH']);
});

test('换版 · 当前页、标签、所属工程或活动工程有误，不得写入', async () => {
  for (const doc of [undefined, { ...active, uuid: 'bad' }, { ...active, tabId: 'bad' },
    { ...active, parentProjectUuid: 'bad' }, active]) {
    const mock = source();
    mock.eda.dmt_SelectControl.getCurrentDocumentInfo = () => doc;
    if (doc === active) mock.eda.dmt_Project.getCurrentProjectInfo = () => ({ uuid: 'bad' });
    assert.deepEqual(await revisePair(mock.eda, change), { error: 'CHANGED' });
    assert.deepEqual(await exportImage(mock.eda, identity), { error: 'CHANGED' });
    assert.deepEqual(mock.events, []);
  }
});

test('换版 · 先验证两根旧线和全部新线，再做首次删除', async () => {
  const mock = source();
  for (const ids of [null, [], [old[0]], [...old, 'extra'], [old[0], old[0]], [old[0], '  '], [1, old[1]]]) {
    assert.deepEqual(await revisePair(mock.eda, { ...change, old: ids }), { error: 'DEMO_REMOVE' });
  }
  for (const pair of [null, [], [swapped[0]], [...swapped, swapped[0]], [swapped[0], swapped[0]],
    [swapped[0], null], [swapped[0], { ...swapped[1], net: 'GND' }],
    [swapped[0], { ...swapped[1], line: [] }], [swapped[0], { ...swapped[1], line: 'bad' }]]) {
    assert.deepEqual(await revisePair(mock.eda, { ...change, pair }), { error: 'DEMO_ADD' });
  }
  assert.deepEqual(mock.events, []);
  assert.deepEqual([...mock.wires.keys()], old);
});

const bad = { ok: false, error: { code: 'NOT_FOUND' } };
const added = (net, primitiveId) => ({ ok: true, value: { net, primitiveId } });
for (const [reason, failAt, failure, expected] of [
  ['第一根删除失败', 1, bad, 'DEMO_REMOVE'],
  ['删除状态不是布尔值', 1, { ok: 'false' }, 'DEMO_REMOVE'],
  ['第二根删除未返回', 2, undefined, 'DEMO_REMOVE'],
  ['第一根创建失败', 3, bad, 'DEMO_ADD'],
  ['第二根创建失败', 4, bad, 'DEMO_ADD'],
  ['返回错误网络', 3, added('SENSOR_RX', 'unexpected'), 'DEMO_ADD'],
  ['创建未返回 ID', 3, added('SENSOR_TX', ''), 'DEMO_ADD'],
  ['创建返回空白 ID', 3, added('SENSOR_TX', ' '), 'DEMO_ADD'],
  ['创建返回数字 ID', 3, added('SENSOR_TX', 42), 'DEMO_ADD'],
  ['两个新 ID 相同', 4, added('SENSOR_RX', '0000000000000001'), 'DEMO_ADD'],
  ['持久化失败', 5, { ok: false, error: { code: 'PERSIST_FAILED' } }, 'DEMO_PERSIST'],
]) {
  test('换版 · ' + reason + '，立即停止且关闭副本会话', async () => {
    const mock = source({ failAt, failure });
    await assert.rejects(replay(mock, async ({ invoke, capture }) => {
      await invoke(revisePair, change);
      return capture();
    }), { code: 'EDA_' + expected });
    assert.deepEqual(mock.events, [...writeOrder.slice(0, failAt), 'close']);
  });
}

test('换版 · 文件夹项目不能接受未落盘、队列未空、失败或云端结果', async () => {
  for (const failure of [undefined, { ok: true }, { ok: true, value: {} },
    { ok: false, error: { code: 'PERSIST_TIMEOUT' } },
    { ok: 'false', value: { pendingDocs: [] } },
    { ok: true, value: { pendingDocs: [], pendingManifest: 0 } },
    { ok: true, value: { pendingDocs: ['page-id'] } },
    { ok: true, value: { pendingDocs: [], pendingManifest: true } },
    { ok: true, value: { pendingDocs: [], notApplicable: true } }]) {
    const mock = source({ failAt: 5, failure });
    assert.deepEqual(await revisePair(mock.eda, change), { error: 'DEMO_PERSIST' });
    assert.deepEqual(mock.events, writeOrder);
  }
});

test('换版 · 写入后活动文档被切走，拒绝捕获，仍清理会话', async () => {
  const mock = source();
  mock.eda.dmt_SelectControl.getCurrentDocumentInfo = () =>
    mock.events.includes('persist') ? { ...active, uuid: 'another-page' } : active;
  await assert.rejects(replay(mock, async ({ invoke, capture }) => {
    await invoke(revisePair, change);
    return capture();
  }), { code: 'EDA_CHANGED' });
  assert.deepEqual(mock.events, [...writeOrder, 'close']);
});

test('换版 · 写入时的异常不重放，清理当前会话后抛出', async () => {
  const mock = source();
  let times = 0;
  mock.eda.sch_SourcePrimitiveWire.add = () => { times++; throw new Error('Source timed out'); };
  await assert.rejects(replay(mock, ctx => ctx.invoke(revisePair, change)), /Source timed out/u);
  assert.equal(times, 1);
  assert.deepEqual(mock.events, ['remove', 'remove', 'close']);
});

test('换版 · 坐标或删除目标无效时不开始任何写入', async () => {
  const {eda, events} = source();
  for (const line of [null, [], [[0]], [[1,2]], [[0,1],[0,null]], [[0,1],[Infinity,2]]]) {
    const pair = [{...swapped[0],line},swapped[1]];
    assert.deepEqual(await revisePair(eda,{...change,pair}),{error:'DEMO_ADD'});
  }
  for (const invalid of [[old[0],old[0]], [old[1]], [1,old[0]], ['',old[0]]]) {
    assert.deepEqual(await revisePair(eda,{...change,old:invalid}),{error:'DEMO_REMOVE'});
  }
  assert.deepEqual(events,[]);
});

test('换版 · 出图处理空文件、读取失败、取消、成功与文档切换', async t => {
  const { eda } = source();
  eda.sch_ManufactureData.getPngFile = () => new Blob([]);
  assert.deepEqual(await exportImage(eda, identity), { error: 'DEMO_IMAGE' });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'FileReader', original);
    else delete globalThis.FileReader;
  });
  const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
  let event = 'onload';
  class Reader {
    readAsDataURL(blob) {
      assert.equal(blob, png);
      assert.equal(typeof this[event], 'function');
      this.result = 'data:image/png;base64,iVBORw==';
      queueMicrotask(() => this[event]());
    }
  }
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: Reader });
  eda.sch_ManufactureData.getPngFile = () => png;
  assert.deepEqual(await exportImage(eda, identity), { ok: true, data: 'iVBORw==' });
  for (event of ['onerror', 'onabort']) {
    assert.deepEqual(await exportImage(eda, identity), { error: 'DEMO_IMAGE' });
  }
  event = 'onload';
  eda.sch_ManufactureData.getPngFile = () => {
    eda.dmt_SelectControl.getCurrentDocumentInfo = () => ({ ...active, parentProjectUuid: 'other' });
    return png;
  };
  assert.deepEqual(await exportImage(eda, identity), { error: 'CHANGED' });
});
