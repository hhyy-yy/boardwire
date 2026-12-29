/** Keep names from netlists out of HTML syntax and URL, ID or class contexts. */
export function esc(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '')
    .replace(/[\u202A-\u202E\u2066-\u2069]/gu, (c) => `\\u${c.codePointAt(0).toString(16)}`)
    .replace(/[&<>"']/g, (c) => entities[c]);
}

const paths = {
  pass: '<path d="m5 12 5 5 9-10"/>',
  conflict: '<path d="m6 6 12 12M18 6 6 18"/>',
  review: '<path d="M7.8 8a4.3 4.3 0 1 1 6.5 3.6C12.7 12.6 12 13 12 15m0 4h.01"/>',
  missing: '<path d="M2 12h5m10 0h5M8 5l-2-2m10 2 2-2M8 19l-2 2m10-2 2 2m-3-14-6 10"/>',
  error: '<path d="M12 7v6m0 4h.01"/><circle cx="12" cy="12" r="10"/>',
  print: '<path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zm11-3h.1"/>',
  json: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M5 16H4a1 1 0 0 1-1-1V5a2 2 0 0 1 2-2h9a1 1 0 0 1 1 1v1"/>',
  live: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zm0-7v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  offline: '<path d="M6 3h8l5 5v13H6zM14 3v6h5M9 13h7m-7 4h5"/>',
  map: '<rect x="2" y="5" width="5" height="14" rx="1.5"/><rect x="17" y="5" width="5" height="14" rx="1.5"/><path d="M7 9h10M7 15h10"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  prev: '<path d="m15 5-7 7 7 7"/>',
  list: '<path d="M3 6h1m4 0h13M3 12h1m4 0h13M3 18h1m4 0h13"/>',
  source: '<path d="M12 2 2 7l10 5 10-5-10-5zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
  swap: '<path d="M3 6h3c6 0 6 12 12 12h3m-4-4 4 4-4 4M3 18h3c2 0 3-1 4-2.5M14 8.5C15 7 16 6 18 6h3m-4-4 4 4-4 4"/>',
  tip: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9h.01"/>',
};

export function icon(name) {
  return `<svg class="icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
}

export const labels = {
  pass: '通过',
  conflict: '冲突',
  review: '待确认',
  missing: '漏接',
  error: '检查失败',
};

export const roles = {
  'power-in': '供电输入',
  'power-out': '供电输出',
  ground: '地',
  tx: '发送 TX',
  rx: '接收 RX',
  unknown: '角色未知',
};

export function roleOf(pin) {
  if (!pin.net) return '无网络';
  const role = Object.hasOwn(roles, pin.role) ? roles[pin.role] : roles.unknown;
  if (pin.role !== 'power-in' && pin.role !== 'power-out') return role;
  return `${role} · ${pin.domain || '域待确认'}`;
}

export function terminal(pin) {
  return `${pin.ref}.${pin.pin}`;
}

export function badge(status) {
  return `<span class="badge ${status}">${icon(status)}${labels[status]}</span>`;
}
