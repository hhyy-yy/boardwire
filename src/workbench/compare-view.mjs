import { esc, labels, roleOf, terminal } from '../report/shared.mjs';

const mono = value => `<bdi class="cw-mono">${esc(value)}</bdi>`;
const net = pin => pin.net ? mono(pin.net) : '<span class="cw-quiet">无网络</span>';
const role = pin => pin.net ? `<span class="cw-quiet">${esc(roleOf(pin))}</span>` : '';

function verdict(status) {
  const key = ['pass', 'review', 'conflict'].includes(status) ? status : 'error';
  return `<span class="cw-badge cw-${key}">${labels[key]}</span>`;
}

function version(label, file, result) {
  const { pass, conflict, review, missing } = result.counts;
  return `<div class="cw-version">
    <div class="cw-inline"><strong>${label}</strong>${mono(file)}${verdict(result.status)}</div>
    <div class="cw-totals"><span>通过 ${esc(pass)}</span><span>冲突 ${esc(conflict)}</span>
      <span>待确认 ${esc(review)}</span><span>漏接端点 ${esc(missing)}</span></div>
  </div>`;
}

function pair(before, current) {
  return `<div class="cw-pair">${before}<span class="cw-arrow" aria-hidden="true">→</span>${current}</div>`;
}

function outcome(label, wire) {
  return `<div class="cw-outcome">
    <div class="cw-inline"><span class="cw-label">${label}</span>${net(wire.right)}${role(wire.right)}${verdict(wire.status)}</div>
    <div class="cw-reason">${esc(wire.reason)}</div>
  </div>`;
}

function wireRow({id, before, current, netChanged, verdictChanged}) {
  const { left, right } = current;
  const change = netChanged ? (verdictChanged ? '换网 · 判定变化' : '换网 · 判定不变')
    : (verdictChanged ? '网名不变 · 判定变化' : '网名与判定不变');
  return `<div class="cw-row">
    <div class="cw-line"><strong>线号 ${mono(id)}</strong>
      <span class="cw-inline">${mono(terminal(left))}${net(left)}${role(left)} — ${mono(terminal(right))}</span>
      <span class="cw-tag">${change}</span>
    </div>
    ${pair(outcome('对照版', before), outcome('当前版', current))}
  </div>`;
}

function missing(before, current) {
  if (!before.length && !current.length) return '';
  const list = (label, entries) => `<div class="cw-side"><strong>${label}</strong>${entries.length ?
    entries.map(pin => `<div class="cw-inline">${pin.side === 'left' ? '左板' : '右板'} ${mono(terminal(pin))}${net(pin)}${role(pin)}</div>`).join('')
    : ' 无漏接'}</div>`;
  return `<div class="cw-block"><strong>必接端点漏接</strong>
    <span class="cw-quiet">按端点列出，不推断缺少的连线。</span>
    ${pair(list('对照版', before), list('当前版', current))}
  </div>`;
}

function pinChanges(pins) {
  if (!pins.length) return '';
  const show = (label, pin) => `<div class="cw-inline"><span class="cw-label">${label}</span>
    ${pin ? net(pin) + role(pin) : '<span class="cw-quiet">无此针脚</span>'}</div>`;
  return `<div class="cw-block"><strong>未接线的右板针脚变化 · ${pins.length}</strong>
    ${pins.map(({before, current}) => `<div class="cw-row">
      <div class="cw-inline">${mono(terminal(current || before))}
        <span class="cw-tag">${!before ? '新增' : !current ? '删除' : '换网'}</span></div>
      ${pair(show('对照版', before), show('当前版', current))}
    </div>`).join('')}
  </div>`;
}

/** Display both independent checks. A changed verdict can come from another wire on a shared net. */
export function renderComparison(diff, meta) {
  const { before, current, lines, pins } = diff ?? {};
  if (!before?.counts || !current?.counts || before.status === 'error' || current.status === 'error') {
    return '<div class="cw-result" role="alert">未完成两次检查，无法对照。</div>';
  }
  const wired = new Set(lines.map(line => line.current.right.pin));
  const unconnected = pins.filter(p => p.changed && !wired.has(p.pin));
  const netCount = lines.filter(line => line.netChanged).length;
  const verdictCount = lines.filter(line => line.verdictChanged).length;
  const visible = [], stable = [];
  for (const line of lines) {
    const keep = line.netChanged || line.verdictChanged || line.current.status !== 'pass';
    (keep ? visible : stable).push(wireRow(line));
  }
  const more = stable.length ? `<details class="cw-more"${visible.length ? '' : ' open'}>
    <summary>两版均通过且网名未变 · ${stable.length} 条线</summary>
    <div class="cw-rest">${stable.join('')}</div>
  </details>` : '';
  return `<section class="cw-result" aria-label="子板换版对照">
    <div class="cw-context">左板 ${mono(meta.leftName)} · 同一线序、角色表及必接要求</div>
    ${pair(version('对照版', meta.beforeName, before), version('当前版', meta.currentName, current))}
    <div class="cw-block">
      <div class="cw-inline"><strong>右板 ${mono(current.right.ref)} · ${lines.length} 条线</strong>
        <span class="cw-stat">${netCount} 条线换网</span><span class="cw-stat">${verdictCount} 条线判定变化</span></div>
      ${visible.join('')}
    </div>
    ${missing(before.missing, current.missing)}
    ${pinChanges(unconnected)}
    ${more}
    <div class="cw-note">判定变化指状态或规则变化。共用网络可能影响其他线，相同角色换网也可能不改变判定。
      同名网络不能证明实际电路相同。请另行核对串口通道、电气条件与实物通断。</div>
  </section>`;
}
