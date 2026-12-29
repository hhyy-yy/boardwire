/** Serialised verbatim into the HTML. Never interpolate a net name into code. */
export function enableReport() {
  const one = (selector) => document.querySelector(selector);
  const all = (selector) => [...document.querySelectorAll(selector)];

  one('#download').addEventListener('click', () => {
    const data = JSON.parse(one('#report-data').textContent);
    const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'report.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 15000);
  });
  const foldStates = new Map();
  window.addEventListener('beforeprint', () => {
    for (const item of all('details')) {
      if (!foldStates.has(item)) foldStates.set(item, item.open);
      item.open = true;
    }
  });
  window.addEventListener('afterprint', () => {
    for (const [item, wasOpen] of foldStates) item.open = wasOpen;
    foldStates.clear();
  });
  one('#print').addEventListener('click', () => window.print());
  document.documentElement.classList.add('enhanced-ui');

  if (!one('#wire-table')) return;

  const copy = one('#copy-trial');
  if (copy) {
    const field = one('#trial-wires');
    const status = one('#copy-state');
    field.hidden = true;
    copy.addEventListener('click', async (event) => {
      if (!event.isTrusted) return;
      try {
        await navigator.clipboard.writeText(field.value);
        field.hidden = true;
        status.textContent = '已复制全部线序。请替换配置副本中的 wires 字段后复检。';
      } catch {
        // Some browsers disable Clipboard API on local HTML files.
        status.textContent = '未能自动复制。请手动复制以下片段到配置副本，替换 wires 字段后复检。';
        field.hidden = false;
        field.focus();
        field.select();
      }
    });
  }

  const groups = new Map();
  const panels = new Map();
  for (const node of all('[data-key]')) {
    const key = node.dataset.key;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  }
  for (const panel of all('[data-entry]')) panels.set(panel.dataset.entry, panel);

  const filters = all('[data-filter]');
  const rows = all('#wire-table tr[data-key]');
  const map = one('.map-scroll');
  const inspector = one('#inspector');
  let visible = [];
  let selected;
  let hovered;

  function mark(key, className, value) {
    for (const node of groups.get(key) || []) {
      node.classList.toggle(className, value);
      if (className === 'chosen' && node.matches('button')) {
        node.setAttribute('aria-pressed', String(value));
      }
    }
  }

  // Scroll only the drawing. Revealing an off-screen pin must never push the
  // whole document down when it opens, or when the user changes filters.
  function revealPins(key, anchor) {
    if (map.scrollHeight <= map.clientHeight) return;
    const ends = groups.get(key).filter((node) => node.matches('.pin'));
    if (!ends.length) return;
    const ys = ends.map((node) =>
      node.getBoundingClientRect().top - map.getBoundingClientRect().top + map.scrollTop);
    const first = Math.min(...ys);
    const last = Math.max(...ys) + ends[0].offsetHeight;
    // For distant pairs, pin the clicked endpoint (or the wire's left pin)
    // to the viewport instead of jumping to the lower numbered pin.
    if (last - first > map.clientHeight) {
      const y = ys[Math.max(0, ends.indexOf(anchor))];
      if (y < map.scrollTop || y + ends[0].offsetHeight > map.scrollTop + map.clientHeight) {
        map.scrollTop = y + (ends[0].offsetHeight - map.clientHeight) / 2;
      }
      return;
    }
    if (first < map.scrollTop || last > map.scrollTop + map.clientHeight) {
      map.scrollTop = Math.min(first, (first + last - map.clientHeight) / 2);
    }
  }

  function choose(key, anchor) {
    if (selected !== undefined) {
      mark(selected, 'chosen', false);
      panels.get(selected).hidden = true;
    }
    selected = key;
    panels.get(key).hidden = false;
    mark(key, 'chosen', true);
    one('#position').textContent = `${visible.indexOf(key) + 1} / ${visible.length}`;
    one('#prev').disabled = one('#next').disabled = visible.length < 2;
    revealPins(key, anchor);
  }

  function filterBy(value, requested, anchor) {
    const showAll = value === 'all';
    visible = [];
    for (const node of filters) {
      node.setAttribute('aria-pressed', String(node.dataset.filter === value));
    }
    for (const row of rows) {
      const show = showAll || row.classList.contains(value);
      row.hidden = !show;
      mark(row.dataset.key, 'muted', !show);
      if (show) visible.push(row.dataset.key);
    }
    const preferred = ['conflict', 'missing', 'review'].map((status) =>
      rows.find((r) => !r.hidden && r.classList.contains(status))).find(Boolean);
    one('#reset').hidden = showAll;
    one('#filter-note').textContent = showAll
      ? '按配置中的线序排列'
      : `当前显示 ${visible.length} ${value === 'missing' ? '个端点' : '条线'}`;
    const crossed = one('.trace.crossed:not(.muted)');
    choose(requested || preferred?.dataset.key || crossed?.dataset.key || visible[0], anchor);
  }

  for (const node of filters) {
    node.addEventListener('click', () => filterBy(node.dataset.filter));
  }
  one('#reset').addEventListener('click', () => filterBy('all'));
  one('#prev').addEventListener('click', () =>
    choose(visible[(visible.indexOf(selected) - 1 + visible.length) % visible.length]));
  one('#next').addEventListener('click', () =>
    choose(visible[(visible.indexOf(selected) + 1) % visible.length]));
  document.addEventListener('click', (event) => {
    const node = event.target.closest('[data-key]');
    if (!node) return;
    if (node.matches('tr') && !window.getSelection()?.isCollapsed) return;
    const key = node.dataset.key;
    if (visible.includes(key)) choose(key, node);
    else filterBy('all', key, node);
    if (node.closest('#wire-table') || window.matchMedia('(max-width: 960px)').matches) {
      inspector.scrollIntoView({ block: 'nearest' });
    }
  });
  document.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch') return;
    const key = event.target.closest('[data-key]')?.dataset.key;
    if (key === hovered) return;
    mark(hovered, 'hovered', false);
    mark(key, 'hovered', true);
    hovered = key;
  });
  document.addEventListener('pointerout', (event) => {
    if (event.relatedTarget || !hovered) return;
    mark(hovered, 'hovered', false);
    hovered = undefined;
  });
  filterBy('all');
}
