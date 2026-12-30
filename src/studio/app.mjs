import {parseJsonStrict, isRecord} from '../enet.mjs';
import {analyze,previewPlan,chosenPlan,EDITION} from '../fleet/analyze.mjs';
import {extractBoard,availablePorts,straightHarness,connectorAt,swapTarget,editNet} from '../fleet/ports.mjs';
import {reviseBoard} from '../fleet/matrix.mjs';
import {validateFleet} from '../fleet/engine.mjs';
import {measurementTemplate,checkMeasurements} from '../fleet/continuity.mjs';
import {confirmRole,parseRoleReply,suggestRoles,rolePrompt} from '../fleet/roles.mjs';
import {sheet} from '../fleet/sheet.mjs';
import {designText} from '../fleet/storage.mjs';
import {btn} from './ui.mjs';
import {shell,netRows,suggestion,previewView} from './views.mjs';
import {dialogWrap,help,limits,loading,choosePorts,boardMenu,pins,sites,newLink,editCable,versions,compare,roleForm,modelForm,exporting} from './dialogs.mjs';

const format='boardwire-set/2';
const element = id => document.getElementById(id);
const val = id => element(id).value;
const copy = data => structuredClone(data);
const encode = data => JSON.stringify(data,null,2)+'\n';
function must(ok,message) {
  if (!ok) throw Object.assign(new Error(message),{code:'STUDIO_INPUT'});
}

function saveAs(name, data, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([typeof data === 'string' ? data : encode(data)],{type:type+';charset=utf-8'}));
  const link = document.createElement('a');
  link.href=url;
  link.download='BoardWire-'+name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),15000);
}

function workspace(data) {
  if (data?.schema === 2) return {fleet:validateFleet(data), alternatives:[]};
  must(isRecord(data) && data.format===format &&
    Object.keys(data).every(k=>['format','fleet','alternatives'].includes(k)) && Array.isArray(data.alternatives),
  '请选择整机工作区或 schema 2 配置。报告和双板旧版文件不能作为多板配置打开。');
  return {fleet:validateFleet(data.fleet),alternatives:data.alternatives};
}

function inspect(data) {
  const {fleet,alternatives} = data;
  validateFleet(fleet);
  must(Array.isArray(alternatives) && alternatives.length<=4 && alternatives.every(isRecord),'请提供 0 到 4 块对照板。');
  if (alternatives.length) validateFleet({schema:2,title:'对照板',boards:alternatives,harnesses:[]});
  must(fleet.boards.length <= 96 && fleet.harnesses.length <= 128,'工作台一次至多载入 96 块板与 128 条线束。');
  designText({format,fleet,alternatives});
  const audit=analyze(fleet,alternatives);
  return audit;
}

export function start(cases) {
  const root=element('root'), dlg=element('dialog'), feedback=element('feedback');
  const media=window.matchMedia('(max-width: 620px)');
  const s={tab:'wires',small:media.matches,cable:0,trace:0,common:false,history:[],filter:false,
    suggestions:[],measure:null,csv:undefined};
  let timer, ticket=0, pending;
  function clearToast() {
    clearTimeout(timer);
    feedback.className='';feedback.textContent='';
  }
  function toast(text, error=false) {
    clearTimeout(timer);
    feedback.textContent=text;
    feedback.className=error?'show problem':'show';
    timer=setTimeout(()=>{feedback.className='';feedback.textContent='';},error?9500:3300);
  }
  function report(error) {
    const message=error?.code && typeof error.code==='string' ? error.message : '操作未完成，请确认文件类型和输入。';
    if (dlg.open) element('dialog-alert').textContent=message;
    else toast(message,true);
  }
  function hasWork() {
    return s.data !== s.initial || !s.data.id || !!s.csv || s.suggestions.length > 0;
  }
  function render(reset=false) {
    root.innerHTML=shell(s,cases);
    if (reset) {
      window.scrollTo({top:0,behavior:'instant'});
      element('headline').focus({preventScroll:true});
    }
  }
  function modal(title,content) {
    dlg.innerHTML=dialogWrap(title,content);
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop=0;
    dlg.querySelector('.dlgbody').scrollTop=0;
  }
  function close() {
    ticket++;
    if (dlg.open) dlg.close();
    dlg.replaceChildren();
    s.upload=null;s.edit=null;pending=null;
  }
  function verify(title,text,action) {
    pending=action;
    modal(title,'<p>'+text+'</p><div class="actions">'+btn('close','取消')+btn('proceed','继续','','primary')+'</div>');
  }
  function currentData(data, audit, opts={}) {
    close();clearToast();
    s.data=data;
    s.audit=audit;
    s.suggestions=opts.keep || [];
    s.csv=undefined;s.measure=null;
    s.common=false; s.filter=false;
    s.cable=Math.max(0,Math.min(opts.cable??0, data.fleet.harnesses.length-1));
    const members=audit.report.wires.filter(w=>w.harness===data.fleet.harnesses[s.cable]?.id);
    s.trace=opts.trace ?? Math.max(0,members.findIndex(w=>w.status!=='pass'));
    s.tab=opts.tab || 'wires';
    render(opts.reset!==false);
  }
  function load(data) {
    const next=copy(data);
    const audit=inspect(next);
    s.history=[];
    s.initial=next;
    currentData(next,audit);
  }
  function commit(data,text,opts={}) {
    const audit=inspect(data);
    s.history.push(s.data);
    if (s.history.length>16) s.history.shift();
    const hadCSV=!!s.measure;
    currentData(data,audit,{cable:s.cable,tab:s.tab,reset:false,...opts});
    toast(text+(hadCSV?'　已清除旧通断记录。':''));
  }
  function patch(fleet,text,opts) { commit({...s.data,fleet},text,opts); }
  function movePage(tab) {
    close();clearToast();
    s.tab=tab;
    render(true);
  }
  function aim(i) {
    s.trace=i;
    render();
    const g=document.querySelector('.traces [data-trace="'+i+'"]');
    if (g) g.scrollIntoView({block:'center',inline:'nearest'});
  }
  function beginEdit(harness,index) {
    const f=s.data.fleet;
    s.edit={harness:copy(harness),index,left:connectorAt(f,harness.left).pins,right:connectorAt(f,harness.right).pins};
    modal('编辑线束',editCable(s));
  }
  function syncWires() {
    const h=s.edit.harness;
    h.wires.forEach((w,i)=>{
      if (w.locked) return;
      for (const key of ['id','left','right']) w[key]=dlg.querySelector('[data-'+key+'="'+i+'"]').value;
    });
    return h;
  }
  function addWire() {
    const h=syncWires();
    const free=side=>s.edit[side].find(p=>!h.wires.some(w=>w[side]===p.pin))?.pin;
    const left=free('left'),right=free('right');
    must(left&&right&&h.wires.length<128,'没有可用的左右空位，或该线束已达到 128 根线。');
    let id=1;
    while (h.wires.some(w=>w.id===String(id))) id++;
    h.wires.push({id:String(id),left,right});
    modal('编辑线束',editCable(s));
    dlg.querySelector('.edit-lines tbody tr:last-child input').focus();
  }
  function saveRole(index,useTip) {
    const f=s.data.fleet, n=netRows(f)[index], tip=suggestion(s,n);
    const domain=val('domain'), bus=val('bus');
    const metadata={...(domain && {domain}),...(bus && {bus})};
    const next=useTip ? confirmRole(f,{...tip,...metadata}) : editNet(f,n.board,n.net,{role:val('role'),...metadata});
    patch(next,'已按当前声明重新核对。',{keep:s.suggestions.filter(t=>t!==tip)});
  }
  async function referenceOf(fleet,alternatives) {
    // Same byte sequence and short reference as the offline CLI.
    const bytes=new TextEncoder().encode(encode({fleet,alternatives}));
    const hash=await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(hash).slice(0,8),v=>v.toString(16).padStart(2,'0')).join('');
  }
  async function printable(fleet,alternatives,options) {
    const reference=await referenceOf(fleet,alternatives);
    saveAs(options.common?'common.html':'sheet.html',sheet(fleet,alternatives,{...options,reference}),'text/html');
  }
  function exportsFor(action) {
    const {fleet,alternatives,revisions}=s.data;
    const options={csv:s.csv,revisions};
    switch(action) {
      case 'download-session':saveAs('workspace.json',designText({format,fleet,alternatives})); break;
      case 'download-fleet':saveAs('fleet.json',designText(fleet));break;
      case 'download-alts':saveAs('alternatives.json',designText(alternatives));break;
      case 'download-plan':
      case 'download-common':{
        const common=action==='download-common';
        const p=previewPlan(fleet,s.audit,common);
        must(p,'当前没有这样的候选。');
        saveAs(common?'common.json':'candidate.json',designText(p.candidate));
        break;
      }
      case 'report': {
        const payload={version:EDITION,revisions:revisions??{},fleet,alternatives,...s.audit,measurement:s.measure};
        referenceOf(fleet,alternatives).then(reference=>saveAs('audit.json',{reference,...payload})).catch(report);
        break;
      }
      case 'sheet':
      case 'sheet-now':
      case 'sheet-common': {
        const common=action==='sheet'?s.common:action==='sheet-common';
        printable(fleet,alternatives,{...options,common}).catch(report);
        break;
      }
      case 'csv':saveAs('continuity.csv',measurementTemplate(fleet),'text/csv');break;
      default: return false;
    }
    return true;
  }

  function action(key,control) {
    const n=Number(control.dataset.i);
    const {fleet,alternatives}=s.data;
    const h=fleet.harnesses[s.cable];
    const next=()=>copy(fleet);
    if (exportsFor(key)) return;
    switch(key) {
      case 'proceed': {const act=pending;pending=null;act();break;}
      case 'close':close();break;
      case 'nav':movePage(control.dataset.tab);break;
      case 'help':modal('操作指南',help());break;
      case 'limits':modal('最少改针的计算范围',limits());break;
      case 'load':modal('导入工程',loading());break;
      case 'export':modal('导出到本机',exporting(s));break;
      case 'boards':modal('板卡与线束',boardMenu(s));break;
      case 'reset':verify('重置当前设计','还原到载入时的状态。当前编辑、通断记录与未采用建议会清除。',()=>load(s.initial));break;
      case 'undo': {
        if (!s.history.length) return;
        const last=s.history.at(-1), audit=inspect(last);
        s.history.pop();
        currentData(last,audit,{cable:s.cable,tab:s.tab,reset:false});
        toast('已撤销上一步，按还原后的设计复检。');break;
      }
      case 'cable': {
        s.cable=n;
        s.trace=Math.max(0,s.audit.report.wires.filter(w=>w.harness===fleet.harnesses[n].id).findIndex(w=>w.status!=='pass'));
        render();break;
      }
      case 'focus':aim(n);break;
      case 'lock': {
        const f=next(), w=f.harnesses[s.cable].wires[n];
        w.locked=!w.locked;
        patch(f,w.locked?'端子已锁定，重新计算候选。':'已解除锁定。',{trace:n});
        break;
      }
      case 'scope':s.common=control.dataset.common==='1';render();break;
      case 'common-preview':s.common=true;
        // Use the same verified preview for both scopes.
      case 'preview':modal(s.common?'预览通用线序':'预览当前版改线',previewView(s));break;
      case 'accept': {
        const p=chosenPlan(s.audit,s.common);
        must(!p.ambiguous || element('other-choice')?.checked,'请先确认同分选择。');
        const {candidate}=previewPlan(fleet,s.audit,s.common);
        patch(candidate,'已在副本试排并整机复检。',{tab:'wires',reset:true});
        break;
      }
      case 'compare':modal('版次差异与复验',compare(s,n));break;
      case 'alt':modal('设置对照版',versions(s,false));break;
      case 'rebind':modal('更新当前板卡',versions(s,true));break;
      case 'remove-alt':commit({fleet,alternatives:alternatives.filter((_,i)=>i!==n)},'已移除对照，矩阵已更新。',{tab:'versions'});break;
      case 'pins':modal('核对必接针',pins(s,n));break;
      case 'save-pins': {
        const f=next();
        dlg.querySelectorAll('[data-pin]').forEach(input=>{
          const [i,j]=input.dataset.pin.split(':').map(Number);
          f.boards[n].connectors[i].pins[j].required=input.checked;
        });
        patch(f,'必接端点已更新。');break;
      }
      case 'add-link':modal('添加线束',newLink(s));break;
      case 'make-link': {
        const ports=sites(fleet), left=ports[Number(val('left'))],right=ports[Number(val('right'))];
        const id=val('new-cable-id'), name=val('new-cable-name');
        const draft=control.dataset.manual ? {id,name,left,right,wires:[]} : straightHarness(fleet,id,name,left,right);
        validateFleet({...fleet,harnesses:[...fleet.harnesses,{...draft,wires:[]}]});
        beginEdit(draft,-1);break;
      }
      case 'link-edit':beginEdit(fleet.harnesses[n],n);break;
      case 'remove-wire': {
        const edit=syncWires();
        must(!edit.wires[n].locked,'不能移除锁定线。');
        edit.wires.splice(n,1);
        modal('编辑线束',editCable(s));break;
      }
      case 'more-wire':addWire();break;
      case 'del-link': {
        const i=s.edit.index;
        must(i>=0 && !fleet.harnesses[i].wires.some(w=>w.locked),'线束持有锁定项。');
        verify('移除线束','仅在当前副本移除这条线束，必接端点将重新检查。',()=>{
          const f=next();f.harnesses.splice(i,1);
          patch(f,'线束已移除。',{tab:'wires',reset:true});
        });
        break;
      }
      case 'save-link': {
        const f=next(), edit=syncWires(), i=s.edit.index<0?f.harnesses.length:s.edit.index;
        must(edit.wires.length,'请至少添加一根线。');
        f.harnesses[i]=edit;
        patch(f,'已按新线序复检。',{tab:'wires',cable:i,reset:true});
        break;
      }
      case 'take-ports': {
        const refs=[...dlg.querySelectorAll('[data-part]:checked')].map(x=>s.upload.parts[Number(x.dataset.part)].ref);
        const board=extractBoard(val('board-id'),val('board-name'),s.upload.bytes,refs);
        if(s.upload.fresh) {
          const data={fleet:{schema:2,title:'自建方案',boards:[board],harnesses:[]},alternatives:[]};
          inspect(data);
          const startNew=()=>{load(data);modal('板卡与线束',boardMenu(s));};
          if (hasWork()) verify('新建工作区','当前编辑和通断记录将被替换。需要保留时请取消并先导出。',startNew);
          else startNew();
          break;
        } else {
          const f=next();
          f.boards.push(board);
          commit({fleet:f,alternatives},'板卡已载入。',{tab:'wires'});
        }
        modal('板卡与线束',boardMenu(s));break;
      }
      case 'local-tips': {
        s.suggestions=suggestRoles(fleet);
        render();toast('已列出 '+s.suggestions.length+' 条本地建议，请核对后逐条采用。');break;
      }
      case 'edit-role':modal('核对网络角色',roleForm(s,n));break;
      case 'role-save':saveRole(n,false);break;
      case 'role-take':saveRole(n,true);break;
      case 'model':modal('AI 辅助核对',modelForm(s));break;
      case 'replay': {
        const archive=s.data.archive;
        must(s.data===s.initial && s.data.id==='unknown' && archive && archive.prompt===rolePrompt(fleet),
          '回放仅适用于未编辑的「角色待核对」示例。');
        const reply=element('reply');
        must(!reply.value.trim(),'答复框已有内容，清空后可载入原答。');
        reply.value=archive.reply;
        reply.focus();
        reply.scrollIntoView({block:'nearest'});
        break;
      }
      case 'copy-prompt': {
        const text=element('prompt');
        text.select();
        const done=msg=>{if(dlg.open)element('dialog-alert').textContent=msg;};
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(text.value).then(()=>done('提示已复制。'),()=>done('提示已选中，请手动复制。'));
        } else done('提示已选中，请手动复制。');
        break;
      }
      case 'parse-reply': {
        const batch=parseRoleReply(fleet,val('reply'));
        s.suggestions=batch;
        close();render();toast('已校验 '+batch.length+' 条模型建议。尚未修改任何角色。');
        break;
      }
    }
  }

  async function importFile(input) {
    const file=input.files[0];
    input.value='';
    if (!file) return;
    const request=++ticket;
    const kind=input.id;
    const {fleet,alternatives}=s.data;
    const board=element('alt-id')?fleet.boards[Number(val('alt-id'))]:null;
    const json=['workspace','alt-set'].includes(kind);
    const max=json||kind==='reading'?8:64;
    if (kind==='reading') {s.measure=null;s.csv=undefined;render();}
    must(file.size && file.size <= max*1024**2,'请选择非空文件，大小不超过 '+max+' MiB。');
    const bytes=new Uint8Array(await file.arrayBuffer());
    if (request!==ticket || (!dlg.open && kind!=='reading') || s.data.fleet!==fleet) return;
    switch(kind) {
      case 'workspace': {
        const data=workspace(parseJsonStrict(bytes,'工作区'));
        inspect(data);
        if (hasWork()) verify('更换工作区','当前未导出的编辑和测量记录将被替换。',()=>load(data));
        else load(data);
        break;
      }
      case 'alt-set':
        commit({fleet, alternatives:parseJsonStrict(bytes,'对照板')},'已更新对照组。',{tab:'versions',reset:true});break;
      case 'fresh':
      case 'append': {
        const parts=availablePorts(bytes);
        must(parts.length,'没有可用的连接器，请检查元件位号和引脚信息。');
        s.upload={bytes,parts,fresh:kind==='fresh'};
        modal('载入原生网表',choosePorts(s));break;
      }
      case 'alt-file':
      case 'replace-file': {
        const next=reviseBoard(fleet,board.id,bytes);
        const alts=alternatives.filter(b=>b.id!==board.id);
        if (kind==='alt-file') {
          alts.push(next.boards.find(b=>b.id===board.id));
          commit({fleet,alternatives:alts},'对照网表已载入。',{tab:'versions',reset:true});
        } else commit({fleet:next,alternatives:alts},'板卡已更新，请核对继承的同名网络声明。',{tab:'wires',reset:true});
        break;
      }
      case 'reading': {
        let text;
        try { text=new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
        catch { must(false,'请选择 UTF-8 CSV 表。'); }
        const result=checkMeasurements(fleet,text);
        s.measure=result;s.csv=text;render();
        toast('已核对所填记录，原设计判定保持不变。');
        break;
      }
    }
  }

  function trigger(control) {
    if (!control || control.disabled) return;
    const output=element('dialog-alert');
    if (output) output.textContent='';
    if (control.hasAttribute('data-trace')) aim(Number(control.dataset.trace));
    else action(control.dataset.act,control);
  }
  document.addEventListener('click',e=>{
    try {
      const b=e.target.closest('[data-act],[data-trace]');
      if (b) trigger(b);
    } catch (err) {report(err);}
  });
  document.addEventListener('change',e=>{
    const el=e.target;
    try {
      if(el.type==='file') {
        importFile(el).catch(error=>{
          const why=error?.code && typeof error.code==='string' ? error.message : '请核对文件编码和内容。';
          report(Object.assign(new Error('导入未完成，当前设计未变。'+why),{code:'IMPORT_FAILED'}));
        });
      } else if(el.id==='preset') {
        const selected=cases.find(x=>x.id===el.value);
        if (!selected) return;
        el.value=s.data.id??'custom';
        if (hasWork()) {
          verify('切换示例','当前编辑、未采用建议和通断记录将清除。需要保留时请先导出。',()=>load(selected));
        } else load(selected);
      } else if (el.id==='filter') {s.filter=el.checked;render();}
      else if (el.id==='other-choice') dlg.querySelector('[data-act="accept"]').disabled=!el.checked;
      else if (el.hasAttribute('data-target')) {
        const {fleet}=s.data;
        const i=Number(el.dataset.target), h=fleet.harnesses[s.cable];
        const w=h.wires[i], pin=el.value;
        el.value=w.right;
        patch(swapTarget(fleet,h.id,w.id,pin),'已更新目标针并整组复检。',{trace:i});
      }
    } catch(err) {report(err);}
  });
  dlg.addEventListener('cancel',e=>{e.preventDefault();close();});
  media.addEventListener('change',e=>{s.small=e.matches;render();});
  const selected=cases.find(c=>c.id===location.hash.slice(1));
  load(selected || cases[0]);
  if (selected?.id==='unknown') movePage('roles');
  if (selected?.id==='common') movePage('versions');
}
