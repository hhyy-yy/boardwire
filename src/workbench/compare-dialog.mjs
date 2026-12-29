import { compareRight } from '../compare.mjs';
import { parseJsonStrict } from '../enet.mjs';
import { esc } from '../report/shared.mjs';
import { renderComparison } from './compare-view.mjs';

function provenance(entry) {
  const b = entry.source;
  const items = [
    ['左板', b.left.sha256], ['对照右板', b.before.sha256],
    ['当前右板', b.current.sha256], ['线束配置', b.configHash],
  ];
  return `<details class="diff-source"><summary>输入摘要 · SHA-256</summary>
    <dl>${items.map(([label,hash]) => `<dt>${label}</dt><dd>${esc(hash)}</dd>`).join('')}
    <dt>当前运行编号</dt><dd>${esc(entry.runId)}</dd></dl></details>`;
}

// No script or remote assets are needed when sharing a comparison.
export function comparisonPage(entry, assets) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${assets.policy}">
<title>子板换版对照 · 板间对线</title><style>${assets.css}</style></head>
<body><main class="diff-page"><header><b>BoardWire · 板间对线</b><span>v${esc(entry.version)}　${esc(entry.createdAt)}</span></header>
<h1>子板换版对照</h1>
<p>固定左板、线束和角色声明，只替换右板网表。对照方向为对照右板 → 当前右板。</p>
${renderComparison(entry.diff,entry.names)}
${provenance(entry)}</main></body></html>`;
}

// Each open dialog owns its reads. A later selection, a failed import or a
// closed/reopened panel can never leave the previous result downloadable.
export function openComparison({item, shown, files, entries, assets, open, problem, readLocal, digest, download, checkSize}) {
  const local = item.id === 'custom';
  const report = shown.report;
  const config = parseJsonStrict(shown.configText, '线束配置');
  const choices = [
    ['A01','初版'], ['A03','改版'], ['A04','恢复版'],
  ];
  const initial = item.id === 'A04' ? 'A03' : 'A01';
  const chooser = local ? '' : `<label for="compare-select">对照右板</label>
    <select id="compare-select">${choices.map(([id,label]) =>
      `<option value="${id}"${id===initial ? ' selected' : ''}>${label} · ${esc(entries[id].right)}</option>`).join('')}
      <option value="file">选择本地网表…</option>
    </select>`;
  open('compare','子板换版对照',
    `<p class="diff-guide">沿用当前左板、线序和角色，仅更换右板网表。两版都读取 <strong>${esc(config.right.ref)}</strong>，当前报告不改动。</p>
    <div class="diff-control">${chooser}
      <label id="compare-upload"${local ? '' : ' hidden'}>对照网表
        <input type="file" id="compare-file" accept=".enet">
      </label>
    </div>
    <div id="compare-result" role="region" aria-label="两版检查结果" aria-live="polite"></div>`,
    '<small>含文件名及网络，请审阅后分享。</small><span class="spacer"></span>' +
    '<button data-act="close">关闭</button><button data-act="diff-json" disabled>导出 JSON</button>' +
    '<button class="primary" data-act="diff-html" disabled>保存对照页</button>');
  const panel = document.getElementById('panel');
  const result = document.getElementById('compare-result');
  const select = document.getElementById('compare-select');
  const upload = document.getElementById('compare-upload');
  const input = document.getElementById('compare-file');
  const buttons = panel.querySelectorAll('[data-act^="diff-"]');
  let sequence = 0, record;
  async function refresh() {
    const ticket = ++sequence;
    const active = () => ticket === sequence && panel.open && result.isConnected;
    const source = select?.value ?? 'file';
    record = null;
    for (const button of buttons) button.disabled = true;
    problem();
    upload.hidden = source !== 'file';
    if (upload.hidden) input.value = '';
    result.replaceChildren();
    if (source === 'file' && !input.files.length) {
      result.innerHTML = `<p class="note">当前右板为 ${esc(item.fileNames.right)}。请选同一接口的另一版 .enet 文件，大小不超过 16 MiB。对照使用当前角色声明，新增网名若未声明会保留未知。</p>`;
      return;
    }
    result.textContent = '正在按同一线序复检两版网表…';
    try {
      const beforeName = source === 'file' ? input.files[0].name : entries[source].right;
      const beforeText = source === 'file' ? await readLocal(input.files[0]) : files[beforeName];
      if (!active()) return;
      const diff = compareRight(config, item.left, beforeText, item.right);
      checkSize('right', diff.before.right.pins);
      const beforeHash = await digest(beforeText);
      if (!active()) return;
      const names = {leftName:item.fileNames.left, beforeName, currentName:item.fileNames.right};
      const data = {
        generator:'boardwire-compare', schema:1, version:report.version,
        runId:report.runId, createdAt:new Date().toISOString(), names,
        source:{
          left:report.source.left, current:report.source.right, configHash:report.source.configHash,
          before:{file:beforeName, version:'2.0.0', sha256:beforeHash},
        },
        diff,
      };
      result.innerHTML = renderComparison(diff,names) + provenance(data);
      record = data;
      for (const button of buttons) button.disabled = false;
    } catch (error) {
      if (!active()) return;
      result.replaceChildren();
      const side = error.phase === 'current' ? '当前版' : '对照版';
      problem(side + '未生成对照结果。' + (error.code ? '[' + error.code + '] ' : '') + error.message);
    }
  }
  select?.addEventListener('change',refresh);
  input.addEventListener('change',refresh);
  void refresh();
  return kind => {
    if (!record || !panel.open || !result.isConnected) throw Error('请先选择有效的对照网表。');
    const name = 'BoardWire-' + item.id + '-comparison';
    if (kind === 'json') download(name + '.json', JSON.stringify(record,null,2) + '\n','application/json');
    if (kind === 'html') download(name + '.html',comparisonPage(record,assets),'text/html');
  };
}
