import { createModel } from './model.mjs';
import { openComparison } from './compare-dialog.mjs';
import { parseJsonStrict, inspectEnet, parseEnet, isIdentifier } from '../enet.mjs';
import { makeStarter } from '../starter.mjs';
import { trialSwap } from '../trial.mjs';
import { esc, icon, roles } from '../report/shared.mjs';
import { renderPage } from '../report/view.mjs';
import { buildPreview } from '../explain/preview.mjs';

const tips = {
  A01: '主控板 J1 和初版子板 J2，以同号线束连接。先核对两端的角色。',
  A02: '两块板保持初版，只交换线束的第 1、4 线右端。请先断电复核。',
  A03: '沿用初版直连线，子板 J2 的 2、3 脚网络已对调。点击连线查看依据。',
  A04: '子板恢复初版针脚分配后重新导出。可与 A03 的第 2、3 线对照。',
  A05: '从初版配置移除第 3 线，保留两端的必接要求。',
  A06: '去掉右板 SENSOR_RX 的角色标注。网名仍在，收发方向需要确认。',
  A07: '尝试从子板查找 J9。位号无效时，停止本次检查并说明失败原因。',
  A08: '沿用 A03 的同一份改版子板网表，只改线束第 2、3 线的右端。',
};
const sides = ['left','right'];
const caption = {left:'左板', right:'右板'};
const $ = id => document.getElementById(id);
const json = obj => JSON.stringify(obj, null, 2) + '\n';
const option = (value, label, selected = false) =>
  `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
const button = (act, label, cls = '') =>
  `<button type="button" data-act="${act}" class="${cls}">${label}</button>`;
const power = role => ['power-in', 'power-out'].includes(role);
const LIMIT = 16 * 1024 * 1024;

async function digest(text) {
  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
}

async function readLocal(file) {
  if (!file || !file.size) throw Error('请选择非空的本地文件。');
  if (file.size > LIMIT) throw Error('单个文件不能超过 16 MiB。较大网表请用命令行检查。');
  const bytes = await file.arrayBuffer();
  try {
    // Keep an optional UTF-8 BOM for the input hash. parseJsonStrict handles it.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw Error('文件编码无效，请使用 UTF-8 的原生网表或配置。');
  }
}

function download(name, text, type) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], {type: type + ';charset=utf-8'}));
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function checkSize(side, pins) {
  if (pins.length > 128 || pins.some(p => p.pin.length > 128 || p.net.length > 256)) {
    throw Error(caption[side] + '的针脚数量或标签超出工作台范围。请改用 CLI 检查。');
  }
}

function loadCase(id, {left, right, config, fileNames, title}, allowError = false) {
  const initial = parseJsonStrict(config, '线束配置');
  let model, error;
  try {
    model = createModel(left, right, initial);
    const {report} = model.view();
    for (const side of sides) checkSize(side, report[side].pins);
  } catch (cause) {
    if (!allowError || cause.code !== 'REF_NOT_FOUND') throw cause;
    const {code, message, side} = cause;
    error = {code, message, side};
  }
  return {id, left, right, original:config, initial, fileNames, title, model, error};
}

function currentInput(item) {
  const state = item.model?.view();
  const config = state?.config ?? item.initial;
  const modified = JSON.stringify(item.initial) !== JSON.stringify(config);
  const configText = modified ? json(config) : item.original;
  const outcome = state?.report ?? {title:config.title, status:'error', error:item.error};
  return {modified, config, configText, outcome};
}

async function createReport(item, version) {
  const {modified, config, configText, outcome} = currentInput(item);
  const source = {mode:'offline', configHash: await digest(configText)};
  for (const side of sides) {
    source[side] = {file:item.fileNames[side], sha256:await digest(item[side])};
    if (outcome.status !== 'error') source[side].version = parseEnet(item[side], config[side].ref).version;
  }
  const report = {
    generator:'boardwire', schema:1, version, runId:crypto.randomUUID(), createdAt:new Date().toISOString(),
    ...(item.id !== 'custom' && !modified ? {sample:item.id} : {}), source, ...outcome,
  };
  const trial = trialSwap(config, item.left, item.right, outcome);
  if (trial) report.trial = trial;
  return {report, modified, configText};
}

function editLines(config, pins, trial) {
  const rows = pins.left.map((p, index) => {
    const wire = config.wires.find(w => w.left === p.pin);
    const options = [option('', '不连接', !wire)];
    for (const q of pins.right) {
      options.push(option(q.pin, config.right.ref + '.' + q.pin + ' · ' + (q.net || '无网络'), wire?.right === q.pin));
    }
    return `<tr><td>${esc(wire?.id ?? '—')}</td><td><b>${esc(config.left.ref)}.${esc(p.pin)}</b> · ${esc(p.net || '无网络')}</td>
      <td><select aria-label="${esc(config.left.ref)}.${esc(p.pin)} 对应的右针" data-link="${index}">${options.join('')}</select></td></tr>`;
  });
  return `<p>左针固定，按实物线序选右针。两条已接线会交换右端。若新增线要用已占用的右针，请先断开原线。</p>
    <div class="row">${button('same','同号直连')}${button('clear-lines','清空连线','danger')}
      ${trial ? button('use-trial', '试用交换 ' + trial.ids.map(esc).join('、') + ' 线') : ''}</div>
    <div class="table-wrap"><table><thead><tr><th>线号</th><th>左板 · ${esc(config.left.name)}</th><th>右板 · ${esc(config.right.name)}</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>
    <small>仅调整本次检查的线序声明。更改后点击「应用并复检」查看新结果，原理图和实物不会改变。</small>`;
}

function editBoard(config, side, pins) {
  const board = config[side];
  const rows = pins[side].map(({pin, net}, i) => {
    const ref = esc(board.ref + '.' + pin);
    const entry = Object.hasOwn(board.roles, net) ? board.roles[net] : {role:'unknown'};
    const choices = Object.entries(roles).map(([key, title]) => option(key, title, key === entry.role));
    return `<tr><td><b>${ref}</b></td><td>${esc(net || '无网络')}</td>
      <td>${net ? `<select aria-label="${ref} 角色" data-role="${i}">${choices.join('')}</select>` : '—'}</td>
      <td>${net && power(entry.role) ? `<input data-domain="${i}" type="text" value="${esc(entry.domain)}" aria-label="${ref} 电源域" placeholder="待确认">` : '—'}</td>
      <td><input type="checkbox" data-required="${i}" aria-label="${ref} 必接" ${board.required.includes(pin) ? 'checked' : ''}></td></tr>`;
  });
  return `<label>${caption[side]}名称<input type="text" data-name="${side}" value="${esc(board.name)}"></label>
    <p>同一块板上的同名网络共用角色。电源方向互补、两端确认同域才通过。无法确认请保留未知或空白。</p>
    <div class="table-wrap"><table><thead><tr><th>针脚</th><th>实际网络</th><th>网络角色</th><th>电源域</th><th>必接</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>`;
}

export function start({version, assets, frameAssets, comparisonAssets, files, entries, history}) {
  const cache = new Map();
  const panel = $('panel');
  const viewer = $('viewer');
  const comparisons = document.querySelectorAll('[data-act="compare"]');
  let current, shown, draft, editTab, importState, saveComparison;
  let sequence = 0, toastTimer;
  const notify = text => {
    clearTimeout(toastTimer);
    $('toast').textContent = text;
    $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3800);
  };
  function problem(text = '') {
    $('problem').textContent = text;
    $('problem').hidden = !text;
  }
  function open(name, title, content, footer = '') {
    panel.dataset.view = name;
    $('dialog-title').textContent = title;
    $('body').innerHTML = content;
    $('foot').innerHTML = footer;
    $('body').scrollTop = 0;
    problem();
    if (!panel.open) panel.showModal();
  }
  function navigation() {
    const list = Object.keys(entries);
    $('cases').innerHTML = list.map(id => `<button type="button" data-case="${id}" aria-current="${id === current.id}">
      <span>${id}</span><b>${esc(entries[id].title)}</b></button>`).join('');
    $('personal').hidden = !cache.has('custom');
    $('personal').setAttribute('aria-current', String(current.id === 'custom'));
    if (cache.has('custom')) list.push('custom');
    $('mobile-case').innerHTML = list.map(id => option(id, id === 'custom' ? '我的网表' :
      id + ' · ' + entries[id].title, current.id === id)).join('');
    $('current').textContent = current.id === 'custom' ? current.title : current.id + ' · ' + current.title;
    $('detail').textContent = tips[current.id] || (current.fileNames.left + ' × ' + current.fileNames.right);
  }
  async function show(id) {
    const ticket = ++sequence;
    shown = null;
    viewer.removeAttribute('srcdoc');
    $('loading').hidden = false;
    $('loading').textContent = '正在读取本地网表…';
    $('ai').disabled = $('edit').disabled = $('reset').disabled = $('export').disabled = true;
    for (const el of comparisons) el.disabled = true;
    $('modified').hidden = true;
    try {
      if (!cache.has(id)) {
        const e = entries[id];
        cache.set(id, loadCase(id, {
          title:e.title, fileNames:{left:e.left,right:e.right},
          left:files[e.left], right:files[e.right], config:files[e.config],
        }, id === 'A07'));
      }
      current = cache.get(id);
      navigation();
      if (!globalThis.crypto?.subtle || !crypto.randomUUID) {
        throw Error('请先把 HTML 下载到本机，再用新版 Edge、Chrome 或 Firefox 打开。');
      }
      const result = await createReport(current, version);
      if (ticket !== sequence) return;
      viewer.srcdoc = renderPage(result.report,frameAssets);
      shown = result;
      $('loading').hidden = true;
      $('modified').hidden = !result.modified;
      if (result.modified) $('detail').textContent = '当前显示本次编辑后的复检结果。点击「重置」可恢复原始配置。';
      $('edit').disabled = !current.model;
      for (const el of comparisons) el.disabled = !current.model;
      $('ai').disabled = result.report.status === 'error';
      $('reset').disabled = !result.modified;
      $('export').disabled = false;
    } catch (error) {
      if (ticket === sequence) $('loading').textContent = '未生成检查结论。' + error.message;
    }
  }

  function openImport() {
    importState = {};
    const fields = sides.map(side => `<fieldset class="stack"><legend>${caption[side]}</legend>
      <label>原生网表 .enet<input type="file" accept=".enet" id="${side}-file" data-file="${side}"></label>
      <label>连接器位号<select id="${side}-ref" disabled>${option('','请先选择网表')}</select></label>
      <small id="${side}-info">选择已保存的 JLCEDA 2.0.0 网表</small></fieldset>`);
    open('import', '导入本地网表', `<p>文件只在本页内存中处理。每个文件不超过 16 MiB，每端最多 128 针。</p>
      <div class="grid">${fields.join('')}</div>
      <label>线束配置 .json（可选）<input type="file" accept=".json" id="config-file" data-file="config"></label>
      <div class="row"><button id="remove-config" data-act="remove-config" hidden>移除配置</button>
        <small id="config-info">有配置时，按其中的位号、线序和角色读取。没有配置时，请分别选择位号，再编辑线序和角色。</small></div>
      <label class="check"><input type="checkbox" id="same-pins">我已核实实物是同号直连，用相同针号创建连线</label>
      <p class="note">没有配置时，默认所有针脚必接、角色未知、线束为空。核对图纸后再补全。${cache.has('custom') ? '成功载入将替换此前的「我的网表」，如需保留请先导出。' : ''}</p>`,
      button('close','取消') + button('load','载入并检查','primary'));
  }
  function updateImport() {
    const cfg = importState.config;
    const hasConfig = Boolean($('config-file').files.length);
    $('same-pins').disabled = hasConfig;
    $('remove-config').hidden = !hasConfig;
    $('config-info').textContent = hasConfig ? (cfg?.parsed ? '将使用配置所指定的连接器与线序。' : '需要有效配置，或清空文件选择。') :
      '没有配置时，请分别选择位号，再编辑线序和角色。';
    for (const side of sides) {
      const select = $(side + '-ref');
      const info = importState[side]?.info;
      const ref = cfg?.parsed?.[side]?.ref;
      select.disabled = !info || hasConfig;
      if (hasConfig && info) select.value = typeof ref === 'string' ? ref : '';
      $(side + '-info').textContent = !info ? '选择已保存的 JLCEDA 2.0.0 网表' :
        hasConfig && typeof ref === 'string' ? '配置指定位号 ' + ref :
          '已找到 ' + info.components.length + ' 个标注器件，重复位号和零针器件不能选取。';
    }
  }
  async function chooseFile(input) {
    const state = importState;
    const side = input.dataset.file;
    const file = input.files[0];
    const record = state[side] = {};
    problem();
    if (side !== 'config') $(side + '-ref').innerHTML = option('', '请选择连接器');
    updateImport();
    if (!file) return;
    if (side !== 'config') $(side + '-info').textContent = '正在读取网表…';
    try {
      const text = await readLocal(file);
      if (!panel.open || state !== importState || state[side] !== record) return;
      if (side === 'config') {
        record.parsed = parseJsonStrict(text, '线束配置');
      } else {
        const info = inspectEnet(text);
        if (!info.components.some(c => !c.ambiguous && c.pinCount > 0)) throw Error('没有可唯一定位且包含针脚的位号。');
        const select = $(side + '-ref');
        for (const c of info.components) {
          const entry = new Option(c.ref + ' · ' + c.pinCount + ' 针' + (c.ambiguous ? '（重复）' : ''), c.ref);
          entry.disabled = c.ambiguous || !c.pinCount;
          select.add(entry);
        }
        record.info = info;
      }
      record.text = text;
      record.name = file.name;
      updateImport();
    } catch (error) {
      if (state !== importState || state[side] !== record || !panel.open) return;
      record.problem = error.message;
      updateImport();
      problem((caption[side] || '配置') + '无法读取。' + error.message);
    }
  }
  async function importPair() {
    for (const side of [...sides,'config']) {
      const file = $(side + '-file').files[0];
      const record = importState[side];
      if (!file && side === 'config') continue;
      const label = caption[side] || '配置';
      if (!file) throw Error('请先选择' + label + '网表。');
      if (record?.problem) throw Error(label + '无法读取。' + record.problem);
      if (!record?.text) throw Error(label + '正在读取，请稍后再试。');
    }
    const {left, right, config} = importState;
    const manual = !config?.text;
    if (manual && (!$('left-ref').value || !$('right-ref').value)) throw Error('请分别选择两块板的连接器位号。');
    const data = manual ? json(makeStarter(left.text, right.text, $('left-ref').value, $('right-ref').value,
      {samePins:$('same-pins').checked})) : config.text;
    const item = loadCase('custom', {left:left.text, right:right.text, config:data, title:'我的网表',
      fileNames:{left:left.name,right:right.name}});
    cache.set('custom', item);
    panel.close();
    await show('custom');
    if (manual && current === item && shown) openEdit();
  }

  function openEdit() {
    if (!current?.model || !shown) return;
    const {config, report} = current.model.view();
    draft = {
      model:createModel(current.left, current.right, config),
      pins:{left:report.left.pins, right:report.right.pins},
    };
    editTab = 'lines';
    open('edit', '编辑线束', '', '<small id="preview-status" role="status"></small><span class="spacer"></span>' +
      button('close','取消') + button('apply','应用并复检','primary'));
    paintEdit();
  }
  function draftStatus() {
    const {report} = draft.model.view();
    const counts = report.counts;
    $('preview-status').textContent = counts ?
      `通过 ${counts.pass}　冲突 ${counts.conflict}　待确认 ${counts.review}　漏接端点 ${counts.missing}` :
      '请至少设置一条线或一个必接端点';
    $('foot').querySelector('[data-act="apply"]').disabled = !counts;
  }
  function paintEdit(preserve = false) {
    const {model, pins} = draft;
    const {config, report} = model.view();
    const body = $('body');
    const top = preserve ? body.scrollTop : 0;
    const left = preserve ? body.querySelector('.table-wrap')?.scrollLeft : 0;
    const scroll = preserve ? body.querySelector('.table-wrap')?.scrollTop : 0;
    const focus = preserve ? document.activeElement?.getAttribute('aria-label') : '';
    const tabLabels = {lines:'线序', left:'左板角色与必接针', right:'右板角色与必接针'};
    const tabs = Object.entries(tabLabels).map(([k,v]) =>
      `<button class="${editTab === k ? 'active' : ''}" data-tab="${k}" aria-pressed="${editTab === k}">${v}</button>`);
    const trial = trialSwap(config,current.left,current.right,report);
    body.innerHTML = '<div class="tabs" role="group" aria-label="编辑内容">' + tabs.join('') + '</div>' +
      (editTab === 'lines' ? editLines(config,pins,trial) : editBoard(config,editTab,pins));
    body.scrollTop = top;
    body.querySelector('.table-wrap').scrollLeft = left || 0;
    body.querySelector('.table-wrap').scrollTop = scroll || 0;
    if (focus) Array.from(body.querySelectorAll('[aria-label]')).find(el => el.getAttribute('aria-label') === focus)
      ?.focus({preventScroll:true});
    draftStatus();
  }
  function changeDraft(el) {
    const d = el.dataset;
    const {model,pins} = draft;
    const board = editTab;
    if (d.link !== undefined) model.connect(pins.left[d.link].pin, el.value || null);
    else if (d.name) {
      model.setName(board, el.value);
      draftStatus();
      return;
    } else if (d.required !== undefined) model.setRequired(board,pins[board][d.required].pin,el.checked);
    else if (d.role !== undefined) {
      const net = pins[board][d.role].net;
      const old = model.view().config[board].roles;
      model.setRole(board, net, el.value, power(el.value) && Object.hasOwn(old,net) ? old[net].domain : undefined);
    } else if (d.domain !== undefined) {
      const net = pins[board][d.domain].net;
      const role = model.view().config[board].roles[net].role;
      model.setRole(board,net,role,el.value);
      // Preserve focus while a pointer is moving to another control.
      for (const field of $('body').querySelectorAll('[data-domain]')) {
        if (pins[board][field.dataset.domain].net === net) field.value = el.value;
      }
      draftStatus();
      return;
    } else return;
    paintEdit(true);
  }

  function openAI() {
    if (!shown || shown.report.status === 'error') return;
    const {report} = shown;
    const prompt = buildPreview(report);
    const old = report.sample && history[report.sample];
    const same = old && !shown.modified && old.prompt === prompt &&
      old.source.configHash === report.source.configHash &&
      sides.every(side => old.source[side].sha256 === report.source[side].sha256);
    const previous = same ?
      `<h3>${esc(report.sample)} · 历史解读</h3>
       <p class="note">${esc(old.text)}</p>
       <small>OpenAI · ${esc(old.model)} 宿主实测记录。本次未调用模型，原始判定保持不变。</small>` :
      '<p class="note">本次输入没有绑定既往解读。可将下方提示交给自己的 AI 助手，按原报告逐项复核回答。</p>';
    open('ai', 'AI 解读 · 本地预览', `${previous}
      <label>本次脱敏提示<textarea id="prompt" readonly rows="10" spellcheck="false"></textarea></label>
      <small>J1、J2 代指左右两端。提示不含原始板名、网名、位号、路径或工程文件。连接关系、角色、线数和部分针号仍然可见。确认有权分享再发送。</small>`,
      button('close','关闭') + button('save-prompt','下载提示') + button('copy-prompt','复制提示','primary'));
    $('prompt').value = prompt;
  }

  async function copyPrompt() {
    const field = $('prompt');
    const control = $('foot').querySelector('[data-act="copy-prompt"]');
    try {
      await navigator.clipboard.writeText(field.value);
      control.textContent = '已复制';
    } catch {
      if (!field.isConnected) return;
      field.focus();
      field.select();
      control.textContent = '已选中，请手动复制';
    }
  }

  function openExport() {
    if (!shown) return;
    const entries = [
      ['html', '交互报告 · HTML', '含针脚图、逐线依据、打印功能和本次结果，下载后可离线打开。'],
      ['json', '检查结果 · JSON', '含网名、端点、时间和输入摘要，供脚本核对。'],
      ['config', '线束配置 · JSON', '保存位号、角色、必接针和线序。下次与两份原生网表一起导入。'],
    ];
    const list = entries.map(([key,title,description]) =>
      button('save-' + key, `<strong>${title}</strong><small>${description}</small>`)).join('');
    open('export','导出本次检查', `<div class="export-list">${list}</div>
      <p class="warn">报告和配置可能包含设计信息。对外分享前请先核对内容。</p>`,
      button('close','完成'));
  }
  function save(kind) {
    if (!shown) throw Error('请先完成本次检查。');
    const prefix = 'BoardWire-' + current.id + (shown.modified ? '-edited' : '');
    if (kind === 'html') download(prefix + '-report.html', renderPage(shown.report, assets), 'text/html');
    if (kind === 'config') download(prefix + '-config.json',shown.configText,'application/json');
    if (kind === 'json') download(prefix + '-report.json',json(shown.report),'application/json');
  }
  function help() {
    open('help','使用说明与 CLI', `<h3>用三个案例核对改版</h3>
      <p>先选 A01 看初版直连，再选 A03 查看改版后的两条方向冲突。打开「编辑线束」，把 J1.2 的右端改成 J2.3，核实第 3 线的变化。点击「应用并复检」，与 A08 对照。</p>
      <p>点击「子板换版对照」（小屏为「对照」），A03 默认与初版子板对照。导入自己的网表后，可另选一份旧版右板网表。两次复核共用当前左板、线序、角色与必接针。</p>
      <h3>检查自己的线束</h3>
      <p>导入嘉立创 EDA 专业版保存的两份原生网表，选择两端位号。按实际设计标注电源域和角色，核对针号、必接端点和线束观察面。角色缺失时保持待确认。</p>
      <p class="note">示例和「我的网表」各自保留本次编辑。刷新或关闭网页会清空改动，记得先导出配置。单个文件最多 16 MiB，每端最多 128 针。</p>
      <h3>用 CLI 直接读取工程</h3>
      <p>下载完整仓库，在根目录使用 Node.js 22.13 或更新版本执行。只有带 <code>--live</code> 的示例需要安装嘉立创 EDA 专业版。A03 返回 1 表示发现错接。</p>
      <pre><code>node bin/boardwire.mjs demo A03 --out out/A03
node bin/boardwire.mjs demo A03 --live --out out/live-A03
node tools/verify.mjs</code></pre>
      <p>读取已保存的工程副本，不改源图。具体操作见仓库中的 README.md 和 docs/eda.md。「AI 解读」仅展示本地脱敏提示和匹配样例的历史回答。API 调用需在 CLI 另行确认。</p>
      <p class="warn">这里只核对已声明的连接关系，不验证实物通断、电气额定值、信号完整性或上电安全。</p>`,
      button('close','知道了','primary'));
  }

  // Keep the rejected text visible until it is corrected or the draft is cancelled.
  // In particular, a blur immediately before Apply must not commit the old value.
  function validateEditField(el) {
    const isDomain = el.hasAttribute('data-domain');
    const valid = (isDomain && el.value === '') || isIdentifier(el.value);
    const message = isDomain ? '电源域不能含首尾空格或控制字符，未知时可留空。' :
      '板名不能为空，也不能带首尾空格或控制字符。';
    el.setCustomValidity(valid ? '' : message);
    el.setAttribute('aria-invalid', String(!valid));
    if (!valid) {
      el.setAttribute('aria-describedby','problem');
      for (const other of $('body').querySelectorAll('button:enabled, input:enabled, select:enabled')) {
        if (other !== el) { other.disabled = true; other.dataset.lock = 'true'; }
      }
      $('foot').querySelector('[data-act="apply"]').disabled = true;
      problem(message);
    } else {
      el.removeAttribute('aria-describedby');
      for (const other of $('body').querySelectorAll('[data-lock]')) {
        other.disabled = false;
        delete other.dataset.lock;
      }
      draftStatus();
      problem();
    }
    return valid;
  }

  async function act(el) {
    const a = el.dataset.act;
    problem();
    if (el.dataset.case) return show(el.dataset.case);
    if (el.dataset.tab) { editTab = el.dataset.tab; return paintEdit(); }
    if (a === 'custom') return show('custom');
    if (a === 'close') return panel.close();
    if (a === 'help') return help();
    if (a === 'import') return openImport();
    if (a === 'load') return importPair();
    if (a === 'remove-config') {
      $('config-file').value = '';
      return chooseFile($('config-file'));
    }
    if (a === 'compare' && shown && current.model) {
      saveComparison = openComparison({item:current, shown, files, entries, assets:comparisonAssets,
        open, problem, readLocal, digest, download, checkSize});
      return;
    }
    if (a === 'diff-html' || a === 'diff-json') return saveComparison?.(a.slice(5));
    if (a === 'ai') return openAI();
    if (a === 'copy-prompt') return copyPrompt();
    if (a === 'save-prompt') return download('BoardWire-' + current.id + (shown.modified ? '-edited' : '') + '-prompt.txt',$('prompt').value,'text/plain');
    if (a === 'edit') return openEdit();
    if (a === 'export') return openExport();
    if (a?.startsWith('save-')) return save(a.slice(5));
    if (a === 'reset') {
      open('reset','恢复原始配置', '<p>放弃当前案例的线序、角色和必接针调整，恢复最初载入的配置？其他案例会保留。</p>',
        button('close','取消') + button('do-reset','恢复原始配置','primary'));
    }
    if (a === 'do-reset') {
      current.model = createModel(current.left,current.right,current.initial);
      panel.close();
      return show(current.id);
    }
    if (a === 'apply') {
      const {config} = draft.model.view();
      // Revalidate from the original netlists independently of editor state.
      current.model = createModel(current.left,current.right,config);
      panel.close();
      return show(current.id);
    }
    if (a === 'same' || a === 'clear-lines' || a === 'use-trial') {
      const {model} = draft;
      if (a === 'same') model.samePins();
      if (a === 'clear-lines') model.disconnectAll();
      if (a === 'use-trial') {
        const {config,report} = model.view();
        const candidate = trialSwap(config,current.left,current.right,report);
        if (!candidate) throw Error('试换条件已经改变，请重新检查。');
        const [change] = candidate.changes;
        model.connect(change.left,change.after);
      }
      paintEdit(true);
    }
  }
  document.addEventListener('click', event => {
    const el = event.target.closest('button');
    if (!el || el.disabled) return;
    act(el).catch(error => panel.open ? problem(error.message) : notify(error.message));
  });
  document.addEventListener('input', event => {
    if (panel.open && panel.dataset.view === 'edit' && event.target.matches('[data-name],[data-domain]')) {
      validateEditField(event.target);
    }
  });
  document.addEventListener('change', event => {
    const el = event.target;
    if (el.id === 'mobile-case') return void show(el.value);
    if (!panel.open) return;
    if (el.dataset.file) return void chooseFile(el);
    if (panel.dataset.view !== 'edit') return;
    if (el.matches('[data-name],[data-domain]') && !validateEditField(el)) return;
    problem();
    try { changeDraft(el); }
    catch (error) { paintEdit(true); problem(error.message); }
  });
  panel.addEventListener('close', () => {
    if (panel.open) return;
    draft = importState = saveComparison = null;
    $('body').replaceChildren();
    $('foot').replaceChildren();
    problem();
  });
  $('version').textContent = 'v' + version;
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  show('A03');
}
