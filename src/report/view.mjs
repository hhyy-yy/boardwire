import { diagram } from './diagram.mjs';
import { esc, icon, labels, badge, roleOf, terminal } from './shared.mjs';

const brand = `<svg class="logo" width="38" height="38" viewBox="0 0 38 38" fill="none" aria-hidden="true">
  <rect width="38" height="38" rx="10" fill="#112942"/>
  <g stroke-width="2.4" stroke-linecap="round">
    <path d="M8 12h5c6 0 6 14 12 14h5" stroke="#FFFFFF"/>
    <path d="M8 26h5c6 0 6-14 12-14h5" stroke="#112942" stroke-width="6"/>
    <path d="M8 26h5c6 0 6-14 12-14h5" stroke="#53E2BA"/>
  </g>
  <path fill="white" d="M6 9h5v6H6zM27 23h5v6h-5z"/>
  <path fill="#53E2BA" d="M6 23h5v6H6zM27 9h5v6h-5z"/>
</svg>`;

function timeStamp(createdAt) {
  if (!createdAt || !Number.isFinite(Date.parse(createdAt))) return '';
  const time = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
  }).format(new Date(createdAt));
  return `<time datetime="${esc(createdAt)}">${time} 北京时间</time>`;
}

function header(report) {
  return `<header class="top"><div class="wrap bar">
    <div class="brand">${brand}<strong>板间对线</strong><span>BOARDWIRE</span></div>
    ${timeStamp(report.createdAt)}
    <div class="actions enhanced">
      <button id="download" type="button">${icon('json')}导出 JSON</button>
      <button id="print" type="button">${icon('print')}打印报告</button>
    </div>
  </div></header>`;
}

function reportName({ sample, title }) {
  if (sample && !String(title || '').startsWith(sample)) return [sample, title].filter(Boolean).join(' · ');
  return title || '板间对线';
}

function headline({ status, counts, wires, error }) {
  if (status === 'error') {
    return error?.code === 'CHECK_INCOMPLETE' ? '尚无检查结论' : '检查失败，未生成判定';
  }
  if (status === 'pass') return `${counts.total} 条线全部通过`;
  if (status === 'review') return `${counts.review} 条线待确认`;
  if (counts.missing && !counts.conflict) return `${counts.missing} 个必接端点漏接`;
  if (counts.missing) return `${counts.conflict} 条线冲突，${counts.missing} 个端点漏接`;
  const conflicts = wires.filter((w) => w.status === 'conflict');
  if (conflicts.every((w) => ['TX_TX', 'RX_RX'].includes(w.code))) {
    return `${counts.conflict} 条线收发方向冲突`;
  }
  if (conflicts.every((w) => w.code === 'POWER_GROUND')) return `${counts.conflict} 处电源与地错接`;
  return `${counts.conflict} 条线存在冲突`;
}

function metrics(counts) {
  const buttons = [
    ['all', '全部连线', counts.total], ['pass', '通过', counts.pass],
    ['conflict', '冲突', counts.conflict], ['review', '待确认', counts.review],
    ['missing', '漏接端点', counts.missing],
  ].map(([status, label, count]) => {
    const all = status === 'all';
    const help = all ? '查看全部连线和漏接端点' : `只看${label}`;
    return `<button type="button" class="metric ${status}" data-filter="${status}" title="${help}"
      aria-controls="wire-table" aria-pressed="${all}"${count || all ? '' : ' disabled'}>
      <span>${all ? '' : icon(status)}${label}</span><b class="mono">${esc(count)}</b></button>`;
  });
  return `<div class="metrics" role="group" aria-label="按判定筛选">${buttons.join('')}</div>`;
}

function summary(report) {
  const mode = report.source?.mode;
  const origin = mode === 'live' ? `${icon('live')}EDA 工程副本`
    : mode === 'offline' ? `${icon('offline')}离线网表` : '';
  return `<section class="summary ${report.status}" aria-label="检查结果">
    <div class="verdict">
      <span class="seal">${icon(report.status)}</span>
      <div><h1>${esc(headline(report))}</h1>
        <div class="context">${origin ? `<span>${origin}</span>` : ''}<bdi>${esc(reportName(report))}</bdi></div>
      </div>
    </div>
    ${report.status === 'error' ? '' : metrics(report.counts)}
  </section>`;
}

function entriesOf(report) {
  const wires = report.wires.map((w, i) => {
    if (!['pass', 'conflict', 'review'].includes(w.status)) throw new Error('未知连线判定');
    return { ...w, key: `w${i}`, label: `线号 ${w.id}` };
  });
  const missing = report.missing.map((p, i) => ({
    key: `m${i}`, status: 'missing', label: `${p.side === 'left' ? '左' : '右'}端 · ${terminal(p)}`,
    [p.side]: p, code: 'REQUIRED_PIN',
    reason: `${p.board} ${terminal(p)} 已列为必接端点，线序中没有这根针。`,
    suggestion: '核对线束定义和对端针号。补齐相应连线后复检。',
  }));
  return [...wires, ...missing];
}

function endCell(pin) {
  if (!pin) return '<span class="none">—</span>';
  return `<span class="end-name"><bdi class="mono">${esc(terminal(pin))}</bdi>
      <bdi class="mono">${esc(pin.net || '未接网')}</bdi></span>
    <small>${esc(roleOf(pin))} · ${pin.required ? '必接' : '可选'}</small>`;
}

function inspector(entries) {
  const panels = entries.map((item) => `<article data-entry="${item.key}" hidden>
    <div class="item-heading"><h3>${esc(item.label)}</h3>${badge(item.status)}</div>
    <div class="pair">
      ${[item.left, item.right].filter(Boolean).map((p) => `<div><bdi>${esc(p.board)}</bdi>
        <span>${endCell(p)}</span></div>`).join('')}
    </div>
    <p>${esc(item.reason)}</p>
    <div class="advice"><strong>复核建议</strong><p>${esc(item.suggestion)}</p></div>
    <small class="rule">规则 <code>${esc(item.code)}</code></small>
  </article>`);
  return `<aside class="inspector enhanced" id="inspector" aria-label="判定依据">
    <div class="panel-heading"><h2>判定依据</h2>
      <div class="pager">
        <button id="prev" type="button" title="上一项" aria-label="上一项">${icon('prev')}</button>
        <span class="mono" id="position"></span>
        <button id="next" type="button" title="下一项" aria-label="下一项">${icon('next')}</button>
      </div>
    </div>
    <div aria-live="polite" aria-atomic="true">${panels.join('')}</div>
  </aside>`;
}

function resultTable(report, entries) {
  const rows = entries.map((item) => `<tr class="${item.status}" data-key="${item.key}">
    <th scope="row"><button type="button" aria-label="查看${esc(item.label)}" aria-controls="inspector"
      aria-pressed="false" data-key="${item.key}">${item.id ? `<bdi class="mono">${esc(item.id)}</bdi>` : '—'}</button></th>
    <td>${badge(item.status)}</td>
    <td class="port-cell" data-board="${esc(report.left.name)}">${endCell(item.left)}</td>
    <td class="port-cell" data-board="${esc(report.right.name)}">${endCell(item.right)}</td>
    <td class="explanation"><p>${esc(item.reason)}</p><small>${esc(item.suggestion)}</small></td>
  </tr>`);
  return `<section class="results box" aria-label="逐线核对">
    <div class="panel-heading"><h2>${icon('list')}逐线核对</h2>
      <span id="filter-note" aria-live="polite" class="hint"></span>
      <button id="reset" class="reset" type="button" hidden>显示全部</button>
    </div>
    ${report.missing.length ? '<p class="missing-info">漏接按必接端点分别列出，未指定的两端不推定为一条线。</p>' : ''}
    <table id="wire-table">
      <thead><tr><th scope="col">线号</th><th scope="col">判定</th>
        <th scope="col">${esc(report.left.name)} · ${esc(report.left.ref)}</th>
        <th scope="col">${esc(report.right.name)} · ${esc(report.right.ref)}</th>
        <th scope="col">判定依据与复核建议</th></tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table>
  </section>`;
}

// The trial was recalculated by the engine. Keep it apart from the actual
// cable map, counts and interactive selection, even during print or download.
function comparison(report) {
  const trial = report.trial;
  if (report.status !== 'conflict' || !trial?.wires) return '';
  const changes = trial.changes.map(({ id }) => {
    const before = report.wires.find((w) => w.id === id);
    const after = trial.wires.find((w) => w.id === id);
    return { before, after };
  });
  const pair = changes.map(({ before }) => esc(terminal(before.right))).join(' ↔ ');
  // Build the fragment from the rechecked wires only, never from source
  // metadata. Preserve every wire ID (including unchanged wires) in order.
  const fragment = '"wires": [\n' + trial.wires.map(({ id, left, right }) =>
    '  ' + JSON.stringify({ id, left: left.pin, right: right.pin })).join(',\n') + '\n]';
  const rows = changes.map(({ before, after }) => `<div class="alternative">
    <strong>线号 <bdi class="mono">${esc(before.id)}</bdi></strong>
    <div><small>左端不变</small>${endCell(before.left)}</div>
    <div><small>当前右端</small>${endCell(before.right)}</div>
    <div><small>试算右端</small>${endCell(after.right)}</div>
    <p>${esc(after.reason)}</p>
  </div>`).join('');
  return `<details id="trial" class="box trial">
    <summary>${icon('swap')}候选线序试算 <bdi class="mono">${pair}</bdi>
      <span>查看对照</span>${icon('next')}</summary>
    ${rows}<div class="trial-copy">
      <p>${esc(trial.message)}</p>
      <div class="copy-step">
        <small id="copy-state" role="status">用完整线序替换配置副本中的 <code>wires</code> 字段后再检查。</small>
        <button type="button" class="enhanced" id="copy-trial">${icon('copy')}复制候选线序</button>
      </div>
      <textarea id="trial-wires" rows="6" readonly spellcheck="false" aria-label="候选线序配置片段">${esc(fragment)}</textarea>
    </div>
  </details>`;
}

function failure({ error = {} }) {
  const place = new Map([['left', '左板'], ['right', '右板'], ['config', '配置']]).get(error.side);
  const next = error.code === 'CHECK_INCOMPLETE'
    ? '运行结束后请重新打开报告，核对本次运行编号。'
    : '本次检查已停止。请更正输入后重新运行，核对新的运行编号。';
  return `<section class="box failure">
    <h2>${place ? `${place} · ` : ''}<code>${esc(error.code || 'ERROR')}</code></h2>
    <p>${esc(error.message || '未能读取本次输入。')}</p>
    <p>${next}</p>
  </section>`;
}

function list(pairs) {
  return `<dl>${pairs.filter(([, v]) => v != null && v !== '').map(([name, value]) =>
    `<dt>${name}</dt><dd>${esc(value)}</dd>`).join('')}</dl>`;
}

function inputSource(label, source) {
  if (!source) return '';
  const eda = source.eda;
  const info = [['文件', source.file], ['网表版本', source.version], ['网表 SHA-256', source.sha256]];
  if (eda) {
    const integrity = eda.projectHashBefore && eda.projectHashAfter
      ? eda.projectHashBefore === eda.projectHashAfter ? '导出前后校验值一致' : '导出前后校验值不同'
      : null;
    info.push(['CLI 版本', eda.clientVersion], ['编辑器版本', eda.editorVersion],
      ['运行模式', eda.mode], ['板名', eda.board], ['原理图', eda.schematic], ['图页', eda.page],
      ['工程文件数', eda.projectFileCount], ['原件校验 · 前', eda.projectHashBefore],
      ['原件校验 · 后', eda.projectHashAfter], ['原件核对', integrity],
      ['临时会话', eda.closed === true ? '已关闭' : '未确认关闭']);
    if (Array.isArray(eda.warnings)) {
      for (const warning of eda.warnings) info.push(['导出提示', warning]);
    }
  }
  return `<div><h3>${label}</h3>${list(info)}</div>`;
}

function provenance(report) {
  const { source, runId, version } = report;
  const warnings = [source?.left, source?.right].reduce((n, input) =>
    n + (Array.isArray(input?.eda?.warnings) ? input.eda.warnings.length : 0), 0);
  return `<details class="sources box" id="sources">
    <summary>${icon('source')}输入与版本${warnings ? `<b>${warnings} 项导出提示</b>` : ''}
      <span>运行编号 <code>${esc(runId || '未记录')}</code></span>${icon('next')}</summary>
    ${list([['工具版本', version && `BoardWire ${version}`], ['生成时间', report.createdAt], ['配置 SHA-256', source?.configHash]])}
    <div class="sources-grid">${inputSource('左板', source?.left)}${inputSource('右板', source?.right)}</div>
  </details>`;
}

function content(report) {
  if (report.status === 'error') return failure(report);
  const entries = entriesOf(report);
  return `<div class="workspace box">${diagram(report, entries)}${inspector(entries)}</div>
    ${comparison(report)}
    ${resultTable(report, entries)}
    <p class="limit">${icon('tip')}<span>仅按网表、线序与声明的角色做本地检查。实物通断、电气参数和上电条件仍需另行核实。模型解读单独保存，不改变本页结论。</span></p>`;
}

/** Produce one offline file. Only the two static, hashed assets can execute. */
export function renderPage(report, assets) {
  const { css, script, policy } = assets;
  if (!Object.hasOwn(labels, report.status) || report.status === 'missing') throw new Error('未知报告状态');
  // A failed run must not expose results from an earlier successful check, even
  // through the JSON download. Select only the failure envelope in that case.
  const { status, version } = report;
  const envelope = new Set(['generator', 'schema', 'version', 'runId', 'createdAt', 'title', 'sample', 'source', 'status', 'error']);
  const clean = status === 'error'
    ? Object.fromEntries(Object.entries(report).filter(([key]) => envelope.has(key))) : report;
  const json = JSON.stringify(clean, null, 2).replace(/[<>&\u2028\u2029]/gu,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="generator" content="BoardWire">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(headline(clean))} · ${esc(reportName(clean))}${clean.title && clean.title !== '板间对线' ? ' · 板间对线' : ''}</title>
<style>${css}</style>
</head>
<body data-status="${status}">
${header(clean)}
<main class="wrap">${summary(clean)}${content(clean)}${provenance(clean)}</main>
<footer class="wrap">板间对线 <span>BOARDWIRE ${esc(version)}</span></footer>
<script type="application/json" id="report-data">${json}<\/script>
<script>${script}<\/script>
</body>
</html>\n`;
}
