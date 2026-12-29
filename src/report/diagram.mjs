import { esc, icon, labels, terminal, roleOf } from './shared.mjs';

// Keep each connector in pin order, even if the configuration lists wires in
// a different order. Never infer an opposite pin for an unwired endpoint.
const pinOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'variant' });

function ports(board, side, entries) {
  const byPin = new Map();
  for (const entry of entries) {
    if (entry[side]) byPin.set(entry[side].pin, entry);
  }
  return [...board.pins]
    .sort((a, b) => pinOrder.compare(a.pin, b.pin))
    .map((pin) => ({ pin, entry: byPin.get(pin.pin) }));
}

function portCell({ pin, entry }, side) {
  const net = pin.net || '未接网';
  let role = entry ? roleOf(pin) : '可选 · 未接线';
  if (entry?.status === 'missing' && side === 'right') role = `漏接 · ${role}`;
  const name = `${pin.board} ${terminal(pin)} · ${net} · ${role}`;
  const body = `<span class="net-block">
      <bdi>${esc(net)}</bdi><small>${esc(role)}</small>
    </span>
    <bdi class="terminal mono">${esc(terminal(pin))}</bdi>`;
  if (!entry) return `<div class="pin ${side} unused" title="${esc(name)}">${body}</div>`;
  const title = `${name} · ${entry.label} · ${labels[entry.status]}`;
  return `<button type="button" class="pin ${side} ${entry.status}" title="${esc(title)}"
    aria-label="${esc(title)}" aria-controls="inspector" aria-pressed="false"
    data-key="${entry.key}">${body}</button>`;
}

function tag({ entry }) {
  if (!entry) return '<div class="lead"></div>';
  const { key, status, label, id } = entry;
  const text = status === 'missing' ? '漏接' : id;
  return `<div class="lead ${status}" data-key="${key}">
    <button type="button" class="tag" title="${esc(label)} · ${labels[status]}"
      aria-label="${esc(label)} · ${labels[status]}" aria-controls="inspector"
      data-key="${key}" aria-pressed="false">
      ${icon(status)}<bdi class="mono">${esc(text)}</bdi>
    </button>
  </div>`;
}

// A two-unit pitch aligns each path with the centre of its HTML row. Keep an
// opaque halo behind each path so that crossings don't look like junctions.
const y = (i) => i * 2 + 1;

function wires(left, right) {
  const rightIndex = new Map(right.map(({ pin }, i) => [pin.pin, i]));
  const paths = [];
  left.forEach(({ pin, entry }, i) => {
    if (!entry || !entry.right) return;
    const a = y(i);
    const b = y(rightIndex.get(entry.right.pin));
    const d = a === b ? `M0 ${a}H100` : `M0 ${a} C42 ${a}, 58 ${b}, 100 ${b}`;
    const caption = `${entry.label} · ${terminal(pin)} → ${terminal(entry.right)} · ${labels[entry.status]}`;
    paths.push(`<g class="trace ${entry.status}${a === b ? '' : ' crossed'}" data-key="${entry.key}">
      <title>${esc(caption)}</title>
      <path class="halo" d="${d}"/><path class="copper" d="${d}"/><path class="target" d="${d}"/>
    </g>`);
  });
  right.forEach(({ pin, entry }, i) => {
    if (entry?.status !== 'missing') return;
    const b = y(i);
    paths.push(`<g class="trace missing" data-key="${entry.key}">
      <title>${esc(terminal(pin))} · 漏接</title>
      <path class="copper" d="M100 ${b} H82"/>
      <path class="end" d="M82 ${b - .16} v.32"/>
      <path class="target" d="M100 ${b} H82"/>
    </g>`);
  });
  return `<svg class="routes" viewBox="0 0 100 ${2 * Math.max(left.length, right.length, 1)}"
    aria-hidden="true" preserveAspectRatio="none">${paths.join('')}</svg>`;
}

function connector(board) {
  return `<h3><bdi>${esc(board.name)}</bdi><bdi class="mono">${esc(board.ref)}</bdi></h3>`;
}

export function diagram(report, entries) {
  const left = ports(report.left, 'left', entries);
  const right = ports(report.right, 'right', entries);
  return `<section class="map" aria-label="线束接法">
    <div class="panel-heading">
      <h2>${icon('map')}线束接法</h2>
      <span class="enhanced hint">点选针脚或连线查看依据</span>
    </div>
    <div class="connectors">
      ${connector(report.left)}<span>${report.counts.total ? '线号' : '无连线'}</span>${connector(report.right)}
    </div>
    <div class="map-scroll">
      <div class="pin-grid">
        <div class="pins">${left.map((p) => portCell(p, 'left')).join('')}</div>
        <div class="tracks">
          <div>${left.map(tag).join('')}</div>
          <div class="curves">${wires(left, right)}</div>
        </div>
        <div class="pins">${right.map((p) => portCell(p, 'right')).join('')}</div>
      </div>
    </div>
  </section>`;
}
