import {connectorAt} from './ports.mjs';

export const tags = {pass:'匹配', review:'待确认', conflict:'冲突', missing:'漏接'};
export const roleText = {
  'power-in':'电源输入','power-out':'电源输出',ground:'地', tx:'TX 发送',rx:'RX 接收',
  input:'输入',output:'输出',sda:'I²C 数据',scl:'I²C 时钟',unknown:'待定',
};
const ink = {pass:'#087b68', conflict:'#c84329', review:'#926009', missing:'#bd4426'};
const fill = {pass:'#e1f4ed', conflict:'#ffeee8', review:'#fff3cd', missing:'#ffece7'};
const chars = {'&':'&amp;','<':'&lt;','>':'&gt;', '"':'&quot;', "'":'&#39;'};

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => chars[c]);
}

export function trimLabel(value, limit) {
  const text = [...String(value ?? '')];
  let n = 0;
  for (const [i, c] of text.entries()) {
    n += /[ -~]/.test(c) ? 1 : 1.7;
    if (n > limit) return text.slice(0, Math.max(1, i - 1)).join('') + '…';
  }
  return text.join('');
}

export function boardLabel(fleet, site) {
  const name = fleet.boards.find(b => b.id === site.board).name;
  return (name === site.board ? name : name + ' [' + site.board + ']') + ' · ' + site.ref;
}

function printedLabel(fleet, site, small) {
  const name = fleet.boards.find(b=>b.id===site.board).name;
  const unique = fleet.boards.filter(b=>b.name===name).length===1;
  const base = small && unique ? name : name === site.board ? name : name + ' [' + site.board + ']';
  return trimLabel(base, small ? 10 : 24) + ' · ' + trimLabel(site.ref, small ? 5 : 8);
}

function positionMap(ports, wires, side) {
  const active = new Set(wires.map(w => w[side].pin));
  return new Map(ports.pins.filter(p => active.has(p.pin))
    .map((p,i) => [p.pin, i]));
}

function port(p, x, y, toRight, status, small) {
  const lead = small ? 125 : 213, dy = small ? 26 : 27;
  const pin = toRight ? x + (small ? 17 : 23) : x + lead - (small ? 17 : 23);
  const label = toRight ? x + (small ? 35 : 47) : x + (small ? 6 : 13);
  const monofont = 'ui-monospace,Consolas,monospace';
  const signal = ({tx:'TX',rx:'RX',sda:'SDA',scl:'SCL',ground:'GND',input:'IN',output:'OUT','power-in':'受电','power-out':'供电'})[p.role] || '待定';
  const caption = small ? signal + (p.domain ? ' ' + p.domain : '') :
    [roleText[p.role], p.domain, p.bus === 'UART' || p.bus === 'I2C' ? '' : p.bus].filter(Boolean).join(' · ');
  return '<g><title>' + esc([p.board,p.ref,p.pin,p.net,caption].join(' · ')) + '</title>' +
    '<rect x="' + x + '" y="' + (y - dy) + '" width="' + lead + '" height="' + (2 * dy) +
    '" rx="7" fill="#fff" stroke="' + (status === 'pass' ? '#ccd9d7' : '#e7b7ac') + '"/>' +
    '<rect x="' + (pin - 16) + '" y="' + (y - 16) + '" width="32" height="32" rx="5" fill="' + fill[status] + '"/>' +
    '<text text-anchor="middle" font-family="' + monofont + '" font-weight="700" font-size="' + (p.pin.length < 3 ? 16 : 11) +
    '" x="' + pin + '" y="' + (y + 5) + '" fill="' + ink[status] + '">' + esc(trimLabel(p.pin,4)) + '</text>' +
    '<text x="' + label + '" y="' + (y - 3) + '" font-weight="700" fill="#163331" font-family="' + monofont +
    '" font-size="' + (small ? 13 : 17) + '">' + esc(trimLabel(p.net || '未接网',small ? 10 : 15)) + '</text>' +
    '<text x="' + label + '" y="' + (y + 15) + '" fill="#4c655f" font-size="' + (small ? 12 : 14) + '">' +
    esc(trimLabel(caption, small ? 12 : 19)) + '</text></g>';
}

// Each side keeps the native order of its own selected pins. A crossed cable
// therefore crosses visually as well. The text ledger always has full labels.
export function wireDrawing(fleet, report, harness, options = {}) {
  const small = !!options.small;
  const width = small ? 350 : 706;
  const block = small ? 125 : 213;
  const step = small ? 61 : 65;
  const x1 = 3 + block, x2 = width - x1;
  const all = report.wires.filter(w => w.harness === harness.id);
  const offset = options.offset || 0;
  const list = all.slice(offset, offset + (options.limit ?? 128));
  const height = 45 + Math.max(1, list.length) * step;
  const xslot = (side, i) => side === 'left' ? i : width - i;
  const place = i => 42 + step * (i + 0.5);
  const left = positionMap(connectorAt(fleet, harness.left), list, 'left');
  const right = positionMap(connectorAt(fleet, harness.right), list, 'right');
  const label = boardLabel(fleet, harness.left) + ' 连接 ' + boardLabel(fleet, harness.right);
  const title = ['left','right'].map(side => '<text x="' + xslot(side, 4) + '" y="24" text-anchor="' +
    (side === 'left' ? 'start' : 'end') + '" font-size="' + (small ? 14 : 16) +
    '" font-weight="700" fill="#334d47">' +
    esc(printedLabel(fleet, harness[side], small)) + '</text>').join('');
  const wirePaths = [], endpoints = [], badges = [];
  const ordered = list.map((w,i) => ({w,i:i+offset})).sort((a,b) =>
    Number(a.i === options.selected) - Number(b.i === options.selected));
  for (const {w, i} of ordered) {
    const a = place(left.get(w.left.pin)), b = place(right.get(w.right.pin));
    const color = ink[w.status], active = options.selected === i;
    const d = 'M' + x1 + ' ' + a + ' H' + (x1+(small ? 12 : 48)) +
      ' C' + (width * .48) + ' ' + a + ' ' + (width * .52) + ' ' + b + ' ' + (x2-(small ? 12 : 48)) + ' ' + b +
      ' H' + x2;
    const caption = '线 ' + w.id + ' · ' + w.left.ref + '.' + w.left.pin + ' / ' + w.right.ref + '.' + w.right.pin + ' · ' + w.reason;
    const act = options.interactive ? ' data-trace="' + i + '"' : '';
    const dash = w.status === 'review' ? ' stroke-dasharray="6 4"' : '';
    wirePaths.push('<g fill="none" stroke-linecap="round"' + act + '><title>' + esc(caption) +
      '</title><path d="' + d + '" stroke="#f5f9f8" stroke-width="9"/><path d="' + d + '" stroke="' +
      color + '" stroke-width="' + (active ? 4.8 : 2.8) + '"' + dash + '/>' +
      (act ? '<path d="' + d + '" stroke="transparent" stroke-width="17"/>' : '') + '</g>');
    endpoints.push('<g' + act + '>' + port(w.left, 3, a, false, w.status, small) +
      port(w.right, x2, b, true, w.status, small) +
      '<circle cx="' + x1 + '" cy="' + a + '" r="4.5" fill="' + color + '"/><circle cx="' +
      x2 + '" cy="' + b + '" r="4.5" fill="' + color + '"/></g>');
    const changed = options.changed?.has(w.id);
    const txt = small ? (w.status === 'conflict' ? '!' : w.status === 'review' ? '?' : w.locked ? '锁' : changed ? '改' : '✓')
      : (w.locked ? '锁定 · ' : changed ? '改动 · ' : '') + trimLabel(w.id, 5) + '  ' + tags[w.status];
    const cx = a === b ? width / 2 : x1 + (small ? 16 : 61);
    const bw = small ? 23 : (w.locked || changed ? 108 : 87);
    badges.push('<g' + act + '><title>' + esc(caption) + '</title><rect x="' + (cx - bw / 2) + '" y="' + (a - 13) +
      '" width="' + bw + '" height="26" rx="' + (small ? 12 : 6) + '" fill="' + (active ? color : fill[w.status]) +
      '" stroke="' + color + '"/><text x="' + cx + '" y="' + (a + 5) +
      '" font-size="14" font-weight="700" text-anchor="middle" fill="' + (active ? '#fff' : color) + '">' + esc(txt) + '</text></g>');
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + ' ' + height +
    '" role="img" aria-label="' + esc(label) + '" font-family="system-ui,Microsoft YaHei,sans-serif">' +
    '<title>' + esc(label) + '</title>' + title + wirePaths.join('') + endpoints.join('') + badges.join('') +
    (!list.length ? '<text x="50%" y="77" text-anchor="middle">此线束还没有连线</text>' : '') + '</svg>';
}
