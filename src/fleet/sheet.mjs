import {checkMeasurements} from './continuity.mjs';
import {analyze, chosenPlan, previewPlan, EDITION} from './analyze.mjs';
import {esc, tags, boardLabel, roleText, wireDrawing, trimLabel} from './drawing.mjs';

const css = `
*{box-sizing:border-box}html{background:#edf2f1;color:#153433;font:16px/1.65 system-ui,"Microsoft YaHei",sans-serif}
body{margin:24px auto;max-width:1000px}article{background:white;padding:38px 44px;border:1px solid #d5e1de}
header,footer,.split{display:flex;flex-wrap:wrap;gap:3px 10px;justify-content:space-between;align-items:baseline}
article{overflow-wrap:anywhere}header>*,footer>*,.split>*{min-width:0}
header{padding-bottom:12px;border-bottom:3px solid #173b36;font-weight:700;letter-spacing:.07em}
i{font-style:normal;color:#0a7663}h1{line-height:1.25;font-size:29px;margin:26px 0 14px}
h2{font-size:19px;margin:24px 0 8px}p{margin:7px 0}strong{font-weight:700}
h1,h2,p,code,td,th{overflow-wrap:anywhere}code,small{font:14px/1.6 Consolas,monospace;color:#45615d}
small{display:block;font-family:inherit}aside{padding:12px 16px;background:#eef8f4;border-left:4px solid #087b68;margin:13px 0}
.alert{border-color:#c84329;background:#fff2ed}.alert b,.conflict,.changed{color:#b4311d}.pass{color:#086d5c}.review{color:#835c03}
table{border-collapse:collapse;table-layout:fixed;width:100%;font-size:14px;text-align:left}
.changes th:first-child,.wire-list th:first-child{width:13%}.changes th:last-child{width:10%}
.wire-list th:last-child,.measure th:last-child{width:37%}.versions th:first-child{width:46%}
th,td{border-bottom:1px solid #d7e0de;vertical-align:top;padding:7px 8px}th{background:#edf4f2}
thead{display:table-header-group}tr,figure,aside,footer,.notes,.lead{break-inside:avoid;page-break-inside:avoid}
h2,.lead,header{break-after:avoid}
figure{margin:12px 0 20px;padding:14px;border:1px solid #d7e0de;border-radius:8px}
figcaption{margin-bottom:6px;border-bottom:1px solid #d7e0de;padding-bottom:5px}
figcaption .split+div{font-size:.94em;color:#365654}svg{display:block;width:100%;height:auto}
.stem{color:#23453f}.proposal{color:#086d5c}.stamp{font-variant-numeric:tabular-nums;letter-spacing:.02em}
footer{color:#3b5952;border-top:1px solid #53746c;margin-top:24px;padding:13px 0;font-size:14px}
.schematic{margin-top:32px}.notes{margin-top:10px}
.checks{margin-top:22px;border:1px solid #b8c9c4;padding:12px;font-size:14px}
@media screen and (max-width:670px){body{margin:0}article{padding:18px 13px}table{font-size:13px}td,th{padding:6px 3px}figure{padding:3px}}
@media print{html{background:white;font-size:10pt;line-height:1.4}body{margin:0;max-width:none}article{border:0;padding:0}
header{padding-bottom:6pt}h1{font-size:17pt;margin:10pt 0 5pt}h2{font-size:12pt;margin:9pt 0 4pt}
p{margin:4pt 0}aside{padding:5pt 8pt;margin:6pt 0}small{line-height:1.35}
table,.checks,small,footer,code{font-size:9pt}td,th{padding:3.5pt 4pt}
figure{padding:5pt 6pt;margin:7pt 0 9pt}figcaption{margin-bottom:2pt;padding-bottom:3pt}
svg{max-height:180mm}article,aside,svg{print-color-adjust:exact}
.checks{margin-top:8pt;padding:6pt 8pt}.notes{margin-top:6pt}
.schematic{break-before:page;margin-top:0}.together{break-inside:avoid}
footer{margin-top:10pt;padding:6pt 0}h1,h2,p{orphans:2;widows:2}}
`;

// Only a short, strictly allowlisted ID goes into CSS. Figures also have
// their own captions for print engines without page-margin boxes.
function pageStyle(scope, reference) {
  const ref = /^[a-zA-Z0-9_-]{1,36}$/.test(reference) ? ' · ' + reference : '';
  const font = 'font:8.5pt system-ui,"Microsoft YaHei",sans-serif;color:#45615d';
  return '@page{size:A4;margin:13mm 12mm 15mm;' +
    '@bottom-left{content:"板间对线 · ' + scope + '复核单' + ref + ' · 仅供纸面复核";' + font + '}' +
    '@bottom-right{content:counter(page) " / " counter(pages);' + font + '}}';
}

const table = (kind, columns, rows) => '<table class="' + kind + '"><thead><tr>' + columns.map(c => '<th>' + c + '</th>').join('') +
  '</tr></thead><tbody>' + rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') +
  '</tbody></table>';

export function verdictText(item) {
  if (!item) return '—';
  const s = item.summary;
  const counts = [[s.conflict,'处冲突'], [s.review,'条待确认'], [s.missing,'个漏接端点']];
  return item.status === 'pass' ? s.total + ' 条匹配' :
    counts.filter(([n]) => n > 0).map(([n,k]) => n + ' ' + k).join(' · ');
}

function revisionMark(id, updated, revisions) {
  const rev = Object.hasOwn(revisions, id) ? revisions[id] : null;
  if (rev === id || rev === id + '-b') return ((rev === id + '-b') !== updated) ? 'B' : 'A';
  return updated ? '对照版' : '当前版';
}

export function variantLabel(fleet, row, alternatives, revisions = {}) {
  if (!alternatives.length) return '当前设计';
  return alternatives.map(b => {
    const updated = row.replaced.includes(b.id);
    const mark = revisionMark(b.id, updated, revisions);
    return (updated ? b.name : fleet.boards.find(t => t.id === b.id).name) + ' [' + b.id + '] ' + mark;
  }).join(' · ');
}

function net(p) {
  return esc(p.board) + ' / ' + esc(p.ref) + '.' + esc(p.pin) + ' <b>' + esc(p.net || '未接网') +
    '</b><small>' + esc([roleText[p.role],p.domain,p.bus].filter(Boolean).join(' · ')) + '</small>';
}

function matrixBlock(fleet, alternatives, revisions, matrix, across, common) {
  if (!alternatives.length) return '';
  const grade = value => value ? '<b class="' + value.status + '">' + verdictText(value) + '</b>' : '—';
  const rows = matrix.map((r,i) => [esc(variantLabel(fleet, r, alternatives, revisions)) +
    (i === 0 ? '<small>本次设计</small>' : ''), grade(r.before), grade(r.after) +
    (r.regression ? '<small class="conflict">原本匹配，改后失配</small>' : '')]);
  const hint = across.status === 'ready' ?
    '跨版通用候选另见通用复核单，最少改 ' + across.cost + ' 针。' : '跨版共用检查　' + esc(across.reason);
  return '<h2>版次复检</h2>' + table('versions',['板卡组合','当前线序',common ? '通用候选' : '当前版候选'],rows) +
    (common ? '' : '<p>' + hint + '</p>');
}

function figures(fleet, report, changes, context) {
  const {stamp, scope, revisions, alternatives, plan, measurement, warnings} = context;
  const proposal = changes.length > 0;
  const phase = proposal ? '改后线序 · ' + scope + '候选' + (warnings.length ? ' · 不能混用' : '') :
    '当前线序 · ' + scope + '复核单';
  const total = plan.status === 'blocked' ? '无候选' : plan.status === 'unchanged' ? '无需变更' :
    (proposal ? '全单改 ' : '全单候选改 ') + plan.cost + ' 针';
  const end = ({board,ref}) => {
    const rev = alternatives.some(b => b.id === board) ? ' [' + revisionMark(board,false,revisions) + ']' : '';
    return trimLabel(board,24) + rev + ' / ' + trimLabel(ref,18);
  };
  const svg = [];
  for (const h of fleet.harnesses) {
    const slice = Math.max(1, h.wires.length);
    const changed = new Set(changes.filter(m => m.harness === h.id).map(m => m.id));
    const notes = [];
    if (report.missing.length) {
      const pins = report.missing.filter(p => [h.left,h.right].some(s => s.board === p.board && s.ref === p.ref));
      notes.push('全组漏接 ' + report.missing.length + ' 个端点' + (pins.length ?
        '，涉及本图接口 ' + trimLabel(pins.map(p => p.board + '/' + p.ref + '.' + p.pin).join('、'),60) : '') +
        '。详见漏接清单。');
    }
    if (measurement.warning) notes.push(measurement.warning + (proposal ? '改后须另测。' : ''));
    const warning = notes.length ? '<small class="conflict">' + esc(notes.join(' ')) + '</small>' : '';
    for (let offset = 0; offset < slice; offset += 10) {
      const count = h.wires.slice(offset, offset + 10).filter(w => changed.has(w.id)).length;
      svg.push('<figure><figcaption><div class="split"><b class="' + (proposal ? 'proposal' : 'stem') +
        '">' + phase + '</b><span>本图改 ' + count + ' 针 · ' + total + '</span>' + stamp + '</div><div>' +
        esc(trimLabel(h.id,24) + ' / ' + trimLabel(h.name,28)) +
        (slice > 10 ? ' · 第 ' + (offset / 10 + 1) + ' / ' + Math.ceil(slice / 10) + ' 图' : '') +
        '　' + esc(end(h.left) + ' → ' + end(h.right)) + '　仅示当前版网名，按针号复核</div>' + warning +
        '</figcaption>' + wireDrawing(fleet, report, h, {changed, offset, limit:10}) + '</figure>');
    }
  }
  return svg.join('');
}

function measurementBlock(fleet, csv, header) {
  if (csv === undefined) return {summary:'<p>未附通断记录。尚未核对实物。</p>', details:''};
  const report = checkMeasurements(fleet, csv);
  const s = report.summary;
  const rows = report.rows.map(r => {
    const h = fleet.harnesses.find(q => q.id === r.harness);
    const pin = (site,n) => esc(site.board + ' / ' + site.ref + '.' + n);
    return [esc(r.harness) + ' / ' + esc(r.id), pin(h.left,r.left), pin(h.right,r.right),
      esc(r.measured || '未填'), '<b class="' + r.status + '">' + tags[r.status] + '</b>　' + esc(r.reason)];
  });
  const summary = '<aside' + (report.status === 'pass' ? '' : ' class="alert"') +
    '><b>当前线序通断记录</b>　' + s.pass + ' 条匹配，' + s.conflict + ' 条冲突，' + s.review +
    ' 条待确认。记录不适用于改线后的候选。</aside>';
  const warning = report.status === 'pass' ? '' : '当前通断记录有 ' + s.conflict + ' 条冲突、' + s.review + ' 条待确认。';
  return {summary, warning, details:'<section class="schematic">' + header('通断记录 · 仅当前线序') +
    '<p>仅比对所填记录，不代表已完成实测。变更线序后须按新模板重新核对。</p>' +
    table('measure',['线束 / 线号','固定左针','期望右针','所填实测','记录核查'],rows) + '</section>'};
}

// Input is always an actual design. Recompute decisions here instead of
// rendering cached results or trusting plans embedded in an uploaded report.
export function sheet(fleet, alternatives = [], options = {}) {
  const audit = analyze(fleet, alternatives);
  const {report, matrix, across, universal} = audit;
  const {common = false, revisions = {}} = options;
  const reference = String(options.reference ?? '').trim();
  const plan = chosenPlan(audit, common);
  const preview = previewPlan(fleet, audit, common);
  const scope = common ? (plan.status === 'blocked' ? '跨版' : '跨版通用') : '当前版';
  const label = preview ? '改线复核单' : '接线核对单';
  const stamp = '<small class="stamp">核对编号　' + esc(reference || '未提供') + '</small>';
  const header = text => '<header><span>' + scope + ' · ' + text + '</span>' + stamp + '</header>';
  const measurement = measurementBlock(fleet, options.csv, header);
  const current = common && universal ? universal : common ? matrix.map(r => ({...r, after:null, regression:false})) : matrix;
  const warnings = current.filter(r => r.after && r.after.status !== 'pass');
  const context = {stamp, scope, revisions, alternatives, plan, measurement, warnings};
  const outcome = preview ? '<aside><b>固定左端，' + scope + '候选最少需改变 ' + plan.cost + ' 个右端位置。</b> ' +
    (common ? current.length + ' 种板卡组合均通过复检。' : '当前版复算后 ' + verdictText(preview.after) + '。') +
    (plan.ambiguous ? '<br><b>存在同成本方案。</b>本单仅列一种，须人工确认具体用途。' : '') + '</aside>' :
    '<aside' + (plan.status === 'blocked' ? ' class="alert"' : '') + '><b>' +
    (plan.status === 'blocked' ? '未签发改线候选' : '保持当前线序') + '</b>　' + esc(plan.reason) + '</aside>';
  const changes = preview ? preview.moves.map(m => {
    const h = fleet.harnesses.find(q => q.id === m.harness);
    const pos = report.wires.findIndex(w => w.harness === m.harness && w.id === m.id);
    const w = report.wires[pos], next = preview.after.wires[pos];
    return [esc(h.id) + ' / ' + esc(w.id), net(w.left), net(w.right), net(next.right), '□ 已核'];
  }) : [];
  const wireRows = report.wires.map(w => [
    esc(w.harness) + ' / ' + esc(w.id) + (w.locked ? '<small>已锁定</small>' : ''),
    net(w.left), net(w.right), '<b class="' + w.status + '">' + tags[w.status] +
      '</b>　' + esc(w.reason) + (w.status === 'pass' ? '' : '<small>' + esc(w.suggestion) + '</small>'),
  ]);
  const missing = report.missing.map(p => '<p class="conflict">漏接　' + net(p) + '</p>').join('');
  const title = scope + label + ' · ' + fleet.title;
  const group = report.wires.length <= 10 && fleet.harnesses.length <= 2 ? 'together' : '';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + css +
    pageStyle(scope,reference) + '</style><body><article><header><span>板间对线　<i>BOARDWIRE</i>　v' + EDITION +
    '</span><span>' + scope + label + '</span>' + stamp + '</header><h1>' + esc(fleet.title) + '</h1>' +
    '<p>' + fleet.boards.length + ' 块板　' + fleet.harnesses.length + ' 条线束　' + report.summary.total +
    ' 根线　当前 <b class="' + report.status + '">' + verdictText(report) + '</b></p>' +
    '<p>' + fleet.harnesses.map(h => esc(h.id + '　' + boardLabel(fleet,h.left) + ' ─ ' + boardLabel(fleet,h.right))).join('<br>') +
    '</p>' + measurement.summary + outcome + (warnings.length ? '<aside class="alert"><b>不能混用</b>　另有 ' + warnings.length +
    ' 种板卡组合未通过候选复检。请按版次区分线束。</aside>' : '') +
    (changes.length ? '<h2>端子变更表 · ' + scope + '候选</h2><p class="lead">只重排本线束已用右针。各行合为目标线序，不表示操作先后。网名取当前版。</p>' +
      table('changes',['线束 / 线号','固定左端','原右端','候选右端','复核'],changes) : '') +
    (missing ? '<h2>漏接清单</h2>' + missing : '') + matrixBlock(fleet, alternatives, revisions, current, across, common) +
    '<div class="notes"><h2>复核前提</h2><p>声明变更和模拟条件仅供纸面复核。图示按针号排列，未表示插头观察面或机械方位。保持断电，按原图核实角色、型号、朝向、隔离域、额定值和实物通断。纸面匹配不能作为上电许可。</p>' +
    '<div class="checks">□ 已核板卡版次　 □ 已核连接器观察面　 □ 已逐芯复测　 □ 已核锁定项<br>记录人 ______________　复核人 ______________　日期 ______________</div></div>' +
    measurement.details +
    '<section class="schematic">' + header('当前接线及判定依据') + '<h2>' + esc(fleet.title) + '</h2>' +
    table('wire-list',['线束 / 线号','左端','当前右端','判定及原因'],wireRows) +
    '<div class="' + group + '">' + figures(fleet, report, [], context) + '</div></section>' +
    (preview ? '<section class="schematic">' + header('改后接线图 · 纸面复检') +
      '<p class="lead">标有“改动”的线保留原线号，右端位置已变化。长网名或针号以完整表格为准。</p>' +
      '<div class="' + group + '">' + figures(preview.candidate, preview.after, preview.moves, context) + '</div></section>' : '') +
    '<footer><span>BoardWire · 离线生成</span><span>未改写任何 EDA 工程</span></footer></article></body></html>';
}
