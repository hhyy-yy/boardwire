import {checkMeasurements} from './continuity.mjs';
import {analyze, chosenPlan, previewPlan, EDITION} from './analyze.mjs';
import {esc, tags, boardLabel, roleText, wireDrawing} from './drawing.mjs';

const css = `
*{box-sizing:border-box}html{background:#edf2f1;color:#153433;font:16px/1.65 system-ui,"Microsoft YaHei",sans-serif}
body{margin:24px auto;max-width:1000px}article{background:white;padding:38px 44px;border:1px solid #d5e1de}
header,footer,.rule{display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center}
header{padding-bottom:12px;border-bottom:3px solid #173b36;font-weight:700;letter-spacing:.07em}
i{font-style:normal;color:#0a7663}h1{line-height:1.25;font-size:29px;margin:26px 0 14px}
h2{font-size:19px;margin:24px 0 8px}p{margin:7px 0}strong{font-weight:700}
h1,h2,p,code,td,th{overflow-wrap:anywhere}code,small{font:14px/1.6 Consolas,monospace;color:#45615d}
small{display:block;font-family:inherit}aside{padding:12px 16px;background:#eef8f4;border-left:4px solid #087b68;margin:13px 0}
.alert{border-color:#c84329;background:#fff2ed}.alert b,.conflict,.changed{color:#b4311d}.pass{color:#086d5c}.review{color:#835c03}
table{border-collapse:collapse;table-layout:fixed;width:100%;font-size:14px;text-align:left}
th,td{border-bottom:1px solid #d7e0de;vertical-align:top;padding:7px 8px}th{background:#edf4f2}
thead{display:table-header-group}tr,figure,aside,footer{break-inside:avoid}h2{break-after:avoid}
figure{margin:12px 0 20px;padding:14px;border:1px solid #d7e0de;border-radius:8px}
figcaption{margin-bottom:6px;font-weight:700}svg{display:block;width:100%;height:auto}
.rule,footer{color:#3b5952;border-top:1px solid #53746c;margin-top:24px;padding:13px 0;font-size:14px}
.checks{margin-top:22px;border:1px solid #b8c9c4;padding:12px;font-size:14px}
@page{size:A4;margin:14mm 12mm}
@media(max-width:670px){body{margin:0}article{padding:18px 13px}table{font-size:13px}td,th{padding:6px 3px}figure{padding:3px}}
@media print{html{background:white;font-size:10.5pt}body{margin:0;max-width:none}article{border:0;padding:0}h1{font-size:18pt}
h2{font-size:13pt;margin-top:12pt}table,.checks,.rule,small,footer,code{font-size:9pt}td,th{padding:4pt}figure{padding:8px}article,.alert,svg{print-color-adjust:exact}
.schematic{break-before:page}.notes{break-inside:avoid}h1,h2,p{orphans:2;widows:2}}
`;

const table = (columns, rows) => '<table><thead><tr>' + columns.map(c => '<th>' + c + '</th>').join('') +
  '</tr></thead><tbody>' + rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') +
  '</tbody></table>';

export function verdictText(item) {
  if (!item) return '—';
  const s = item.summary;
  const counts = [[s.conflict,'处冲突'], [s.review,'条待确认'], [s.missing,'个漏接端点']];
  return item.status === 'pass' ? s.total + ' 条匹配' :
    counts.filter(([n]) => n > 0).map(([n,k]) => n + ' ' + k).join(' · ');
}

export function variantLabel(fleet, row, alternatives, revisions = {}) {
  if (!alternatives.length) return '当前设计';
  return alternatives.map(b => {
    const updated = row.replaced.includes(b.id);
    const rev = Object.hasOwn(revisions, b.id) ? revisions[b.id] : null;
    const mark = rev && [b.id, b.id + '-b'].includes(rev) ?
      ((rev === b.id + '-b' !== updated) ? 'B' : 'A') : updated ? '对照版' : '当前版';
    return (updated ? b.name : fleet.boards.find(t => t.id === b.id).name) + ' [' + b.id + '] ' + mark;
  }).join(' · ');
}

function net(p) {
  return esc(p.board) + ' / ' + esc(p.ref) + '.' + esc(p.pin) + ' <b>' + esc(p.net || '未接网') +
    '</b><small>' + esc([roleText[p.role],p.domain,p.bus].filter(Boolean).join(' · ')) + '</small>';
}

function matrixBlock(fleet, alternatives, revisions, matrix, across) {
  if (!alternatives.length) return '';
  const grade = value => value ? '<b class="' + value.status + '">' + verdictText(value) + '</b>' : '—';
  const rows = matrix.map((r,i) => [esc(variantLabel(fleet, r, alternatives, revisions)) +
    (i === 0 ? '<small>本次设计</small>' : ''), grade(r.before), grade(r.after) +
    (r.regression ? '<small class="conflict">原本匹配，改后失配</small>' : '')]);
  return '<h2>版次复检</h2>' + table(['板卡组合','当前线序','所选候选线序'],rows) +
    '<p>共用一套线束　' + esc(across.reason) + '</p>';
}

function figures(fleet, report, changes) {
  const svg = [];
  for (const h of fleet.harnesses) {
    const slice = Math.max(1, h.wires.length);
    const changed = new Set(changes.filter(m => m.harness === h.id).map(m => m.id));
    for (let offset = 0; offset < slice; offset += 10) {
      svg.push('<figure><figcaption>' + esc(h.id) + ' / ' + esc(h.name) +
        (slice > 10 ? ' · 线 ' + (offset + 1) + '–' + Math.min(slice,offset + 10) : '') +
        '</figcaption>' + wireDrawing(fleet, report, h, {changed, offset, limit:10}) + '</figure>');
    }
  }
  return svg.join('');
}

function measurementBlock(fleet, csv) {
  if (csv === undefined) return '<p>未附通断记录。尚未核对实物。</p>';
  const report = checkMeasurements(fleet, csv);
  const s = report.summary;
  const rows = report.rows.map(r => [esc(r.harness) + ' / ' + esc(r.id), esc(r.left),
    esc(r.right), esc(r.measured || '未填'), '<b class="' + r.status + '">' + tags[r.status] + '</b>　' + esc(r.reason)]);
  return '<aside' + (report.status === 'pass' ? '' : ' class="alert"') +
    '><b>当前接法的通断记录</b>　' + s.pass + ' 条匹配，' + s.conflict + ' 条冲突，' + s.review +
    ' 条待确认。仅比对所填记录，不代表已完成测量。记录不适用于改线后的候选。</aside>' +
    table(['线束 / 线号','固定左针','期望右针','所填实测','记录核查'],rows);
}

// Input is always an actual design. Recompute decisions here instead of
// rendering cached results or trusting plans embedded in an uploaded report.
export function sheet(fleet, alternatives = [], options = {}) {
  const audit = analyze(fleet, alternatives);
  const {report, matrix, across, universal} = audit;
  const {common = false, revisions = {}, reference = ''} = options;
  const plan = chosenPlan(audit, common);
  const preview = previewPlan(fleet, audit, common);
  const label = preview ? '改线复核单' : '接线核对单';
  const current = common && universal ? universal : common ? matrix.map(r => ({...r, after:null, regression:false})) : matrix;
  const warnings = current.filter(r => r.after && r.after.status !== 'pass');
  const outcome = preview ? '<aside><b>固定左端，候选将改变 ' + plan.cost + ' 个右端位置</b>。' +
    esc(plan.reason) + ' 全组复算后' + verdictText(preview.after) + '。' +
    (plan.ambiguous ? '<br><b>存在同成本方案。</b>本单仅列其中一种，须人工确认具体用途。' : '') + '</aside>' :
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
  const title = label + ' · ' + fleet.title;
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + css +
    '</style><body><article><header><span>板间对线　<i>BOARDWIRE</i></span><span>' + label + ' · ' +
    (common ? '跨版通用' : '当前版') + '　v' + EDITION + '</span></header><h1>' + esc(fleet.title) + '</h1>' +
    '<p>' + fleet.boards.length + ' 块板　' + fleet.harnesses.length + ' 条线束　' + report.summary.total +
    ' 根线　当前 <b class="' + report.status + '">' + verdictText(report) + '</b></p>' +
    (reference ? '<small>核对编号　' + esc(reference) + '</small>' : '') +
    '<p>' + fleet.harnesses.map(h => esc(h.id + '　' + boardLabel(fleet,h.left) + ' ─ ' + boardLabel(fleet,h.right))).join('<br>') +
    '</p>' + measurementBlock(fleet, options.csv) + outcome + (warnings.length ? '<aside class="alert"><b>不能混用</b>　另有 ' + warnings.length +
    ' 种板卡组合未通过候选复检。请按版次区分线束。</aside>' : '') +
    (changes.length ? '<h2>端子变更表</h2><p>仅在各自线束的已用右针之间重排。同一组的行合起来描述目标线序，不表示操作先后。</p>' +
      table(['线束 / 线号','固定左端','原右端','候选右端','复核'],changes) : '') +
    missing + matrixBlock(fleet, alternatives, revisions, current, across) +
    '<div class="notes"><h2>复核前提</h2><p>只核对声明的线序和电气角色。图中以针号标识，未表示插头观察面或机械方位。保持断电，按原图核实型号、朝向、隔离域、额定值和实物通断。纸面匹配不能作为上电许可。</p>' +
    '<div class="checks">□ 已核板卡版次　 □ 已核连接器观察面　 □ 已逐芯复测　 □ 已核锁定项<br>记录人 ______________　复核人 ______________　日期 ______________</div></div>' +
    '<section class="schematic"><header>板间对线　' + esc(fleet.title) + '</header><h2>当前接线及判定依据</h2>' +
    table(['线束 / 线号','左端','右端','判定及原因'],wireRows) + figures(fleet, report, []) + '</section>' +
    (preview ? '<section class="schematic"><header>改后接线图　' + esc(fleet.title) + '</header><h2>候选线序 · 纸面复检</h2>' +
      '<p>标有“改动”的线保留原线号，右端位置已变化。长网名或针号以完整表格为准。</p>' +
      figures(preview.candidate, preview.after, preview.moves) + '</section>' : '') +
    '<footer><span>BoardWire · 离线生成</span><span>未改写任何 EDA 工程</span></footer></article></body></html>';
}
