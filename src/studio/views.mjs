import {ico, btn, tool, opt, select, flag, row, table, section} from './ui.mjs';
import {esc, tags, roleText, wireDrawing, boardLabel} from '../fleet/drawing.mjs';
import {verdictText, variantLabel} from '../fleet/sheet.mjs';
import {chosenPlan, previewPlan} from '../fleet/analyze.mjs';
import {connectorAt} from '../fleet/ports.mjs';

const screens = [
  ['wires','线束检查','wires'],
  ['versions','版本复检','versions'],
  ['roles','网络角色','net'],
  ['meter','通断记录','pulse']
];
const repo = 'https://github.com/hhyy-yy/boardwire';

function contextLabel(s) {
  const {id,fleet}=s.data;
  if (!id || s.data !== s.initial) return fleet.title;
  if (id==='common') return '合成案例 · 采集板的两个版本，能否共用一套线束？';
  if (['change','initial','mixed'].includes(id)) {
    const {radio,sensor}=s.data.revisions;
    return '主控板 + 通信板 ' + (radio==='radio-b'?'B':'A') + ' 版 + 环境板 ' +
      (sensor==='sensor-b'?'B':'A') + ' 版';
  }
  return '模拟条件 · ' + s.data.intro;
}
export function shell(s, cases) {
  const id = s.data.id ?? 'custom';
  const nav = screens.map(([key,name,icon]) => `<button class="nav ${s.tab === key ? 'active' : ''}" data-act="nav" data-tab="${key}" ${s.tab===key ? 'aria-current="page"' : ''}>${ico(icon,20)}${name}</button>`).join('');
  const items = cases.map(c => opt(c.id,c.title,c.id === id)).join('') + (id==='custom'? opt('custom','我的工程',true) : '');
  return `<aside id="side">
    <div class="brand"><span class="brandmark">${ico('wires',29)}</span><span>板间对线<small>BoardWire <b>2.0</b></small></span></div>
    <nav aria-label="主要功能">${nav}</nav>
    <div class="sidebot">
      <div class="localnote">${ico('shield',20)}<div>仅在本机计算<small>网表不会上传</small></div></div>
      <a class="nav" href="https://boardwire-lab.sizedspark32.chatgpt.site/demo.html" target="_blank" rel="noopener noreferrer">${ico('video',20)}实机演示</a>
      <button class="nav" data-act="help">${ico('book',20)}操作指南</button>
      <a class="nav" href="${repo}" target="_blank" rel="noopener noreferrer">${ico('fork',20)}GitHub 源码</a>
    </div>
  </aside>
  <main>
    <header class="top"><div class="row toolbar"><span class="sample">${s.data.id ? '示例' : '导入'}</span>
      ${select('preset','选择示例',items)}
      ${tool('reset','重置到载入时的状态','undo',s.data !== s.initial ? '' : 'disabled')}</div>
      <div class="row">${tool('help','操作指南','book','id="quickhelp"')}
      ${btn('load','导入','folder','mutedbtn')}${btn('export','导出','save','primary')}</div>
    </header>
    <div class="container"><div class="context">
      <div><h1 tabindex="-1" id="headline">${screens.find(x=>x[0]===s.tab)[1]}</h1>
      <p class="subtitle">${esc(contextLabel(s))}
      ${s.data !== s.initial ? '　<span class="edited">已编辑</span>' : ''}</p></div>
      <div class="row tools">${s.history.length ? btn('undo','撤销','back','') : ''}
      ${btn('boards','板卡与线束','box','mutedbtn')}</div>
    </div>
    ${s.tab === 'wires' ? drawingPage(s) : s.tab === 'versions' ? revisionPage(s) : s.tab === 'roles' ? rolesPage(s) : meterPage(s)}
    <footer><span>只核对已声明的线序与电气约束，纸面匹配不能作为上电依据。</span><a href="${repo}" target="_blank" rel="noopener noreferrer">BoardWire · GitHub</a></footer></div>
  </main>`;
}

function counts(s) {
  const {summary:c} = s.audit.report;
  const {boards,harnesses} = s.data.fleet;
  const total = boards.reduce((n,b)=>n+b.connectors.length,0);
  return `<div class="stats panel">
    <div class="design-meta"><span class="tile-icon">${ico('net',24)}</span><div>
    <strong>${boards.length} 块板 <i>·</i> ${total} 个连接器</strong>
    <small>${harnesses.length} 条线束，共 ${c.total} 根线</small></div></div>
    ${[['pass',c.pass,'匹配'],['conflict',c.conflict,'冲突'],['review',c.review,'待确认'],['missing',c.missing,'漏接端点']].map(([k,n,title])=>
      `<div class="stat ${n>0?k:''}"><span>${title}</span><b>${n}</b></div>`).join('')}
  </div>`;
}

function sourceCard(s) {
  const c = s.audit.report;
  if (!c.missing.length) return '';
  return `<div class="notice alert">${ico('warn')}<div><b>有 ${c.missing.length} 个必接端点未列入线束</b>
    <p>${esc(c.missing.slice(0,8).map(p=>p.board+' / '+p.ref+'.'+p.pin+' '+(p.net||'未接网')).join('、'))}${c.missing.length>8?' 等':''}</p>
    ${btn('boards','核对端点和接线','','textbtn')}</div></div>`;
}

function planBox(s) {
  const {fleet,alternatives} = s.data;
  const plan = chosenPlan(s.audit, s.common);
  const ready = plan.status === 'ready';
  const ok = plan.status === 'unchanged';
  const rows = s.common ? s.audit.universal : s.audit.matrix;
  const otherBad = rows?.filter(r => (r.after ?? (ok ? r.before : null)) && (r.after ?? r.before).status!=='pass').length || 0;
  return `<section class="panel plan">
    <div class="planhead"><h2>${ico('cross',21)}改线方案</h2>${tool('limits','如何计算最少改针','info')}</div>
    ${alternatives.length ? `<div class="switch">${['当前版','各版通用'].map((name,i) => btn('scope',name,'',s.common===!!i?'on':'','data-common="'+i+'" aria-pressed="'+(s.common===!!i)+'"')).join('')}</div>` : ''}
    <div class="planresult ${ready||ok?'':'stop'}">
      ${ready ? `<p>固定左端，最少需调整</p><div class="big"><b>${plan.cost}</b> 个右端位置</div>` :
        `<h3>${ico(ok ? 'pass':'info',22)}${ok ? '无需改线' : (plan.code === 'NO_COMMON_MATCH' ? '没有通用线序' : '暂不提供改线方案')}</h3>`}
      <p>${ready ? '试排后 ' + (s.common ? plan.versions + ' 种组合均匹配' : s.audit.report.summary.total + ' 根线全部匹配') : esc(plan.reason)}</p>
    </div>
    ${ready ? btn('preview','预览改线','cross','primary wide')+moveList(fleet,plan) : ''}
    ${ready && plan.ambiguous ? '<p class="amber">有同分方案。此处仅展示一种，须复核用途。</p>' : ''}
    ${otherBad ? `<button class="minoralert" data-act="nav" data-tab="versions">${ico('warn')}<span>另有 ${otherBad} 种版次组合不匹配<br><u>查看版本复检</u></span></button>` : ''}
    <div class="planfoot">
    ${ready ? '' : btn('nav','核对网络角色','net','wide','data-tab="roles"')}
    ${btn('sheet', ready?'下载改线复核单':'下载接线核对单','file','wide')}
    </div></section>`;
}

function moveList(fleet, plan) {
  const items = plan.moves.map(m=>{
    const h = fleet.harnesses.find(h=>h.id===m.harness);
    return `<li><span><b>${esc(m.harness)}</b> / 线 ${esc(m.id)}</span><code>${esc(h.right.ref)}.${esc(m.from)}　<span>→</span>　<strong>${esc(h.right.ref)}.${esc(m.to)}</strong></code></li>`;
  });
  return `<ul class="moves">${items.join('')}</ul>`;
}

export function cableTabs(fleet, active) {
  return `<div class="cabtabs" role="group" aria-label="选择线束">${fleet.harnesses.map((h,i)=>
    `<button data-act="cable" data-i="${i}" class="cabtab ${i===active?'on':''}" aria-pressed="${i===active}"><b>${esc(h.id)}</b>${h.name===h.id ? '' : esc(h.name)}</button>`).join('')}</div>`;
}
function wireDetail(s,members) {
  const w = members[s.trace];
  if (!w) return '';
  return `<div class="detail ${w.status}"><div>${flag(w.status,tags[w.status])}
    <b>线 ${esc(w.id)}</b> <code>${esc(w.code)}</code></div><p>${esc(w.reason)}${esc(w.suggestion)}</p></div>`;
}

function drawingPage(s) {
  const {fleet} = s.data;
  const {report} = s.audit;
  const h = fleet.harnesses[s.cable];
  const members = report.wires.filter(w=>w.harness===h?.id);
  return counts(s) + sourceCard(s) + `<div class="workgrid"><section class="panel wiring">
    <div class="bar"><h2>接线图</h2>${h?btn('link-edit','编辑线束','edit','textbtn','data-i="'+s.cable+'"'):''}</div>
    ${h ? cableTabs(fleet,s.cable) + `<div class="traces">
      ${wireDrawing(fleet,report,h,{selected:s.trace,interactive:true,small:s.small})}</div>${wireDetail(s,members)}` :
      '<div class="inset">连接器已载入。请添加两端和线序。' + btn('add-link','添加线束','plus') + '</div>'}
  </section>
  ${planBox(s)}</div>
  ${h?ledger(s,h,members):''}`;
}

function ledger(s,h,wires) {
  const pins = connectorAt(s.data.fleet,h.right).pins;
  const pick = w => w.status==='pass'?'匹配':w.status==='review'?'待确认':'冲突';
  const lines = wires.map((w,i)=>{
    if (s.filter && w.status === 'pass') return '';
    const {left:a,right:b} = w;
    const full = (p) => `<b>${esc(p.net || '未接网')}</b><small>${esc([p.board,p.ref+'.'+p.pin,roleText[p.role],p.domain,p.bus].filter(Boolean).join(' · '))}</small>`;
    return row([
      `<button data-act="focus" data-i="${i}" class="wireid" title="在图上查看">${esc(w.id)}</button>`,
      full(a),full(b),
      select('','线 ' + w.id + ' 的右针',pins.map(p=>opt(p.pin,h.right.ref+'.'+p.pin,p.pin===b.pin)).join(''),
        'data-target="'+i+'" ' + (w.locked?'disabled':'')),
      tool('lock',w.locked?'解锁当前连线':'锁定当前连线',w.locked?'lock':'open','data-i="'+i+'" aria-pressed="'+w.locked+'"'),
      `<button class="statusbtn" data-act="focus" data-i="${i}">${flag(w.status,pick(w))}</button>`,
    ],i===s.trace?'class="marked"':'');
  }).filter(Boolean);
  return `<section class="panel ledger"><div class="bar"><h2>逐线核对 <span class="step">${esc(h.id)}</span></h2>
    <label class="inline"><input type="checkbox" id="filter" ${s.filter?'checked':''}>只看异常</label></div>
    ${lines.length ? table(['线号','固定左端','当前右端','改接至','锁定','判定'],lines,'lines') : '<p class="inset muted">没有符合条件的连线。</p>'}
    <p class="inset muted brief">选已占用的右针，会与同束对应线互换并整组复检。锁定线不参与改动。</p>
    </section>`;
}

export function previewView(s) {
  const {fleet} = s.data;
  const plan = chosenPlan(s.audit,s.common);
  const {candidate,after} = previewPlan(fleet,s.audit,s.common);
  const risk = !s.common && s.audit.matrix.some(r=>r.after && r.after.status!=='pass');
  return `<p>${esc(plan.reason)}</p>
    ${risk ? '<p class="notice alert">此线序只针对当前版。另有对照版未通过，请按版本区分线束。</p>':''}
    <p class="mini">已复算 ${after.summary.total} 根线。应用只修改浏览器内的工作副本，可撤销，不写回工程。</p>
    ${moveList(fleet,plan)}
    ${candidate.harnesses.filter(h=>h.wires.length).map(h=>`<h3>${esc(h.id+' · '+h.name)}</h3><div class="traces">
    ${wireDrawing(candidate,after,h,{changed:new Set(plan.moves.filter(m=>m.harness===h.id).map(m=>m.id)),small:s.small})}</div>`).join('')}
    ${plan.ambiguous ? '<label class="inline"><input id="other-choice" type="checkbox">已了解另有同分解，并核对本次选择</label>' : ''}
    <div class="actions sticky">${btn('sheet','下载复核单','file')}${btn('accept','应用到副本并复检','check','primary',plan.ambiguous?'disabled':'')}</div>`;
}

function revisionPage(s) {
  const {fleet,alternatives,revisions} = s.data;
  const {matrix,across,universal} = s.audit;
  if (!alternatives.length) return section('选择一份对照网表','用已有板号导入另一版 .enet，保留本次线序，比较换版后的影响。',
    '<div class="inset">' + btn('alt','添加对照版','plus','primary') + '</div>');
  const status = cell => cell ? flag(cell.status,verdictText(cell)) : '—';
  const rows = matrix.map((r,i) => row([
    `<b>${esc(variantLabel(fleet,r,alternatives,revisions))}</b>${i===0?'<small>当前设计</small>':''}`,
    status(r.before), status(r.after)+(r.regression?'<small class="red">改线后失配</small>':''),
    status(universal?.[i]?.after ?? (across.status==='unchanged'?r.before:null)),
    btn('compare','明细','','textbtn','data-i="'+i+'"'),
  ]));
  return `<div class="panel"><div class="bar"><h2>版次组合核对</h2>${btn('alt','设置对照版','edit','textbtn')}</div>
    <p class="inset muted">每一行独立复算全部连接。当前版候选只要求当前设计匹配，通用候选须同时满足所有组合。</p>
    ${table(['板卡组合','当前线序','当前版候选','通用线序','核对'],rows,'version-table')}
    <p class="inset muted brief">“—” 表示没有生成此类候选。仅当前线序或已经复核的候选参与比较。</p>
  </div><div class="duo"><div class="panel inset"><h2>${ico('versions',20)}一套线束能否共用？</h2>
    <p>${esc(across.reason)}</p>
    ${across.status==='ready'?moveList(fleet,across):''}
    ${across.status==='ready'?btn('common-preview','预览通用线序','cross','primary'):''}
    </div><div class="panel inset"><h2>按图核对版次</h2>
    <p>在“明细”中核对针脚网络变化和每一条未通过的线。换版后同名网会沿用该板已确认的声明，异名网需要重新确认。</p>
    ${btn('compare','查看最后一组','zoom','','data-i="'+(matrix.length-1)+'"')}
    </div></div>`;
}

export function netRows(fleet) {
  const nets = [];
  for (const board of fleet.boards) {
    const byNet = new Map();
    for (const c of board.connectors) for (const p of c.pins) {
      if (!p.net) continue;
      let entry = byNet.get(p.net);
      if (!entry) {
        entry = {board:board.id,name:board.name, ...p, ports:[]};
        byNet.set(p.net,entry);
        nets.push(entry);
      }
      entry.ports.push(c.ref+'.'+p.pin);
    }
  }
  return nets;
}

export function suggestion(s,net) {
  return s.suggestions.find(t=>t.board===net.board && t.net===net.net);
}

function rolesPage(s) {
  const {fleet} = s.data;
  const all = netRows(fleet);
  const unknown = all.filter(p=>p.role==='unknown');
  const items = all.map((p,i) => {
    const pick = suggestion(s,p);
    const established = p.role!=='unknown';
    const role = established?esc(roleText[p.role]):'<b class="amber">待确认</b>';
    return row([esc(p.name)+'<small>'+esc(p.board)+' / '+esc(p.ports.join('、'))+'</small>',
      '<code>'+esc(p.net)+'</code>', role, esc(p.domain??'—')+'<small>'+esc(p.bus??'—')+'</small>',
      pick ? '<b>'+esc(roleText[pick.role])+'</b><small>'+(pick.source==='model'?'模型':'本地')+' · '+esc(pick.reason)+'</small>':'—',
      btn('edit-role',pick?'核对':'编辑','','textbtn','data-i="'+i+'"')],established?'':'class="unresolved"');
  });
  return `<section class="panel inset rolehead"><div><h2>${ico('spark',22)}引脚角色核对</h2>
    <p>${all.length} 个板内网络，${unknown.length} 个尚未声明角色。同一块板的同名网一次确认，建议不会自动生效。</p>
    </div><div class="row">${btn('local-tips','本地建议','net','',unknown.length?'':'disabled')}
    ${btn('model','AI 辅助','spark','primary',unknown.length?'':'disabled')}</div></section>
    ${!unknown.length?'<p class="notice">角色已填好，仍可逐项更正。选「角色待核对」示例可体验 AI 辅助。</p>':''}
    <section class="panel ledger">${table(['板卡 / 端点','网络','已确认角色','电压域 / 功能组','待核建议','操作'],items,'roles-table')}
    <p class="inset brief muted">电源和信号均需声明名义电压域。只有单侧填写功能组时仍待核对。未接网的针脚请到板卡与线束查看。</p></section>`;
}

function meterPage(s) {
  const reading = s.measure;
  const rows = reading?.rows.map(w=>row([esc(w.harness)+' / '+esc(w.id),esc(w.left),esc(w.right),
    esc(w.measured || '—'),flag(w.status,tags[w.status]),esc(w.reason)]));
  return `<section class="panel inset"><h2>${ico('pulse',22)}比对通断记录</h2>
    <p>当前设计共 ${s.audit.report.summary.total} 根线。下载对应模板，只填最后一列，再导入 CSV。改过线序或角色后，需要重新导出模板。</p>
    <div class="row">${btn('csv','下载当前线序模板','save','',s.audit.report.wires.length?'':'disabled')}
    <label class="btn primary filepick">${ico('upload')}导入通断表<input id="reading" type="file" accept=".csv,text/csv"></label></div>
    <p class="muted brief">例如单针填 2，有前导零用 P:02，断路填“断路”，同时接到两端填 1|3。漏行、空值均保留待确认。</p>
    </section>
    ${reading ? `<section class="panel ledger"><div class="bar"><h2>${flag(reading.status,verdictText(reading))}已导入记录</h2>${btn('sheet','下载复核单','file','textbtn')}</div>
      ${table(['线束 / 线号','固定左针','期望右针','实测右针','结果','依据'],rows,'metertable')}</section>` :
    '<div class="notice">' + ico('info') + '尚未导入记录。本工具没有连接仪器，不能自动测量通断。</div>'}
    <p class="muted">实测记录和设计检查分开计算。模板与记录只对应当前接法，不能用来证明未实施的候选线序已通过测试。</p>`;
}
