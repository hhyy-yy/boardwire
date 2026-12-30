import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {measurementTemplate} from '../src/fleet/continuity.mjs';
import {openScenario} from '../src/fleet/examples.mjs';
import {sheet} from '../src/fleet/sheet.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const example = name => JSON.parse(read('examples/fleet/common/' + name + '.json'));
const files = Object.fromEntries(['hub','radio','radio-b','sensor','sensor-b'].map(id =>
  [id,read('evidence/fleet/eda/' + id + '.enet')]));
const reference = '1a2b3c4d5e6f7890';
const drawings = html => [...html.matchAll(/<figure><figcaption>(.*?)<\/figcaption>(<svg .*?<\/svg>)<\/figure>/gs)]
  .map(([,caption,svg]) => ({caption,svg}));
const render = (id,opts = {}) => {
  const {fleet,alternatives,revisions} = openScenario(files,id);
  return sheet(fleet,alternatives,{reference,revisions,...opts});
};

test('同一编号下，当前版和跨版通用单逐图注明各自的用途、阶段和变更数', () => {
  for (const common of [false,true]) {
    const html = sheet(example('fleet'),example('alternatives'),{common,reference});
    const scope = common ? '跨版通用' : '当前版';
    const cost = common ? 4 : 2;
    const figures = drawings(html);
    assert.equal(figures.length,2);
    assert.ok(html.includes(scope + '改线复核单'));
    assert.ok(html.includes('声明变更和模拟条件仅供纸面复核'));
    assert.ok(html.includes('纸面匹配不能作为上电许可'));
    assert.equal(html.includes('不能混用'), !common);
    assert.equal(html.includes('存在同成本方案'),common);
    for (const [i,{caption,svg}] of figures.entries()) {
      assert.ok(caption.includes('核对编号　' + reference));
      assert.ok(caption.includes(i ? '改后线序 · ' + scope + '候选' : '当前线序 · ' + scope + '复核单'));
      assert.ok(caption.includes('本图改 ' + i * cost + ' 针'));
      assert.ok(caption.includes((i ? '全单改 ' : '全单候选改 ') + cost + ' 针'));
      assert.ok(caption.includes('A / J3 → B [当前版] / J8'));
      assert.ok(caption.includes('仅示当前版网名'));
      assert.equal((svg.match(/改动 · /g) || []).length, i * cost);
    }
  }
});

test('两条线束都保留所示版次，改后未动的线束仍标作候选并显示本图零改动', () => {
  for (const id of ['change','mixed']) {
    const html = render(id);
    const figures = drawings(html);
    assert.equal(figures.length,4);
    const both = id === 'change';
    const total = both ? 4 : 2;
    const radio = 'hub / J1 → radio [B] / J3', sensor = 'hub / J2 → sensor [' + (both ? 'B' : 'A') + '] / J4';
    for (const [i,{caption}] of figures.entries()) {
      assert.ok(caption.includes(i % 2 ? sensor : radio));
      assert.ok(caption.includes(reference));
      assert.ok(caption.includes(i < 2 ? '当前线序' : '改后线序 · 当前版候选 · 不能混用'));
      assert.ok(caption.includes('本图改 ' + (i < 2 || i === 3 && !both ? 0 : 2) + ' 针'));
      assert.ok(caption.includes((i < 2 ? '全单候选改 ' : '全单改 ') + total + ' 针'));
    }
    for (const a of ['A','B']) for (const b of ['A','B']) {
      assert.ok(html.includes('通信板 [radio] ' + a + ' · 环境板 [sensor] ' + b));
    }
    assert.ok(html.includes('原本匹配，改后失配'));
  }
});

test('漏接、锁定或跨版阻断不产生候选图，图上也不会把已接线全部匹配误当作整机通过', () => {
  for (const html of [render('missing'), render('locked'), render('change',{common:true})]) {
    assert.ok(html.includes('未签发改线候选'));
    assert.doesNotMatch(html,/端子变更表|改后接线图|改后线序/);
    const figures = drawings(html);
    assert.equal(figures.length,2);
    for (const {caption} of figures) assert.ok(caption.includes('本图改 0 针 · 无候选'));
  }
  const [first,second] = drawings(render('missing'));
  assert.ok(first.caption.includes('全组漏接 2 个端点'));
  assert.ok(second.caption.includes('hub/J2.2、sensor/J4.2'));
  const unchanged = drawings(render('initial'));
  assert.ok(unchanged.every(f => f.caption.includes('无需变更')));
});

test('通断记录独立于纸面判定，首页、逐针明细及候选图均提示当前线序的异常', () => {
  const f = example('fleet');
  const csv = measurementTemplate(f).trimEnd().split('\r\n')
    .map((s,i) => i === 1 ? s + '断路' : s).join('\r\n');
  const html = sheet(f,example('alternatives'),{common:true,reference,csv});
  const [front,details] = html.split('<section class="schematic">');
  assert.ok(front.includes('1 条冲突，5 条待确认'));
  assert.ok(front.includes('记录不适用于改线后的候选'));
  assert.ok(!front.includes('断路'));
  assert.ok(details.includes('通断记录 · 仅当前线序'));
  assert.ok(details.includes(reference));
  assert.match(details,/A \/ J3\.1.*B \/ J8\.1.*断路.*记录为断路/);
  const [before,after] = drawings(html);
  assert.ok(before.caption.includes('当前通断记录有 1 条冲突、5 条待确认'));
  assert.ok(after.caption.includes('改后须另测'));
});

test('长线束分图保留各段编号、针号、变更数和完整图题，A4 分页不拆图', () => {
  const f = example('fleet');
  const pins = Array.from({length:21},(_,i) => String(i+1));
  f.harnesses[0].wires = pins.map(id => ({id,left:id,right:id}));
  for (const [j,b] of f.boards.entries()) {
    b.connectors[0].pins = pins.map((pin,i) => ({pin,net:b.id + pin,role:j ? 'input' : 'output',
      domain:'3V3',bus:'CH' + pins[(i+j) % pins.length]}));
  }
  const html = sheet(f,[],{reference});
  assert.match(html,/@page\{size:A4/);
  assert.match(html,/figure[^{]*\{break-inside:avoid/);
  assert.ok(html.includes('counter(page)') && html.includes('counter(pages)'));
  const figures = drawings(html);
  assert.equal(figures.length,6);
  for (const [i,{caption,svg}] of figures.entries()) {
    const k = i % 3, n = k === 2 ? 1 : 10;
    assert.ok(caption.includes(reference));
    assert.ok(caption.includes('第 ' + (k + 1) + ' / 3 图'));
    assert.ok(caption.includes('本图改 ' + (i < 3 ? 0 : n) + ' 针'));
    assert.ok(caption.includes(i < 3 ? '全单候选改 21 针' : '全单改 21 针'));
    assert.equal((svg.match(/改动 · /g) || []).length, i < 3 ? 0 : n);
    for (const pin of pins.slice(k*10,k*10+n)) {
      const right = i < 3 ? pin : String(Number(pin) === 1 ? 21 : Number(pin) - 1);
      assert.ok(svg.includes('线 ' + pin + ' · J3.' + pin + ' / J8.' + right + ' ·'));
    }
  }
});

test('未提供编号时图题有明确标记，自定义编号和名称只能作为转义文本显示', () => {
  const f = example('fleet');
  assert.ok(drawings(sheet(f)).every(({caption}) => caption.includes('核对编号　未提供')));
  const payload = 'bad"</style><script>bad</script>';
  f.harnesses[0].name = payload;
  const html = sheet(f,[],{reference:payload});
  assert.doesNotMatch(html,/<script|<iframe|<img/i);
  assert.doesNotMatch(html.split('<style>')[1].split('</style>')[0],/bad/);
  for (const {caption} of drawings(html)) assert.ok(caption.includes('bad&quot;&lt;/style&gt;'));
});
