import {btn, ico, tool, select, opt, field, row, table, flag} from './ui.mjs';
import {esc, roleText, tags, boardLabel} from '../fleet/drawing.mjs';
import {ROLES} from '../fleet/engine.mjs';
import {rolePrompt} from '../fleet/roles.mjs';
import {pinDelta} from '../fleet/matrix.mjs';
import {variantLabel,verdictText} from '../fleet/sheet.mjs';
import {netRows,suggestion} from './views.mjs';

const repo = 'https://github.com/hhyy-yy/boardwire';
const file = (id,label,accept) => `<label class="btn filepick">${ico('upload')}${label}<input id="${id}" type="file" accept="${accept}"></label>`;
export function dialogWrap(name, content) {
  return `<div class="dlgtitle"><h2 id="dialog-title">${esc(name)}</h2>${tool('close','关闭','close')}</div>
    <div class="dlgbody">${content}</div><div id="dialog-alert" role="alert"></div>`;
}

export function help() {
  return `<p><strong>换了子板，库存线束还能复用吗？</strong> 先选左上方示例，随后在图上点一根线，或用线号打开判定依据。</p>
  <div class="guide">
  <h3>检查整机</h3><p>先看“初版整机”，再选“两块外设同时换版”。H1 串口与 H2 环境采集各有两根错线。勾选端子锁定，再观察能否改线。</p>
  <h3>比较不同目标</h3><p>切到“通用线序挑战”合成例，当前版最少改两针，兼容两种采集板时需改四针。预览后可以撤销。图按网表中的针脚顺序展开，不能用图上的左右推断实际观察面。</p>
  <h3>接入自己的设计</h3><p>从嘉立创 EDA 专业版导出原生 .enet 网表。点“导入”新建，逐板选择连接器，再添加线束或手动配线。请在“网络角色”逐项确认角色与域。</p>
  <h3>导出和复检</h3><p>工作台不自动保存，会话关闭前请导出工作区 JSON。用打印核对单与通断表记录人工复核。任何方案都不会写回原工程。</p>
  </div><p class="notice">所有设计运算在本机完成。仅当你自行复制匿名提示给外部模型时，它才能看到提示内容。</p>
  <p><a href="https://boardwire-lab.sizedspark32.chatgpt.site/demo.html" target="_blank" rel="noopener noreferrer">实机演示</a>　<a href="${repo}/blob/main/docs/fleet-cli.md" target="_blank" rel="noopener noreferrer">终端接入</a>　<a href="${repo}/blob/main/docs/fleet-eda.md" target="_blank" rel="noopener noreferrer">网表与工程</a>　<a href="${repo}/blob/main/docs/planner.md" target="_blank" rel="noopener noreferrer">求解说明</a></p>`;
}

export function limits() {
  return `<p>每根线的左端不变，右端只能在同线束已经使用的针位间重新分配。每改变一根线的右针计一次，因而交换两根线计两次。锁定的端子不参与调整。</p>
  <p>只接受逐线与整机复检均通过的候选。共网多源、必接针缺失、未知角色、无匹配解以及搜索超限都会明确反馈。存在同分解时需要人工确认。</p>
  <p>跨版通用要在所有已载入的对照组合上通过，最多验证 16 种组合。达到搜索上限时不声称无解。</p>
  <p class="notice alert">本工具不判断机械互配、额定电流或真实耐压。改动仅供纸面复核。不可据此直接上电。</p>`;
}

export function loading() {
  return `<h3>从本地载入</h3><p>打开导出的完整工作区或命令行生成的 fleet.json。网页不会上传文件。载入成功后将替换当前内容。</p>
    <div class="row">${file('workspace','打开工作区或配置','.json,application/json')}${file('fresh','从 .enet 新建','.enet')}</div>
    <hr><h3>继续完善当前设计</h3><p>当前线序会保留。给已有板换版时，先核对板号、位号和网络声明。</p>
    <div class="row">${file('append','追加板卡','.enet')}${btn('alt','设置对照版','versions')}${btn('rebind','更新板卡','net')}</div>
    <p class="muted brief">从 .eprj3 直接读取请使用命令行。网表 v2.0.0，每份最多 64 MiB。工作区 JSON 最多 8 MiB。</p>`;
}

export function choosePorts(s) {
  const {fresh,parts} = s.upload;
  const index = fresh ? 1 : s.data.fleet.boards.length + 1;
  return `<h3>选择与线束相连的位号</h3><p>仅导入选中的接口，默认所有针脚必接。请核实后续角色和压接表。</p>
    <div class="duo">${field('board-id','板号','B'+index)}${field('board-name','板名','板卡 '+index)}</div>
    <div class="parts">${parts.map((p,i)=>`<label class="inline"><input type="checkbox" data-part="${i}">${esc(p.ref)} <small>${p.pinCount} 针</small></label>`).join('')}</div>
    <p class="brief muted">只显示位号唯一、针数 1 到 512 的元件，每板最多导入 64 座。</p>
    <div class="actions">${btn('load','返回') + btn('take-ports','载入所选接口','check','primary')}</div>`;
}

export function boardMenu(s) {
  const {fleet,alternatives} = s.data;
  return `<div class="bar"><h3>板卡与连接器</h3>${file('append','追加板卡','.enet')}</div>
  ${fleet.boards.map((b,i)=>`<div class="item"><div><b>${esc(b.name)} [${esc(b.id)}]</b>
    <small>${esc(b.connectors.map(c=>c.ref+' · '+c.pins.length+' 针').join('　'))}${alternatives.some(a=>a.id===b.id)?'　有对照版':''}</small></div>
    ${btn('pins','核对必接针','','textbtn','data-i="'+i+'"')}</div>`).join('')}
  <div class="row">${btn('rebind','更新板卡','upload')}${btn('alt','设置对照版','versions')}</div>
  <hr><div class="bar"><h3>线束及实际线序</h3>${btn('add-link','添加线束','plus','primary')}</div>
  ${fleet.harnesses.map((h,i)=>`<div class="item"><div><b>${esc(h.id+' · '+h.name)}</b><small>${esc(boardLabel(fleet,h.left)+' / '+boardLabel(fleet,h.right)+'  ·  '+h.wires.length+' 根线')}</small></div>
    ${btn('link-edit','编辑','','textbtn','data-i="'+i+'"')}</div>`).join('')||'<p>尚无线束。请先核对板卡，再添加连接。</p>'}
  <div class="actions">${btn('nav','网络角色','net','','data-tab="roles"')}${btn('nav','复查整机','check','primary','data-tab="wires"')}</div>`;
}

export function pins(s,index) {
  const b = s.data.fleet.boards[index];
  return `<p>勾选的端点如果没有连线，将计入漏接。针脚网络来自网表，未接网的端子不能通过配对。</p>
    ${b.connectors.map((c,i)=>`<h3>${esc(b.id+' / '+c.ref)}</h3>
    <div class="parts">${c.pins.map((p,j)=>`<label class="inline"><input type="checkbox" data-pin="${i}:${j}" ${p.required===false?'':'checked'}>${esc(p.pin)}　${esc(p.net||'未接网')}</label>`).join('')}</div>`).join('')}
    <div class="actions">${btn('boards','取消') + btn('save-pins','保存必接针','check','primary','data-i="'+index+'"')}</div>`;
}

export function sites(fleet) {
  return fleet.boards.flatMap(b => b.connectors.map(c=>({board:b.id,ref:c.ref})));
}

export function newLink(s) {
  const {fleet} = s.data;
  const all = sites(fleet);
  if(all.length<2) return `<p>至少需要两个连接器。请先追加另一块板。</p>${file('append','追加板卡','.enet')}`;
  const selectors = ['left','right'].map((side,idx)=>{
    const title = idx?'右端':'左端';
    return '<label>' + title + select(side,title,all.map((p,i)=>opt(i,boardLabel(fleet,p),i===idx)).join('')) + '</label>';
  }).join('');
  let free = 1;
  while (fleet.harnesses.some(h=>h.id==='H'+free)) free++;
  return `<div class="duo">${field('new-cable-id','线束号','H'+free)}
   ${field('new-cable-name','用途','连接线 '+free)}${selectors}</div>
   <p>同号预填只连接双方都有的针号。不会按网名猜线序。随后可修改并核对真实线束。</p>
   <div class="actions">${btn('make-link','手工配线','','','data-manual="1"')}${btn('make-link','同号预填','wires','primary')}</div>`;
}

export function editCable(s) {
  const h=s.edit.harness;
  const {fleet} = s.data;
  const fixed=h.wires.some(w=>w.locked);
  const items=h.wires.map((w,i)=>row([
    `<input aria-label="线号 ${i+1}" autocomplete="off" type="text" maxlength="256" value="${esc(w.id)}" data-id="${i}" ${w.locked?'disabled':''}>`,
    ...['left','right'].map((side,k)=>select('',(k?'右针 ':'左针 ')+(i+1),s.edit[side].map(p=>
      opt(p.pin,p.pin+' · '+(p.net||'空'),p.pin===w[side])).join(''),'data-'+side+'="'+i+'" '+(w.locked?'disabled':''))),
    tool('remove-wire',w.locked?'已锁定':'移除此线',w.locked?'lock':'close','data-i="'+i+'" '+(w.locked?'disabled':'')),
  ]));
  return `<p>${esc(h.id+' · '+boardLabel(fleet,h.left)+' / '+boardLabel(fleet,h.right))}</p>
    ${table(['线号','左针','右针',''],items,'edit-lines')}
    <div class="row">${btn('more-wire','添加一根线','plus','textbtn')}
    ${s.edit.index>=0?btn('del-link','移除整条线束','','red textbtn',fixed?'disabled':''):''}</div>
    <small>保存后整组复检。同一个物理端点只能出现一次。锁定行请在逐线核对中解锁。</small>
    <div class="actions">${btn('close','取消') + btn('save-link','保存并复检','check','primary')}</div>`;
}

export function versions(s,replace) {
  const {fleet,alternatives} = s.data;
  const boardChoices=fleet.boards.map((b,i)=>opt(i,b.id+' · '+b.name)).join('');
  return `<label>对应板卡${select('alt-id','板卡',boardChoices)}</label>
    <p>${replace ? '用新网表更新当前版，移除该板原有对照。' : '添加或替换一份对照版。最多同时为四块板设置对照。'}按同板同名网继承当前的角色和电压域，新网需人工核对。</p>
    <div class="row">${file(replace?'replace-file':'alt-file','选择 .enet','.enet')}${!replace?file('alt-set','导入对照板数组','.json'):''}</div>
    ${!replace?alternatives.map((b,i)=>`<div class="item">${esc(b.name+' ['+b.id+']')}${btn('remove-alt','移除对照','','textbtn red','data-i="'+i+'"')}</div>`).join(''):''}
    <small>检查的是所选连接器。位号或原有针号消失时，请重新导入设计。</small>`;
}

export function compare(s,i) {
  const {fleet,alternatives,revisions} = s.data;
  const r=s.audit.matrix[i];
  const changes=alternatives.filter(b=>r.replaced.includes(b.id)).flatMap(b=>pinDelta(fleet.boards.find(t=>t.id===b.id),b));
  const lines = [];
  for (const [title,entry] of [['当前线序',r.before],['当前版候选',r.after],['通用候选',s.audit.universal?.[i]?.after]]) {
    if (!entry) continue;
    lines.push(`<h3>${title}　${flag(entry.status,verdictText(entry))}</h3>
      ${entry.issues.map(x=>`<p><b>${esc(x.harness)} / ${esc(x.id)}</b>　<code>${esc(x.code)}</code></p>`).join('')}
      ${entry.missing.map(x=>`<p>漏接 ${esc(x.board+' / '+x.ref+'.'+x.pin)}</p>`).join('')}`);
  }
  return `<p>${esc(variantLabel(fleet,r,alternatives,revisions))}</p>
    ${changes.length ? table(['板号','针脚','当前网络','对照网络'],changes.map(c=>row([esc(c.board),esc(c.ref+'.'+c.pin),esc(c.before??'—'),esc(c.after??'—')]))) :
    '<p class="muted">该组合没有相对于当前版的网名变化。</p>'}${lines.join('')}
    <p class="brief muted">这里仅对照针脚的网络变化。角色、域与共网关系仍参与每次判定。</p>`;
}

export function roleForm(s,i) {
  const n = netRows(s.data.fleet)[i];
  const tip = suggestion(s,n);
  return `<h3>${esc(n.net)}</h3><p>${esc(n.name+' ['+n.board+'] · '+n.ports.join('、'))}</p>
    ${tip?`<div class="notice">${ico('spark')}<div>${tip.source==='local'?'本地':'模型'}建议　<b>${esc(roleText[tip.role])}</b><br>${esc(tip.reason)}。请对照原理图独立确认。</div></div>`:''}
    <label>电气角色${select('role','电气角色',ROLES.map(r=>opt(r,roleText[r]+' / '+r,r===n.role)).join(''))}</label>
    <div class="duo">${field('domain','名义电压域',n.domain,'电源和信号需要两端同域','例如 3V3')}
      ${field('bus','功能组',n.bus,'可选，填写时两端要一致','例如 UART')}</div>
    <p class="brief muted">同板同名网的所有针脚将一起变更。其他板和已导入的对照板不会被修改。</p>
    <div class="actions">${btn('role-save','按填写内容保存','check',tip?'':'primary','data-i="'+i+'"')}
    ${tip?btn('role-take','确认采用 '+roleText[tip.role],'check','primary','data-i="'+i+'"'):''}</div>`;
}

export function modelForm(s) {
  const prompt=rolePrompt(s.data.fleet);
  const canReplay=s.data===s.initial && s.data.id==='unknown' && s.data.archive?.prompt===prompt;
  return `<p>先核对提示，再自行复制到选用的模型。模型只看到匿名编号和线索。把完整 JSON 回复粘贴回来，不包含代码围栏。每条建议仍需人工确认。</p>
    <label>发给模型的内容<textarea id="prompt" readonly rows="8">${esc(prompt)}</textarea></label>
    ${btn('copy-prompt','复制匿名提示','file','textbtn')}
    ${canReplay?`<div class="notice replay"><span>示例回放 · OpenAI Codex 宿主 GPT-6<br><small>载入已保存的原答，不会联网或确认角色。</small></span>
      ${btn('replay','载入原答','video')}</div>`:''}
    <label>模型原答<textarea id="reply" rows="5" maxlength="65536" placeholder="粘贴结构化 JSON"></textarea></label>
    <div class="actions">${btn('close','取消') + btn('parse-reply','校验并列出建议','spark','primary')}</div>`;
}

export function exporting(s) {
  const {plan,across} = s.audit;
  const docs = [
    ['download-session','工作区 JSON','包括当前设计与对照版，稍后可再次导入'],
    ['download-fleet','当前设计 JSON','用于命令行 fleet check'],
    ['report','复检报告 JSON','逐线判定、版本矩阵、候选和已导入的通断记录'],
    ['sheet-now','当前版核对单','独立 HTML，含接线图与每条改动，可打印为 PDF'],
  ];
  if (s.data.alternatives.length) docs.push(['download-alts','对照板 JSON','命令行配合 --alternatives 使用']);
  if (plan.status==='ready') docs.push(['download-plan','当前版候选 JSON','仅改变已用右端的线序']);
  if (across?.status==='ready') docs.push(['sheet-common','通用改线复核单','同时核对所有载入组合'],['download-common','通用候选 JSON','可作为新配置独立复检']);
  if (s.audit.report.summary.total) docs.push(['csv','通断模板 CSV','只对应当前设计。试排后请重新下载']);
  return `<p class="muted">文件保存到本机。工作区不包含模型回复或通断记录。报告可能包含导入的标识与记录，请按需分享。</p><div class="choose">
    ${docs.map(([action,label,tip])=>`<button data-act="${action}">${ico('save',19)}<div><b>${label}</b><small>${tip}</small></div></button>`).join('')}
    </div>`;
}
